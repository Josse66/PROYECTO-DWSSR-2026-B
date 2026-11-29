// Detalle de una corrida: gráficas de lo guardado, segmentos y edición
import { api, datosFormulario } from '../lib/api.js';
import { crearGraficaLinea, dibujarTira } from '../lib/graficas.js';
import { VARIABLES, ALGORITMOS, mensaje } from '../lib/formato.js';

const $ = (id) => document.getElementById(id);

function rangosSegmentos(mediciones, segmentos) {
  const ms = mediciones.map((m) => new Date(m.ts).getTime());
  return segmentos
    .map((s) => {
      const ini = new Date(s.inicio).getTime();
      const fin = new Date(s.fin).getTime();
      const a = ms.findIndex((t) => t >= ini);
      let b = -1;
      ms.forEach((t, i) => {
        if (t <= fin) b = i;
      });
      return a >= 0 && b >= a ? [a, b] : null;
    })
    .filter(Boolean);
}

async function pintarGraficas(run) {
  const { mediciones } = await api.get(`/api/corridas/${encodeURIComponent(run.runId)}`);
  const contenedor = $('graficas');
  if (mediciones.length === 0) {
    contenedor.innerHTML =
      '<p class="text-slate-400">Esta corrida no tiene mediciones guardadas.</p>';
    return;
  }
  const t0 = new Date(run.startedAt).getTime();
  const etiquetas = mediciones.map((m) => `${Math.round((new Date(m.ts) - t0) / 1000)} s`);
  const rangos = rangosSegmentos(mediciones, run.segments ?? []);

  contenedor.innerHTML = Object.entries(VARIABLES)
    .map(
      ([
        clave,
        v,
      ]) => `<div><p class="text-sm font-semibold text-slate-600">${v.nombre} (${v.unidad})</p>
      <div class="relative h-44"><canvas id="g-${clave}"></canvas></div></div>`,
    )
    .join('');
  Object.entries(VARIABLES).forEach(([clave, v]) => {
    crearGraficaLinea($(`g-${clave}`), {
      color: v.color,
      etiquetas,
      valores: mediciones.map((m) => m.readings?.[clave]?.value ?? null),
      rangos,
    });
  });

  $('tiras').innerHTML = Object.entries(ALGORITMOS)
    .map(
      ([
        alg,
        info,
      ]) => `<div class="flex items-center gap-2"><span class="w-32 shrink-0 text-xs text-slate-600">${info.nombre}</span>
      <canvas id="t-${alg}" class="h-4 w-full rounded"></canvas></div>`,
    )
    .join('');
  Object.keys(ALGORITMOS).forEach((alg) => {
    dibujarTira(
      $(`t-${alg}`),
      mediciones.map((m) => m.detections?.find((d) => d.algorithm === alg)?.decision),
    );
  });
}

export default function iniciarCorrida() {
  const run = JSON.parse($('datos-corrida').textContent);
  const base = `/api/corridas/${encodeURIComponent(run.runId)}`;
  pintarGraficas(run).catch((err) => {
    $('graficas').innerHTML = `<p class="text-red-700">${err.message}</p>`;
  });

  $('form-editar').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.patch(base, datosFormulario(e.target));
      mensaje($('editar-msg'), 'Cambios guardados');
    } catch (err) {
      mensaje($('editar-msg'), err.message, true);
    }
  });

  $('form-segmento').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.post(`${base}/segmentos`, datosFormulario(e.target));
      window.location.reload();
    } catch (err) {
      mensaje($('segmento-msg'), err.message, true);
    }
  });

  document.querySelectorAll('[data-borrar-segmento]').forEach((boton) => {
    boton.addEventListener('click', async () => {
      await api.delete(`${base}/segmentos/${boton.dataset.borrarSegmento}`);
      window.location.reload();
    });
  });

  $('btn-finalizar')?.addEventListener('click', async () => {
    await api.post(`${base}/finalizar`);
    window.location.reload();
  });

  $('btn-borrar').addEventListener('click', async () => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`¿Borrar ${run.runId} con todas sus mediciones y alertas?`)) return;
    await api.delete(base);
    window.location.href = '/corridas';
  });
}
