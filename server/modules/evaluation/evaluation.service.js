// Evaluación experimental reproducible.
//
// Toma las corridas de EVALUACIÓN finalizadas, vuelve a correr los tres
// detectores fuera de línea sobre los datos guardados (con una versión de
// configuración fija) y calcula las métricas contra los segmentos etiquetados.
// Mismos datos + misma versión = mismos resultados.
import mongoose from 'mongoose';
import Run from '../telemetry/run.model.js';
import { obtenerMediciones } from '../runs/runs.service.js';
import ConjuntoDetectores from '../detection/conjunto.js';
import { obtenerConfig } from '../detection/detection.service.js';
import { evaluarConjunto } from './metricas.js';

const FUENTES = ['real', 'simulada', 'reproduccion'];

export function aplicarDetectores(mediciones, config) {
  const conjunto = new ConjuntoDetectores(config);
  return mediciones.map((m) => {
    const lecturas = Object.fromEntries(
      Object.entries(m.readings ?? {}).map(([v, l]) => [v, l.value]),
    );
    const decisiones = {};
    conjunto.procesar({ ts: m.ts, readings: lecturas, pwm: m.meta?.pwm ?? null }).forEach((d) => {
      decisiones[d.algorithm] = d.decision;
    });
    return { ts: m.ts, decisiones };
  });
}

export async function evaluar({ fuente = 'real', version, tolerancia } = {}) {
  if (mongoose.connection.readyState !== 1) {
    throw Object.assign(new Error('MongoDB no está conectado'), { status: 503 });
  }
  const config = await obtenerConfig(version);
  const toleranciaS = Number.isFinite(Number(tolerancia)) ? Number(tolerancia) : 5;

  const filtro = { split: 'evaluacion', status: 'finalizada' };
  if (FUENTES.includes(fuente)) filtro.source = fuente;
  const runs = await Run.find(filtro).sort({ startedAt: 1 }).lean();

  const corridas = [];
  // eslint-disable-next-line no-restricted-syntax
  for (const run of runs) {
    // eslint-disable-next-line no-await-in-loop
    const mediciones = await obtenerMediciones(run.runId);
    if (mediciones.length > 0) {
      corridas.push({
        runId: run.runId,
        condicion: run.condition,
        segmentos: run.segments ?? [],
        muestras: aplicarDetectores(mediciones, config),
      });
    }
  }

  const resultado = evaluarConjunto(corridas, { toleranciaS, periodoS: 1 });
  return {
    generado: new Date(),
    parametros: { fuente, toleranciaS, configVersion: config.version },
    config: {
      version: config.version,
      descripcion: config.descripcion,
      umbral: config.umbral,
      mad: config.mad,
      ewma: config.ewma,
      arranque: config.arranque,
    },
    corridas: runs.map((r) => ({
      runId: r.runId,
      condicion: r.condition,
      source: r.source,
      segmentos: r.segments?.length ?? 0,
    })),
    sinSegmentos: runs
      .filter((r) => r.condition !== 'normal' && !(r.segments?.length > 0))
      .map((r) => r.runId),
    ...resultado,
  };
}
