// Configuración por defecto de los detectores.
//
// Los umbrales fijos de aquí son solo un punto de partida (pensados para el
// simulador). Para los experimentos reales se calibran con las corridas de
// ENTRENAMIENTO desde la página de Evaluación, y la nueva configuración se
// guarda en MongoDB con su número de versión (trazabilidad).
//
// Los parámetros de MAD y EWMA se fijan ANTES de evaluar y no se ajustan con
// las corridas de evaluación.
export const VARIABLES_DETECCION = ['corriente', 'vibracion', 'temperatura', 'caudal'];

// Piso de dispersión por variable: evita dividir entre ~0 cuando una señal
// es casi constante (p. ej. temperatura con poco ruido).
export const PISO_DISPERSION = {
  corriente: 0.005,
  vibracion: 0.01,
  temperatura: 0.05,
  caudal: 0.03,
};

const CONFIG_POR_DEFECTO = {
  version: 0,
  descripcion: 'Configuración por defecto (sin calibrar)',
  umbral: {
    persistencia: 1,
    limites: {
      corriente: { min: 0.3, max: 0.8 },
      vibracion: { min: 0, max: 0.8 },
      temperatura: { min: 5, max: 45 },
      caudal: { min: 2.0, max: 4.0 },
    },
  },
  mad: {
    ventana: 60, // últimas 60 muestras normales (1 min a 1 Hz)
    minimo: 20, // muestras necesarias antes de empezar a detectar
    k: 3.5, // |z robusto| > k  =>  variable anómala
    persistencia: 2, // muestras seguidas para declarar anomalía
  },
  ewma: {
    lambda: 0.2, // peso de la muestra nueva
    L: 3.5, // ancho de los límites de control (en sigmas de la EWMA)
    calentamiento: 30, // muestras para estimar media y sigma de referencia
    persistencia: 1,
  },
  // Muestras que se ignoran justo después de encender la bomba (transitorio)
  arranque: 5,
  calibracion: { kSigma: 4 },
};

export default CONFIG_POR_DEFECTO;
