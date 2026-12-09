const request = require('supertest');
const { sequelize, Cliente, Alerta, Evento, Derivacion } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const get = (q, url) => api().get(url).set('Authorization', q.auth);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const manana = () => new Date(Date.now() + 86400000).toISOString();

let gerente; let recepcion; let lucas; let sofia;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  recepcion = await crearUsuario('recepcion', 'Carla Recepción');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
});
afterAll(() => sequelize.close());

const cerrado = (vendedor, extra = {}) => Cliente.create({
  nombre: 'Diego Oliver', telefono: '291 455-4833', telefonoNormalizado: '5492914554833', estado: 'No compró',
  motivoNoCompra: 'Precio', cerradoEn: new Date(), vendedorId: vendedor.u.id, asignadoEn: new Date('2026-01-01'), ...extra,
});

describe('reabrir caso', () => {
  test('Recepción reabre un "No compró", lo da a otro vendedor y entra como lead nuevo', async () => {
    const c = await cerrado(lucas);
    const r = await post(recepcion, `/api/clientes/${c.id}/reabrir`, { detalle: 'Volvió a llamar por un Onix', vendedorId: sofia.u.id, proximoContacto: manana(), proximaAccion: 'Llamar' });
    expect(r.status).toBe(200);
    expect(r.body.cambio).toBe(true);
    await c.reload();
    expect(c).toMatchObject({ estado: 'Lead nuevo', vendedorId: sofia.u.id, cerradoEn: null, motivoNoCompra: null, proximaAccion: 'Llamar', primerContactoEn: null });
    expect(Date.now() - new Date(c.asignadoEn).getTime()).toBeLessThan(60000);

    const ev = await Evento.findOne({ where: { clienteId: c.id }, order: [['id', 'DESC']] });
    expect(ev.detalle).toMatch(/Caso reabierto por Carla Recepción \(estaba No compró · Precio\)/);
    expect(ev.detalle).toMatch(/Se asignó a Sofía Díaz \(antes lo tenía Lucas Gómez\)/);
    expect(await Derivacion.count({ where: { clienteId: c.id, deVendedorId: lucas.u.id } })).toBe(1);
    expect(await Alerta.count({ where: { tipo: 'Cliente pasado a otro vendedor' } })).toBe(1);

    // Para Sofía aparece en "Leads nuevos"; Lucas lo ve como dato derivado, sin poder cargar nada.
    const t = await get(sofia, '/api/tablero');
    expect(JSON.stringify(t.body.leadsNuevos)).toContain('Diego Oliver');
    expect((await post(lucas, `/api/clientes/${c.id}/seguimientos`, { detalle: 'Intento cargar algo', proximoContacto: manana() })).status).toBe(404);
    // Sofía lo atiende como cualquier lead nuevo.
    expect((await post(sofia, `/api/clientes/${c.id}/seguimientos`, { detalle: 'Lo llamé, viene el sábado', proximoContacto: manana() })).status).toBe(201);
    await c.reload();
    expect(c.estado).toBe('En seguimiento');
  });

  test('el vendedor reabre su propio caso y le queda a él; no puede dárselo a otro', async () => {
    const c = await cerrado(lucas, { estado: 'Dormido', motivoNoCompra: null });
    const r = await post(lucas, `/api/clientes/${c.id}/reabrir`, { detalle: 'Me escribió de nuevo por WhatsApp', vendedorId: sofia.u.id, proximoContacto: manana() });
    expect(r.status).toBe(200);
    await c.reload();
    expect(c).toMatchObject({ estado: 'Lead nuevo', vendedorId: lucas.u.id, proximaAccion: 'Realizar seguimiento' });
    expect(await Alerta.count()).toBe(0);
    // Un caso de otro vendedor no lo ve.
    const ajeno = await cerrado(sofia, { telefono: '291 400-0000', telefonoNormalizado: '5492914000000' });
    expect((await post(lucas, `/api/clientes/${ajeno.id}/reabrir`, { detalle: 'Quiero quedarme con este', proximoContacto: manana() })).status).toBe(404);
  });

  test('validaciones: causa, fecha futura, vendedor, estado y caso abierto con el mismo celular', async () => {
    const c = await cerrado(lucas);
    const base = { detalle: 'Volvió a consultar por un usado', vendedorId: lucas.u.id, proximoContacto: manana() };
    expect((await post(gerente, `/api/clientes/${c.id}/reabrir`, { ...base, detalle: 'corto' })).status).toBe(400);
    expect((await post(gerente, `/api/clientes/${c.id}/reabrir`, { ...base, proximoContacto: '2020-01-01T10:00:00Z' })).status).toBe(400);
    expect((await post(gerente, `/api/clientes/${c.id}/reabrir`, { ...base, vendedorId: null })).status).toBe(400);
    const caja = await crearUsuario('caja');
    expect((await post(caja, `/api/clientes/${c.id}/reabrir`, base)).status).toBe(403);

    const abierto = await Cliente.create({ nombre: 'Diego Oliver', telefono: '291 455-4833', telefonoNormalizado: '5492914554833', estado: 'En seguimiento', vendedorId: sofia.u.id });
    const r = await post(gerente, `/api/clientes/${c.id}/reabrir`, base);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/ya tiene un caso abierto con Sofía Díaz/);
    expect((await post(gerente, `/api/clientes/${abierto.id}/reabrir`, base)).status).toBe(400); // no está cerrado
  });

  test('lista de vendedores para elegir', async () => {
    const r = await get(recepcion, '/api/clientes/vendedores');
    expect(r.status).toBe(200);
    expect(r.body.vendedores.map((v) => v.nombre)).toEqual(['Lucas Gómez', 'Sofía Díaz', 'Marcelo Ríos (Gerente)']);
    expect((await get(await crearUsuario('caja'), '/api/clientes/vendedores')).status).toBe(403);
  });
});
