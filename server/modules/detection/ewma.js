// Detector EWMA (promedio móvil exponencial), carta de control clásica.
//
// 1) Calentamiento: con las primeras N muestras se estima la media (mu0) y la
//    desviación (sigma0) de referencia de cada variable.
// 2) Después: z_t = lambda * x_t + (1 - lambda) * z_{t-1}
//    Límites:  mu0 +- L * sigma0 * sqrt(lambda / (2 - lambda))
//    Si z_t sale de los límites, la variable es anómala.
// La EWMA suaviza el ruido, así que detecta bien desplazamientos pequeños pero
// sostenidos (p. ej. una obstrucción parcial).
import DetectorBase from './base.js';
import { media, desviacion } from './estadistica.js';
import { PISO_DISPERSION } from './config.default.js';

export default class DetectorEwma extends DetectorBase {
  constructor(params) {
    super('ewma', params, params.persistencia);
    this.estado = {};
  }

  procesar(muestra) {
    const { lambda, L, calentamiento } = this.params;
    const factor = Math.sqrt(lambda / (2 - lambda));
    const variables = [];
    let score = 0;
    let evaluadas = 0;

    Object.entries(muestra.readings).forEach(([nombre, x]) => {
      if (!Number.isFinite(x)) return;
      if (!this.estado[nombre])
        this.estado[nombre] = { calentando: [], mu: null, sigma: null, z: null };
      const e = this.estado[nombre];

      if (e.mu === null) {
        e.calentando.push(x);
        if (e.calentando.length >= calentamiento) {
          e.mu = media(e.calentando);
          e.sigma = Math.max(desviacion(e.calentando), PISO_DISPERSION[nombre] ?? 1e-6);
          e.z = e.mu;
          e.calentando = [];
        }
        return;
      }

      evaluadas += 1;
      e.z = lambda * x + (1 - lambda) * e.z;
      const limite = L * e.sigma * factor;
      const desvio = Math.abs(e.z - e.mu) / (e.sigma * factor);
      score = Math.max(score, desvio);
      if (Math.abs(e.z - e.mu) > limite) variables.push(nombre);
    });

    if (evaluadas === 0) return this.decidir({ sinDecision: true });
    return this.decidir({ anomala: variables.length > 0, score, variables });
  }

  reiniciar() {
    super.reiniciar();
    this.estado = {};
  }
}
