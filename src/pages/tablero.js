// Tablero en vivo: estado del dispositivo, control de la bomba, corrida activa,
// gráficas de las 4 variables, decisión de cada detector y alertas.
// Los datos llegan en tiempo real por Server-Sent Events (/api/eventos).
import { api, datosFormulario } from '../lib/api.js';
import { crearGraficaLinea, agregarPunto } from '../lib/graficas.js';
import { VARIABLES, ALGORITMOS, hora, numero, duracion, escapar, mensaje } from '../lib/formato.js';

const $ = (id) => document.getElementById(id);
const estado = {
  dispositivo: null,
  dispositivos: new Map(),
  activas: new Map(), // deviceId -> corrida activa
  graficas: {},
  alertas: [],
  conexion: [],
};

// ---------- Utilidades de interfaz ----------
function chip(elemento, texto, tipo) {
  const el = elemento;
  el.textContent = texto;
  el.className = `chip chip-${tipo}`;
}

function pintarLista(id, elementos, vacio) {
  $(id).innerHTML = elementos.length
    ? elementos.join('')
    : `<li class="text-slate-400">${escapar(vacio)}</li>`;
}

// ---------- Dispositivo ----------
// Botón único: muestra "Encender" o "Apagar" según el PWM que reporta el ESP32
function pintarBotonBomba(encendida) {
  const boton = $('btn-bomba');
  if (boton.dataset.esperando) return; // aún no llega la confirmación del ESP32
  boton.textContent = encendida ? 'Apagar bomba' : 'Encender bomba';
  boton.classList.toggle('btn-peligro', encendida);
  boton.classList.toggle('btn-primario', !encendida);
}

function pintarDispositivo() {
  const d = estado.dispositivos.get(estado.dispositivo);
  if (!d) {
    chip($('disp-online'), 'Sin datos', 'neutro');
    return;
  }
  const silencio = !d.ultimoMensaje || Date.now() - new Date(d.ultimoMensaje) > 10000;
  if (!d.online) chip($('disp-online'), 'Fuera de línea', 'mal');
  else if (silencio) chip($('disp-online'), 'En línea, sin datos', 'aviso');
  else chip($('disp-online'), 'En línea', 'ok');

  const fuente = $('disp-fuente');
  fuente.classList.toggle('hidden', !d.simulado && !d.reproduccion);
  if (d.reproduccion) chip(fuente, 'REPRODUCCIÓN de datos grabados', 'aviso');
  else if (d.simulado) chip(fuente, 'SIMULADO', 'aviso');

  $('disp-pwm').textContent = d.pwm ?? '—';
  pintarBotonBomba(Number(d.pwm) > 0);
  $('disp-recibidos').textContent = d.recibidos ?? 0;
  $('disp-perdidos').textContent = d.perdidos ?? 0;
  $('disp-invalidos').textContent = d.invalidos ?? 0;
  let conexion = '—';
  if (d.via === 'usb') conexion = 'Cable USB';
  else if (Number.isFinite(d.rssi)) conexion = `WiFi ${d.rssi} dBm`;
  $('disp-rssi').textContent = conexion;
  $('disp-ultimo').textContent = d.ultimoMensaje ? hora(d.ultimoMensaje) : '—';
}

function actualizarSelector() {
  const select = $('dispositivo');
  const actual = estado.dispositivo;
  const ids = [...estado.dispositivos.keys()].sort();
  if (ids.length === 0) return;
  select.innerHTML = ids
    .map((id) => {
      const d = estado.dispositivos.get(id);
      return `<option value="${escapar(id)}">${escapar(id)}${d.simulado ? ' (simulado)' : ''}</option>`;
    })
    .join('');
  select.value = actual && ids.includes(actual) ? actual : ids[0];
}

// ---------- Gráficas ----------
function crearGraficas() {
  Object.entries(VARIABLES).forEach(([clave, v]) => {
    $(`nombre-${clave}`).textContent = `${v.nombre} (${v.unidad})`;
    estado.graficas[clave] = crearGraficaLinea($(`grafica-${clave}`), { color: v.color });
  });
}

function limpiarGraficas() {
  Object.values(estado.graficas).forEach((g) => {
    const grafica = g;
    grafica.data.labels = [];
    grafica.data.datasets[0].data = [];
    grafica.update('none');
  });
  Object.keys(VARIABLES).forEach((clave) => {
    $(`valor-${clave}`).textContent = '—';
  });
}

function pintarMedicion(m) {
  Object.entries(VARIABLES).forEach(([clave, v]) => {
    const valor = m.readings?.[clave]?.value;
    $(`valor-${clave}`).textContent = numero(valor, v.decimales);
    agregarPunto(estado.graficas[clave], hora(m.ts), valor);
  });
}

// ---------- Detectores ----------
function pintarDetectores(detecciones = []) {
  Object.entries(ALGORITMOS).forEach(([alg, info]) => {
    const caja = $(`det-${alg}`);
    caja.querySelector('[data-nombre]').textContent = info.nombre;
    const d = detecciones.find((x) => x.algorithm === alg);
    const etiqueta = caja.querySelector('[data-estado]');
    const detalle = caja.querySelector('[data-detalle]');
    if (!d) {
      chip(etiqueta, 'Sin datos', 'neutro');
      detalle.textContent = info.descripcion;
    } else if (d.decision === 'anomalia') {
      chip(etiqueta, 'ANOMALÍA', 'mal');
      detalle.textContent = `Variables: ${d.variables.join(', ')} · score ${numero(d.score, 2)}`;
    } else if (d.decision === 'normal') {
      chip(etiqueta, 'Normal', 'ok');
      detalle.textContent = `score ${numero(d.score, 2)}`;
    } else {
      chip(etiqueta, 'Sin decisión', 'neutro');
      detalle.textContent = d.motivo ?? 'calentamiento (reuniendo datos)';
    }
  });
}

// ---------- Alertas y conexión ----------
function pintarAlertas() {
  pintarLista(
    'lista-alertas',
    estado.alertas.slice(0, 30).map(
      (a) =>
        `<li class="flex gap-2"><span class="num text-slate-400">${hora(a.ts)}</span>
        <span class="chip shrink-0 ${a.tipo === 'fin' ? 'chip-ok' : 'chip-mal'}">${a.tipo === 'fin' ? 'fin' : 'inicio'}</span>
        <span><b>${escapar(ALGORITMOS[a.algorithm]?.nombre ?? a.algorithm)}</b>
        ${a.variables?.length ? `· ${escapar(a.variables.join(', '))}` : ''}</span></li>`,
    ),
    'Sin alertas',
  );
}

function pintarConexion() {
  pintarLista(
    'lista-conexion',
    estado.conexion.slice(0, 30).map((e) => {
      const malo = ['offline', 'perdida', 'invalido', 'broker-desconectado', 'reinicio'].includes(
        e.type,
      );
      return `<li class="flex gap-2"><span class="num text-slate-400">${hora(e.ts)}</span>
        <span class="chip shrink-0 ${malo ? 'chip-mal' : 'chip-ok'}">${escapar(e.type)}</span>
        <span class="text-slate-600">${escapar(e.deviceId)} ${escapar(e.detail ?? '')}</span></li>`;
    }),
    'Sin eventos',
  );
}

// ---------- Corrida activa ----------
function pintarCorrida() {
  const run = estado.activas.get(estado.dispositivo);
  $('form-corrida').classList.toggle('hidden', Boolean(run));
  $('corrida-activa').classList.toggle('hidden', !run);
  if (!run) return;
  $('ca-enlace').textContent = run.runId;
  $('ca-enlace').href = `/corridas/${encodeURIComponent(run.runId)}`;
  $('ca-condicion').textContent = `${run.condition} · ${run.split}`;
  const abierto = run.openSegment?.inicio;
  $('ca-segmento').textContent = abierto
    ? `Anomalía en curso desde el segundo ${Math.round((new Date(abierto) - new Date(run.startedAt)) / 1000)}`
    : `Segmentos marcados: ${run.segments?.length ?? 0}`;
  $('btn-seg-inicio').disabled = Boolean(abierto);
  $('btn-seg-fin').disabled = !abierto;
}

function relojCorrida() {
  const run = estado.activas.get(estado.dispositivo);
  if (run) $('ca-tiempo').textContent = duracion((Date.now() - new Date(run.startedAt)) / 1000);
  pintarDispositivo();
}

// ---------- Cargar datos del dispositivo elegido ----------
async function seleccionar(deviceId) {
  estado.dispositivo = deviceId;
  limpiarGraficas();
  pintarDetectores([]);
  pintarDispositivo();
  pintarCorrida();
  if (!deviceId) return;
  const [mediciones, alertas] = await Promise.all([
    // solo los últimos 5 minutos: no mezclar con datos de sesiones anteriores
    api.get(`/api/mediciones?deviceId=${encodeURIComponent(deviceId)}&limite=120&minutos=5`),
    api.get(`/api/alertas?deviceId=${encodeURIComponent(deviceId)}&limite=30`),
  ]);
  mediciones.forEach(pintarMedicion);
  if (mediciones.length) pintarDetectores(mediciones[mediciones.length - 1].detections);
  estado.alertas = alertas.map((a) => ({ ...a, tipo: a.endedAt ? 'fin' : 'inicio' }));
  pintarAlertas();
}

// ---------- Tiempo real ----------
function conectarEventos() {
  const fuente = new EventSource('/api/eventos');
  const leer = (e) => JSON.parse(e.data);

  fuente.addEventListener('telemetria', (e) => {
    const m = leer(e);
    const d = estado.dispositivos.get(m.deviceId) ?? { deviceId: m.deviceId, recibidos: 0 };
    d.online = true;
    d.ultimoMensaje = m.ts;
    d.pwm = m.meta?.pwm ?? d.pwm;
    d.rssi = m.meta?.rssi ?? d.rssi;
    d.via = m.meta?.via ?? d.via;
    d.simulado = m.meta?.simulado;
    d.reproduccion = m.meta?.reproduccion;
    d.recibidos = (d.recibidos ?? 0) + 1;
    const nuevo = !estado.dispositivos.has(m.deviceId);
    estado.dispositivos.set(m.deviceId, d);
    if (nuevo) {
      actualizarSelector();
      if (!estado.dispositivo) seleccionar(m.deviceId);
    }
    if (m.deviceId === estado.dispositivo) {
      pintarMedicion(m);
      pintarDetectores(m.detections);
    }
  });

  fuente.addEventListener('estado', (e) => {
    const d = leer(e);
    estado.dispositivos.set(d.deviceId, { ...estado.dispositivos.get(d.deviceId), ...d });
    actualizarSelector();
    if (!estado.dispositivo) seleccionar(d.deviceId);
    pintarDispositivo();
  });

  fuente.addEventListener('alerta', (e) => {
    const a = leer(e);
    if (a.deviceId !== estado.dispositivo) return;
    estado.alertas.unshift(a);
    pintarAlertas();
  });

  fuente.addEventListener('corrida', (e) => {
    const { tipo, run, runId } = leer(e);
    if (tipo === 'borrada') {
      [...estado.activas.entries()].forEach(([dev, r]) => {
        if (r.runId === runId) estado.activas.delete(dev);
      });
    } else if (run.status === 'activa') {
      estado.activas.set(run.deviceId, run);
    } else {
      estado.activas.delete(run.deviceId);
    }
    pintarCorrida();
  });

  fuente.addEventListener('conexion', (e) => {
    estado.conexion.unshift(leer(e));
    pintarConexion();
  });

  fuente.addEventListener('invalido', (e) => {
    const i = leer(e);
    estado.conexion.unshift({
      ts: i.ts,
      deviceId: i.deviceId ?? '?',
      type: 'invalido',
      detail: i.errores.join('; '),
    });
    const d = estado.dispositivos.get(i.deviceId);
    if (d) d.invalidos = (d.invalidos ?? 0) + 1;
    pintarConexion();
  });

  fuente.addEventListener('broker', (e) => {
    const b = leer(e);
    chip(
      $('estado-broker'),
      b.conectado ? 'Broker conectado' : 'Broker desconectado',
      b.conectado ? 'ok' : 'mal',
    );
  });

  fuente.onerror = () => chip($('estado-broker'), 'Servidor sin conexión…', 'mal');
  fuente.onopen = () => cargarEstado(); // eslint-disable-line no-use-before-define
}

async function cargarEstado() {
  const datos = await api.get('/api/estado');
  chip(
    $('estado-broker'),
    datos.broker.conectado ? 'Broker conectado' : 'Broker desconectado',
    datos.broker.conectado ? 'ok' : 'mal',
  );
  chip(
    $('estado-mongo'),
    datos.mongo ? 'MongoDB conectado' : 'MongoDB desconectado',
    datos.mongo ? 'ok' : 'mal',
  );
  chip($('estado-config'), `Detección v${datos.configDeteccion.version}`, 'neutro');
  datos.dispositivos.forEach((d) => estado.dispositivos.set(d.deviceId, d));
  estado.activas = new Map(datos.corridasActivas.map((r) => [r.deviceId, r]));
  estado.conexion = [
    ...datos.rechazados.map((r) => ({
      ts: r.ts,
      deviceId: r.deviceId,
      type: 'invalido',
      detail: r.errores.join('; '),
    })),
    ...datos.conexiones,
  ].sort((a, b) => new Date(b.ts) - new Date(a.ts));
  pintarConexion();
  actualizarSelector();
  const elegido = $('dispositivo').value || null;
  if (elegido !== estado.dispositivo) await seleccionar(elegido);
  else {
    pintarDispositivo();
    pintarCorrida();
  }
}

// ---------- Acciones ----------
async function enviarControl(orden) {
  if (!estado.dispositivo) return;
  try {
    await api.post(`/api/dispositivos/${encodeURIComponent(estado.dispositivo)}/control`, orden);
    mensaje($('control-msg'), `Orden enviada: ${JSON.stringify(orden)}`);
  } catch (err) {
    mensaje($('control-msg'), err.message, true);
  }
}

async function accionCorrida(fn) {
  try {
    await fn();
    mensaje($('corrida-msg'), '');
  } catch (err) {
    mensaje($('corrida-msg'), err.message, true);
  }
}

function enlazarAcciones() {
  $('dispositivo').addEventListener('change', (e) => seleccionar(e.target.value));
  $('btn-bomba').addEventListener('click', async () => {
    const boton = $('btn-bomba');
    const d = estado.dispositivos.get(estado.dispositivo);
    const encendida = Number(d?.pwm) > 0;
    boton.disabled = true;
    boton.dataset.esperando = '1';
    boton.textContent = encendida ? 'Apagando…' : 'Encendiendo…';
    await enviarControl(encendida ? { cmd: 'stop' } : { pwm: 255 });
    // se espera a que el ESP32 confirme el cambio en su siguiente mensaje (≈1 s)
    setTimeout(() => {
      delete boton.dataset.esperando;
      boton.disabled = false;
      pintarDispositivo();
    }, 1500);
  });
  $('btn-tare').addEventListener('click', () => enviarControl({ cmd: 'tare' }));
  $('pwm-rango').addEventListener('input', (e) => {
    $('pwm-valor').textContent = e.target.value;
  });
  $('btn-pwm').addEventListener('click', () =>
    enviarControl({ pwm: Number($('pwm-rango').value) }),
  );

  $('form-corrida').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!estado.dispositivo) {
      mensaje($('corrida-msg'), 'Primero debe haber un dispositivo enviando datos', true);
      return;
    }
    const datos = { ...datosFormulario(e.target), deviceId: estado.dispositivo };
    if (!datos.origin) delete datos.origin;
    accionCorrida(async () => {
      const run = await api.post('/api/corridas', datos);
      estado.activas.set(run.deviceId, run);
      pintarCorrida();
    });
  });

  const runActiva = () => estado.activas.get(estado.dispositivo);
  $('btn-seg-inicio').addEventListener('click', () =>
    accionCorrida(async () => {
      const run = await api.post(`/api/corridas/${runActiva().runId}/segmentos`, {
        accion: 'inicio',
      });
      estado.activas.set(run.deviceId, run);
      pintarCorrida();
    }),
  );
  $('btn-seg-fin').addEventListener('click', () =>
    accionCorrida(async () => {
      const run = await api.post(`/api/corridas/${runActiva().runId}/segmentos`, { accion: 'fin' });
      estado.activas.set(run.deviceId, run);
      pintarCorrida();
    }),
  );
  $('btn-finalizar').addEventListener('click', () =>
    accionCorrida(async () => {
      await api.post(`/api/corridas/${runActiva().runId}/finalizar`);
      estado.activas.delete(estado.dispositivo);
      pintarCorrida();
    }),
  );
}

export default function iniciarTablero() {
  crearGraficas();
  pintarDetectores([]);
  enlazarAcciones();
  conectarEventos();
  setInterval(relojCorrida, 1000);
}
