import * as corridas from './runs.service.js';

const ETIQUETAS = corridas.ETIQUETAS_CONDICION;

// ---------- Páginas (SSR) ----------
export async function paginaLista(req, res) {
  const lista = await corridas.listarCorridas(req.query);
  res.render('corridas', {
    title: 'Corridas',
    pagina: 'corridas',
    corridas: lista.map((c) => ({ ...c, condicionTexto: ETIQUETAS[c.condition] ?? c.condition })),
    filtro: req.query,
    condiciones: corridas.opcionesCondicion(),
  });
}

export async function paginaDetalle(req, res) {
  const { run, alertas, perdidos, mediciones } = await corridas.detalleCorrida(req.params.runId);
  res.render('corrida', {
    title: `Corrida ${run.runId}`,
    pagina: 'corrida',
    run: { ...run, condicionTexto: ETIQUETAS[run.condition] ?? run.condition },
    totalMediciones: mediciones.length,
    perdidos,
    alertas,
    condiciones: corridas.opcionesCondicion(),
  });
}

// ---------- API ----------
export async function listar(req, res) {
  res.json(await corridas.listarCorridas(req.query));
}

export async function crear(req, res) {
  res.status(201).json(await corridas.iniciarCorrida(req.body));
}

export async function detalle(req, res) {
  res.json(await corridas.detalleCorrida(req.params.runId));
}

export async function actualizar(req, res) {
  res.json(await corridas.actualizarCorrida(req.params.runId, req.body));
}

export async function finalizar(req, res) {
  res.json(await corridas.finalizarCorrida(req.params.runId));
}

export async function borrar(req, res) {
  await corridas.borrarCorrida(req.params.runId);
  res.status(204).end();
}

// POST /api/corridas/:runId/segmentos
//   { accion: 'inicio' | 'fin', condicion? }      marcar en vivo
//   { inicioS: 60, finS: 120, condicion? }         agregar con segundos
export async function segmento(req, res) {
  const { runId } = req.params;
  const { accion, condicion } = req.body;
  const run = accion
    ? await corridas.marcarSegmento(runId, accion, condicion)
    : await corridas.agregarSegmento(runId, req.body);
  res.json(run);
}

export async function borrarSegmento(req, res) {
  res.json(await corridas.eliminarSegmento(req.params.runId, req.params.segmentId));
}

export async function csv(req, res) {
  const texto = await corridas.csvCorrida(req.params.runId);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${req.params.runId}.csv"`);
  res.send(texto);
}
