/**
 * App de testers: modo guiado (mide precisión) + modo libre (descubre variantes).
 * Registra cada resultado en el backend (/api/log) con nombre, fecha/hora y detección.
 */
import { VoskMic } from '../shared/vosk-mic.js';
import { extractCantos } from '../shared/canto-matcher.js';

// Frases del modo guiado (esperado = intents que deberían detectarse).
const GUIDED = [
  { text: 'Truco', expected: ['CALL_TRUCO'] },
  { text: 'Retruco', expected: ['CALL_RETRUCO'] },
  { text: 'Vale cuatro', expected: ['CALL_VALE_CUATRO'] },
  { text: 'Envido', expected: ['CALL_ENVIDO'] },
  { text: 'Real envido', expected: ['CALL_REAL_ENVIDO'] },
  { text: 'Falta envido', expected: ['CALL_FALTA_ENVIDO'] },
  { text: 'Flor', expected: ['CALL_FLOR'] },
  { text: 'Contra flor al resto', expected: ['CALL_CONTRAFLOR'] },
  { text: 'Quiero', expected: ['ACCEPT'] },
  { text: 'No quiero', expected: ['DECLINE'] },
  { text: 'Me voy al mazo', expected: ['FOLD'] },
  { text: 'Envido y truco', expected: ['CALL_ENVIDO', 'CALL_TRUCO'] },
];

const $ = (id) => document.getElementById(id);
const show = (id) => $(id).classList.remove('hidden');
const hide = (id) => $(id).classList.add('hidden');

let user = localStorage.getItem('voicelab_user') || '';
let mode = null;
let gIndex = 0;
const vosk = new VoskMic();

async function logEvent(payload) {
  try {
    const r = await fetch('/api/log', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, user_name: user, device: navigator.userAgent }),
    });
    return (await r.json()).id;
  } catch (e) {
    console.error('log', e);
  }
}

async function patchFeedback(id, body) {
  try {
    await fetch(`/api/log/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.error('feedback', e);
  }
}

// --- Gate de nombre ---
$('name').value = user;
$('enter').addEventListener('click', () => {
  const v = $('name').value.trim();
  if (!v) return $('name').focus();
  user = v;
  localStorage.setItem('voicelab_user', user);
  $('hi').textContent = user;
  hide('gate');
  show('modes');
});
$('name').addEventListener('keydown', (e) => e.key === 'Enter' && $('enter').click());

// --- Elegir modo (carga el modelo + arranca mic) ---
async function startMode(which, onResult) {
  mode = which;
  $('loadmsg').textContent = 'Cargando modelo de voz (~40MB, esperá)…';
  $('mode-guiado').disabled = true;
  $('mode-libre').disabled = true;
  try {
    await vosk.load();
    await vosk.start({
      onResult,
      onPartial: (t) => {
        if (mode === 'guiado') $('g-partial').textContent = t;
        else $('f-partial').textContent = t;
      },
    });
    hide('modes');
    show(which === 'guiado' ? 'guided' : 'free');
  } catch (e) {
    $('loadmsg').textContent = 'Error al acceder al micrófono: ' + (e.message || e);
    $('mode-guiado').disabled = false;
    $('mode-libre').disabled = false;
  }
}

// --- Modo guiado ---
function renderPrompt() {
  const p = GUIDED[gIndex];
  $('g-prompt').textContent = p.text;
  $('g-progress').textContent = `${gIndex + 1} / ${GUIDED.length}`;
  $('g-result').textContent = '';
  $('g-partial').textContent = '';
}

function onGuidedResult({ text, words }) {
  const detected = extractCantos(words).seq.map((s) => s.intent);
  const expected = GUIDED[gIndex].expected;
  const correct = expected.every((e) => detected.includes(e));
  const el = $('g-result');
  el.className = 'result ' + (correct ? 'ok' : 'bad');
  el.textContent = correct ? `✓ ${detected.join(' + ') || '—'}` : `✗ detectó: ${detected.join(' + ') || 'nada'}`;
  logEvent({ mode: 'guiado', expected: expected.join('+'), raw_text: text, detected, correct });
}

$('mode-guiado').addEventListener('click', () => {
  startMode('guiado', onGuidedResult).then(() => {
    gIndex = 0;
    renderPrompt();
  });
});
$('g-next').addEventListener('click', () => {
  if (gIndex < GUIDED.length - 1) {
    gIndex += 1;
    renderPrompt();
  } else {
    $('g-prompt').textContent = '¡Listo! 🎉';
    $('g-progress').textContent = 'Terminaste todos. ¡Gracias!';
    $('g-result').textContent = '';
  }
});
$('g-skip').addEventListener('click', () => $('g-next').click());
$('g-exit').addEventListener('click', async (e) => {
  e.preventDefault();
  await vosk.stop();
  location.reload();
});

// --- Modo libre ---
function onFreeResult({ text, words }) {
  const detected = extractCantos(words).seq.map((s) => s.intent);
  const card = document.createElement('div');
  card.className = 'feed';

  const txt = document.createElement('div');
  txt.className = 'txt';
  txt.textContent = `"${text}"`; // textContent: nada de inyección desde la transcripción
  card.appendChild(txt);

  const det = document.createElement('div');
  if (detected.length) {
    det.className = 'det';
    det.textContent = `🎯 ${detected.join(' + ')}`;
  } else {
    det.className = 'none';
    det.textContent = '— ningún canto detectado —';
  }
  card.appendChild(det);

  const row = document.createElement('div');
  row.className = 'row';
  row.style.marginTop = '8px';
  const btnOk = document.createElement('button');
  btnOk.className = 'mini sec';
  btnOk.textContent = '👍 bien';
  const btnBad = document.createElement('button');
  btnBad.className = 'mini sec';
  btnBad.textContent = '👎 mal';
  row.append(btnOk, btnBad);
  card.appendChild(row);

  $('f-log').prepend(card);

  logEvent({ mode: 'libre', raw_text: text, detected, correct: null }).then((id) => {
    btnOk.addEventListener('click', () => {
      patchFeedback(id, { correct: true });
      row.textContent = '👍 gracias';
    });
    btnBad.addEventListener('click', () => {
      patchFeedback(id, { correct: false });
      row.textContent = '👎 anotado';
    });
  });
}

$('mode-libre').addEventListener('click', () => {
  startMode('libre', onFreeResult).then(() => $('f-dot').classList.add('on'));
});
$('f-exit').addEventListener('click', async (e) => {
  e.preventDefault();
  await vosk.stop();
  location.reload();
});

// Si ya tenía nombre guardado, saltear el gate.
if (user) {
  $('hi').textContent = user;
  hide('gate');
  show('modes');
}
