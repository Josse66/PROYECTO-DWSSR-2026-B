// Servicio de detección: configuración activa (versionada en MongoDB),
// detección en vivo por dispositivo y calibración de umbrales.
import mongoose from 'mongoose';
import logger from '../../lib/winston.js';
import CONFIG_POR_DEFECTO from './config.default.js';
import DetectorConfig from './detectorConfig.model.js';
import ConjuntoDetectores from './conjunto.js';
import { calcularLimites, muestrasEnOperacion } from './calibracion.js';
import Run from '../telemetry/run.model.js';
import Measurement from '../telemetry/measurement.model.js';

let configActiva = structuredClone(CONFIG_POR_DEFECTO);
const enVivo = new Map(); // deviceId -> { runId, conjunto, abiertos: { algoritmo: alerta } }

const conectado = () => mongoose.connection.readyState === 1;
// Quita los campos internos de MongoDB de un documento de configuración
const sinMongo = (c) => {
  const resto = { ...c };
  ['_id', '__v', 'createdAt', 'updatedAt'].forEach((k) => delete resto[k]);
  return resto;
};

export function obtenerConfigActiva() {
  return configActiva;
}

// Carga la última versión guardada (o la de por defecto si no hay ninguna)
export async function cargarConfig() {
  if (!conectado()) return configActiva;
  const ultima = await DetectorConfig.findOne().sort({ version: -1 }).lean();
  if (ultima) {
    configActiva = { ...structuredClone(CONFIG_POR_DEFECTO), ...sinMongo(ultima) };
    logger.info(`🧪 Configuración de detección: versión ${configActiva.version}`);
  }
  return configActiva;
}

export async function obtenerConfig(version) {
  if (version === undefined || version === null || Number(version) === configActiva.version) {
    return configActiva;
  }
  if (Number(version) === 0) return structuredClone(CONFIG_POR_DEFECTO);
  const doc = await DetectorConfig.findOne({ version: Number(version) }).lean();
  if (!doc) throw Object.assign(new Error(`No existe la versión ${version}`), { status: 404 });
  return { ...structuredClone(CONFIG_POR_DEFECTO), ...sinMongo(doc) };
}

export async function listarVersiones() {
  const versiones = conectado()
    ? await DetectorConfig.find({}, { version: 1, descripcion: 1, createdAt: 1, origen: 1 })
        .sort({ version: -1 })
        .lean()
    : [];
  return [
    ...versiones.map((v) => ({
      version: v.version,
      descripcion: v.descripcion,
      fecha: v.createdAt,
      corridas: v.origen?.runIds?.length ?? 0,
    })),
    { version: 0, descripcion: CONFIG_POR_DEFECTO.descripcion, fecha: null, corridas: 0 },
  ];
}

// Corre los detectores sobre una medición recién llegada.
// Devuelve las detecciones (para guardar) y los cambios de alerta (inicio/fin).
export function procesarEnVivo(medicion) {
  const { deviceId, runId } = medicion;
  let estado = enVivo.get(deviceId);
  if (!estado || estado.runId !== runId || estado.version !== configActiva.version) {
    estado = {
      runId,
      version: configActiva.version,
      conjunto: new ConjuntoDetectores(configActiva),
      abiertos: {},
    };
    enVivo.set(deviceId, estado);
  }

  const lecturas = {};
  Object.entries(medicion.readings).forEach(([nombre, l]) => {
    lecturas[nombre] = l.value;
  });
  const resultados = estado.conjunto.procesar({
    ts: medicion.ts,
    readings: lecturas,
    pwm: medicion.meta.pwm,
  });

  const cambios = [];
  const detections = resultados.map((r) => {
    const abierta = estado.abiertos[r.algorithm];
    if (r.decision === 'anomalia' && !abierta) {
      estado.abiertos[r.algorithm] = { inicio: medicion.ts, maxScore: r.score ?? 0 };
      cambios.push({ tipo: 'inicio', ...r });
    } else if (r.decision === 'anomalia' && abierta) {
      abierta.maxScore = Math.max(abierta.maxScore, r.score ?? 0);
    } else if (r.decision !== 'anomalia' && abierta) {
      cambios.push({ tipo: 'fin', algorithm: r.algorithm, maxScore: abierta.maxScore });
      delete estado.abiertos[r.algorithm];
    }
    return {
      algorithm: r.algorithm,
      params: { configVersion: configActiva.version },
      decision: r.decision,
      score: r.score,
      variables: r.variables,
      isAnomaly: r.decision === 'anomalia',
      motivo: r.motivo,
    };
  });

  return { detections, cambios };
}

// Calibra los umbrales con las corridas de ENTRENAMIENTO finalizadas y guarda
// una versión nueva de la configuración.
export async function calibrar({ runIds, kSigma } = {}) {
  if (!conectado()) throw Object.assign(new Error('MongoDB no está conectado'), { status: 503 });
  const filtro = { split: 'entrenamiento', status: 'finalizada' };
  if (Array.isArray(runIds) && runIds.length > 0) filtro.runId = { $in: runIds };
  const corridas = await Run.find(filtro).lean();
  if (corridas.length === 0) {
    throw Object.assign(new Error('No hay corridas de entrenamiento finalizadas'), { status: 400 });
  }

  const k = Number(kSigma) || configActiva.calibracion?.kSigma || 4;
  let todas = [];
  // eslint-disable-next-line no-restricted-syntax
  for (const corrida of corridas) {
    // eslint-disable-next-line no-await-in-loop
    const mediciones = await Measurement.find(
      { runId: corrida.runId },
      { readings: 1, meta: 1, ts: 1 },
    )
      .sort({ ts: 1 })
      .lean();
    const muestras = mediciones.map((m) => ({
      pwm: m.meta?.pwm ?? null,
      readings: Object.fromEntries(Object.entries(m.readings).map(([v, l]) => [v, l.value])),
    }));
    todas = todas.concat(muestrasEnOperacion(muestras, configActiva.arranque ?? 5));
  }

  const { limites, estadisticas } = calcularLimites(todas, k);
  if (Object.keys(limites).length === 0) {
    throw Object.assign(new Error('No hay suficientes muestras con la bomba encendida'), {
      status: 400,
    });
  }

  const ultima = await DetectorConfig.findOne().sort({ version: -1 }).lean();
  const version = (ultima?.version ?? 0) + 1;
  const nueva = {
    ...structuredClone(configActiva),
    version,
    descripcion: `Umbrales calibrados (media ± ${k}σ) con ${corridas.length} corridas de entrenamiento`,
    umbral: {
      ...configActiva.umbral,
      limites: { ...configActiva.umbral.limites, ...limites },
    },
    calibracion: { kSigma: k },
    origen: {
      runIds: corridas.map((c) => c.runId),
      muestras: todas.length,
      estadisticas,
    },
  };
  await DetectorConfig.create(nueva);
  configActiva = nueva;
  enVivo.clear();
  logger.info(`🧪 Nueva configuración de detección: versión ${version}`);
  return nueva;
}
