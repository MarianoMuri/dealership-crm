const request = require('supertest');
const { sequelize, Cliente, Evento } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const put = (q, url, body) => request(app).put(url).set('Authorization', q.auth).send(body);
const post = (q, url, body) => request(app).post(url).set('Authorization', q.auth).send(body);
const get = (q, url) => request(app).get(url).set('Authorization', q.auth);

let lucas; let sofia; let gerente; let recepcion; let c;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  recepcion = await crearUsuario('recepcion', 'Paula Vega');
  c = await Cliente.create({ nombre: 'Federico Luna', telefono: '2914201188', telefonoNormalizado: '5492914201188', origen: 'Web', estado: 'En seguimiento', vendedorId: lucas.u.id });
});
afterAll(() => sequelize.close());

describe('Necesidades del cliente (texto libre, como en Tecnom)', () => {
  test('el vendedor las escribe, salen en "Ver cliente" y queda en el historial', async () => {
    const r = await put(lucas, `/api/clientes/${c.id}/necesidades`, { necesidades: '  Busca Onix MY26, paga contado y entrega un Gol 2017.  ' });
    expect(r.status).toBe(200);
    expect(r.body.cliente.necesidades).toBe('Busca Onix MY26, paga contado y entrega un Gol 2017.');
    const perfil = await get(lucas, `/api/clientes/${c.id}/perfil`);
    expect(perfil.body.procesos[0].necesidades).toBe('Busca Onix MY26, paga contado y entrega un Gol 2017.');
    const ev = await Evento.findOne({ where: { clienteId: c.id }, order: [['id', 'DESC']] });
    expect(ev).toMatchObject({ autor: 'Lucas Gómez', detalle: 'Necesidades del cliente: Busca Onix MY26, paga contado y entrega un Gol 2017.' });
    // Si no cambia nada, no ensucia el historial
    await put(lucas, `/api/clientes/${c.id}/necesidades`, { necesidades: 'Busca Onix MY26, paga contado y entrega un Gol 2017.' });
    expect(await Evento.count({ where: { clienteId: c.id } })).toBe(1);
    // Se pueden borrar
    expect((await put(lucas, `/api/clientes/${c.id}/necesidades`, { necesidades: '' })).body.cliente.necesidades).toBeNull();
  });

  test('Gerencia también; otro vendedor y Recepción no', async () => {
    expect((await put(gerente, `/api/clientes/${c.id}/necesidades`, { necesidades: 'Quiere financiar en 24 cuotas' })).status).toBe(200);
    expect((await put(sofia, `/api/clientes/${c.id}/necesidades`, { necesidades: 'x' })).status).toBe(404);
    expect((await put(recepcion, `/api/clientes/${c.id}/necesidades`, { necesidades: 'x' })).status).toBe(403);
  });

  test('se pueden cargar junto con el seguimiento', async () => {
    const r = await post(lucas, `/api/clientes/${c.id}/seguimientos`, {
      tipo: 'LLAMADO', detalle: 'Hablamos por teléfono un rato largo', proximoContacto: new Date(Date.now() + 86400000).toISOString(),
      necesidades: 'Necesita la unidad antes de fin de mes',
    });
    expect(r.status).toBe(201);
    expect(r.body.cliente.necesidades).toBe('Necesita la unidad antes de fin de mes');
    const ev = await Evento.findOne({ where: { clienteId: c.id }, order: [['id', 'DESC']] });
    expect(ev.detalle).toContain('Necesidades del cliente: Necesita la unidad antes de fin de mes');
  });
});
