// Evaluación: métricas por detector, matrices de confusión, desglose por
// condición y calibración de umbrales.
import { api, datosFormulario } from '../lib/api.js';
import { ALGORITMOS, numero, porcentaje, escapar, mensaje } from '../lib/formato.js';

const $ = (id) => document.getElementById(id);
let ultimo = null;

const segundos = (v) => (Number.isFinite(v) ? `${numero(v, 1)} s` : '—');

function tablaGlobal(global) {
  const filas = [
    ['Precisión', (r) => porcentaje(r.precision)],
    ['Recall (sensibilidad)', (r) => porcentaje(r.recall)],
    ['F1', (r) => numero(r.f1, 3)],
    ['Tasa de falsos positivos', (r) => porcentaje(r.tasaFalsosPositivos)],
    ['Falsas alarmas', (r) => r.falsasAlarmas],
    ['Falsas alarmas por hora normal', (r) => numero(r.falsasAlarmasPorHora, 1)],
    ['Segmentos detectados', (r) => `${r.segmentosDetectados} / ${r.segmentos}`],
    ['Latencia media', (r) => segundos(r.latenciaMediaS)],
    ['Latencia mediana', (r) => segundos(r.latenciaMedianaS)],
    ['Latencia máxima', (r) => segundos(r.latenciaMaxS)],
    ['Muestras calificadas', (r) => r.muestrasCalificadas],
    ['Muestras sin decisión', (r) => r.sinDecision],
  ];
  const algs = Object.keys(ALGORITMOS);
  return `<section class="tarjeta overflow-x-auto"><h2 class="titulo-tarjeta">Resultados globales</h2>
    <table class="tabla"><thead><tr><th>Métrica</th>${algs.map((a) => `<th class="num">${ALGORITMOS[a].nombre}</th>`).join('')}</tr></thead>
    <tbody>${filas
      .map(
        ([nombre, fn]) =>
          `<tr><td>${nombre}</td>${algs.map((a) => `<td class="num">${fn(global[a])}</td>`).join('')}</tr>`,
      )
      .join('')}</tbody></table></section>`;
}

function matrices(global) {
  return `<section class="grid gap-4 md:grid-cols-3">${Object.entries(ALGORITMOS)
    .map(([alg, info]) => {
      const m = global[alg].matriz;
      return `<div class="tarjeta"><h3 class="titulo-tarjeta">Matriz de confusión · ${info.nombre}</h3>
        <table class="tabla text-center"><thead><tr><th></th><th class="text-center">Detectó anomalía</th><th class="text-center">Detectó normal</th></tr></thead>
        <tbody><tr><th>Era anomalía</th><td class="bg-emerald-50 font-semibold">${m.tp}<br><span class="text-xs font-normal">VP</span></td><td class="bg-red-50 font-semibold">${m.fn}<br><span class="text-xs font-normal">FN</span></td></tr>
        <tr><th>Era normal</th><td class="bg-red-50 font-semibold">${m.fp}<br><span class="text-xs font-normal">FP</span></td><td class="bg-emerald-50 font-semibold">${m.tn}<br><span class="text-xs font-normal">VN</span></td></tr></tbody></table></div>`;
    })
    .join('')}</section>`;
}

function porCondicion(datos) {
  const algs = Object.keys(ALGORITMOS);
  const filas = Object.entries(datos)
    .map(
      ([cond, r]) =>
        `<tr><td>${escapar(cond)}</td>${algs
          .map(
            (a) =>
              `<td class="num">${porcentaje(r[a].recall)} · ${segundos(r[a].latenciaMediaS)} · ${r[a].falsasAlarmas} FA</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  return `<section class="tarjeta overflow-x-auto"><h2 class="titulo-tarjeta">Por condición (recall · latencia media · falsas alarmas)</h2>
    <table class="tabla"><thead><tr><th>Condición</th>${algs.map((a) => `<th class="num">${ALGORITMOS[a].nombre}</th>`).join('')}</tr></thead>
    <tbody>${filas}</tbody></table>
    <p class="mt-2 text-xs text-slate-500">Aquí se ve en qué condiciones falla cada método.</p></section>`;
}

function corridasUsadas(datos) {
  const algs = Object.keys(ALGORITMOS);
  return `<section class="tarjeta overflow-x-auto"><h2 class="titulo-tarjeta">Corridas evaluadas (F1 por detector)</h2>
    <table class="tabla"><thead><tr><th>Corrida</th><th>Condición</th><th class="num">Muestras</th>${algs.map((a) => `<th class="num">${ALGORITMOS[a].nombre}</th>`).join('')}</tr></thead>
    <tbody>${datos.porCorrida
      .map(
        (
          c,
        ) => `<tr><td><a class="text-blue-700 hover:underline" href="/corridas/${encodeURIComponent(c.runId)}">${escapar(c.runId)}</a></td>
        <td>${escapar(c.condicion)}</td><td class="num">${c.muestras}</td>${algs.map((a) => `<td class="num">${numero(c[a].f1, 3)}</td>`).join('')}</tr>`,
      )
      .join('')}</tbody></table></section>`;
}

function pintar(datos) {
  const avisos = datos.sinSegmentos.length
    ? `<p class="tarjeta border-amber-300 bg-amber-50 text-sm text-amber-800">Corridas anómalas sin segmentos (cuentan como normales): ${datos.sinSegmentos.map(escapar).join(', ')}</p>`
    : '';
  $('resultados').innerHTML =
    `${avisos}${tablaGlobal(datos.global)}${matrices(datos.global)}${porCondicion(datos.porCondicion)}${corridasUsadas(datos)}`;
}

export default function iniciarEvaluacion() {
  $('form-eval').addEventListener('submit', async (e) => {
    e.preventDefault();
    const params = new URLSearchParams(datosFormulario(e.target));
    mensaje($('eval-msg'), 'Calculando…');
    try {
      ultimo = await api.get(`/api/evaluacion?${params}`);
      if (ultimo.porCorrida.length === 0) {
        mensaje($('eval-msg'), 'No hay corridas de evaluación finalizadas con esa fuente.', true);
        $('resultados').innerHTML = '';
        $('btn-exportar').disabled = true;
        return;
      }
      mensaje(
        $('eval-msg'),
        `${ultimo.porCorrida.length} corridas · configuración v${ultimo.parametros.configVersion} · tolerancia ${ultimo.parametros.toleranciaS} s`,
      );
      pintar(ultimo);
      $('btn-exportar').disabled = false;
    } catch (err) {
      mensaje($('eval-msg'), err.message, true);
    }
  });

  $('btn-exportar').addEventListener('click', () => {
    if (!ultimo) return;
    const blob = new Blob([JSON.stringify(ultimo, null, 2)], { type: 'application/json' });
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(blob);
    enlace.download = `evaluacion-v${ultimo.parametros.configVersion}-${ultimo.parametros.fuente}.json`;
    enlace.click();
    URL.revokeObjectURL(enlace.href);
  });

  $('btn-calibrar').addEventListener('click', async () => {
    mensaje($('calibrar-msg'), 'Calibrando…');
    try {
      const nueva = await api.post('/api/deteccion/calibrar', {
        kSigma: Number($('k-sigma').value),
      });
      const limites = Object.entries(nueva.umbral.limites)
        .map(([v, l]) => `${v}: ${numero(l.min, 3)} a ${numero(l.max, 3)}`)
        .join(' · ');
      mensaje(
        $('calibrar-msg'),
        `Versión ${nueva.version} creada. ${limites}. Recarga para verla en la lista.`,
      );
    } catch (err) {
      mensaje($('calibrar-msg'), err.message, true);
    }
  });
}
