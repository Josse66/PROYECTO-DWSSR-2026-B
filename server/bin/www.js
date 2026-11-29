#!/usr/bin/env node
// Punto de entrada: MongoDB -> configuración de detección -> MQTT -> HTTP
import http from 'node:http';
import mongoose from 'mongoose';
import app from '../app.js';
import logger from '../lib/winston.js';
import connectMongo from '../lib/mongo.js';
import { conectarMqtt, cerrarMqtt } from '../lib/mqtt.js';
import iniciarIngesta from '../modules/telemetry/telemetry.service.js';
import { cargarConfig } from '../modules/detection/detection.service.js';

function normalizePort(val) {
  const port = parseInt(val, 10);
  if (Number.isNaN(port)) return val;
  if (port >= 0) return port;
  return false;
}

const port = normalizePort(process.env.PORT || '3000');
app.set('port', port);
const server = http.createServer(app);

function onError(error) {
  if (error.syscall !== 'listen') throw error;
  const bind = typeof port === 'string' ? `Pipe ${port}` : `Port ${port}`;
  switch (error.code) {
    case 'EACCES':
      logger.error(`${bind} requires elevated privileges`);
      process.exit(1);
      break;
    case 'EADDRINUSE':
      logger.error(`${bind} is already in use`);
      process.exit(1);
      break;
    default:
      throw error;
  }
}

function onListening() {
  const addr = server.address();
  const bind = typeof addr === 'string' ? `pipe ${addr}` : `port ${addr.port}`;
  logger.info(`💻 Listening on: ${bind}`);
}

async function arrancar() {
  await connectMongo();
  await cargarConfig();
  iniciarIngesta();
  conectarMqtt();
  server.listen(port);
  server.on('error', onError);
  server.on('listening', onListening);
}

// Cierre ordenado con Ctrl+C
async function cerrar() {
  logger.info('👋 Cerrando servidor...');
  server.close();
  await cerrarMqtt();
  await mongoose.disconnect();
  process.exit(0);
}
process.on('SIGINT', cerrar);
process.on('SIGTERM', cerrar);

arrancar();
