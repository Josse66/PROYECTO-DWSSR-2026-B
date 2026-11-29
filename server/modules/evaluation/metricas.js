// Métricas de evaluación (funciones puras, se prueban con node:test).
//
// Verdad de referencia por muestra: una muestra es ANÓMALA si su marca de
// tiempo cae dentro de un segmento [inicio, fin] etiquetado en la corrida.
// Justo después de cada segmento hay una "tolerancia" (la señal tarda unos
// segundos en volver a la normalidad) que no se califica.
// Las muestras con decisión 'sin-decision' (calentamiento, arranque, bomba
// apagada) tampoco se califican; se reportan aparte.
import { media, mediana, redondear } from '../detection/estadistica.js';
import { ALGORITMOS } from '../detection/conjunto.js';

const ms = (fecha) => new Date(fecha).getTime();

// 'anomala' | 'normal' | 'tolerancia'
export function etiquetaMuestra(ts, segmentos, toleranciaS) {
  const t = ms(ts);
  let etiqueta = 'normal';
  segmentos.forEach((s) => {
    const ini = ms(s.inicio);
    const fin = ms(s.fin);
    if (t >= ini && t <= fin) etiqueta = 'anomala';
    else if (etiqueta === 'normal' && t > fin && t <= fin + toleranciaS * 1000) {
      etiqueta = 'tolerancia';
    }
  });
  return etiqueta;
}

function nuevoAcumulado() {
  return {
    tp: 0,
    fp: 0,
    fn: 0,
    tn: 0,
    sinDecision: 0,
    alarmas: 0,
    falsasAlarmas: 0,
    segmentos: 0,
    detectados: 0,
    latencias: [],
    segundosNormales: 0,
  };
}

// Evalúa UNA corrida para UN algoritmo.
// muestras: [{ ts, decision }] en orden de tiempo
export function evaluarCorrida(muestras, segmentos, { toleranciaS = 5, periodoS = 1 } = {}) {
  const r = nuevoAcumulado();
  let anterior = 'normal';

  muestras.forEach((m) => {
    const etiqueta = etiquetaMuestra(m.ts, segmentos, toleranciaS);
    const alarma = m.decision === 'anomalia';

    // inicio de una alarma (flanco de subida)
    if (alarma && anterior !== 'anomalia') {
      r.alarmas += 1;
      if (etiqueta === 'normal') r.falsasAlarmas += 1;
    }
    anterior = m.decision;

    if (m.decision === 'sin-decision') {
      r.sinDecision += 1;
      return;
    }
    if (etiqueta === 'tolerancia') return;
    if (etiqueta === 'anomala') {
      if (alarma) r.tp += 1;
      else r.fn += 1;
    } else {
      r.segundosNormales += periodoS;
      if (alarma) r.fp += 1;
      else r.tn += 1;
    }
  });

  // Latencia: desde el inicio del segmento hasta la primera alarma dentro
  // del segmento (o de su tolerancia).
  segmentos.forEach((s) => {
    r.segmentos += 1;
    const ini = ms(s.inicio);
    const limite = ms(s.fin) + toleranciaS * 1000;
    const primera = muestras.find(
      (m) => m.decision === 'anomalia' && ms(m.ts) >= ini && ms(m.ts) <= limite,
    );
    if (primera) {
      r.detectados += 1;
      r.latencias.push((ms(primera.ts) - ini) / 1000);
    }
  });
  return r;
}

export function sumar(a, b) {
  const s = nuevoAcumulado();
  Object.keys(s).forEach((k) => {
    s[k] = k === 'latencias' ? [...a.latencias, ...b.latencias] : a[k] + b[k];
  });
  return s;
}

const division = (a, b) => (b > 0 ? a / b : null);

// Convierte los conteos en las métricas que se reportan
export function resumir(acc) {
  const precision = division(acc.tp, acc.tp + acc.fp);
  const recall = division(acc.tp, acc.tp + acc.fn);
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : null;
  const horasNormales = acc.segundosNormales / 3600;
  return {
    matriz: { tp: acc.tp, fp: acc.fp, fn: acc.fn, tn: acc.tn },
    muestrasCalificadas: acc.tp + acc.fp + acc.fn + acc.tn,
    sinDecision: acc.sinDecision,
    precision: redondear(precision, 4),
    recall: redondear(recall, 4),
    f1: redondear(f1, 4),
    tasaFalsosPositivos: redondear(division(acc.fp, acc.fp + acc.tn), 4),
    alarmas: acc.alarmas,
    falsasAlarmas: acc.falsasAlarmas,
    falsasAlarmasPorHora: redondear(division(acc.falsasAlarmas, horasNormales), 2),
    segmentos: acc.segmentos,
    segmentosDetectados: acc.detectados,
    latenciaMediaS: redondear(acc.latencias.length ? media(acc.latencias) : null, 2),
    latenciaMedianaS: redondear(acc.latencias.length ? mediana(acc.latencias) : null, 2),
    latenciaMaxS: redondear(acc.latencias.length ? Math.max(...acc.latencias) : null, 2),
  };
}

// Evalúa varias corridas para todos los algoritmos.
// corridas: [{ runId, condicion, segmentos, muestras: [{ ts, decisiones: { umbral, mad, ewma } }] }]
export function evaluarConjunto(corridas, opciones = {}) {
  const global = {};
  const porCondicion = {};
  const porCorrida = [];

  ALGORITMOS.forEach((alg) => {
    global[alg] = nuevoAcumulado();
  });

  corridas.forEach((c) => {
    const fila = { runId: c.runId, condicion: c.condicion, muestras: c.muestras.length };
    ALGORITMOS.forEach((alg) => {
      const serie = c.muestras.map((m) => ({ ts: m.ts, decision: m.decisiones[alg] }));
      const acc = evaluarCorrida(serie, c.segmentos, opciones);
      global[alg] = sumar(global[alg], acc);
      if (!porCondicion[c.condicion]) porCondicion[c.condicion] = {};
      porCondicion[c.condicion][alg] = porCondicion[c.condicion][alg]
        ? sumar(porCondicion[c.condicion][alg], acc)
        : acc;
      fila[alg] = resumir(acc);
    });
    porCorrida.push(fila);
  });

  const salida = { global: {}, porCondicion: {}, porCorrida };
  ALGORITMOS.forEach((alg) => {
    salida.global[alg] = resumir(global[alg]);
  });
  Object.entries(porCondicion).forEach(([cond, algs]) => {
    salida.porCondicion[cond] = {};
    Object.entries(algs).forEach(([alg, acc]) => {
      salida.porCondicion[cond][alg] = resumir(acc);
    });
  });
  return salida;
}
