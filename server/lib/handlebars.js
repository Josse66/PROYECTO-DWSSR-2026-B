import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { create as createHbsEngine } from 'express-handlebars';

import { registerViteHelper } from './vite.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dosDigitos = (n) => String(n).padStart(2, '0');

// Helpers que usan las vistas
const helpers = {
  eq: (a, b) => a === b,
  // Fecha local corta: 29/11 14:05:32
  fecha(valor) {
    if (!valor) return '—';
    const f = new Date(valor);
    return `${dosDigitos(f.getDate())}/${dosDigitos(f.getMonth() + 1)} ${dosDigitos(
      f.getHours(),
    )}:${dosDigitos(f.getMinutes())}:${dosDigitos(f.getSeconds())}`;
  },
  // Segundos -> "2 min 05 s"
  duracion(segundos) {
    if (!Number.isFinite(segundos)) return '—';
    const m = Math.floor(segundos / 60);
    const s = segundos % 60;
    return m > 0 ? `${m} min ${dosDigitos(s)} s` : `${s} s`;
  },
  // Segundos desde el inicio de la corrida
  segundosDesde(valor, inicio) {
    return Math.round((new Date(valor) - new Date(inicio)) / 1000);
  },
  numero: (valor, decimales) =>
    Number.isFinite(valor) ? valor.toFixed(Number.isInteger(decimales) ? decimales : 2) : '—',
  // Inserta datos JSON de forma segura dentro de <script type="application/json">
  json: (valor) => JSON.stringify(valor ?? null).replace(/</g, '\\u003c'),
  lista: (valor) => (Array.isArray(valor) ? valor.join(', ') : ''),
  // {{#each (array 'a' 'b')}}: el último argumento de un helper es el objeto de opciones
  array: (...args) => args.slice(0, -1),
};

export default function configureHandlebars(app) {
  const exphbs = createHbsEngine({
    extname: '.hbs',
    defaultLayout: 'main',
    helpers,
  });
  registerViteHelper(exphbs.handlebars);
  app.engine('hbs', exphbs.engine);
  app.set('view engine', 'hbs');
  app.set('views', path.join(__dirname, '..', 'views'));
}
