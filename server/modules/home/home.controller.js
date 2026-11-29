import getHomeViewModel from './home.service.js';

export default async function renderHome(req, res) {
  res.render('tablero', await getHomeViewModel());
}
