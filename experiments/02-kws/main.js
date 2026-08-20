/**
 * Exp 2a — Keyword Spotting (cableado de la plomería).
 *
 * Objetivo: probar que openWakeWord corre en el navegador y dispara un evento
 * cuando escucha una palabra-gatillo. Usamos un modelo YA entrenado ('hey jarvis',
 * 'alexa', 'hey mycroft') SOLO para validar el pipeline VAD → KWS → evento.
 *
 * NO detecta "truco" todavía: ese modelo no existe pre-entrenado y se entrena
 * aparte en Colab (Exp 2b). Cuando lo tengamos, se copia el .onnx a
 * public/openwakeword/models/ y se agrega al MODEL_FILE_MAP / al <select>.
 *
 * El engine trae su propio VAD interno (Silero) + melspectrogram + embeddings,
 * o sea es la etapa VAD+KWS combinada, tal como iría en producción. Corre 100%
 * on-device; los .onnx se sirven desde /public.
 */
import { WakeWordEngine } from 'openwakeword-wasm-browser';

// Umbral bajado a 0.30 para diagnóstico (default del wrapper es 0.50).
// Objetivo: ver qué score real produce "hey jarvis" antes de fijar el umbral definitivo.
const DETECTION_THRESHOLD = 0.30;

const $ = (id) => document.getElementById(id);
const kwSelect = $('kw');
const flash = $('flash');
const dot = $('dot');
const estadoTxt = $('estado-txt');
const btnStart = $('btn-start');
const btnPause = $('btn-pause');
const logEl = $('log');

let engine = null;
let currentKeyword = kwSelect.value;
let scorePoll = null;
let scorePeak = 0;

const scoreNow = $('score-now');
const scorePeakEl = $('score-peak');
const scoreBar = $('score-bar');

// Lee el score más reciente directo de los internals del engine (read-only) y lo pinta.
// El wrapper no emite el score por frame como evento, así que lo poleamos.
function startScorePolling() {
  scorePeak = 0;
  clearInterval(scorePoll);
  scorePoll = setInterval(() => {
    const km = engine?._keywordModels?.[currentKeyword];
    const scores = km?.scores;
    if (!scores || !scores.length) return;
    const s = scores[scores.length - 1];
    if (typeof s !== 'number' || Number.isNaN(s)) return;
    if (s > scorePeak) {
      scorePeak = s;
      scorePeakEl.textContent = s.toFixed(3);
    }
    scoreNow.textContent = s.toFixed(3);
    scoreBar.style.width = `${Math.min(100, s * 100)}%`;
  }, 80);
}

function stopScorePolling() {
  clearInterval(scorePoll);
  scorePoll = null;
}

function log(msg, hit = false) {
  const ts = new Date().toLocaleTimeString('es-AR');
  const line = document.createElement('div');
  if (hit) line.className = 'hit';
  line.textContent = `${ts}  ${msg}`;
  logEl.prepend(line);
}

let flashTimer = null;
function mostrarFlash(keyword, score) {
  flash.textContent = `🎯 ¡"${keyword}"! (${(score * 100).toFixed(0)}%)`;
  flash.classList.add('on');
  document.body.classList.add('detectado');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    flash.classList.remove('on');
    document.body.classList.remove('detectado');
  }, 900);
}

async function initEngine(keyword) {
  log(`Cargando modelos openWakeWord (${keyword})…`);
  engine = new WakeWordEngine({
    baseAssetUrl: '/openwakeword/models',
    // El .wasm de ONNX Runtime debe coincidir con la versión que trae el wrapper
    // (onnxruntime-web@1.27.0 anidada). Sin esto, busca el wasm en ruta relativa
    // y Vite le devuelve el index.html → "expected magic word ... found 3c 21 64 6f" (<!do).
    ortWasmPath: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/',
    keywords: [keyword],
    detectionThreshold: DETECTION_THRESHOLD,
    cooldownMs: 1500,
    debug: true, // loguea "Keyword score" por frame en la consola del navegador
  });

  engine.on('ready', () => log('Modelos listos.'));

  engine.on('speech-start', () => {
    dot.classList.add('voz');
    estadoTxt.textContent = '🟠 hay voz…';
  });

  engine.on('speech-end', () => {
    dot.classList.remove('voz');
    estadoTxt.textContent = '🎙️ escuchando (silencio)';
  });

  engine.on('detect', ({ keyword: kw, score }) => {
    log(`🎯 DETECTADO "${kw}" — score ${(score * 100).toFixed(1)}%. Acá se dispararía el STT (Exp 3).`, true);
    mostrarFlash(kw, score);
  });

  engine.on('error', (err) => log(`❌ error: ${err?.message ?? err}`));

  await engine.load();
}

btnStart.addEventListener('click', async () => {
  btnStart.disabled = true;
  kwSelect.disabled = true;
  try {
    if (!engine) await initEngine(currentKeyword);
    await engine.start({ gain: 1.5 });
    estadoTxt.textContent = '🎙️ escuchando (silencio)';
    btnPause.disabled = false;
    startScorePolling();
    log(`Escuchando "${currentKeyword}"… decilo 5-6 veces y mirá el pico del score.`);
  } catch (err) {
    log(`❌ error al arrancar: ${err?.message ?? err}`);
    estadoTxt.textContent = 'Error';
    btnStart.disabled = false;
    kwSelect.disabled = false;
  }
});

btnPause.addEventListener('click', async () => {
  if (!engine) return;
  await engine.stop();
  stopScorePolling();
  dot.classList.remove('voz');
  estadoTxt.textContent = 'Detenido';
  btnPause.disabled = true;
  btnStart.disabled = false;
  kwSelect.disabled = false;
  log('⏸ detenido');
});

// Cambiar de palabra requiere recargar el engine con otro modelo.
kwSelect.addEventListener('change', async () => {
  currentKeyword = kwSelect.value;
  if (engine) {
    await engine.stop().catch(() => {});
    engine = null;
    btnPause.disabled = true;
    btnStart.disabled = false;
    log(`Palabra cambiada a "${currentKeyword}". Dale a "Empezar" para recargar el modelo.`);
  }
});
