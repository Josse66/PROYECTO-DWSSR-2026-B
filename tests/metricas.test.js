import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  etiquetaMuestra,
  evaluarCorrida,
  resumir,
  evaluarConjunto,
} from '../server/modules/evaluation/metricas.js';

const t0 = Date.parse('2026-11-29T16:00:00Z');
const ts = (s) => new Date(t0 + s * 1000);
const segmento = { inicio: ts(60), fin: ts(119) };

// Detector "perfecto" con 4 s de retraso y una falsa alarma en el segundo 20
function decisiones() {
  return Array.from({ length: 180 }, (_, s) => {
    let decision = 'normal';
    if (s < 10) decision = 'sin-decision';
    if (s >= 64 && s <= 119) decision = 'anomalia';
    if (s === 20) decision = 'anomalia';
    return { ts: ts(s), decision };
  });
}

test('etiqueta anómala, normal y tolerancia', () => {
  assert.equal(etiquetaMuestra(ts(70), [segmento], 5), 'anomala');
  assert.equal(etiquetaMuestra(ts(30), [segmento], 5), 'normal');
  assert.equal(etiquetaMuestra(ts(122), [segmento], 5), 'tolerancia');
});

test('cuenta TP, FP, FN, TN, falsas alarmas y latencia', () => {
  const r = resumir(evaluarCorrida(decisiones(), [segmento], { toleranciaS: 5 }));
  assert.deepEqual(r.matriz, { tp: 56, fp: 1, fn: 4, tn: 104 });
  assert.equal(r.sinDecision, 10);
  assert.equal(r.falsasAlarmas, 1);
  assert.equal(r.alarmas, 2);
  assert.equal(r.segmentosDetectados, 1);
  assert.equal(r.latenciaMediaS, 4);
  assert.equal(r.precision, Number((56 / 57).toFixed(4)));
  assert.equal(r.recall, Number((56 / 60).toFixed(4)));
});

test('un segmento no detectado no tiene latencia', () => {
  const nada = decisiones().map((m) => ({ ...m, decision: 'normal' }));
  const r = resumir(evaluarCorrida(nada, [segmento]));
  assert.equal(r.segmentosDetectados, 0);
  assert.equal(r.latenciaMediaS, null);
  assert.equal(r.recall, 0);
});

test('agrega por algoritmo y por condición', () => {
  const muestras = decisiones().map((m) => ({
    ts: m.ts,
    decisiones: { umbral: m.decision, mad: m.decision, ewma: 'normal' },
  }));
  const salida = evaluarConjunto(
    [
      { runId: 'A', condicion: 'valvula50', segmentos: [segmento], muestras },
      { runId: 'B', condicion: 'normal', segmentos: [], muestras },
    ],
    { toleranciaS: 5 },
  );
  assert.equal(salida.global.mad.segmentos, 1);
  assert.equal(salida.global.ewma.recall, 0);
  assert.ok(salida.porCondicion.valvula50.umbral.recall > 0.9);
  assert.equal(salida.porCorrida.length, 2);
});
