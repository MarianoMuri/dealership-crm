import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ProveedorSesion } from '../lib/sesion';
import { ProveedorAvisos } from '../components/ui';
import { borrarSesion } from '../lib/api';
import App from '../App';

const json = (status, cuerpo) => ({ status, ok: status < 300, headers: { get: () => 'application/json' }, json: async () => cuerpo });

/** Simula la API: login, clientes y opciones. */
function apiFalsa(usuario) {
  return vi.fn(async (url, op = {}) => {
    if (url === '/api/auth/login') {
      const { clave } = JSON.parse(op.body);
      return clave === 'Concesionaria2026' ? json(200, { accessToken: 'A', refreshToken: 'R', usuario }) : json(401, { error: 'Mail o contraseña incorrectos.' });
    }
    if (url.startsWith('/api/notificaciones/leidas')) return json(200, { ok: true });
    if (url.startsWith('/api/notificaciones')) return json(200, { noLeidas: 1, notificaciones: [{ id: 1, tipo: 'Presupuesto visto', texto: 'Ana Gómez vio el presupuesto P-000007.', clienteId: 7, leida: false, createdAt: '2026-12-09T13:00:00Z' }] });
    if (url.startsWith('/api/clientes/opciones')) return json(200, { origenes: ['Salón'], estados: ['Lead nuevo'], motivosNoCompra: [] });
    if (url.startsWith('/api/clientes')) return json(200, { total: 1, pagina: 1, clientes: [{ id: 7, nombre: 'Ana Gómez', telefono: '291 555', estado: 'Lead nuevo', tieneUsado: true, usadoPatente: 'AB123CD', origen: 'Salón', vendedor: { nombre: 'Luis' } }] });
    if (url.startsWith('/api/tablero')) return json(200, { leadsNuevos: { cantidad: 0, demorados: { cantidad: 0, clientes: [] }, derivadosRecientemente: { cantidad: 0, clientes: [] } }, enSeguimiento: { atrasados: { cantidad: 0, clientes: [] }, paraHoy: { cantidad: 0, clientes: [] }, proximosDias: { cantidad: 0, clientes: [] } }, proximosAVender: 0, vendidos: 0, ranking: [], posicion: 1 });
    return json(404, { error: 'No encontrado.' });
  });
}

const montar = (ruta) => render(
  <MemoryRouter initialEntries={[ruta]}>
    <ProveedorSesion><ProveedorAvisos><App /></ProveedorAvisos></ProveedorSesion>
  </MemoryRouter>,
);

async function ingresar(clave = 'Concesionaria2026') {
  await userEvent.type(screen.getByLabelText('Mail'), 'x@crm.test');
  await userEvent.type(screen.getByLabelText('Contraseña'), clave);
  await userEvent.click(screen.getByRole('button', { name: 'Ingresar' }));
}

describe('App', () => {
  beforeEach(() => { localStorage.clear(); borrarSesion(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  test('sin sesión manda al login y muestra el error de la API', async () => {
    vi.stubGlobal('fetch', apiFalsa({ id: 1, nombre: 'Caja', rol: 'caja' }));
    montar('/clientes');
    await ingresar('mal');
    expect(await screen.findByRole('alert')).toHaveTextContent('Mail o contraseña incorrectos.');
  });

  test('después del login vuelve a la sección pedida, con el menú de su rol', async () => {
    vi.stubGlobal('fetch', apiFalsa({ id: 1, nombre: 'Marta Caja', rol: 'caja' }));
    montar('/clientes');
    await ingresar();
    expect(await screen.findByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Caja' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Usuarios' })).not.toBeInTheDocument();
    // Todos los usuarios cargan oportunidades.
    expect(screen.getByRole('link', { name: '+ Crear oportunidad' })).toHaveAttribute('href', '/clientes/nueva');
  });

  test('la campanita avisa cuando el cliente vio el presupuesto', async () => {
    vi.stubGlobal('fetch', apiFalsa({ id: 3, nombre: 'Lucas Gómez', rol: 'vendedor' }));
    montar('/clientes');
    await ingresar();
    const campana = await screen.findByRole('button', { name: 'Avisos: 1 sin leer' });
    await userEvent.click(campana);
    expect(await screen.findByRole('link', { name: /Ana Gómez vio el presupuesto P-000007/ })).toHaveAttribute('href', '/clientes/7');
  });

  test('"Crear oportunidad" muestra solo los campos y la opción de presupuestar', async () => {
    vi.stubGlobal('fetch', apiFalsa({ id: 3, nombre: 'Lucas Gómez', rol: 'vendedor' }));
    montar('/clientes/nueva');
    await ingresar();
    expect(await screen.findByRole('heading', { name: 'Nueva oportunidad' })).toBeInTheDocument();
    expect(screen.queryByText('Ana Gómez')).not.toBeInTheDocument(); // no lista clientes
    const presupuestar = screen.getByRole('radiogroup', { name: 'Presupuestar' });
    expect(presupuestar).toHaveTextContent('0km');
    expect(presupuestar).toHaveTextContent('No presupuestar');
    expect(screen.getByText(/Te queda asignado a vos/)).toBeInTheDocument();
    expect(screen.queryByText('Datos de la relación comercial')).not.toBeInTheDocument();
    // Al elegir qué presupuestar, los campos del presupuesto aparecen ahí mismo.
    await userEvent.click(screen.getByLabelText('Usado', { selector: 'input[name="presupuestar"]' }));
    expect(screen.getByText('Datos de la relación comercial')).toBeInTheDocument();
    expect(screen.getByText('Datos de la unidad actual del cliente')).toBeInTheDocument();
    expect(screen.getByLabelText('Condiciones comerciales')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar cliente y presupuesto' })).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('No presupuestar'));
    expect(screen.queryByText('Datos de la relación comercial')).not.toBeInTheDocument();
  });

  test('un vendedor que entra a una sección que no es suya va a su tablero', async () => {
    vi.stubGlobal('fetch', apiFalsa({ id: 2, nombre: 'Luis', rol: 'vendedor' }));
    montar('/usuarios');
    await ingresar();
    expect(await screen.findByRole('heading', { name: 'Tablero' })).toBeInTheDocument();
  });
});
