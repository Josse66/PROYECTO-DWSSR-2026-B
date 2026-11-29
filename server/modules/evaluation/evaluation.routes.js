import express from 'express';
import { pagina, resultados, config, calibrarUmbrales } from './evaluation.controller.js';

export const EvaluationPagesRouter = express.Router();
EvaluationPagesRouter.get('/', pagina);

export const EvaluationApiRouter = express.Router();
EvaluationApiRouter.get('/evaluacion', resultados);
EvaluationApiRouter.get('/deteccion/config', config);
EvaluationApiRouter.post('/deteccion/calibrar', calibrarUmbrales);
