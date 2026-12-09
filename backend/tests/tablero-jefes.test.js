const request = require('supertest');
const { sequelize, Cliente, Evento } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const get = (q, url, query) => api().get(url).query(query || {}).set('Authorization', q.auth);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const patch = (q, url, body) => api().patch(url).set('Authorization', q.auth).send(body);

let gerente; let duenio; let recepcion; let lucas;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  duenio = await crearUsuario('duenio', 'Dueño');
  recepcion = await crearUsuario('recepcion', 'Carla Recepción');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
});
afterAll(() => sequelize.close());

describe('gerente y dueño atienden sus propios clientes', () => {
  test('se puede elegir al gerente o al dueño como vendedor, y cada uno tiene "Mi tablero"', async () => {
    const lista = (await get(recepcion, '/api/clientes/vendedores')).body.vendedores;
    expect(lista.map((v) => v.nombre)).toEqual(['Lucas Gómez', 'Dueño (Dueño)', 'Marcelo Ríos (Gerente)']);
    // El gerente carga un cliente y se lo queda.
    const r = await post(gerente, '/api/clientes', { nombre: 'Ana Ruiz', telefono: '2914550001', origen: 'Salón', tieneUsado: false, vendedorId: gerente.u.id });
    expect(r.status).toBe(201);
    const c = await Cliente.findByPk(r.body.cliente.id);
    expect(c.vendedorId).toBe(gerente.u.id);
    const ev = await Evento.findOne({ where: { clienteId: c.id } });
    expect(ev.detalle).toMatch(/Lo cargó Gerencia \(Marcelo Ríos\) y se asignó a Marcelo Ríos/);
    // Recepción le da uno al dueño.
    const r2 = await post(recepcion, '/api/clientes', { nombre: 'Juan Paz', telefono: '2914550002', origen: 'Salón', tieneUsado: false });
    expect(r2.status).toBe(201);
    await Cliente.update({ vendedorId: lucas.u.id }, { where: { id: r2.body.cliente.id } });
    // Mi tablero: solo los suyos.
    const mio = (await get(gerente, '/api/tablero', { vendedorId: 'yo' })).body;
    expect(mio.leadsNuevos.cantidad).toBe(1);
    expect(mio.leadsNuevos.derivadosRecientemente.clientes.map((x) => x.nombre)).toEqual(['Ana Ruiz']);
    expect((await get(duenio, '/api/tablero', { vendedorId: 'yo' })).body.leadsNuevos.cantidad).toBe(0);
    // El dueño puede mirar el tablero del gerente, y el de todos sigue igual.
    expect((await get(duenio, '/api/tablero', { vendedorId: gerente.u.id })).body.leadsNuevos.cantidad).toBe(1);
    expect((await get(duenio, '/api/tablero')).body.leadsNuevos.cantidad).toBe(2);
    expect((await get(gerente, '/api/tablero/no-vendidos', { vendedorId: 'yo', desde: '2026-01-01', hasta: '2026-12-31' })).status).toBe(200);
  });

  test('se le puede reasignar un cliente al gerente; la asignación por turno sigue siendo solo entre vendedores', async () => {
    const r = await post(recepcion, '/api/clientes', { nombre: 'Juan Paz', telefono: '2914550002', origen: 'Salón', tieneUsado: false });
    expect(r.body.cliente.vendedor.id).toBe(lucas.u.id);
    const p = await patch(duenio, `/api/clientes/${r.body.cliente.id}`, { vendedorId: gerente.u.id });
    expect(p.status).toBe(200);
    expect((await Cliente.findByPk(r.body.cliente.id)).vendedorId).toBe(gerente.u.id);
  });

  test('cada uno carga su propio celular (sale en sus presupuestos)', async () => {
    expect((await patch(gerente, `/api/usuarios/${gerente.u.id}`, { telefono: '2914123456' })).status).toBe(200);
    expect((await patch(gerente, `/api/usuarios/${gerente.u.id}`, { activo: false })).status).toBe(400); // nadie se desactiva a sí mismo
  });
});
