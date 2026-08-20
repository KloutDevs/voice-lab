#!/usr/bin/env node
/**
 * Calculadora de costos del pipeline de voz de Trucardo.
 *
 * Modelo mental: los porteros (VAD + KWS) son on-device y GRATIS.
 * El único que factura es el STT (Deepgram Nova-3 streaming).
 * El costo total, entonces, depende de UNA sola variable real:
 *   ¿cuántos SEGUNDOS de audio le llega a Deepgram por partida?
 *
 * Esos segundos = (cantos por partida) × (segundos por canto + pre-roll) × (jugadores que cantan).
 *
 * Uso:
 *   node src/cost-calculator.mjs
 *   node src/cost-calculator.mjs --cantos=8 --segCanto=2 --preroll=1.5 --jugadores=4 --partidasDia=1000
 *   node src/cost-calculator.mjs --precioMin=0.0077 --creditoUSD=200
 */

// --- Precios verificados 2026-08-19 (ver Obsidian: Trucardo/Reconocimiento de voz - Diseño §12) ---
const DEFAULTS = {
  precioMin: 0.0077, // USD por minuto de STT streaming (Deepgram Nova-3, pay-as-you-go)
  creditoUSD: 200, // crédito inicial gratis de Deepgram (~45.000 min)

  // Supuestos de una partida de Truco (editables por flag):
  cantos: 8, // cantos hablados que disparan el STT por partida (truco, envido, quiero, etc.)
  segCanto: 2, // duración hablada promedio de un canto, en segundos
  preroll: 1.5, // buffer que abre el KWS antes del gatillo, en segundos
  jugadoresQueCantan: 2, // cuántos jugadores generan cantos facturables por partida (2 en 1v1, ~2-4 en 2v2)

  partidasDia: 1000,
};

function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  const alias = {
    segCanto: 'segCanto',
    preroll: 'preroll',
    cantos: 'cantos',
    jugadores: 'jugadoresQueCantan',
    jugadoresQueCantan: 'jugadoresQueCantan',
    partidasDia: 'partidasDia',
    precioMin: 'precioMin',
    creditoUSD: 'creditoUSD',
  };
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z]+)=(.+)$/);
    if (!m) continue;
    const key = alias[m[1]];
    if (!key) {
      console.warn(`⚠️  flag desconocido ignorado: --${m[1]}`);
      continue;
    }
    const val = Number(m[2]);
    if (Number.isNaN(val)) {
      console.warn(`⚠️  valor no numérico ignorado: ${arg}`);
      continue;
    }
    opts[key] = val;
  }
  return opts;
}

function computar(o) {
  const segFacturablesPorCanto = o.segCanto + o.preroll;
  const segPorPartida = o.cantos * segFacturablesPorCanto * o.jugadoresQueCantan;
  const minPorPartida = segPorPartida / 60;
  const usdPorPartida = minPorPartida * o.precioMin;

  const usdDia = usdPorPartida * o.partidasDia;
  const usdMes = usdDia * 30;
  const partidasMes = o.partidasDia * 30;

  // ¿Cuánto dura el crédito gratis inicial a este ritmo?
  const diasCreditoGratis = usdDia > 0 ? o.creditoUSD / usdDia : Infinity;

  return {
    segFacturablesPorCanto,
    segPorPartida,
    minPorPartida,
    usdPorPartida,
    usdDia,
    usdMes,
    partidasMes,
    diasCreditoGratis,
  };
}

const usd = (n) => `US$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usd4 = (n) => `US$${n.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;

function imprimir(o, r) {
  console.log('\n════════════════════════════════════════════════════════════');
  console.log('  Trucardo · Calculadora de costos de STT (Deepgram)');
  console.log('════════════════════════════════════════════════════════════');
  console.log('\n  Supuestos:');
  console.log(`    Cantos por partida ............ ${o.cantos}`);
  console.log(`    Seg. hablados por canto ....... ${o.segCanto}s`);
  console.log(`    Pre-roll del KWS .............. ${o.preroll}s`);
  console.log(`    Seg. facturables por canto .... ${r.segFacturablesPorCanto}s`);
  console.log(`    Jugadores que cantan .......... ${o.jugadoresQueCantan}`);
  console.log(`    Precio Deepgram ............... ${usd4(o.precioMin)}/min`);
  console.log(`    Volumen ....................... ${o.partidasDia.toLocaleString('en-US')} partidas/día`);

  console.log('\n  Audio facturado:');
  console.log(`    Por partida ................... ${r.segPorPartida.toFixed(1)}s  (${r.minPorPartida.toFixed(3)} min)`);

  console.log('\n  Costo:');
  console.log(`    Por partida ................... ${usd4(r.usdPorPartida)}`);
  console.log(`    Por día ....................... ${usd(r.usdDia)}`);
  console.log(`    Por mes (~${r.partidasMes.toLocaleString('en-US')} partidas) ... ${usd(r.usdMes)}`);

  console.log('\n  Crédito gratis inicial:');
  console.log(`    US$${o.creditoUSD} duran ............... ${r.diasCreditoGratis.toFixed(0)} días a este ritmo`);
  console.log('════════════════════════════════════════════════════════════\n');
}

function tablaVolumenes(o) {
  const volumenes = [1000, 10000, 100000];
  console.log('  Proyección a distintos volúmenes (mismos supuestos por partida):\n');
  console.log('    Partidas/día    Costo/mes');
  console.log('    ────────────    ──────────');
  for (const v of volumenes) {
    const r = computar({ ...o, partidasDia: v });
    console.log(`    ${v.toLocaleString('en-US').padStart(11)}     ${usd(r.usdMes)}`);
  }
  console.log('');
}

const opts = parseArgs(process.argv.slice(2));
const res = computar(opts);
imprimir(opts, res);
tablaVolumenes(opts);

export { computar, DEFAULTS };
