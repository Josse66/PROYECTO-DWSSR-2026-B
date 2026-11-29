import getHomeViewModel from './home.service.js';

export default function renderHome(req, res) {
  res.render('tablero', getHomeViewModel());
}
