/**
 * Exp 1 — Voice Activity Detection en el navegador.
 *
 * Objetivo: probar el eslabón más barato de la cascada (VAD) de forma aislada.
 * El VAD NO transcribe ni entiende palabras: solo responde ¿hay voz humana? (binario).
 * Corre 100% on-device (Silero VAD + ONNX Runtime), sin mandar audio a ningún lado.
 *
 * Los assets del modelo (.onnx + wasm) se cargan desde CDN para no configurar copiado
 * de archivos en este lab. En producción se auto-hostean (baseAssetPath propio).
 */
import { MicVAD } from '@ricky0123/vad-web';

const CDN = 'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.30/dist/';
const ONNX_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';

const $ = (id) => document.getElementById(id);
const dot = $('dot');
const estadoTxt = $('estado-txt');
const barra = $('barra');
const probTxt = $('prob-txt');
const mSeg = $('m-seg');
const mMis = $('m-mis');
const mSamples = $('m-samples');
const btnStart = $('btn-start');
const btnPause = $('btn-pause');
const logEl = $('log');

let vad = null;
let segmentos = 0;
let misfires = 0;

function log(msg) {
  const ts = new Date().toLocaleTimeString('es-AR');
  const line = document.createElement('div');
  line.textContent = `${ts}  ${msg}`;
  logEl.prepend(line);
}

function setHablando(on) {
  document.body.classList.toggle('hablando', on);
  dot.classList.toggle('on', on);
  estadoTxt.textContent = on ? '🔴 HABLANDO' : '🟢 Silencio';
}

async function initVAD() {
  log('Cargando modelo Silero VAD desde CDN…');
  vad = await MicVAD.new({
    baseAssetPath: CDN,
    onnxWASMBasePath: ONNX_CDN,

    onSpeechStart: () => {
      setHablando(true);
      log('▶ voz detectada (posible arranque de canto)');
    },

    onSpeechRealStart: () => {
      log('✓ voz confirmada');
    },

    onSpeechEnd: (audio) => {
      setHablando(false);
      segmentos += 1;
      mSeg.textContent = segmentos;
      mSamples.textContent = `${audio.length} (${(audio.length / 16000).toFixed(2)}s)`;
      log(`■ fin de segmento — ${audio.length} muestras. Acá se dispararía el KWS.`);
    },

    onVADMisfire: () => {
      setHablando(false);
      misfires += 1;
      mMis.textContent = misfires;
      log('⚪ ruido breve, no era voz (falso disparo)');
    },

    onFrameProcessed: (probs) => {
      const pct = Math.round(probs.isSpeech * 100);
      barra.style.width = `${pct}%`;
      probTxt.textContent = `${pct}%`;
    },
  });
  log('Modelo listo. Dale a "Empezar a escuchar".');
}

btnStart.addEventListener('click', async () => {
  btnStart.disabled = true;
  try {
    if (!vad) await initVAD();
    await vad.start();
    estadoTxt.textContent = '🟢 Silencio';
    dot.classList.remove('on');
    btnPause.disabled = false;
    log('🎙️ escuchando…');
  } catch (err) {
    log(`❌ error: ${err.message}`);
    estadoTxt.textContent = 'Error';
    btnStart.disabled = false;
  }
});

btnPause.addEventListener('click', async () => {
  if (!vad) return;
  await vad.pause();
  setHablando(false);
  estadoTxt.textContent = 'Pausado';
  barra.style.width = '0%';
  probTxt.textContent = '0%';
  btnPause.disabled = true;
  btnStart.disabled = false;
  log('⏸ pausado');
});
