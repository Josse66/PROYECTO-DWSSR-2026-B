// Servicio de detección: configuración activa (versionada en MongoDB) y
// detección en vivo por dispositivo.
import mongoose from 'mongoose';
import logger from '../../lib/winston.js';
import CONFIG_POR_DEFECTO from './config.default.js';
import DetectorConfig from './detectorConfig.model.js';
import ConjuntoDetectores from './conjunto.js';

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
