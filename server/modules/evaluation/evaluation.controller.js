import { evaluar } from './evaluation.service.js';
import { calibrar, listarVersiones, obtenerConfigActiva } from '../detection/detection.service.js';

export async function pagina(req, res) {
  res.render('evaluacion', {
    title: 'Evaluación',
    pagina: 'evaluacion',
    versiones: await listarVersiones(),
    activa: obtenerConfigActiva().version,
  });
}

// GET /api/evaluacion?fuente=real&version=1&tolerancia=5
export async function resultados(req, res) {
  res.json(await evaluar(req.query));
}

// GET /api/deteccion/config
export async function config(req, res) {
  res.json({ activa: obtenerConfigActiva(), versiones: await listarVersiones() });
}

// POST /api/deteccion/calibrar  { kSigma?, runIds? }
export async function calibrarUmbrales(req, res) {
  res.status(201).json(await calibrar(req.body ?? {}));
}
