// Aplicación Express: vistas Handlebars (SSR), API REST y archivos estáticos
import createError from 'http-errors';
import express from 'express';
import path, { dirname } from 'node:path';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { fileURLToPath } from 'node:url';

import {
  HomeRouter,
  diagRouter,
  TelemetryRouter,
  RunsPagesRouter,
  RunsApiRouter,
  EvaluationPagesRouter,
  EvaluationApiRouter,
} from '#routes/index.js';
import configureHandlebars from './lib/handlebars.js';
import logger from './lib/winston.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

logger.info('🔨  Creando backend');
const app = express();

configureHandlebars(app);

// El canal de eventos (SSE) se queda abierto: no se registra en el log de peticiones
app.use(
  morgan('dev', {
    stream: { write: (msg) => logger.info(msg.trim()) },
    skip: (req) => req.originalUrl.startsWith('/api/eventos'),
  }),
);
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '..', 'dist')));
}
app.use(express.static(path.join(__dirname, '..', 'public')));

logger.info('🛣️ Registrando rutas');
// Páginas
app.use('/', HomeRouter);
app.use('/corridas', RunsPagesRouter);
app.use('/evaluacion', EvaluationPagesRouter);
// API
app.use('/api', TelemetryRouter);
app.use('/api/corridas', RunsApiRouter);
app.use('/api', EvaluationApiRouter);
if (process.env.NODE_ENV !== 'production') {
  app.use('/', diagRouter);
}

app.use((req, res, next) => {
  next(createError(404));
});

// Manejador de errores: JSON para la API, página para lo demás
app.use((err, req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) logger.error(`${req.method} ${req.originalUrl}: ${err.stack || err.message}`);
  if (req.originalUrl.startsWith('/api/')) {
    res.status(status).json({ error: err.message });
    return;
  }
  res.locals.message = err.message;
  res.locals.error =
    req.app.get('env') === 'development' ? { status, stack: err.stack } : { status };
  res.status(status);
  res.render('error', { title: 'Error' });
});

export default app;
