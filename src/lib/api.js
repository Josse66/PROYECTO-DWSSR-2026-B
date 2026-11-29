// Pequeño cliente de la API REST del backend
async function peticion(metodo, url, cuerpo) {
  const opciones = { method: metodo, headers: {} };
  if (cuerpo !== undefined) {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = JSON.stringify(cuerpo);
  }
  const res = await fetch(url, opciones);
  if (res.status === 204) return null;
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(datos.error || `Error ${res.status}`);
  return datos;
}

export const api = {
  get: (url) => peticion('GET', url),
  post: (url, cuerpo = {}) => peticion('POST', url, cuerpo),
  patch: (url, cuerpo = {}) => peticion('PATCH', url, cuerpo),
  delete: (url) => peticion('DELETE', url),
};

// Datos de un formulario como objeto
export const datosFormulario = (form) => Object.fromEntries(new FormData(form).entries());
