// Cliente MQTT del backend.
// Se conecta al broker propio (Mosquitto) con usuario y contraseña del .env,
// se reconecta solo si se pierde la conexión y entrega los mensajes de
// telemetría y de estado a quien se suscriba con alRecibir().
import 'dotenv/config';
import mqtt from 'mqtt';
import logger from './winston.js';

const URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const TEMAS = ['motor/+/telemetria', 'motor/+/estado'];

let cliente = null;
const manejadores = [];
const oyentesConexion = [];
const estadoConexion = { conectado: false, desde: null, reconexiones: 0, url: URL };

export function alRecibir(manejador) {
  manejadores.push(manejador);
}

// fn(conectado: boolean) se llama cada vez que cambia la conexión con el broker
export function alCambiarConexion(fn) {
  oyentesConexion.push(fn);
}

const avisarConexion = (conectado) => oyentesConexion.forEach((fn) => fn(conectado));

export function estadoBroker() {
  return { ...estadoConexion };
}

export function conectarMqtt() {
  if (cliente) return cliente;
  cliente = mqtt.connect(URL, {
    clientId: `backend-${process.pid}-${Math.random().toString(16).slice(2, 6)}`,
    username: process.env.MQTT_USER || undefined,
    password: process.env.MQTT_PASS || undefined,
    reconnectPeriod: 3000,
    connectTimeout: 5000,
    keepalive: 30,
  });

  cliente.on('connect', () => {
    estadoConexion.conectado = true;
    estadoConexion.desde = new Date();
    logger.info(`📶 MQTT conectado a ${URL}`);
    avisarConexion(true);
    cliente.subscribe(TEMAS, { qos: 1 }, (err) => {
      if (err) logger.error(`📶 No se pudo suscribir: ${err.message}`);
      else logger.info(`📶 Suscrito a ${TEMAS.join(', ')}`);
    });
  });
  cliente.on('reconnect', () => {
    estadoConexion.reconexiones += 1;
    logger.warn('📶 Reintentando conexión con el broker MQTT...');
  });
  cliente.on('offline', () => {
    estadoConexion.conectado = false;
    avisarConexion(false);
    logger.warn('📶 Broker MQTT fuera de línea');
  });
  cliente.on('error', (err) => logger.error(`📶 Error MQTT: ${err.message}`));

  cliente.on('message', (tema, payload) => {
    manejadores.forEach((manejador) => {
      try {
        manejador(tema, payload);
      } catch (err) {
        logger.error(`📶 Error procesando ${tema}: ${err.message}`);
      }
    });
  });
  return cliente;
}

export function publicar(tema, mensaje, opciones = {}) {
  if (!cliente || !cliente.connected) {
    throw new Error('El backend no está conectado al broker MQTT');
  }
  const texto = typeof mensaje === 'string' ? mensaje : JSON.stringify(mensaje);
  cliente.publish(tema, texto, { qos: 1, ...opciones });
}

export function cerrarMqtt() {
  return new Promise((resolve) => {
    if (!cliente) {
      resolve();
      return;
    }
    cliente.end(false, {}, () => resolve());
    cliente = null;
  });
}
