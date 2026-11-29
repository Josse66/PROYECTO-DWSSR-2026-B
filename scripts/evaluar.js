/* eslint-disable no-console */
// Evaluación por línea de comandos (mismo cálculo que la página Evaluación).
// Guarda el resultado completo en data/evaluacion-<fuente>-v<versión>.json
//
//   npm run evaluar                                  (fuente real, config activa)
//   npm run evaluar -- --fuente simulada --version 1 --tolerancia 5
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { conectarMongo } from './comun.js';
import { cargarConfig } from '../server/modules/detection/detection.service.js';
import { evaluar } from '../server/modules/evaluation/evaluation.service.js';

const { values: args } = parseArgs({
  options: {
    fuente: { type: 'string', default: 'real' },
    version: { type: 'string' },
    tolerancia: { type: 'string', default: '5' },
  },
});

const mongoose = await conectarMongo();
await cargarConfig();
const r = await evaluar(args);

console.info(`\nCorridas de evaluación: ${r.porCorrida.length} (fuente: ${args.fuente})`);
console.info(`Configuración v${r.config.version}: ${r.config.descripcion}\n`);
const pct = (x) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);
console.table(
  Object.fromEntries(
    Object.entries(r.global).map(([alg, m]) => [
      alg,
      {
        precision: pct(m.precision),
        recall: pct(m.recall),
        F1: m.f1,
        'FP/h': m.falsasAlarmasPorHora,
        detectados: `${m.segmentosDetectados}/${m.segmentos}`,
        'latencia media (s)': m.latenciaMediaS,
        VP: m.matriz.tp,
        FP: m.matriz.fp,
        FN: m.matriz.fn,
        VN: m.matriz.tn,
      },
    ]),
  ),
);

fs.mkdirSync('data', { recursive: true });
const archivo = `data/evaluacion-${args.fuente}-v${r.config.version}.json`;
fs.writeFileSync(archivo, JSON.stringify(r, null, 2));
console.info(`Resultado completo guardado en ${archivo}`);
await mongoose.disconnect();
