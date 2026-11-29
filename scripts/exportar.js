/* eslint-disable no-console */
// Exporta las corridas finalizadas a la carpeta data/ (un CSV por corrida y
// un índice corridas.json con su etiquetado), para conservar los datos y poder
// reproducir los resultados.
//
//   npm run exportar                      (todas)
//   npm run exportar -- --fuente real     (solo reales)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { conectarMongo } from './comun.js';
import Run from '../server/modules/telemetry/run.model.js';
import { csvCorrida } from '../server/modules/runs/runs.service.js';

const { values: args } = parseArgs({
  options: {
    fuente: { type: 'string', default: '' },
    carpeta: { type: 'string', default: 'data' },
  },
});

const mongoose = await conectarMongo();
const filtro = { status: 'finalizada' };
if (args.fuente) filtro.source = args.fuente;
const corridas = await Run.find(filtro).sort({ startedAt: 1 }).lean();

fs.mkdirSync(args.carpeta, { recursive: true });
const indice = [];
// eslint-disable-next-line no-restricted-syntax
for (const run of corridas) {
  // eslint-disable-next-line no-await-in-loop
  const csv = await csvCorrida(run.runId);
  const archivo = `${run.runId}.csv`;
  fs.writeFileSync(path.join(args.carpeta, archivo), csv);
  indice.push({
    runId: run.runId,
    archivo,
    deviceId: run.deviceId,
    condition: run.condition,
    label: run.label,
    origin: run.origin,
    split: run.split,
    source: run.source,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    configVersion: run.configVersion,
    segments: run.segments.map((s) => ({ inicio: s.inicio, fin: s.fin, condicion: s.condicion })),
    notes: run.notes,
  });
  console.info(`✔ ${archivo} (${csv.split('\n').length - 1} filas)`);
}
fs.writeFileSync(path.join(args.carpeta, 'corridas.json'), JSON.stringify(indice, null, 2));
console.info(`Listo: ${indice.length} corridas en ${args.carpeta}/`);
await mongoose.disconnect();
