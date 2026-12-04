/* eslint-disable no-console */
// =====================================================================
// Puente serial: conecta el ESP32 por CABLE USB con el broker MQTT.
//
// El ESP32 (con MODO_USB 1 en config.h) escribe por el puerto serie:
//   @T {...}   telemetría        -> se publica en motor/<id>/telemetria
//   @E {...}   estado            -> se publica en motor/<id>/estado (retenido)
//   (las demás líneas son mensajes de diagnóstico y solo se muestran)
// y este puente le manda de regreso:
//   @R {...}   corrida activa    <- de motor/<id>/corrida
//   @C {...}   control (pwm/cmd) <- de motor/<id>/control
//   @H         latido cada 5 s (si deja de llegar 30 s, el ESP32 apaga la bomba)
//
// Para el resto del sistema no cambia nada: los datos llegan por MQTT igual
// que si el ESP32 estuviera en WiFi. Si se desconecta el cable, el puente
// marca el dispositivo como fuera de línea y reintenta abrir el puerto.
//
// Uso (cerrar antes el Monitor Serie del Arduino IDE, usan el mismo puerto):
//   npm run puente                       (busca el ESP32 solo)
//   npm run puente -- --puerto COM3
//   npm run puente -- --listar           (muestra los puertos disponibles)
// =====================================================================
import 'dotenv/config';
import { parseArgs } from 'node:util';
import mqtt from 'mqtt';
import { SerialPort, ReadlineParser } from 'serialport';

const { values: args } = parseArgs({
  options: {
    puerto: { type: 'string', default: process.env.PUENTE_PUERTO || '' },
    baudios: { type: 'string', default: '115200' },
    dispositivo: { type: 'string', default: process.env.PUENTE_DISPOSITIVO || 'bomba01' },
    url: { type: 'string', default: process.env.MQTT_URL || 'mqtt://localhost:1883' },
    usuario: {
      type: 'string',
      default: process.env.MQTT_PUENTE_USER || process.env.MQTT_USER || '',
    },
    clave: { type: 'string', default: process.env.MQTT_PUENTE_PASS || process.env.MQTT_PASS || '' },
    silencioso: { type: 'boolean', default: false },
    listar: { type: 'boolean', default: false },
  },
});

// Fabricantes de los chips USB-serie de los ESP32 más comunes
const CHIPS_ESP32 = {
  '10c4': 'CP210x',
  '1a86': 'CH340/CH9102',
  '0403': 'FTDI',
  '303a': 'Espressif',
};

async function buscarPuerto() {
  const puertos = await SerialPort.list();
  const esp = puertos.find((p) => CHIPS_ESP32[(p.vendorId || '').toLowerCase()]);
  return esp?.path ?? null;
}

if (args.listar) {
  const puertos = await SerialPort.list();
  if (puertos.length === 0)
    console.info('No hay puertos serie. ¿Está conectado el ESP32 y su driver?');
  puertos.forEach((p) => {
    const chip = CHIPS_ESP32[(p.vendorId || '').toLowerCase()];
    console.info(
      `${p.path}  ${p.manufacturer ?? ''} ${chip ? `<- parece un ESP32 (${chip})` : ''}`,
    );
  });
  process.exit(0);
}

const REINTENTO_MS = 1000; // al conectar el cable, el puerto se detecta en ~1 s
let deviceId = args.dispositivo;
const tema = (tipo, id = deviceId) => `motor/${id}/${tipo}`;
const ultimoRecibido = {}; // tema -> último mensaje de corrida/control, para reenviarlo al reconectar
let puerto = null;
let latido = null;
const contador = { telemetria: 0, invalidas: 0 };

// ---------- MQTT ----------
const cliente = mqtt.connect(args.url, {
  clientId: `puente-${deviceId}-${Math.random().toString(16).slice(2, 8)}`,
  username: args.usuario || undefined,
  password: args.clave || undefined,
  reconnectPeriod: 2000,
  keepalive: 10,
  // Si el puente se cae, el dispositivo queda fuera de línea
  will: {
    topic: tema('estado'),
    payload: JSON.stringify({ deviceId, online: false }),
    qos: 1,
    retain: true,
  },
});

function publicarEstadoOffline() {
  if (cliente.connected) {
    cliente.publish(tema('estado'), JSON.stringify({ deviceId, online: false }), {
      qos: 1,
      retain: true,
    });
  }
}

function enviarAlEsp(prefijo, texto = '') {
  if (puerto?.isOpen) puerto.write(`${prefijo}${texto ? ` ${texto}` : ''}\n`);
}

cliente.on('connect', () => {
  console.info(`✅ MQTT conectado a ${args.url}`);
  cliente.subscribe([tema('corrida'), tema('control')], { qos: 1 });
});
cliente.on('offline', () => console.warn('⚠️  Sin conexión con el broker (reintentando)'));
cliente.on('error', (err) => console.error(`❌ MQTT: ${err.message}`));

cliente.on('message', (t, payload) => {
  const texto = payload
    .toString()
    .replace(/[\r\n]/g, ' ')
    .trim();
  if (t.endsWith('/corrida')) {
    ultimoRecibido.corrida = texto;
    enviarAlEsp('@R', texto);
    console.info(`🏁 Corrida -> ESP32: ${texto || '(ninguna)'}`);
  } else if (t.endsWith('/control')) {
    enviarAlEsp('@C', texto);
    console.info(`🎛️  Control -> ESP32: ${texto}`);
  }
});

// ---------- Líneas que llegan del ESP32 ----------
function procesarLinea(lineaCruda) {
  const linea = lineaCruda.trim();
  if (!linea) return;

  if (linea.startsWith('@T ') || linea.startsWith('@E ')) {
    let datos;
    try {
      datos = JSON.parse(linea.slice(3));
    } catch {
      contador.invalidas += 1;
      console.warn(`JSON incompleto o dañado del ESP32 (${contador.invalidas})`);
      return;
    }
    if (typeof datos.deviceId === 'string' && datos.deviceId !== deviceId) {
      deviceId = datos.deviceId; // usa el id que manda el firmware
      cliente.subscribe([tema('corrida'), tema('control')], { qos: 1 });
    }
    if (!cliente.connected) return;

    if (linea.startsWith('@T ')) {
      // El ESP32 no tiene reloj en modo USB: se usa la hora de la laptop
      if (!datos.ts) datos.ts = new Date().toISOString();
      cliente.publish(tema('telemetria'), JSON.stringify(datos));
      contador.telemetria += 1;
      if (!args.silencioso) {
        const r = datos.readings ?? {};
        const v = (k) => r[k]?.value ?? '—';
        console.info(
          `#${datos.seq} ${datos.runId} | I=${v('corriente')} A  vib=${v('vibracion')} m/s2  ` +
            `T=${v('temperatura')} C  Q=${v('caudal')} L/min  pwm=${datos.meta?.pwm}`,
        );
      }
    } else {
      cliente.publish(tema('estado'), JSON.stringify(datos), { qos: 1, retain: true });
      console.info(`🔌 Estado: ${datos.online ? 'en línea' : 'fuera de línea'}`);
    }
    return;
  }

  // Diagnóstico del firmware ([mpu], [acs712], #12 ... USB ok, etc.)
  if (!args.silencioso && !linea.startsWith('#')) console.info(`   ESP32 » ${linea}`);
}

// ---------- Puerto serie con reconexión ----------
async function abrirPuerto() {
  const ruta = args.puerto || (await buscarPuerto());
  if (!ruta) {
    console.warn('🔎 No encuentro el ESP32. Conéctalo por USB (reintento en 1 s)…');
    setTimeout(abrirPuerto, REINTENTO_MS);
    return;
  }

  puerto = new SerialPort({ path: ruta, baudRate: Number(args.baudios), autoOpen: false });
  const lector = puerto.pipe(new ReadlineParser({ delimiter: '\n' }));
  lector.on('data', procesarLinea);

  puerto.open((err) => {
    if (err) {
      console.warn(`⚠️  No se pudo abrir ${ruta}: ${err.message}`);
      console.warn(
        '   ¿Está abierto el Monitor Serie del Arduino IDE? Ciérralo. Reintento en 1 s…',
      );
      setTimeout(abrirPuerto, REINTENTO_MS);
      return;
    }
    // Soltar DTR/RTS para que la placa no se quede en reinicio o en modo de carga
    puerto.set({ dtr: false, rts: false }, () => {});
    console.info(`🔗 ESP32 conectado por ${ruta} a ${args.baudios} baudios`);
    if (ultimoRecibido.corrida !== undefined) {
      setTimeout(() => enviarAlEsp('@R', ultimoRecibido.corrida), 1500);
    }
    clearInterval(latido);
    latido = setInterval(() => enviarAlEsp('@H'), 5000);
  });

  puerto.on('close', () => {
    console.warn('🔌 Se desconectó el cable del ESP32: dispositivo fuera de línea');
    clearInterval(latido);
    publicarEstadoOffline();
    setTimeout(abrirPuerto, REINTENTO_MS);
  });
  puerto.on('error', (err) => console.warn(`⚠️  Puerto serie: ${err.message}`));
}

abrirPuerto();

// Ctrl+C: avisar que el dispositivo queda fuera de línea y cerrar
process.on('SIGINT', () => {
  clearInterval(latido);
  publicarEstadoOffline();
  const salir = () => cliente.end(false, {}, () => process.exit(0));
  if (puerto?.isOpen) {
    puerto.removeAllListeners('close');
    puerto.close(salir);
  } else salir();
});
