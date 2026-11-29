import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Filler,
  Tooltip,
} from 'chart.js';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Filler,
  Tooltip,
);

// Dibuja franjas rojas detrás de la gráfica (segmentos anómalos).
// options.plugins.franjas.rangos = [[indiceInicio, indiceFin], ...]
const pluginFranjas = {
  id: 'franjas',
  beforeDatasetsDraw(chart, _args, opciones) {
    const rangos = opciones?.rangos ?? [];
    if (rangos.length === 0) return;
    const { ctx, chartArea, scales } = chart;
    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.15)';
    rangos.forEach(([a, b]) => {
      const x1 = scales.x.getPixelForValue(a);
      const x2 = scales.x.getPixelForValue(b);
      ctx.fillRect(x1, chartArea.top, Math.max(x2 - x1, 1), chartArea.bottom - chartArea.top);
    });
    ctx.restore();
  },
};
Chart.register(pluginFranjas);

export function crearGraficaLinea(canvas, { color, etiquetas = [], valores = [], rangos = [] }) {
  return new Chart(canvas, {
    type: 'line',
    data: {
      labels: etiquetas,
      datasets: [
        {
          data: valores,
          borderColor: color,
          backgroundColor: `${color}22`,
          borderWidth: 1.5,
          pointRadius: 0,
          fill: true,
          tension: 0.2,
          spanGaps: true,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, franjas: { rangos } },
      scales: {
        x: { ticks: { maxTicksLimit: 6, font: { size: 10 } }, grid: { display: false } },
        y: { ticks: { maxTicksLimit: 5, font: { size: 10 } } },
      },
    },
  });
}

// Agrega un punto al final y conserva solo los últimos "maximo"
export function agregarPunto(grafica, etiqueta, valor, maximo = 120) {
  const { labels } = grafica.data;
  const datos = grafica.data.datasets[0].data;
  labels.push(etiqueta);
  datos.push(Number.isFinite(valor) ? valor : null);
  while (labels.length > maximo) {
    labels.shift();
    datos.shift();
  }
  grafica.update('none');
}

// Tira de colores con la decisión de un detector en cada muestra
export function dibujarTira(canvas, decisiones) {
  const ctx = canvas.getContext('2d');
  const ancho = canvas.clientWidth;
  const alto = canvas.clientHeight;
  const escala = window.devicePixelRatio || 1;
  canvas.width = ancho * escala; // eslint-disable-line no-param-reassign
  canvas.height = alto * escala; // eslint-disable-line no-param-reassign
  ctx.scale(escala, escala);
  const colores = { anomalia: '#ef4444', normal: '#34d399', 'sin-decision': '#cbd5e1' };
  const paso = ancho / Math.max(decisiones.length, 1);
  decisiones.forEach((d, i) => {
    ctx.fillStyle = colores[d] ?? '#f1f5f9';
    ctx.fillRect(i * paso, 0, Math.ceil(paso), alto);
  });
}
