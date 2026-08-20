/**
 * Exp 2 (Vosk) — Keyword spotting + STT en un solo paso, on-device, español.
 *
 * En vez de un wake-word entrenado (openWakeWord) + STT pago (Deepgram), usamos
 * Vosk con GRAMÁTICA RESTRINGIDA al vocabulario de cantos. Vosk solo puede devolver
 * palabras de esa lista, corre 100% on-device en español y NO requiere entrenar nada.
 * Además devuelve LA PALABRA, así que colapsa KWS + STT en un solo eslabón gratis.
 *
 * Modelo: vosk-model-small-es (~40MB) self-hosteado en /public/models/ como tar.gz.
 *
 * Nota honesta: un modelo español GENÉRICO puede no tener en su léxico palabras muy
 * de jerga ("envido", "retruco"). Este experimento revela cuáles engancha y cuáles no.
 */
import { createModel } from 'vosk-browser';

const MODEL_URL = '/models/vosk-model-small-es.tar.gz';

// Gramática cerrada: cada entrada es una frase que Vosk puede reconocer.
// "[unk]" permite que el habla fuera de vocabulario caiga en "desconocido"
// en vez de forzarse a la palabra más parecida (reduce falsos positivos).
const CANTOS = [
  'truco', 'retruco', 'vale cuatro',
  'envido', 'real envido', 'falta envido',
  'flor', 'quiero', 'no quiero', 'mazo',
];
const GRAMMAR = JSON.stringify([...CANTOS, '[unk]']);

// --- Familia del envido: modificador (falta/real) + base "envido-ish" -------------------
// Vosk transcribe "envido" de mil formas (envío, en vido, vido, vida, video...). En vez de
// enumerar cada combinación a mano, generamos: base sola = ENVIDO; "real "+base = REAL_ENVIDO;
// "falta/faltan/falten "+base = FALTA_ENVIDO. Como el matcher es greedy longest-first,
// "falta en vido" (3 pal.) gana antes que "en vido" (2) → evita confundir el NIVEL del canto.

// Bases claras (poco riesgo de aparecer en charla normal). Se usan para ENVIDO solo.
const ENVIDO_BASE_STRONG = ['envido', 'envío', 'envidio', 'en vido', 'en vida', 'en vigor', 'en video'];
// Bases riesgosas (palabras comunes): SOLO se aceptan con prefijo falta/real, nunca solas.
const ENVIDO_BASE_RISKY = ['vido', 'vida', 'video', 'vio'];
const ENVIDO_BASE_ALL = [...ENVIDO_BASE_STRONG, ...ENVIDO_BASE_RISKY];
const FALTA_PREFIX = ['falta', 'faltan', 'falten'];

const withPrefixes = (prefixes, bases) => prefixes.flatMap((p) => bases.map((b) => `${p} ${b}`));

// Definición de intents con sus VARIANTES de transcripción (relevadas con mic 2026-08-19).
// El orden de prioridad se resuelve por LONGITUD (frase larga primero).
const INTENT_DEFS = [
  { intent: 'CALL_CONTRAFLOR', variants: ['contra flor al resto', 'contra flor', 'contraflor'] },
  { intent: 'CALL_VALE_CUATRO', variants: ['vale cuatro'] },
  { intent: 'CALL_FALTA_ENVIDO', variants: withPrefixes(FALTA_PREFIX, ENVIDO_BASE_ALL) },
  { intent: 'CALL_REAL_ENVIDO', variants: [...withPrefixes(['real'], ENVIDO_BASE_ALL), 'real hendido'] },
  { intent: 'CALL_RETRUCO', variants: ['re truco', 'red truco', 'retro truco', 'reed truco', 'retro conmigo', 'retro con', 'retruco', 'retruca'] },
  { intent: 'CALL_TRUCO', variants: ['truco'] },
  { intent: 'CALL_ENVIDO', variants: ENVIDO_BASE_STRONG },
  { intent: 'CALL_FLOR', variants: ['flor'] },
  { intent: 'DECLINE', variants: ['no quiero'] },
  { intent: 'ACCEPT', variants: ['quiero'] },
  { intent: 'FOLD', variants: ['mazo', 'al mazo'] },
];

// Lista plana de variantes ordenada por cantidad de palabras (desc) para greedy longest-match.
const VARIANTS = INTENT_DEFS.flatMap((def) =>
  def.variants.map((phrase) => ({ intent: def.intent, phrase, parts: phrase.split(' ') })),
).sort((a, b) => b.parts.length - a.parts.length);

/**
 * Extrae la SECUENCIA de cantos presentes en el texto (máxima recall).
 * Greedy longest-match de izquierda a derecha; las palabras que no son canto se saltan.
 * NO filtra por charla ni exige conectores: cualquier canto presente se reporta.
 * La legalidad/coherencia de la secuencia la decide el motor de reglas del engine.
 * Dedup de repeticiones consecutivas (Vosk a veces repite: "red truco red truco").
 */
function extractCantos(words) {
  const tokens = words.map((w) => (w.word || '').toLowerCase());
  const n = tokens.length;
  const seq = [];
  let i = 0;
  while (i < n) {
    let matched = null;
    for (const v of VARIANTS) {
      if (i + v.parts.length > n) continue;
      if (v.parts.every((p, k) => tokens[i + k] === p)) {
        matched = v;
        break;
      }
    }
    if (matched) {
      const prev = seq[seq.length - 1];
      if (!prev || prev.intent !== matched.intent) {
        seq.push({ intent: matched.intent, matched: matched.phrase });
      }
      i += matched.parts.length;
    } else {
      i += 1;
    }
  }
  return { seq };
}

const $ = (id) => document.getElementById(id);
const intentEl = $('intent');
const partialEl = $('partial');
const dot = $('dot');
const estadoTxt = $('estado-txt');
const btnStart = $('btn-start');
const btnPause = $('btn-pause');
const logEl = $('log');

let model = null;
let recognizer = null;
let audioContext = null;
let mediaStream = null;
let sourceNode = null;
let processorNode = null;

function log(msg, hit = false) {
  const ts = new Date().toLocaleTimeString('es-AR');
  const line = document.createElement('div');
  if (hit) line.className = 'hit';
  line.textContent = `${ts}  ${msg}`;
  logEl.prepend(line);
}

let intentTimer = null;
function mostrarIntentSeq(seq) {
  intentEl.textContent = `🎯 ${seq.map((s) => s.intent).join('  +  ')}`;
  intentEl.classList.add('on');
  document.body.classList.add('hit');
  clearTimeout(intentTimer);
  intentTimer = setTimeout(() => {
    intentEl.classList.remove('on');
    document.body.classList.remove('hit');
  }, 1200);
}

async function initModel() {
  log('Cargando modelo español (~40MB, primera vez tarda)…');
  model = await createModel(MODEL_URL);
  log('Modelo listo.');
  btnStart.textContent = '▶ Empezar a escuchar';
  btnStart.disabled = false;
}

async function startListening() {
  audioContext = new AudioContext();
  // Modo gramática restringida vs vocabulario abierto (toggle en la UI).
  // Abierto: Vosk transcribe libre → "cuco" queda "cuco" y lo ignoramos (no lo fuerza a "truco").
  const useGrammar = $('grammar-toggle').checked;
  recognizer = useGrammar
    ? new model.KaldiRecognizer(audioContext.sampleRate, GRAMMAR)
    : new model.KaldiRecognizer(audioContext.sampleRate);
  recognizer.setWords(true);
  log(useGrammar ? 'Modo: gramática restringida' : 'Modo: vocabulario ABIERTO (transcribe libre, filtramos cantos)');

  recognizer.on('result', (message) => {
    const text = (message.result?.text || '').trim();
    const words = message.result?.result || [];
    if (!text || text === '[unk]') {
      if (text === '[unk]') log(`· "[unk]" (fuera de vocabulario, ignorado)`);
      partialEl.textContent = '…';
      return;
    }

    const { seq } = extractCantos(words);
    if (seq.length === 0) {
      log(`· "${text}" — ningún canto adentro`);
      partialEl.textContent = '…';
      return;
    }

    const seqStr = seq.map((s) => s.intent).join(' + ');
    log(`🎯 ${seqStr}  (crudo: "${text}")`, true);
    mostrarIntentSeq(seq);
    partialEl.textContent = '…';
  });

  recognizer.on('partialresult', (message) => {
    const partial = (message.result?.partial || '').trim();
    partialEl.textContent = partial || '…';
  });

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
  });

  sourceNode = audioContext.createMediaStreamSource(mediaStream);
  // ScriptProcessorNode: deprecado pero es lo que usa el demo de vosk-browser y va perfecto para el lab.
  processorNode = audioContext.createScriptProcessor(4096, 1, 1);
  processorNode.onaudioprocess = (event) => {
    try {
      recognizer.acceptWaveform(event.inputBuffer);
    } catch (err) {
      log(`❌ acceptWaveform: ${err.message}`);
    }
  };
  sourceNode.connect(processorNode);
  processorNode.connect(audioContext.destination);

  dot.classList.add('on');
  estadoTxt.textContent = '🎙️ escuchando…';
}

async function stopListening() {
  processorNode?.disconnect();
  sourceNode?.disconnect();
  mediaStream?.getTracks().forEach((t) => t.stop());
  if (audioContext) await audioContext.close();
  recognizer?.remove();
  recognizer = null;
  audioContext = null;
  dot.classList.remove('on');
  estadoTxt.textContent = 'Detenido';
  partialEl.textContent = '…';
}

btnStart.addEventListener('click', async () => {
  btnStart.disabled = true;
  try {
    $('grammar-toggle').disabled = true;
    await startListening();
    btnPause.disabled = false;
    log('Escuchando. Decí los cantos en español y mirá qué reconoce.');
  } catch (err) {
    log(`❌ error: ${err.message}`);
    estadoTxt.textContent = 'Error';
    btnStart.disabled = false;
  }
});

btnPause.addEventListener('click', async () => {
  await stopListening();
  btnPause.disabled = true;
  btnStart.disabled = false;
  $('grammar-toggle').disabled = false;
  log('⏸ detenido');
});

initModel().catch((err) => {
  log(`❌ error cargando modelo: ${err.message}`);
  btnStart.textContent = '▶ Error al cargar';
});
