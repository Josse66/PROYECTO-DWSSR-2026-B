import HomeRouter from '../modules/home/home.routes.js';
import diagRouter from '../modules/diagnostics/diagnostics.routes.js';
import TelemetryRouter from '../modules/telemetry/telemetry.routes.js';
import { RunsPagesRouter, RunsApiRouter } from '../modules/runs/runs.routes.js';
import {
  EvaluationPagesRouter,
  EvaluationApiRouter,
} from '../modules/evaluation/evaluation.routes.js';

export {
  HomeRouter,
  diagRouter,
  TelemetryRouter,
  RunsPagesRouter,
  RunsApiRouter,
  EvaluationPagesRouter,
  EvaluationApiRouter,
};
