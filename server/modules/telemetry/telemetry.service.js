// Ingesta de mensajes MQTT: validar -> contar pérdidas -> detectar ->
// avisar en tiempo real (SSE) -> guardar en MongoDB.
//
// El aviso en tiempo real se manda ANTES de guardar, así el tablero no se
// detiene si MongoDB tarda o se desconecta (eso queda registrado en el log).
import mongoose from 'mongoose';
import logger from '../../lib/winston.js';
import { alRecibir, alCambiarConexion } from '../../lib/mqtt.js';
import { emitir } from '../../lib/sse.js';
import { validarTelemetria, validarEstado } from './telemetry.validation.js';
import * as dispositivos from './devices.service.js';
import { procesarEnVivo } from '../detection/detection.service.js';
import Measurement from './measurement.model.js';
import AnomalyEvent from './anomalyEvent.model.js';
import DeviceEvent from './deviceEvent.model.js';
import Run from './run.model.js';

const conectado = () => mongoose.connection.readyState === 1;
const alertasAbiertas = new Map(); // `${deviceId}:${algoritmo}` -> _id de AnomalyEvent
const fuenteRevisada = new Set(); // runIds a los que ya se les asignó la fuente
let noGuardados = 0;

function registrarEventoDispositivo(deviceId, type, detail) {
  const evento = { deviceId, type, detail, ts: new Date() };
  emitir('conexion', evento);
  if (conectado()) {
    DeviceEvent.create(evento).catch((err) => logger.error(`Bitácora: ${err.message}`));
  }
}

// La fuente de la corrida (real/simulada/reproducción) se deduce de los datos
function revisarFuente(medicion) {
  if (fuenteRevisada.has(medicion.runId) || !conectado()) return;
  fuenteRevisada.add(medicion.runId);
  let source = 'real';
  if (medicion.meta.simulado) source = 'simulada';
  if (medicion.meta.reproduccion) source = 'reproduccion';
  Run.updateOne({ runId: medicion.runId }, { source }).catch(() => {});
}

async function guardar(medicion, detections, cambios) {
  if (!conectado()) {
    noGuardados += 1;
    if (noGuardados % 30 === 1) logger.warn(`🍃 MongoDB no conectado: ${noGuardados} sin guardar`);
    return;
  }
  const doc = await Measurement.create({
    ...medicion,
    detections: detections.map(({ motivo: _motivo, ...d }) => d),
  });

  await Promise.all(
    cambios.map(async (c) => {
      const clave = `${medicion.deviceId}:${c.algorithm}`;
      if (c.tipo === 'inicio') {
        const alerta = await AnomalyEvent.create({
          deviceId: medicion.deviceId,
          runId: medicion.runId,
          ts: medicion.ts,
          algorithm: c.algorithm,
          params: detections.find((d) => d.algorithm === c.algorithm)?.params,
          score: c.score,
          maxScore: c.score,
          variables: c.variables,
          measurementId: doc.id,
        });
        alertasAbiertas.set(clave, alerta.id);
      } else if (alertasAbiertas.has(clave)) {
        await AnomalyEvent.updateOne(
          { _id: alertasAbiertas.get(clave) },
          { endedAt: medicion.ts, maxScore: c.maxScore },
        );
        alertasAbiertas.delete(clave);
      }
    }),
  );
}

function procesarTelemetria(payload) {
  const resultado = validarTelemetria(payload);
  if (!resultado.ok) {
    dispositivos.registrarInvalido(resultado.deviceId, resultado.errores);
    logger.warn(
      `📨 Mensaje rechazado (${resultado.deviceId ?? '?'}): ${resultado.errores.join('; ')}`,
    );
    emitir('invalido', {
      deviceId: resultado.deviceId,
      errores: resultado.errores,
      ts: new Date(),
    });
    return;
  }

  const medicion = resultado.valor;
  const { perdidos, reinicio } = dispositivos.registrarTelemetria(medicion);
  if (perdidos > 0) {
    registrarEventoDispositivo(
      medicion.deviceId,
      'perdida',
      `${perdidos} mensaje(s) perdido(s) antes de seq ${medicion.seq}`,
    );
  }
  if (reinicio) {
    registrarEventoDispositivo(medicion.deviceId, 'reinicio', `seq volvió a ${medicion.seq}`);
  }
  revisarFuente(medicion);

  const { detections, cambios } = procesarEnVivo(medicion);

  emitir('telemetria', {
    deviceId: medicion.deviceId,
    runId: medicion.runId,
    seq: medicion.seq,
    ts: medicion.ts,
    readings: medicion.readings,
    faults: medicion.faults,
    meta: medicion.meta,
    detections: detections.map(({ algorithm, decision, score, variables, motivo }) => ({
      algorithm,
      decision,
      score,
      variables,
      motivo,
    })),
  });
  cambios.forEach((c) => {
    emitir('alerta', {
      tipo: c.tipo,
      deviceId: medicion.deviceId,
      runId: medicion.runId,
      algorithm: c.algorithm,
      variables: c.variables ?? [],
      score: c.score ?? c.maxScore,
      ts: medicion.ts,
    });
  });

  guardar(medicion, detections, cambios).catch((err) =>
    logger.error(`🍃 No se pudo guardar la medición: ${err.message}`),
  );
}

function procesarEstado(payload) {
  const estado = validarEstado(payload);
  if (!estado) {
    logger.warn('📨 Mensaje de estado inválido');
    return;
  }
  const cambio = dispositivos.registrarEstado(estado);
  if (cambio) {
    registrarEventoDispositivo(
      estado.deviceId,
      estado.online ? 'online' : 'offline',
      estado.ip ?? '',
    );
    logger.info(`🔌 ${estado.deviceId} ${estado.online ? 'en línea' : 'FUERA DE LÍNEA'}`);
  }
  emitir('estado', dispositivos.obtenerDispositivo(estado.deviceId));
}

export default function iniciarIngesta() {
  alRecibir((tema, payload) => {
    const partes = tema.split('/');
    if (partes.length !== 3 || partes[0] !== 'motor') return;
    if (partes[2] === 'telemetria') procesarTelemetria(payload);
    else if (partes[2] === 'estado') procesarEstado(payload);
  });
  alCambiarConexion((ok) => {
    emitir('broker', { conectado: ok, ts: new Date() });
    registrarEventoDispositivo('backend', ok ? 'broker-conectado' : 'broker-desconectado', '');
  });
  logger.info('📨 Ingesta de telemetría lista');
}
