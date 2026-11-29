// Calibración de los umbrales fijos a partir de corridas de ENTRENAMIENTO.
//
// Para cada variable: límites = media +- k * desviación estándar, usando solo
// muestras con la bomba encendida y fuera del transitorio de arranque.
// Los parámetros de MAD y EWMA NO se tocan: se fijaron antes de evaluar.
import { media, desviacion, redondear } from './estadistica.js';
import { VARIABLES_DETECCION, PISO_DISPERSION } from './config.default.js';

// muestras: [{ readings: { variable: número }, pwm }]
export function calcularLimites(muestras, kSigma = 4) {
  const estadisticas = {};
  const limites = {};

  VARIABLES_DETECCION.forEach((v) => {
    const valores = muestras.map((m) => m.readings[v]).filter((x) => Number.isFinite(x));
    if (valores.length < 10) return;
    const m = media(valores);
    const s = Math.max(desviacion(valores), PISO_DISPERSION[v] ?? 0);
    estadisticas[v] = {
      n: valores.length,
      media: redondear(m, 4),
      desviacion: redondear(s, 4),
      min: redondear(Math.min(...valores), 4),
      max: redondear(Math.max(...valores), 4),
    };
    limites[v] = { min: redondear(m - kSigma * s, 4), max: redondear(m + kSigma * s, 4) };
  });

  return { limites, estadisticas };
}

// Quita las muestras con bomba apagada y las del transitorio de arranque
export function muestrasEnOperacion(muestras, arranque = 5) {
  const resultado = [];
  let apagada = true;
  let ignorar = 0;
  muestras.forEach((m) => {
    if (m.pwm === 0) {
      apagada = true;
      return;
    }
    if (apagada) {
      apagada = false;
      ignorar = arranque;
    }
    if (ignorar > 0) {
      ignorar -= 1;
      return;
    }
    resultado.push(m);
  });
  return resultado;
}
