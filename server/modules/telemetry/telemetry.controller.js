import mongoose from 'mongoose';
import { registrarCliente } from '../../lib/sse.js';
import { estadoBroker, publicar } from '../../lib/mqtt.js';
import { listarDispositivos, ultimosRechazados } from './devices.service.js';
import { corridasActivas } from '../runs/runs.service.js';
import { obtenerConfigActiva } from '../detection/detection.service.js';
import Measurement from './measurement.model.js';
import AnomalyEvent from './anomalyEvent.model.js';
import DeviceEvent from './deviceEvent.model.js';

const conectado = () => mongoose.connection.readyState === 1;
const limite = (valor, porDefecto, maximo) =>
  Math.min(Math.max(parseInt(valor, 10) || porDefecto, 1), maximo);

// GET /api/eventos  (Server-Sent Events)
export function eventos(req, res) {
  registrarCliente(req, res);
}

// GET /api/estado  (foto completa para cargar el tablero)
export async function estado(req, res) {
  const config = obtenerConfigActiva();
  res.json({
    broker: estadoBroker(),
    mongo: conectado(),
    dispositivos: listarDispositivos(),
    rechazados: ultimosRechazados(),
    corridasActivas: await corridasActivas(),
    conexiones: conectado()
      ? await DeviceEvent.find({}, { _id: 0, __v: 0 }).sort({ ts: -1 }).limit(15).lean()
      : [],
    configDeteccion: { version: config.version, descripcion: config.descripcion },
  });
}

// POST /api/dispositivos/:deviceId/control  { pwm: 0-255 } | { cmd: 'stop' | 'tare' }
export function control(req, res) {
  const { deviceId } = req.params;
  const orden = {};
  if (req.body.pwm !== undefined) {
    const pwm = Number(req.body.pwm);
    if (!Number.isInteger(pwm) || pwm < 0 || pwm > 255) {
      res.status(400).json({ error: 'pwm debe ser un entero de 0 a 255' });
      return;
    }
    orden.pwm = pwm;
  }
  if (req.body.cmd !== undefined) {
    if (!['stop', 'tare'].includes(req.body.cmd)) {
      res.status(400).json({ error: 'cmd debe ser "stop" o "tare"' });
      return;
    }
    orden.cmd = req.body.cmd;
  }
  if (Object.keys(orden).length === 0) {
    res.status(400).json({ error: 'Falta pwm o cmd' });
    return;
  }
  publicar(`motor/${deviceId}/control`, orden);
  res.json({ ok: true, deviceId, orden });
}

// GET /api/mediciones?deviceId=bomba01&runId=R-...&limite=120&minutos=10
// (últimas N, en orden; con minutos solo las de ese tiempo hacia atrás)
export async function mediciones(req, res) {
  if (!conectado()) {
    res.json([]);
    return;
  }
  const filtro = {};
  if (typeof req.query.deviceId === 'string') filtro.deviceId = req.query.deviceId;
  if (typeof req.query.runId === 'string') filtro.runId = req.query.runId;
  const minutos = Number(req.query.minutos);
  if (Number.isFinite(minutos) && minutos > 0) {
    filtro.ts = { $gte: new Date(Date.now() - minutos * 60000) };
  }
  const docs = await Measurement.find(filtro, { _id: 0, __v: 0, receivedAt: 0 })
    .sort({ ts: -1 })
    .limit(limite(req.query.limite, 120, 2000))
    .lean();
  res.json(docs.reverse());
}

// GET /api/alertas?deviceId=bomba01&limite=20
export async function alertas(req, res) {
  if (!conectado()) {
    res.json([]);
    return;
  }
  const filtro = typeof req.query.deviceId === 'string' ? { deviceId: req.query.deviceId } : {};
  res.json(
    await AnomalyEvent.find(filtro, { __v: 0 })
      .sort({ ts: -1 })
      .limit(limite(req.query.limite, 20, 200))
      .lean(),
  );
}
