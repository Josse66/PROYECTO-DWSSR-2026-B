// Server-Sent Events: canal de una sola vía servidor -> navegador.
// Cada pestaña abierta del tablero se registra aquí y recibe los
// eventos (telemetria, estado, alerta, corrida, invalido) en tiempo real.
import logger from './winston.js';

const clientes = new Set();
let siguienteId = 1;

// Comentario cada 15 s para que proxies y navegadores no cierren la conexión
const latido = setInterval(() => {
  clientes.forEach((res) => res.write(': latido\n\n'));
}, 15000);
latido.unref();

export function registrarCliente(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  clientes.add(res);
  const id = siguienteId;
  siguienteId += 1;
  logger.debug(`📡 Cliente SSE #${id} conectado (${clientes.size} activos)`);

  req.on('close', () => {
    clientes.delete(res);
    logger.debug(`📡 Cliente SSE #${id} desconectado (${clientes.size} activos)`);
  });
}

export function emitir(evento, datos) {
  const texto = `event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`;
  clientes.forEach((res) => res.write(texto));
}

export function totalClientes() {
  return clientes.size;
}
