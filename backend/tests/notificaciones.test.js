const request = require('supertest');
const { sequelize, Cliente, Notificacion } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const avisos = async (q) => (await api().get('/api/notificaciones').set('Authorization', q.auth)).body;

let gerente; let recepcion; let perito; let lucas; let sofia;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  recepcion = await crearUsuario('recepcion', 'Paula Vega');
  perito = await crearUsuario('usados', 'Raúl Usados');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
});
afterAll(() => sequelize.close());

describe('avisos al vendedor (campanita)', () => {
  test('cuando le asignan un dato', async () => {
    const r = await post(recepcion, '/api/clientes', { nombre: 'Pablo Fermanelli', telefono: '291 455-1201', origen: 'Salón', tieneUsado: false, vendedorId: lucas.u.id });
    const v = r.body.cliente.vendedorId;
    const a = await avisos(v === lucas.u.id ? lucas : sofia);
    expect(a.noLeidas).toBe(1);
    expect(a.notificaciones[0]).toMatchObject({ tipo: 'Dato asignado', clienteId: r.body.cliente.id, texto: 'Paula Vega te asignó 1 oportunidad: Pablo Fermanelli (Salón).' });

    // Lo que carga el vendedor para él mismo no le genera aviso.
    await post(lucas, '/api/clientes', { nombre: 'Juan Carlos Blanco', telefono: '291 455-1202', origen: 'Salón', tieneUsado: false });
    expect(await Notificacion.count({ where: { usuarioId: lucas.u.id, texto: { [require('sequelize').Op.like]: '%Juan Carlos%' } } })).toBe(0);
  });

  test('cuando entra un lead de la web, vuelve a consultar o le reabren un caso', async () => {
    const w = await api().post('/webhooks/leads/web').set('X-Leads-Token', 'clave-web-de-prueba').send({ nombre: 'Ana Pereyra', telefono: '291 432-1100', producto: 'Tracker' });
    expect(w.status).toBe(201);
    const c = await Cliente.findOne({ where: { nombre: 'Ana Pereyra' } });
    const n = await Notificacion.findOne({ where: { usuarioId: c.vendedorId } });
    expect(n.texto).toBe('Te entró 1 oportunidad nueva de Web: Ana Pereyra (Tracker).');

    const otro = c.vendedorId === lucas.u.id ? sofia : lucas;
    await post(recepcion, `/api/clientes/${c.id}/reconsulta`, { vendedorId: otro.u.id, origen: 'Teléfono' });
    expect((await avisos(otro)).notificaciones[0].texto).toBe('Paula Vega te asignó 1 oportunidad: Ana Pereyra volvió a consultar (Teléfono).');

    await c.reload();
    await c.update({ estado: 'No compró', motivoNoCompra: 'Precio' });
    await post(gerente, `/api/clientes/${c.id}/reabrir`, { detalle: 'Volvió a llamar por un Onix', vendedorId: lucas.u.id, proximoContacto: new Date(Date.now() + 86400000).toISOString() });
    expect((await avisos(lucas)).notificaciones[0].texto).toBe('Marcelo Ríos reabrió el caso de Ana Pereyra y te lo asignó.');
  });

  test('cuando le peritan el usado a su cliente y cuando Gerencia cotiza la toma', async () => {
    const c = await Cliente.create({ nombre: 'Diego Oliver', telefono: '291 455-4833', telefonoNormalizado: '5492914554833', estado: 'En seguimiento', vendedorId: lucas.u.id, tieneUsado: true, usadoPatente: 'AB123CD' });
    const p = (await post(perito, '/api/peritajes', {
      patente: 'ab123cd', modelo: 'Gol Trend', version: '1.6', anio: 2018, km: 85000, color: 'Blanco',
      vtv: 'Vigente', vtvVence: '2027-03-31', grabadoAutopartes: true, cubiertas: 'Regulares', llaves: 2, serviceAlDia: true, arreglos: [], clienteId: c.id,
    })).body.peritaje;
    let a = await avisos(lucas);
    expect(a.notificaciones[0]).toMatchObject({ tipo: 'Peritaje', clienteId: c.id });
    expect(a.notificaciones[0].texto).toMatch(/^Raúl Usados peritó el usado de Diego Oliver: Gol Trend .*Falta la cotización de Gerencia\.$/);

    await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 12000000, toma: 10500000 });
    a = await avisos(lucas);
    expect(a.noLeidas).toBe(2);
    expect(a.notificaciones[0].texto).toMatch(/^Gerencia cotizó la toma del usado de Diego Oliver \(Gol Trend.*\): \$10\.500\.000\.$/);
    // A Sofía no le llega nada de un cliente de Lucas.
    expect((await avisos(sofia)).noLeidas).toBe(0);
  });
});
