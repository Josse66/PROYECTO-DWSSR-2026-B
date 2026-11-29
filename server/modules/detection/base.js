// Base común de los detectores.
//
// Todos los detectores reciben una muestra { ts, readings: { variable: número } }
// y devuelven una decisión:
//   'normal'        la muestra se considera normal
//   'anomalia'      el detector declara anomalía (ya aplicada la persistencia)
//   'sin-decision'  todavía no hay datos suficientes (calentamiento)
//
// La "persistencia" exige N muestras anómalas seguidas antes de declarar la
// anomalía: reduce falsas alarmas por picos aislados a cambio de un poco de
// latencia (N segundos a 1 Hz).
export default class DetectorBase {
  constructor(nombre, params, persistencia = 1) {
    this.nombre = nombre;
    this.params = params;
    this.persistencia = Math.max(1, persistencia);
    this.seguidas = 0;
  }

  // Convierte el resultado "crudo" de una muestra en la decisión final
  decidir(crudo) {
    if (crudo.sinDecision) {
      this.seguidas = 0;
      return { decision: 'sin-decision', score: null, variables: [] };
    }
    this.seguidas = crudo.anomala ? this.seguidas + 1 : 0;
    return {
      decision: this.seguidas >= this.persistencia ? 'anomalia' : 'normal',
      score: crudo.score,
      variables: crudo.variables,
    };
  }

  reiniciar() {
    this.seguidas = 0;
  }
}
