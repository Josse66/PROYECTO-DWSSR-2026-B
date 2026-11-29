// Punto de entrada del front-end: carga los estilos y el código de la página actual
import './styles/main.css';

const paginas = {
  tablero: () => import('./pages/tablero.js'),
  corrida: () => import('./pages/corrida.js'),
  evaluacion: () => import('./pages/evaluacion.js'),
};

const pagina = document.body.dataset.page;
if (paginas[pagina]) {
  paginas[pagina]()
    .then((modulo) => modulo.default())
    .catch((err) => console.error(`No se pudo iniciar la página ${pagina}:`, err));
}
