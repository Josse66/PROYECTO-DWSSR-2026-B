// Detector robusto: z-score con mediana y MAD en ventana móvil.
//
// Para cada variable se guarda una ventana de las últimas N muestras
// consideradas normales. Con ellas:
//     z = 0.6745 * (x - mediana) / MAD
// (0.6745 hace que el z robusto sea comparable con el z clásico si los datos
// fueran normales). Si |z| > k en alguna variable, la muestra es anómala.
//
// Las muestras anómalas NO entran a la ventana, para que una anomalía larga
// no "contamine" la referencia y se vuelva normal.
import DetectorBase from './base.js';
import { mediana, mad } from './estadistica.js';
import { PISO_DISPERSION } from './config.default.js';

export default class DetectorMad extends DetectorBase {
  constructor(params) {
    super('mad', params, params.persistencia);
    this.ventanas = {};
  }

  procesar(muestra) {
    const { ventana, minimo, k } = this.params;
    const variables = [];
    let score = 0;
    let evaluadas = 0;

    Object.entries(muestra.readings).forEach(([nombre, x]) => {
      if (!Number.isFinite(x)) return;
      if (!this.ventanas[nombre]) this.ventanas[nombre] = [];
      const datos = this.ventanas[nombre];

      let anomala = false;
      if (datos.length >= minimo) {
        evaluadas += 1;
        const med = mediana(datos);
        const dispersion = Math.max(mad(datos), PISO_DISPERSION[nombre] ?? 1e-6);
        const z = Math.abs((0.6745 * (x - med)) / dispersion);
        score = Math.max(score, z);
        anomala = z > k;
        if (anomala) variables.push(nombre);
      }

      if (!anomala) {
        datos.push(x);
        if (datos.length > ventana) datos.shift();
      }
    });

    if (evaluadas === 0) return this.decidir({ sinDecision: true });
    return this.decidir({ anomala: variables.length > 0, score, variables });
  }

  reiniciar() {
    super.reiniciar();
    this.ventanas = {};
  }
}
