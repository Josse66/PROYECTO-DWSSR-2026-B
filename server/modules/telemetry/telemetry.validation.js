// Validación de los mensajes de telemetría que llegan por MQTT.
// Es una función pura (no toca base de datos ni red) para poder probarla
// con node:test. Devuelve { ok: true, valor } o { ok: false, errores }.

// Variables que el sistema conoce, con su unidad y un rango físicamente
// posible para el banco de pruebas (no son umbrales de anomalía).
export const VARIABLES = {
  corriente: { unidad: 'A', min: -5, max: 5 }, // ACS712 de 5 A
  vibracion: { unidad: 'm/s2', min: 0, max: 200 },
  temperatura: { unidad: 'C', min: -55, max: 125 },
  caudal: { unidad: 'L/min', min: 0, max: 60 },
};

const ID_VALIDO = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_ADELANTO_MS = 5 * 60 * 1000; // marcas de tiempo hasta 5 min en el futuro

export function validarTelemetria(texto, ahora = new Date()) {
  let datos;
  try {
    datos = typeof texto === 'string' ? JSON.parse(texto) : JSON.parse(texto.toString());
  } catch {
    return { ok: false, errores: ['El mensaje no es JSON válido'] };
  }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
    return { ok: false, errores: ['El mensaje debe ser un objeto JSON'] };
  }

  const errores = [];
  const avisos = [];

  if (typeof datos.deviceId !== 'string' || !ID_VALIDO.test(datos.deviceId)) {
    errores.push('deviceId falta o tiene caracteres no permitidos');
  }
  if (typeof datos.runId !== 'string' || datos.runId.length === 0 || datos.runId.length > 60) {
    errores.push('runId falta o no es texto');
  }
  if (!Number.isInteger(datos.seq) || datos.seq < 0) {
    errores.push('seq debe ser un entero mayor o igual a 0');
  }

  let ts = ahora;
  if (datos.ts === undefined) {
    avisos.push('sin marca de tiempo del dispositivo; se usa la del servidor');
  } else {
    const fecha = new Date(datos.ts);
    if (typeof datos.ts !== 'string' || Number.isNaN(fecha.getTime())) {
      errores.push('ts no es una fecha ISO 8601 válida');
    } else if (fecha.getTime() - ahora.getTime() > MAX_ADELANTO_MS) {
      errores.push('ts está en el futuro');
    } else {
      ts = fecha;
    }
  }

  const lecturas = {};
  const fueraDeRango = [];
  if (!datos.readings || typeof datos.readings !== 'object' || Array.isArray(datos.readings)) {
    errores.push('readings falta o no es un objeto');
  } else {
    Object.entries(datos.readings).forEach(([nombre, lectura]) => {
      const def = VARIABLES[nombre];
      if (!def) {
        avisos.push(`variable desconocida ignorada: ${nombre}`);
        return;
      }
      if (!lectura || typeof lectura.value !== 'number' || !Number.isFinite(lectura.value)) {
        errores.push(`${nombre}.value debe ser un número`);
        return;
      }
      if (lectura.unit !== def.unidad) {
        errores.push(`${nombre}.unit debe ser "${def.unidad}"`);
        return;
      }
      if (lectura.value < def.min || lectura.value > def.max) {
        // Un sensor mal leído no invalida todo el mensaje: se descarta esa
        // variable, se marca como falla y las demás se siguen usando.
        avisos.push(`${nombre} fuera del rango físico (${def.min} a ${def.max} ${def.unidad})`);
        fueraDeRango.push(nombre);
        return;
      }
      lecturas[nombre] = { value: lectura.value, unit: lectura.unit };
    });
    if (Object.keys(lecturas).length === 0 && errores.length === 0) {
      errores.push('readings no trae ninguna variable válida');
    }
  }

  if (errores.length > 0) return { ok: false, errores, deviceId: datos.deviceId };

  const meta = datos.meta && typeof datos.meta === 'object' ? datos.meta : {};
  return {
    ok: true,
    avisos,
    valor: {
      deviceId: datos.deviceId,
      runId: datos.runId,
      seq: datos.seq,
      ts,
      tsServidor: datos.ts === undefined,
      readings: lecturas,
      faults: [
        ...(Array.isArray(datos.faults) ? datos.faults.map(String) : []),
        ...fueraDeRango.map((v) => `${v}-fuera-de-rango`),
      ].slice(0, 10),
      meta: {
        pwm: Number.isFinite(meta.pwm) ? meta.pwm : null,
        n: Number.isFinite(meta.n) ? meta.n : null,
        rssi: Number.isFinite(meta.rssi) ? meta.rssi : null,
        // 'usb' si llega por el puente serial; 'wifi' si el ESP32 publica directo
        via: meta.via === 'usb' ? 'usb' : 'wifi',
        fw: typeof meta.fw === 'string' ? meta.fw.slice(0, 20) : null,
        simulado: meta.simulado === true,
        reproduccion: meta.reproduccion === true,
      },
    },
  };
}

// Mensajes de motor/<id>/estado (online/offline, PWM, corrida activa)
export function validarEstado(texto) {
  try {
    const datos = JSON.parse(texto.toString());
    if (typeof datos.deviceId !== 'string' || !ID_VALIDO.test(datos.deviceId)) return null;
    return {
      deviceId: datos.deviceId,
      online: datos.online === true,
      pwm: Number.isFinite(datos.pwm) ? datos.pwm : null,
      runId: typeof datos.runId === 'string' ? datos.runId : null,
      ip: typeof datos.ip === 'string' ? datos.ip : null,
      fw: typeof datos.fw === 'string' ? datos.fw : null,
      simulado: datos.simulado === true,
    };
  } catch {
    return null;
  }
}
