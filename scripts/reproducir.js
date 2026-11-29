/* eslint-disable no-console */
// PLAN B: reproduce una corrida grabada (CSV exportado) por MQTT, como si fuera
// el ESP32, por si falla el hardware durante la presentación.
// Cada mensaje lleva meta.reproduccion = true y el tablero lo muestra como
// "REPRODUCCIÓN", para que nunca se confunda con datos en vivo.
//
//   npm run reproducir -- --archivo data/R-1129-143205.csv
//   npm run reproducir -- --archivo data/R-1129-143205.csv --dispositivo rep01 --velocidad 2
//
// Igual que el simulador, usa la corrida activa que el backend le indique
// (créala en el tablero antes o después de arrancar este script).
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import mqtt from 'mqtt';
import 'dotenv/config';
import { leerCsv } from './comun.js';

const { values: args } = parseArgs({
  options: {
    archivo: { type: 'string' },
    url: { type: 'string', default: process.env.MQTT_URL || 'mqtt://localhost:1883' },
    usuario: { type: 'string', default: process.env.MQTT_SIM_USER || process.env.MQTT_USER || '' },
    clave: { type: 'string', default: process.env.MQTT_SIM_PASS || process.env.MQTT_PASS || '' },
    dispositivo: { type: 'string', default: 'rep01' },
    velocidad: { type: 'string', default: '1' },
    repetir: { type: 'boolean', default: false },
  },
});

if (!args.archivo || !fs.existsSync(args.archivo)) {
  console.error('Indica un CSV exportado: --archivo data/<corrida>.csv');
  process.exit(1);
}

const filas = leerCsv(fs.readFileSync(args.archivo, 'utf8'));
const ID = args.dispositivo;
const T = {
  telemetria: `motor/${ID}/telemetria`,
  estado: `motor/${ID}/estado`,
  corrida: `motor/${ID}/corrida`,
};
const UNIDADES = { corriente: 'A', vibracion: 'm/s2', temperatura: 'C', caudal: 'L/min' };
let runId = 'sin-corrida';
let seq = 0;
let indice = 0;

const client = mqtt.connect(args.url, {
  clientId: `${ID}-${Math.random().toString(16).slice(2, 8)}`,
  username: args.usuario || undefined,
  password: args.clave || undefined,
  will: {
    topic: T.estado,
    payload: JSON.stringify({ deviceId: ID, online: false }),
    retain: true,
    qos: 1,
  },
});

const estado = (online) =>
  client.publish(
    T.estado,
    JSON.stringify(
      online
        ? { deviceId: ID, online: true, fw: 'reproduccion', runId }
        : { deviceId: ID, online: false },
    ),
    { retain: true, qos: 1 },
  );

client.on('connect', () => {
  console.info(`▶ Reproduciendo ${args.archivo} (${filas.length} muestras) como ${ID}`);
  client.subscribe(T.corrida, { qos: 1 });
  estado(true);
});
client.on('message', (_tema, payload) => {
  try {
    const datos = payload.length ? JSON.parse(payload.toString()) : {};
    runId = typeof datos.runId === 'string' && datos.runId ? datos.runId : 'sin-corrida';
    console.info(`🏁 Corrida: ${runId}`);
    estado(true);
  } catch {
    // mensaje de corrida mal formado: se ignora
  }
});
client.on('error', (err) => console.error(`❌ ${err.message}`));

const temporizador = setInterval(
  () => {
    if (!client.connected) return;
    if (indice >= filas.length) {
      if (!args.repetir) {
        clearInterval(temporizador);
        estado(false);
        console.info('■ Fin de la reproducción');
        client.end(false, {}, () => process.exit(0));
        return;
      }
      indice = 0;
    }
    const fila = filas[indice];
    indice += 1;
    seq += 1;
    const readings = {};
    Object.entries(UNIDADES).forEach(([v, unidad]) => {
      const valor = Number(fila[`${v}_${unidad}`]);
      if (fila[`${v}_${unidad}`] !== '' && Number.isFinite(valor))
        readings[v] = { value: valor, unit: unidad };
    });
    const pwm = Number(fila.pwm);
    client.publish(
      T.telemetria,
      JSON.stringify({
        deviceId: ID,
        runId,
        seq,
        ts: new Date().toISOString(),
        readings,
        meta: { pwm: Number.isFinite(pwm) ? pwm : null, fw: 'reproduccion', reproduccion: true },
      }),
    );
    console.info(`#${seq} (${indice}/${filas.length}) ${runId}`);
  },
  1000 / Math.max(0.1, Number(args.velocidad)),
);

process.on('SIGINT', () => {
  estado(false);
  client.end(false, {}, () => process.exit(0));
});
