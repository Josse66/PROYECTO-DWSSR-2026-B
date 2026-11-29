// Funciones estadísticas básicas usadas por los detectores y la evaluación.

export function media(valores) {
  if (valores.length === 0) return NaN;
  return valores.reduce((a, b) => a + b, 0) / valores.length;
}

export function desviacion(valores) {
  if (valores.length < 2) return 0;
  const m = media(valores);
  const suma = valores.reduce((acc, v) => acc + (v - m) ** 2, 0);
  return Math.sqrt(suma / (valores.length - 1));
}

export function mediana(valores) {
  if (valores.length === 0) return NaN;
  const orden = [...valores].sort((a, b) => a - b);
  const mitad = Math.floor(orden.length / 2);
  return orden.length % 2 === 0 ? (orden[mitad - 1] + orden[mitad]) / 2 : orden[mitad];
}

// Desviación absoluta mediana: mediana(|x - mediana(x)|)
export function mad(valores) {
  const med = mediana(valores);
  return mediana(valores.map((v) => Math.abs(v - med)));
}

export function percentil(valores, p) {
  if (valores.length === 0) return NaN;
  const orden = [...valores].sort((a, b) => a - b);
  const pos = (orden.length - 1) * p;
  const base = Math.floor(pos);
  const resto = pos - base;
  return orden[base + 1] !== undefined
    ? orden[base] + resto * (orden[base + 1] - orden[base])
    : orden[base];
}

export const redondear = (x, decimales = 4) =>
  Number.isFinite(x) ? Math.round(x * 10 ** decimales) / 10 ** decimales : x;
