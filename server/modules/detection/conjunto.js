// Conjunto de detectores que se aplica a una corrida (en vivo o fuera de línea).
//
// Reglas comunes a los tres métodos:
// - Con la bomba apagada (pwm = 0) no se decide nada: "bomba apagada".
// - Al encenderse la bomba se reinician las referencias y se ignoran las
//   primeras muestras del arranque (transitorio), según config.arranque.
// Así el mismo código produce exactamente las mismas decisiones en el tablero
// y en la evaluación.
import DetectorUmbral from './umbral.js';
import DetectorMad from './mad.js';
import DetectorEwma from './ewma.js';
import { VARIABLES_DETECCION } from './config.default.js';

export const ALGORITMOS = ['umbral', 'mad', 'ewma'];

export default class ConjuntoDetectores {
  constructor(config) {
    this.config = config;
    this.detectores = [
      new DetectorUmbral(config.umbral),
      new DetectorMad(config.mad),
      new DetectorEwma(config.ewma),
    ];
    this.apagada = false;
    this.arranqueRestante = 0;
  }

  // muestra: { ts, readings: { corriente: 0.5, ... }, pwm }
  procesar(muestra) {
    const lecturas = {};
    VARIABLES_DETECCION.forEach((v) => {
      if (Number.isFinite(muestra.readings[v])) lecturas[v] = muestra.readings[v];
    });

    if (muestra.pwm === 0) {
      this.apagada = true;
      return this.sinDecision('bomba apagada');
    }
    if (this.apagada) {
      // la bomba se acaba de encender: nueva referencia
      this.apagada = false;
      this.detectores.forEach((d) => d.reiniciar());
      this.arranqueRestante = this.config.arranque ?? 0;
    }
    if (this.arranqueRestante > 0) {
      this.arranqueRestante -= 1;
      return this.sinDecision('arranque');
    }

    return this.detectores.map((d) => ({
      algorithm: d.nombre,
      ...d.procesar({ ts: muestra.ts, readings: lecturas }),
    }));
  }

  sinDecision(motivo) {
    return this.detectores.map((d) => {
      d.decidir({ sinDecision: true });
      return { algorithm: d.nombre, decision: 'sin-decision', score: null, variables: [], motivo };
    });
  }
}
