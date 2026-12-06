import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, borrarSesion, descargar, guardarSesion, haySesionGuardada, login, logout } from '../lib/api';

const respuesta = (status, cuerpo) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: () => 'application/json' },
  json: async () => cuerpo,
});

describe('cliente de la API', () => {
  beforeEach(() => { localStorage.clear(); borrarSesion(); });
  afterEach(() => vi.unstubAllGlobals());

  test('login guarda el refresh token y manda el access token en cada pedido', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(respuesta(200, { accessToken: 'A1', refreshToken: 'R1', usuario: { id: 1, rol: 'caja' } }))
      .mockResolvedValueOnce(respuesta(200, { ok: true }));
    vi.stubGlobal('fetch', fetch);
    const u = await login('caja@crm.test', 'clave-larga-123');
    expect(u.rol).toBe('caja');
    expect(haySesionGuardada()).toBe(true);
    await api('/api/clientes', { query: { q: 'pérez', vacio: '' } });
    const [url, opciones] = fetch.mock.calls[1];
    expect(url).toBe('/api/clientes?q=p%C3%A9rez');
    expect(opciones.headers.Authorization).toBe('Bearer A1');
  });

  test('ante un 401 renueva una sola vez aunque haya pedidos simultáneos, y reintenta', async () => {
    guardarSesion({ accessToken: 'viejo', refreshToken: 'R1' });
    let renovaciones = 0;
    const fetch = vi.fn(async (url, op) => {
      if (url === '/api/auth/renovar') {
        renovaciones += 1;
        expect(JSON.parse(op.body).refreshToken).toBe('R1');
        await new Promise((r) => setTimeout(r, 10));
        return respuesta(200, { accessToken: 'nuevo', refreshToken: 'R2', usuario: { id: 1 } });
      }
      return op.headers.Authorization === 'Bearer nuevo' ? respuesta(200, { url }) : respuesta(401, { error: 'vencido' });
    });
    vi.stubGlobal('fetch', fetch);
    const [a, b, c] = await Promise.all([api('/api/stock'), api('/api/clientes'), api('/api/panel')]);
    expect([a.url, b.url, c.url]).toEqual(['/api/stock', '/api/clientes', '/api/panel']);
    // Una sola renovación: si se mandara el mismo refresh dos veces, el backend lo toma como robo y corta la sesión.
    expect(renovaciones).toBe(1);
    expect(localStorage.getItem('crm.refresh')).toBe('R2');
  });

  test('si la renovación falla, borra la sesión y avisa que hay que volver a ingresar', async () => {
    guardarSesion({ accessToken: 'viejo', refreshToken: 'R1' });
    vi.stubGlobal('fetch', vi.fn(async (url) => (url === '/api/auth/renovar' ? respuesta(401, { error: 'no' }) : respuesta(401, { error: 'vencido' }))));
    await expect(api('/api/stock')).rejects.toMatchObject({ status: 401 });
    expect(haySesionGuardada()).toBe(false);
  });

  test('los errores de la API llegan con el mensaje y los datos extra', async () => {
    guardarSesion({ accessToken: 'A', refreshToken: 'R' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta(409, { error: 'Todavía no se puede entregar.', faltan: ['Saldo pendiente'] })));
    await expect(api('/api/ventas/1/entregar', { method: 'POST' })).rejects.toMatchObject({
      message: 'Todavía no se puede entregar.', status: 409, datos: { faltan: ['Saldo pendiente'] },
    });
  });

  test('sin conexión devuelve un error claro', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api('/api/stock')).rejects.toMatchObject({ message: 'No hay conexión con el servidor.', status: 0 });
  });

  test('logout borra la sesión local aunque el servidor no responda', async () => {
    guardarSesion({ accessToken: 'A', refreshToken: 'R' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await logout();
    expect(haySesionGuardada()).toBe(false);
  });

  test('descargar baja el archivo con la sesión y el nombre pedido', async () => {
    guardarSesion({ accessToken: 'A', refreshToken: 'R' });
    const fetch = vi.fn().mockResolvedValue({ status: 200, ok: true, headers: { get: () => 'application/vnd.ms-excel' }, blob: async () => new Blob(['x']) });
    vi.stubGlobal('fetch', fetch);
    URL.createObjectURL = vi.fn(() => 'blob:1');
    URL.revokeObjectURL = vi.fn();
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function guardar() { this.dataset.bajado = this.download; });
    await descargar('/api/reportes/ventas.xlsx', { mes: '2026-12' }, 'ventas-2026-12.xlsx');
    expect(fetch.mock.calls[0][0]).toBe('/api/reportes/ventas.xlsx?mes=2026-12');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer A');
    expect(clic.mock.contexts[0].download).toBe('ventas-2026-12.xlsx');
  });

  test('descargar muestra el error de la API', async () => {
    guardarSesion({ accessToken: 'A', refreshToken: 'R' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta(403, { error: 'Solo Gerencia y el Dueño exportan reportes.' })));
    await expect(descargar('/api/reportes/stock.xlsx', null, 'stock.xlsx')).rejects.toMatchObject({ status: 403, message: 'Solo Gerencia y el Dueño exportan reportes.' });
  });
});
