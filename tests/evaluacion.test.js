import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aplicarDetectores } from '../server/modules/evaluation/evaluation.service.js';
import { evaluarConjunto } from '../server/modules/evaluation/metricas.js';
import CONFIG_POR_DEFECTO from '../server/modules/detection/config.default.js';

// Mediciones con la misma forma que devuelve MongoDB (readings: { v: { value, unit } })
function corrida(semilla, anomalia) {
  let s = semilla;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647 - 0.5;
  };
  const t0 = Date.parse('2026-11-29T16:00:00Z');
  const mediciones = Array.from({ length: 180 }, (_, i) => {
    const en = anomalia && i >= 60 && i < 120;
    return {
      ts: new Date(t0 + i * 1000),
      meta: { pwm: 255 },
      readings: {
        corriente: { value: (en ? 0.47 : 0.55) + r() * 0.02, unit: 'A' },
        vibracion: { value: (en ? 0.44 : 0.35) + r() * 0.05, unit: 'm/s2' },
        temperatura: { value: 25 + r() * 0.1, unit: 'C' },
        caudal: { value: (en ? 0.9 : 3.0) + r() * 0.08, unit: 'L/min' },
      },
    };
  });
  return {
    runId: `R-${semilla}`,
    condicion: anomalia ? 'valvula75' : 'normal',
    segmentos: anomalia ? [{ inicio: new Date(t0 + 60000), fin: new Date(t0 + 119000) }] : [],
    muestras: aplicarDetectores(mediciones, CONFIG_POR_DEFECTO),
  };
}

test('evaluación completa fuera de línea con corridas normales y anómalas', () => {
  const corridas = [corrida(11, true), corrida(12, true), corrida(13, false)];
  const r = evaluarConjunto(corridas, { toleranciaS: 5 });
  ['umbral', 'mad', 'ewma'].forEach((alg) => {
    assert.equal(r.global[alg].segmentos, 2);
    assert.equal(r.global[alg].segmentosDetectados, 2, `${alg} no detectó ambos segmentos`);
    assert.ok(r.global[alg].recall > 0.8, `${alg} recall ${r.global[alg].recall}`);
    assert.ok(r.global[alg].latenciaMediaS < 10, `${alg} latencia ${r.global[alg].latenciaMediaS}`);
  });
  assert.ok(r.porCondicion.normal);
  assert.equal(r.porCorrida.length, 3);
});
