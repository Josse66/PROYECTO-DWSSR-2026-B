import express from 'express';
import * as c from './runs.controller.js';

// Páginas
export const RunsPagesRouter = express.Router();
RunsPagesRouter.get('/', c.paginaLista);
RunsPagesRouter.get('/:runId', c.paginaDetalle);

// API REST
export const RunsApiRouter = express.Router();
RunsApiRouter.get('/', c.listar);
RunsApiRouter.post('/', c.crear);
RunsApiRouter.get('/:runId', c.detalle);
RunsApiRouter.patch('/:runId', c.actualizar);
RunsApiRouter.delete('/:runId', c.borrar);
RunsApiRouter.post('/:runId/finalizar', c.finalizar);
RunsApiRouter.post('/:runId/segmentos', c.segmento);
RunsApiRouter.delete('/:runId/segmentos/:segmentId', c.borrarSegmento);
RunsApiRouter.get('/:runId/csv', c.csv);
