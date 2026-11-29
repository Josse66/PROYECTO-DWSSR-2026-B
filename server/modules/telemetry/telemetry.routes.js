import express from 'express';
import { eventos, estado, control, mediciones, alertas } from './telemetry.controller.js';

const TelemetryRouter = express.Router();

TelemetryRouter.get('/eventos', eventos);
TelemetryRouter.get('/estado', estado);
TelemetryRouter.post('/dispositivos/:deviceId/control', control);
TelemetryRouter.get('/mediciones', mediciones);
TelemetryRouter.get('/alertas', alertas);

export default TelemetryRouter;
