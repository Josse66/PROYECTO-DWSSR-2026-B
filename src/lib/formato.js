export const VARIABLES = {
  corriente: { nombre: 'Corriente', unidad: 'A', decimales: 3, color: '#2563eb' },
  vibracion: { nombre: 'Vibración', unidad: 'm/s²', decimales: 3, color: '#9333ea' },
  temperatura: { nombre: 'Temperatura', unidad: '°C', decimales: 2, color: '#ea580c' },
  caudal: { nombre: 'Caudal', unidad: 'L/min', decimales: 2, color: '#0891b2' },
};

export const ALGORITMOS = {
  umbral: { nombre: 'Umbrales fijos', descripcion: 'Referencia (línea base)' },
  mad: { nombre: 'Mediana / MAD', descripcion: 'z robusto en ventana móvil' },
  ewma: { nombre: 'EWMA', descripcion: 'Carta de control exponencial' },
};

const dos = (n) => String(n).padStart(2, '0');

export function hora(valor) {
  const f = new Date(valor);
  return `${dos(f.getHours())}:${dos(f.getMinutes())}:${dos(f.getSeconds())}`;
}

export function numero(valor, decimales = 2) {
  return Number.isFinite(valor) ? valor.toFixed(decimales) : '—';
}

export function porcentaje(valor) {
  return Number.isFinite(valor) ? `${(valor * 100).toFixed(1)} %` : '—';
}

export function duracion(segundos) {
  const s = Math.max(0, Math.round(segundos));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m} min ${dos(s % 60)} s` : `${s} s`;
}

// Escapa texto antes de meterlo en HTML
export function escapar(texto) {
  return String(texto ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

export function mensaje(elemento, texto, error = false) {
  if (!elemento) return;
  elemento.textContent = texto; // eslint-disable-line no-param-reassign
  elemento.classList.toggle('text-red-700', error);
  elemento.classList.toggle('text-slate-500', !error);
}
