// Detector de referencia: umbrales fijos por variable.
// Una variable es anómala si sale del intervalo [min, max]. El score es el
// mayor exceso relativo al ancho del intervalo (0 = dentro de los límites).
import DetectorBase from './base.js';

export default class DetectorUmbral extends DetectorBase {
  constructor(params) {
    super('umbral', params, params.persistencia);
    this.limites = params.limites;
  }

  procesar(muestra) {
    const variables = [];
    let score = 0;
    let evaluadas = 0;

    Object.entries(this.limites).forEach(([nombre, { min, max }]) => {
      const x = muestra.readings[nombre];
      if (!Number.isFinite(x)) return;
      evaluadas += 1;
      const ancho = Math.max(max - min, 1e-9);
      const exceso = x < min ? (min - x) / ancho : x > max ? (x - max) / ancho : 0; // eslint-disable-line no-nested-ternary
      if (exceso > 0) variables.push(nombre);
      score = Math.max(score, exceso);
    });

    if (evaluadas === 0) return this.decidir({ sinDecision: true });
    return this.decidir({ anomala: variables.length > 0, score, variables });
  }
}
