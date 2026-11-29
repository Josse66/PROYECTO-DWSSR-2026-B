// Corridas experimentales: iniciar, marcar segmentos anómalos, finalizar,
// consultar, exportar a CSV y borrar.
import mongoose from 'mongoose';
import { publicar } from '../../lib/mqtt.js';
import { emitir } from '../../lib/sse.js';
import logger from '../../lib/winston.js';
import Run from '../telemetry/run.model.js';
import Measurement from '../telemetry/measurement.model.js';
import AnomalyEvent from '../telemetry/anomalyEvent.model.js';
import { obtenerDispositivo } from '../telemetry/devices.service.js';
import { obtenerConfigActiva } from '../detection/detection.service.js';
import { VARIABLES } from '../telemetry/telemetry.validation.js';

export const CONDICIONES = ['normal', 'valvula50', 'valvula75', 'entrada', 'pwm_bajo', 'otra'];
export const ETIQUETAS_CONDICION = {
  normal: 'Normal',
  valvula50: 'Válvula al 50%',
  valvula75: 'Válvula al 75%',
  entrada: 'Entrada tapada',
  pwm_bajo: 'PWM bajo',
  otra: 'Otra',
};
export const opcionesCondicion = () =>
  CONDICIONES.map((c) => ({ valor: c, texto: ETIQUETAS_CONDICION[c] }));
const ID_VALIDO = /^[A-Za-z0-9_-]{1,40}$/;

const error = (mensaje, status = 400) => Object.assign(new Error(mensaje), { status });

function exigirMongo() {
  if (mongoose.connection.readyState !== 1) throw error('MongoDB no está conectado', 503);
}

async function buscar(runId) {
  const run = await Run.findOne({ runId });
  if (!run) throw error(`No existe la corrida ${runId}`, 404);
  return run;
}

const dosDigitos = (n) => String(n).padStart(2, '0');

async function nuevoRunId() {
  const f = new Date();
  const base = `R-${dosDigitos(f.getMonth() + 1)}${dosDigitos(f.getDate())}-${dosDigitos(
    f.getHours(),
  )}${dosDigitos(f.getMinutes())}${dosDigitos(f.getSeconds())}`;
  let id = base;
  let n = 2;
  // eslint-disable-next-line no-await-in-loop
  while (await Run.exists({ runId: id })) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

// Avisa al dispositivo cuál es la corrida activa (mensaje retenido)
function avisarDispositivo(deviceId, runId) {
  try {
    publicar(`motor/${deviceId}/corrida`, { runId }, { retain: true });
  } catch (err) {
    logger.warn(`No se pudo avisar la corrida a ${deviceId}: ${err.message}`);
  }
}

export async function corridaActiva(deviceId) {
  if (mongoose.connection.readyState !== 1) return null;
  return Run.findOne({ deviceId, status: 'activa' }).sort({ startedAt: -1 }).lean();
}

export async function corridasActivas() {
  if (mongoose.connection.readyState !== 1) return [];
  return Run.find({ status: 'activa' }).lean();
}

function cerrarSegmentoAbierto(run, fin) {
  if (run.openSegment?.inicio) {
    run.segments.push({
      inicio: run.openSegment.inicio,
      fin,
      condicion: run.openSegment.condicion || run.condition,
    });
    run.openSegment = undefined; // eslint-disable-line no-param-reassign
  }
}

export async function finalizarCorrida(runId) {
  exigirMongo();
  const run = await buscar(runId);
  if (run.status === 'finalizada') return run.toObject();
  run.endedAt = new Date();
  run.status = 'finalizada';
  cerrarSegmentoAbierto(run, run.endedAt);
  await run.save();
  avisarDispositivo(run.deviceId, null);
  emitir('corrida', { tipo: 'finalizada', run: run.toObject() });
  logger.info(`🏁 Corrida ${runId} finalizada`);
  return run.toObject();
}

export async function iniciarCorrida(datos) {
  exigirMongo();
  const { deviceId } = datos;
  if (typeof deviceId !== 'string' || !ID_VALIDO.test(deviceId)) throw error('deviceId inválido');
  const condition = CONDICIONES.includes(datos.condition) ? datos.condition : 'normal';
  const split = datos.split === 'entrenamiento' ? 'entrenamiento' : 'evaluacion';
  let origin = condition === 'normal' ? 'normal' : 'inducida';
  if (['normal', 'inducida', 'observada', 'falla-real'].includes(datos.origin))
    origin = datos.origin;

  // Solo una corrida activa por dispositivo
  const activas = await Run.find({ deviceId, status: 'activa' });
  await Promise.all(activas.map((r) => finalizarCorrida(r.runId)));

  const dispositivo = obtenerDispositivo(deviceId);
  let source = 'real';
  if (dispositivo?.simulado) source = 'simulada';
  if (dispositivo?.reproduccion) source = 'reproduccion';

  const run = await Run.create({
    runId: await nuevoRunId(),
    deviceId,
    condition,
    label: condition === 'normal' ? 'normal' : 'anomalo',
    origin,
    split,
    source,
    notes: typeof datos.notes === 'string' ? datos.notes.slice(0, 500) : '',
    configVersion: obtenerConfigActiva().version,
    startedAt: new Date(),
  });
  avisarDispositivo(deviceId, run.runId);
  emitir('corrida', { tipo: 'iniciada', run: run.toObject() });
  logger.info(`▶️ Corrida ${run.runId} (${condition}, ${split}) en ${deviceId}`);
  return run.toObject();
}

// Marcar en vivo el inicio o el fin de la condición anómala
export async function marcarSegmento(runId, accion, condicion) {
  exigirMongo();
  const run = await buscar(runId);
  if (run.status !== 'activa') throw error('La corrida ya está finalizada');
  const ahora = new Date();
  if (accion === 'inicio') {
    if (run.openSegment?.inicio) throw error('Ya hay un segmento abierto; márcale el fin');
    run.openSegment = { inicio: ahora, condicion: condicion || run.condition };
  } else if (accion === 'fin') {
    if (!run.openSegment?.inicio) throw error('No hay un segmento abierto');
    cerrarSegmentoAbierto(run, ahora);
  } else {
    throw error('accion debe ser "inicio" o "fin"');
  }
  await run.save();
  emitir('corrida', { tipo: 'segmento', run: run.toObject() });
  return run.toObject();
}

// Agregar un segmento con segundos relativos al inicio de la corrida
// (útil con el simulador o si se anotaron los tiempos a mano)
export async function agregarSegmento(runId, { inicioS, finS, condicion }) {
  exigirMongo();
  const run = await buscar(runId);
  const ini = Number(inicioS);
  const fin = Number(finS);
  if (!Number.isFinite(ini) || !Number.isFinite(fin) || ini < 0 || fin <= ini) {
    throw error('inicioS y finS deben ser segundos, con fin mayor que inicio');
  }
  const t0 = run.startedAt.getTime();
  const segmentos = run.segments.map((s) => s.toObject());
  segmentos.push({
    inicio: new Date(t0 + ini * 1000),
    fin: new Date(t0 + fin * 1000),
    condicion: CONDICIONES.includes(condicion) ? condicion : run.condition,
  });
  run.segments = segmentos.sort((a, b) => a.inicio - b.inicio);
  await run.save();
  return run.toObject();
}

export async function eliminarSegmento(runId, segmentId) {
  exigirMongo();
  const run = await buscar(runId);
  run.segments = run.segments.filter((s) => s.id !== segmentId);
  await run.save();
  return run.toObject();
}

export async function actualizarCorrida(runId, datos) {
  exigirMongo();
  const run = await buscar(runId);
  if (CONDICIONES.includes(datos.condition)) {
    run.condition = datos.condition;
    run.label = datos.condition === 'normal' ? 'normal' : 'anomalo';
  }
  if (['entrenamiento', 'evaluacion'].includes(datos.split)) run.split = datos.split;
  if (['normal', 'inducida', 'observada', 'falla-real'].includes(datos.origin)) {
    run.origin = datos.origin;
  }
  if (['real', 'simulada', 'reproduccion'].includes(datos.source)) run.source = datos.source;
  if (typeof datos.notes === 'string') run.notes = datos.notes.slice(0, 500);
  await run.save();
  return run.toObject();
}

export async function listarCorridas(filtro = {}) {
  if (mongoose.connection.readyState !== 1) return [];
  const consulta = {};
  ['split', 'source', 'status', 'deviceId', 'condition'].forEach((k) => {
    if (typeof filtro[k] === 'string' && filtro[k]) consulta[k] = filtro[k];
  });
  const corridas = await Run.find(consulta).sort({ startedAt: -1 }).lean();
  const conteos = await Measurement.aggregate([
    { $match: { runId: { $in: corridas.map((c) => c.runId) } } },
    { $group: { _id: '$runId', n: { $sum: 1 } } },
  ]);
  const porRun = Object.fromEntries(conteos.map((c) => [c._id, c.n])); // eslint-disable-line no-underscore-dangle
  return corridas.map((c) => ({
    ...c,
    mediciones: porRun[c.runId] ?? 0,
    duracionS: Math.round(((c.endedAt ?? new Date()) - c.startedAt) / 1000),
  }));
}

export async function obtenerMediciones(runId) {
  return Measurement.find(
    { runId },
    { _id: 0, ts: 1, seq: 1, readings: 1, faults: 1, meta: 1, detections: 1, tsServidor: 1 },
  )
    .sort({ ts: 1 })
    .lean();
}

export async function detalleCorrida(runId) {
  exigirMongo();
  const run = await Run.findOne({ runId }).lean();
  if (!run) throw error(`No existe la corrida ${runId}`, 404);
  const [mediciones, alertas] = await Promise.all([
    obtenerMediciones(runId),
    AnomalyEvent.find({ runId }).sort({ ts: 1 }).lean(),
  ]);
  // Pérdidas: huecos en seq dentro de la corrida
  let perdidos = 0;
  for (let i = 1; i < mediciones.length; i += 1) {
    const salto = mediciones[i].seq - mediciones[i - 1].seq;
    if (salto > 1) perdidos += salto - 1;
  }
  return { run, mediciones, alertas, perdidos };
}

export async function borrarCorrida(runId) {
  exigirMongo();
  const run = await buscar(runId);
  if (run.status === 'activa') avisarDispositivo(run.deviceId, null);
  await Promise.all([
    Measurement.deleteMany({ runId }),
    AnomalyEvent.deleteMany({ runId }),
    Run.deleteOne({ runId }),
  ]);
  emitir('corrida', { tipo: 'borrada', runId });
}

// CSV con una fila por medición (lo usan la exportación y la reproducción)
export async function csvCorrida(runId) {
  exigirMongo();
  const run = await buscar(runId);
  const mediciones = await obtenerMediciones(runId);
  const variables = Object.keys(VARIABLES);
  const enSegmento = (ts) => run.segments.some((s) => ts >= s.inicio && ts <= s.fin);
  const encabezado = [
    'ts',
    'segundo',
    'seq',
    ...variables.map((v) => `${v}_${VARIABLES[v].unidad}`),
    'pwm',
    'etiqueta',
    'umbral',
    'mad',
    'ewma',
  ];
  const t0 = run.startedAt.getTime();
  const filas = mediciones.map((m) => {
    const decision = (alg) => m.detections?.find((d) => d.algorithm === alg)?.decision ?? '';
    return [
      m.ts.toISOString(),
      ((m.ts.getTime() - t0) / 1000).toFixed(1),
      m.seq,
      ...variables.map((v) => m.readings?.[v]?.value ?? ''),
      m.meta?.pwm ?? '',
      enSegmento(m.ts) ? 'anomala' : 'normal',
      decision('umbral'),
      decision('mad'),
      decision('ewma'),
    ].join(',');
  });
  return [encabezado.join(','), ...filas].join('\n');
}
