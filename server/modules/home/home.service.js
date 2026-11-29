import { listarDispositivos } from '../telemetry/devices.service.js';
import { corridasActivas, opcionesCondicion } from '../runs/runs.service.js';

export default async function getHomeViewModel() {
  return {
    title: 'Tablero en vivo',
    pagina: 'tablero',
    dispositivos: listarDispositivos(),
    activas: await corridasActivas(),
    condiciones: opcionesCondicion(),
  };
}
