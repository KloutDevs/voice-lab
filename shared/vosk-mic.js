/**
 * Helper reutilizable: carga el modelo Vosk español y transmite el micrófono,
 * emitiendo resultados finales y parciales. Modo vocabulario abierto (sin gramática).
 */
import { createModel } from 'vosk-browser';

const MODEL_URL = '/models/vosk-model-small-es.tar.gz';

export class VoskMic {
  constructor() {
    this.model = null;
    this.recognizer = null;
    this.audioContext = null;
    this.mediaStream = null;
    this.sourceNode = null;
    this.processorNode = null;
  }

  /** Carga el modelo (una vez). onProgress opcional para UI. */
  async load() {
    if (!this.model) this.model = await createModel(MODEL_URL);
    return this.model;
  }

  /**
   * Arranca el micrófono. Llama onResult({text, words}) en cada resultado final
   * y onPartial(text) en cada parcial.
   */
  async start({ onResult, onPartial } = {}) {
    if (!this.model) await this.load();
    this.audioContext = new AudioContext();
    this.recognizer = new this.model.KaldiRecognizer(this.audioContext.sampleRate);
    this.recognizer.setWords(true);

    this.recognizer.on('result', (message) => {
      const text = (message.result?.text || '').trim();
      const words = message.result?.result || [];
      if (text && onResult) onResult({ text, words });
    });
    this.recognizer.on('partialresult', (message) => {
      if (onPartial) onPartial((message.result?.partial || '').trim());
    });

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
    this.processorNode = this.audioContext.createScriptProcessor(4096, 1, 1);
    this.processorNode.onaudioprocess = (event) => {
      try {
        this.recognizer.acceptWaveform(event.inputBuffer);
      } catch (_) {
        /* frame descartado */
      }
    };
    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.audioContext.destination);
  }

  async stop() {
    this.processorNode?.disconnect();
    this.sourceNode?.disconnect();
    this.mediaStream?.getTracks().forEach((t) => t.stop());
    if (this.audioContext) await this.audioContext.close();
    this.recognizer?.remove();
    this.recognizer = null;
    this.audioContext = null;
  }
}
