// Estado en memoria de cada dispositivo (ESP32 real, simulador o reproducción).
// Lleva la cuenta de mensajes recibidos, perdidos (huecos en seq) e inválidos.
const dispositivos = new Map();
const rechazados = []; // últimos mensajes inválidos, para mostrarlos en el tablero
const SILENCIO_MS = 10000; // sin mensajes por más de 10 s => "sin datos"

function obtenerOCrear(deviceId) {
  if (!dispositivos.has(deviceId)) {
    dispositivos.set(deviceId, {
      deviceId,
      online: false,
      ultimoMensaje: null,
      ultimoSeq: null,
      recibidos: 0,
      perdidos: 0,
      invalidos: 0,
      reinicios: 0,
      pwm: null,
      runId: null,
      ip: null,
      fw: null,
      simulado: false,
      reproduccion: false,
      ultimasLecturas: null,
      rssi: null,
      via: null,
    });
  }
  return dispositivos.get(deviceId);
}

// Registra una medición válida. Devuelve { perdidos, reinicio } para la bitácora.
export function registrarTelemetria(medicion) {
  const d = obtenerOCrear(medicion.deviceId);
  let perdidos = 0;
  let reinicio = false;
  if (d.ultimoSeq !== null) {
    if (medicion.seq > d.ultimoSeq + 1) perdidos = medicion.seq - d.ultimoSeq - 1;
    if (medicion.seq <= d.ultimoSeq) {
      reinicio = true;
      d.reinicios += 1;
    }
  }
  d.ultimoSeq = medicion.seq;
  d.perdidos += perdidos;
  d.recibidos += 1;
  d.online = true;
  d.ultimoMensaje = new Date();
  d.runId = medicion.runId;
  d.pwm = medicion.meta.pwm ?? d.pwm;
  d.rssi = medicion.meta.rssi ?? d.rssi;
  d.via = medicion.meta.via;
  d.fw = medicion.meta.fw ?? d.fw;
  d.simulado = medicion.meta.simulado;
  d.reproduccion = medicion.meta.reproduccion;
  d.ultimasLecturas = medicion.readings;
  return { perdidos, reinicio };
}

// Mensaje de motor/<id>/estado. Devuelve true si cambió online/offline.
export function registrarEstado(estado) {
  const d = obtenerOCrear(estado.deviceId);
  const cambio = d.online !== estado.online;
  d.online = estado.online;
  if (estado.online) {
    d.pwm = estado.pwm ?? d.pwm;
    d.ip = estado.ip ?? d.ip;
    d.fw = estado.fw ?? d.fw;
    d.simulado = estado.simulado || d.simulado;
  }
  return cambio;
}

export function registrarInvalido(deviceId, errores) {
  if (typeof deviceId === 'string' && deviceId.length <= 40) {
    obtenerOCrear(deviceId).invalidos += 1;
  }
  rechazados.unshift({ ts: new Date(), deviceId: deviceId ?? '(desconocido)', errores });
  rechazados.length = Math.min(rechazados.length, 20);
}

export function listarDispositivos() {
  const ahora = Date.now();
  return [...dispositivos.values()]
    .map((d) => ({
      ...d,
      silencioso: !d.ultimoMensaje || ahora - d.ultimoMensaje.getTime() > SILENCIO_MS,
    }))
    .sort((a, b) => a.deviceId.localeCompare(b.deviceId));
}

export function obtenerDispositivo(deviceId) {
  return dispositivos.get(deviceId) ?? null;
}

export function ultimosRechazados() {
  return [...rechazados];
}
