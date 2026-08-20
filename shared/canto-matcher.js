/**
 * Matcher de cantos de Truco — lógica pura (sin DOM), compartida entre el experimento
 * y la app de testers. Toma la salida de Vosk (palabras) y extrae la secuencia de intents.
 *
 * Filosofía (ver Obsidian §13): MÁXIMA RECALL. Cualquier canto presente se reporta.
 * La legalidad/coherencia la decide el motor de reglas del engine (acá no se filtra).
 */

// --- Familia del envido: modificador (falta/real) + base "envido-ish" ---
const ENVIDO_BASE_STRONG = ['envido', 'envío', 'envidio', 'en vido', 'en vida', 'en vigor', 'en video'];
const ENVIDO_BASE_RISKY = ['vido', 'vida', 'video', 'vio']; // solo con prefijo falta/real
const ENVIDO_BASE_ALL = [...ENVIDO_BASE_STRONG, ...ENVIDO_BASE_RISKY];
const FALTA_PREFIX = ['falta', 'faltan', 'falten'];

const withPrefixes = (prefixes, bases) => prefixes.flatMap((p) => bases.map((b) => `${p} ${b}`));

export const INTENT_DEFS = [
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
  { intent: 'FOLD', variants: ['mazo', 'al mazo', 'me voy al mazo'] },
];

// Lista plana ordenada por cantidad de palabras (desc) para greedy longest-match.
const VARIANTS = INTENT_DEFS.flatMap((def) =>
  def.variants.map((phrase) => ({ intent: def.intent, phrase, parts: phrase.split(' ') })),
).sort((a, b) => b.parts.length - a.parts.length);

/** Todos los intents conocidos (para el modo guiado y stats). */
export const ALL_INTENTS = INTENT_DEFS.map((d) => d.intent);

/**
 * Extrae la SECUENCIA de cantos del texto transcripto (soporta múltiples).
 * Greedy longest-match izq→der; dedup de repeticiones consecutivas.
 * @param {Array<{word:string,conf?:number}>|string} input - palabras de Vosk o texto plano.
 * @returns {{ seq: Array<{intent:string,matched:string}> }}
 */
export function extractCantos(input) {
  const tokens = typeof input === 'string'
    ? input.toLowerCase().trim().split(/\s+/).filter(Boolean)
    : input.map((w) => (w.word || '').toLowerCase());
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
