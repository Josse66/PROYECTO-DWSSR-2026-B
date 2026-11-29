/* eslint-disable no-console */
// =====================================================================
// Simulador del ESP32 de la bomba
//
// Publica por MQTT exactamente el mismo formato que el firmware real, para
// que el backend, el tablero y los detectores se puedan desarrollar y probar
// sin el hardware. Los datos llevan meta.simulado = true y por defecto usan
// el dispositivo "sim01": NO son evidencia experimental.
//
// Uso:
//   npm run sim                                   (normal, sin anomalías)
//   npm run sim -- --anomalia valvula50           (anomalía entre los segundos 60 y 120)
//   npm run sim -- --anomalia entrada --inicio 30 --fin 90
//   npm run sim -- --perdida 0.05 --invalidos 0.02
//   npm run sim -- --ayuda
//
// Las anomalías se cuentan desde que llega una corrida nueva por
// motor/<id>/corrida (o desde que arranca el simulador si no hay corrida).
// =====================================================================
import 'dotenv/config';
import { parseArgs } from 'node:util';
import mqtt from 'mqtt';

const ANOMALIAS = {
  ninguna: null,
  // Multiplicadores sobre el comportamiento normal (supuestos razonables
  // para una bomba centrífuga pequeña; los reales se medirán en el banco).
  valvula50: { corriente: 0.93, caudal: 0.6, vibracion: 1.1, calor: 0.8 },
  valvula75: { corriente: 0.85, caudal: 0.3, vibracion: 1.25, calor: 1.5 },
  entrada: { corriente: 0.8, caudal: 0.4, vibracion: 1.6, calor: 2.0, ruido: 2.5 },
  pwm_bajo: { pwm: 0.6 },
};

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: process.env.MQTT_URL || 'mqtt://localhost:1883' },
    usuario: { type: 'string', default: process.env.MQTT_SIM_USER || process.env.MQTT_USER || '' },
    clave: { type: 'string', default: process.env.MQTT_SIM_PASS || process.env.MQTT_PASS || '' },
    dispositivo: { type: 'string', default: 'sim01' },
    hz: { type: 'string', default: '1' },
    pwm: { type: 'string', default: '255' },
    anomalia: { type: 'string', default: 'ninguna' },
    inicio: { type: 'string', default: '60' },
    fin: { type: 'string', default: '120' },
    perdida: { type: 'string', default: '0' },
    invalidos: { type: 'string', default: '0' },
    semilla: { type: 'string', default: '42' },
    duracion: { type: 'string', default: '0' },
    silencioso: { type: 'boolean', default: false },
    ayuda: { type: 'boolean', default: false },
  },
});

if (args.ayuda) {
  console.info(`
Simulador del ESP32 (mismo formato MQTT que el firmware)

  --url <mqtt://host:puerto>   broker (por defecto MQTT_URL o mqtt://localhost:1883)
  --usuario / --clave          credenciales (MQTT_SIM_USER/MQTT_SIM_PASS o MQTT_USER/MQTT_PASS)
  --dispositivo <id>           id del dispositivo (sim01)
  --hz <n>                     mensajes por segundo (1)
  --pwm <0-255>                PWM inicial de la bomba (255)
  --anomalia <tipo>            ${Object.keys(ANOMALIAS).join(' | ')}
  --inicio <s> --fin <s>       segundos de la corrida en que empieza y termina (60, 120)
  --perdida <0-1>              probabilidad de "perder" un mensaje (seq sí avanza)
  --invalidos <0-1>            probabilidad de mandar un mensaje mal formado
  --semilla <n>                semilla del azar para repetir exactamente una simulación
  --duracion <s>               termina después de n segundos (0 = sin fin)
  --silencioso                 no imprime cada mensaje
`);
  process.exit(0);
}

if (!(args.anomalia in ANOMALIAS)) {
  console.error(
    `Anomalía desconocida: ${args.anomalia}. Usa: ${Object.keys(ANOMALIAS).join(', ')}`,
  );
  process.exit(1);
}

const ID = args.dispositivo;
const HZ = Math.max(0.2, Number(args.hz));
const INICIO = Number(args.inicio);
const FIN = Number(args.fin);
const P_PERDIDA = Number(args.perdida);
const P_INVALIDO = Number(args.invalidos);
const DURACION = Number(args.duracion);
const ANOMALIA = ANOMALIAS[args.anomalia];

const T = {
  telemetria: `motor/${ID}/telemetria`,
  estado: `motor/${ID}/estado`,
  corrida: `motor/${ID}/corrida`,
  control: `motor/${ID}/control`,
};

// ---------- Azar reproducible (mulberry32 + Box-Muller) ----------
function crearAzar(semilla) {
  let a = Number(semilla) >>> 0; // eslint-disable-line no-bitwise
  return () => {
    /* eslint-disable no-bitwise */
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    /* eslint-enable no-bitwise */
  };
}
const azar = crearAzar(args.semilla);
const gauss = () => {
  const u = 1 - azar();
  const v = azar();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const redondear = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

// ---------- Estado de la "bomba" ----------
const estado = {
  runId: 'sin-corrida',
  inicioCorrida: Date.now(),
  pwm: Math.min(255, Math.max(0, Number(args.pwm))),
  seq: 0,
  // empieza en régimen (como si la bomba llevara un rato funcionando)
  temperatura: 23.5 + 1.5 * (Math.min(255, Math.max(0, Number(args.pwm))) / 255),
  ultimoTick: Date.now(),
};

// Intensidad de la anomalía (0..1) con rampas de 3 s para que no sea un escalón perfecto
function intensidadAnomalia(segundo) {
  if (!ANOMALIA) return 0;
  const rampa = 3;
  if (segundo < INICIO || segundo > FIN + rampa) return 0;
  if (segundo < INICIO + rampa) return (segundo - INICIO) / rampa;
  if (segundo <= FIN) return 1;
  return 1 - (segundo - FIN) / rampa;
}

const mezclar = (factor, r) => 1 + ((factor ?? 1) - 1) * r;

function generarLecturas(dt) {
  const segundo = (Date.now() - estado.inicioCorrida) / 1000;
  const r = intensidadAnomalia(segundo);
  const pwmEfectivo = estado.pwm * mezclar(ANOMALIA?.pwm, r);
  const p = pwmEfectivo / 255;
  const encendida = p > 0.05;

  // Comportamiento normal a PWM máximo: 0.55 A, 0.35 m/s2, 3.0 L/min
  let corriente = encendida ? 0.55 * p ** 1.2 : 0;
  let caudal = encendida ? 3.0 * Math.max(0, (p - 0.25) / 0.75) : 0;
  let vibracion = encendida ? 0.35 * p : 0.02;

  corriente *= mezclar(ANOMALIA?.corriente, r);
  caudal *= mezclar(ANOMALIA?.caudal, r);
  vibracion *= mezclar(ANOMALIA?.vibracion, r);

  // Ruido de medición (y picos aislados de vibración, como golpes en la mesa)
  const ruido = mezclar(ANOMALIA?.ruido, r);
  corriente += gauss() * 0.008;
  caudal += encendida ? gauss() * 0.04 * ruido : 0;
  vibracion += Math.abs(gauss() * 0.025 * ruido);
  if (azar() < 0.005) vibracion *= 2.5;

  // Temperatura: se acerca lentamente a ambiente + calentamiento del motor
  const objetivo = 23.5 + (encendida ? 1.5 * p : 0) + (ANOMALIA?.calor ?? 0) * r;
  estado.temperatura += (objetivo - estado.temperatura) * Math.min(1, 0.01 * dt);
  const temperatura = estado.temperatura + gauss() * 0.06;

  return {
    corriente: { value: redondear(Math.max(corriente, -0.02), 3), unit: 'A' },
    vibracion: { value: redondear(Math.max(vibracion, 0), 4), unit: 'm/s2' },
    temperatura: { value: redondear(temperatura, 2), unit: 'C' },
    caudal: { value: redondear(Math.max(caudal, 0), 3), unit: 'L/min' },
  };
}

// Mensajes mal formados para probar la validación del backend
function mensajeInvalido() {
  const tipos = [
    () => 'esto no es JSON {',
    () => JSON.stringify({ deviceId: ID, seq: estado.seq, readings: {} }),
    () =>
      JSON.stringify({
        deviceId: ID,
        runId: estado.runId,
        seq: estado.seq,
        ts: new Date().toISOString(),
        readings: { corriente: { value: 'mucha', unit: 'A' } },
      }),
    () => JSON.stringify({ deviceId: ID, runId: estado.runId, seq: -5, ts: 'ayer' }),
  ];
  return tipos[Math.floor(azar() * tipos.length)]();
}

// ---------- Conexión MQTT ----------
const client = mqtt.connect(args.url, {
  clientId: `${ID}-${Math.random().toString(16).slice(2, 8)}`,
  username: args.usuario || undefined,
  password: args.clave || undefined,
  reconnectPeriod: 2000,
  keepalive: 10,
  will: {
    topic: T.estado,
    payload: JSON.stringify({ deviceId: ID, online: false }),
    qos: 1,
    retain: true,
  },
});

function publicarEstado(online = true) {
  const msg = online
    ? {
        deviceId: ID,
        online: true,
        pwm: estado.pwm,
        runId: estado.runId,
        fw: 'simulador',
        simulado: true,
        ts: new Date().toISOString(),
      }
    : { deviceId: ID, online: false };
  client.publish(T.estado, JSON.stringify(msg), { qos: 1, retain: true });
}

client.on('connect', () => {
  console.info(`✅ Conectado a ${args.url} como ${ID}`);
  client.subscribe([T.corrida, T.control], { qos: 1 });
  publicarEstado(true);
});
client.on('reconnect', () => console.warn('🔄 Reintentando conexión con el broker...'));
client.on('offline', () => console.warn('⚠️  Sin conexión con el broker'));
client.on('error', (err) => console.error(`❌ Error MQTT: ${err.message}`));

client.on('message', (topic, payload) => {
  let datos = {};
  if (payload.length > 0) {
    try {
      datos = JSON.parse(payload.toString());
    } catch {
      console.warn(`JSON inválido en ${topic}`);
      return;
    }
  }
  if (topic === T.corrida) {
    estado.runId = typeof datos.runId === 'string' && datos.runId ? datos.runId : 'sin-corrida';
    estado.inicioCorrida = Date.now();
    console.info(`🏁 Corrida: ${estado.runId} (anomalía "${args.anomalia}" en ${INICIO}-${FIN} s)`);
  } else if (topic === T.control) {
    if (Number.isFinite(datos.pwm)) estado.pwm = Math.min(255, Math.max(0, Math.round(datos.pwm)));
    if (datos.cmd === 'stop') estado.pwm = 0;
    console.info(`🎛️  Control recibido: ${JSON.stringify(datos)} -> PWM ${estado.pwm}`);
  }
  publicarEstado(true);
});

// ---------- Ciclo de publicación ----------
const arranque = Date.now();
const temporizador = setInterval(() => {
  const ahora = Date.now();
  const dt = (ahora - estado.ultimoTick) / 1000;
  estado.ultimoTick = ahora;
  estado.seq += 1;

  const msg = {
    deviceId: ID,
    runId: estado.runId,
    seq: estado.seq,
    ts: new Date(ahora).toISOString(),
    readings: generarLecturas(dt),
    meta: { pwm: estado.pwm, n: 500, fw: 'simulador', simulado: true },
  };

  if (!client.connected) return;
  if (azar() < P_PERDIDA) {
    if (!args.silencioso) console.info(`#${estado.seq} (perdido a propósito)`);
    return;
  }
  const texto = azar() < P_INVALIDO ? mensajeInvalido() : JSON.stringify(msg);
  client.publish(T.telemetria, texto, { qos: 0 });

  if (!args.silencioso) {
    const r = msg.readings;
    const seg = Math.round((ahora - estado.inicioCorrida) / 1000);
    console.info(
      `#${msg.seq} ${msg.runId} t=${seg}s | I=${r.corriente.value} A  vib=${r.vibracion.value} m/s2  ` +
        `T=${r.temperatura.value} C  Q=${r.caudal.value} L/min  pwm=${estado.pwm}`,
    );
  }

  if (DURACION > 0 && ahora - arranque >= DURACION * 1000) {
    clearInterval(temporizador);
    publicarEstado(false);
    client.end(false, {}, () => process.exit(0));
  }
}, 1000 / HZ);

// Ctrl+C: avisar que se desconecta de forma ordenada
process.on('SIGINT', () => {
  clearInterval(temporizador);
  publicarEstado(false);
  client.end(false, {}, () => process.exit(0));
});
