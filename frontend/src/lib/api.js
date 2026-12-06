/**
 * Cliente de la API.
 *
 * - El access token (15 min) vive solo en memoria: no queda en el navegador si se cierra la pestaña.
 * - El refresh token se guarda en localStorage para no pedir login en cada pestaña. Rota en cada uso
 *   y el backend detecta reutilización: si alguien lo roba y lo usa, se corta toda la familia de sesiones.
 * - Ante un 401 se renueva una sola vez (los pedidos simultáneos esperan la misma renovación) y se reintenta.
 */
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const CLAVE_REFRESH = 'crm.refresh';

let accessToken = null;
let renovando = null;
let alCerrarSesion = () => {};

export class ErrorApi extends Error {
  constructor(mensaje, status, datos) {
    super(mensaje);
    this.status = status;
    this.datos = datos || {};
  }
}

const leerRefresh = () => {
  try { return localStorage.getItem(CLAVE_REFRESH); } catch { return null; }
};
const guardarRefresh = (t) => {
  try { if (t) localStorage.setItem(CLAVE_REFRESH, t); else localStorage.removeItem(CLAVE_REFRESH); } catch { /* modo privado */ }
};

export function guardarSesion({ accessToken: a, refreshToken: r }) {
  accessToken = a;
  guardarRefresh(r);
}

export function borrarSesion() {
  accessToken = null;
  guardarRefresh(null);
}

export const haySesionGuardada = () => Boolean(leerRefresh());
export const enCierreDeSesion = (fn) => { alCerrarSesion = fn; };

async function leer(res) {
  if (res.status === 204) return null;
  const tipo = res.headers.get('content-type') || '';
  return tipo.includes('application/json') ? res.json() : null;
}

/** Renueva la sesión con el refresh token. Devuelve el usuario o null si ya no hay sesión válida. */
export function renovar() {
  if (!renovando) {
    renovando = (async () => {
      const refreshToken = leerRefresh();
      if (!refreshToken) return null;
      const res = await fetch(`${BASE}/api/auth/renovar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }),
      });
      const datos = await leer(res);
      if (!res.ok) { borrarSesion(); return null; }
      guardarSesion(datos);
      return datos.usuario;
    })().finally(() => { renovando = null; });
  }
  return renovando;
}

/**
 * api('/api/clientes', { method: 'POST', body: {...} })
 * body puede ser un objeto (se manda como JSON) o un FormData (fotos).
 */
export async function api(ruta, { method = 'GET', body, query, reintento = true } = {}) {
  const url = new URL(`${BASE}${ruta}`, window.location.origin);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  const headers = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let cuerpo;
  if (body instanceof FormData) cuerpo = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; cuerpo = JSON.stringify(body); }

  let res;
  try {
    res = await fetch(BASE ? url.toString() : url.pathname + url.search, { method, headers, body: cuerpo });
  } catch {
    throw new ErrorApi('No hay conexión con el servidor.', 0);
  }

  if (res.status === 401 && reintento && !ruta.startsWith('/api/auth/')) {
    const usuario = await renovar();
    if (usuario) return api(ruta, { method, body, query, reintento: false });
    alCerrarSesion();
    throw new ErrorApi('Tu sesión venció. Volvé a ingresar.', 401);
  }
  const datos = await leer(res);
  if (!res.ok) throw new ErrorApi(datos?.error || `Error ${res.status}`, res.status, datos);
  return datos;
}

export async function login(email, clave) {
  const datos = await api('/api/auth/login', { method: 'POST', body: { email, clave } });
  guardarSesion(datos);
  return datos.usuario;
}

export async function logout() {
  const refreshToken = leerRefresh();
  borrarSesion();
  if (refreshToken) await api('/api/auth/logout', { method: 'POST', body: { refreshToken } }).catch(() => {});
}

/** URL absoluta de un recurso de la API (por ejemplo, los links firmados de las fotos). */
export const urlApi = (ruta) => `${BASE}${ruta}`;

/** Descarga un archivo de la API (por ejemplo, un reporte en Excel) con la sesión actual. */
export async function descargar(ruta, query, nombre, reintento = true) {
  const url = new URL(`${BASE}${ruta}`, window.location.origin);
  if (query) for (const [k, v] of Object.entries(query)) if (v) url.searchParams.set(k, v);
  const res = await fetch(BASE ? url.toString() : url.pathname + url.search, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} })
    .catch(() => { throw new ErrorApi('No hay conexión con el servidor.', 0); });
  if (res.status === 401 && reintento && await renovar()) return descargar(ruta, query, nombre, false);
  if (!res.ok) {
    const datos = await leer(res).catch(() => null);
    throw new ErrorApi(datos?.error || `Error ${res.status}`, res.status, datos);
  }
  const blob = await res.blob();
  const enlace = document.createElement('a');
  enlace.href = URL.createObjectURL(blob);
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
}
