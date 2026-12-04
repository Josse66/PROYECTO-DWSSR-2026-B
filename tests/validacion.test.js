import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validarTelemetria,
  validarEstado,
} from '../server/modules/telemetry/telemetry.validation.js';

const ahora = new Date('2026-11-29T16:00:00.000Z');
const valido = {
  deviceId: 'bomba01',
  runId: 'R-1129-01',
  seq: 12,
  ts: '2026-11-29T15:59:59.000Z',
  readings: {
    corriente: { value: 0.55, unit: 'A' },
    vibracion: { value: 0.35, unit: 'm/s2' },
    temperatura: { value: 24.1, unit: 'C' },
    caudal: { value: 3.0, unit: 'L/min' },
  },
  meta: { pwm: 255, simulado: true },
};

test('acepta un mensaje correcto', () => {
  const r = validarTelemetria(JSON.stringify(valido), ahora);
  assert.equal(r.ok, true);
  assert.equal(r.valor.seq, 12);
  assert.equal(r.valor.readings.caudal.value, 3.0);
  assert.equal(r.valor.meta.simulado, true);
  assert.equal(r.valor.meta.via, 'wifi');
});

test('rechaza texto que no es JSON', () => {
  const r = validarTelemetria('esto no es JSON {', ahora);
  assert.equal(r.ok, false);
});

test('rechaza valores que no son número y unidades incorrectas', () => {
  const malo = structuredClone(valido);
  malo.readings.corriente.value = 'mucha';
  malo.readings.caudal.unit = 'L/h';
  const r = validarTelemetria(JSON.stringify(malo), ahora);
  assert.equal(r.ok, false);
  assert.equal(r.errores.length, 2);
});

test('rechaza seq negativo y fecha inválida', () => {
  const r = validarTelemetria(JSON.stringify({ ...valido, seq: -5, ts: 'ayer' }), ahora);
  assert.equal(r.ok, false);
});

test('rechaza valores fuera del rango físico', () => {
  const malo = structuredClone(valido);
  malo.readings.temperatura.value = 300;
  assert.equal(validarTelemetria(JSON.stringify(malo), ahora).ok, false);
});

test('sin ts usa la hora del servidor y lo avisa', () => {
  const sinTs = { ...valido };
  delete sinTs.ts;
  const r = validarTelemetria(JSON.stringify(sinTs), ahora);
  assert.equal(r.ok, true);
  assert.equal(r.valor.tsServidor, true);
  assert.equal(r.valor.ts.getTime(), ahora.getTime());
});

test('acepta lecturas parciales (sensor con falla)', () => {
  const parcial = structuredClone(valido);
  delete parcial.readings.vibracion;
  parcial.faults = ['vibracion'];
  const r = validarTelemetria(JSON.stringify(parcial), ahora);
  assert.equal(r.ok, true);
  assert.deepEqual(r.valor.faults, ['vibracion']);
});

test('valida mensajes de estado', () => {
  assert.equal(validarEstado('{"deviceId":"bomba01","online":false}').online, false);
  assert.equal(validarEstado('basura'), null);
});
