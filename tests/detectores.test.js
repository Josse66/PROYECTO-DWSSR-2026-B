import { test } from 'node:test';
import assert from 'node:assert/strict';
import ConjuntoDetectores from '../server/modules/detection/conjunto.js';
import CONFIG_POR_DEFECTO from '../server/modules/detection/config.default.js';
import { calcularLimites, muestrasEnOperacion } from '../server/modules/detection/calibracion.js';

// Generador determinista de ruido para que las pruebas siempre den lo mismo
function azar(semilla) {
  let s = semilla;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647 - 0.5;
  };
}

// 180 s: normal 0-59, válvula cerrada 60-119 (caudal y corriente bajan), normal 120-179
function serie({ semilla = 1, anomalia = true } = {}) {
  const r = azar(semilla);
  const t0 = Date.parse('2026-11-29T16:00:00Z');
  return Array.from({ length: 180 }, (_, i) => {
    const enAnomalia = anomalia && i >= 60 && i < 120;
    return {
      ts: new Date(t0 + i * 1000),
      pwm: 255,
      readings: {
        corriente: (enAnomalia ? 0.47 : 0.55) + r() * 0.02,
        vibracion: (enAnomalia ? 0.44 : 0.35) + r() * 0.05,
        temperatura: 25 + r() * 0.1,
        caudal: (enAnomalia ? 0.9 : 3.0) + r() * 0.08,
      },
    };
  });
}

function correr(muestras, config = CONFIG_POR_DEFECTO) {
  const conjunto = new ConjuntoDetectores(config);
  return muestras.map((m) => {
    const decisiones = {};
    conjunto.procesar(m).forEach((d) => {
      decisiones[d.algorithm] = d.decision;
    });
    return decisiones;
  });
}

test('los tres detectores encuentran una obstrucción fuerte', () => {
  const salida = correr(serie());
  ['umbral', 'mad', 'ewma'].forEach((alg) => {
    const dentro = salida.slice(70, 115).filter((d) => d[alg] === 'anomalia').length;
    assert.ok(dentro > 35, `${alg} detectó solo ${dentro} de 45 muestras`);
  });
});

test('MAD y EWMA no dan alarmas en una corrida normal', () => {
  const salida = correr(serie({ anomalia: false, semilla: 7 }));
  ['mad', 'ewma'].forEach((alg) => {
    const alarmas = salida.filter((d) => d[alg] === 'anomalia').length;
    assert.ok(alarmas <= 2, `${alg} dio ${alarmas} falsas alarmas`);
  });
});

test('hay calentamiento antes de decidir (sin-decision)', () => {
  const salida = correr(serie());
  assert.equal(salida[0].mad, 'sin-decision');
  assert.equal(salida[0].ewma, 'sin-decision');
});

test('con la bomba apagada no se decide nada y al encender se ignora el arranque', () => {
  const muestras = serie({ anomalia: false });
  muestras.slice(0, 10).forEach((m) => {
    m.pwm = 0; // eslint-disable-line no-param-reassign
  });
  const salida = correr(muestras);
  assert.equal(salida[5].umbral, 'sin-decision');
  assert.equal(salida[12].umbral, 'sin-decision'); // dentro del arranque
  assert.notEqual(salida[20].umbral, 'sin-decision');
});

test('la calibración ajusta los límites a los datos de entrenamiento', () => {
  const operacion = muestrasEnOperacion(serie({ anomalia: false }), 5);
  const { limites, estadisticas } = calcularLimites(operacion, 4);
  assert.ok(limites.caudal.min > 2.5 && limites.caudal.max < 3.5);
  assert.equal(estadisticas.caudal.n, 175);
});
