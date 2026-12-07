const request = require('supertest');
const { sequelize, Cliente } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const get = (quien, url) => api().get(url).set('Authorization', quien.auth);
const post = (quien, url, body) => api().post(url).set('Authorization', quien.auth).send(body);
const dia = 86400000;

let recepcion; let gerente; let lucas; let sofia;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  recepcion = await crearUsuario('recepcion', 'Paula Vega');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
});
afterAll(() => sequelize.close());

const cliente = (nombre, vendedor, extra = {}) => Cliente.create({
  nombre, telefono: '291 455-1201', telefonoNormalizado: `549291${Math.floor(Math.random() * 1e7)}`, estado: 'En seguimiento', vendedorId: vendedor.u.id, ...extra,
});
const rango = (desdeDias, hastaDias) => `desde=${new Date(Date.now() + desdeDias * dia).toISOString()}&hasta=${new Date(Date.now() + hastaDias * dia).toISOString()}`;

describe('calendario', () => {
  test('el vendedor ve solo las próximas acciones de sus clientes, con las atrasadas marcadas', async () => {
    await cliente('Diego Oliver', lucas, { proximoContacto: new Date(Date.now() - 2 * dia), proximaAccion: 'Llamar por la financiación' });
    await cliente('Marcos Durando', lucas, { proximoContacto: new Date(Date.now() + 3 * dia) });
    await cliente('Cliente de Sofía', sofia, { proximoContacto: new Date(Date.now() + dia) });
    await cliente('Ya vendido', lucas, { estado: 'Vendido', proximoContacto: new Date(Date.now() + dia) });

    const r = await get(lucas, `/api/clientes/agenda?${rango(-10, 20)}`);
    expect(r.status).toBe(200);
    expect(r.body.atrasados).toBe(1);
    expect(r.body.eventos.map((e) => e.nombre)).toEqual(['Diego Oliver', 'Marcos Durando']);
    expect(r.body.eventos[0]).toMatchObject({ atrasado: true, accion: 'Llamar por la financiación', vendedor: { nombre: 'Lucas Gómez' } });
    expect(r.body.eventos[1]).toMatchObject({ atrasado: false, accion: 'Realizar seguimiento' });

    // Aunque pida los de Sofía, el vendedor sigue viendo solo los suyos
    const ajeno = await get(lucas, `/api/clientes/agenda?${rango(-10, 20)}&vendedorId=${sofia.u.id}`);
    expect(ajeno.body.eventos.map((e) => e.nombre)).not.toContain('Cliente de Sofía');
  });

  test('Gerencia ve todos o filtra por vendedor; Recepción no tiene calendario', async () => {
    await cliente('Diego Oliver', lucas, { proximoContacto: new Date(Date.now() + dia) });
    await cliente('Cliente de Sofía', sofia, { proximoContacto: new Date(Date.now() + 2 * dia) });
    expect((await get(gerente, `/api/clientes/agenda?${rango(0, 10)}`)).body.eventos).toHaveLength(2);
    expect((await get(gerente, `/api/clientes/agenda?${rango(0, 10)}&vendedorId=${sofia.u.id}`)).body.eventos.map((e) => e.nombre)).toEqual(['Cliente de Sofía']);
    expect((await get(recepcion, `/api/clientes/agenda?${rango(0, 10)}`)).status).toBe(403);
    expect((await get(lucas, `/api/clientes/agenda?${rango(0, 90)}`)).status).toBe(400);
    expect((await get(lucas, '/api/clientes/agenda')).status).toBe(400);
  });
});

describe('ver cliente (solo lectura)', () => {
  test('trae el proceso actual y los anteriores, con demora de atención y replanificaciones', async () => {
    const tel = '291 422-3667';
    const viejo = (await post(gerente, '/api/clientes', { nombre: 'Paula Fernández', telefono: tel, origen: 'Web', tieneUsado: false, vendedorId: sofia.u.id })).body.cliente;
    await post(sofia, `/api/clientes/${viejo.id}/no-compro`, { motivo: 'Postergó la compra', comentario: 'Solo averigua' });
    const nuevo = (await post(gerente, '/api/clientes', { nombre: 'Paula Fernández', telefono: tel, origen: 'Referido', tieneUsado: false, vendedorId: lucas.u.id })).body.cliente;
    const en = (h) => new Date(Date.now() + h * 3600000).toISOString();
    await post(lucas, `/api/clientes/${nuevo.id}/seguimientos`, { tipo: 'LLAMADO', detalle: 'No responde. Le escribí por WA', proximoContacto: en(2) });
    await post(lucas, `/api/clientes/${nuevo.id}/seguimientos`, { tipo: 'GENERAL', detalle: 'Lo está analizando.', proximoContacto: en(50) });
    const r = await get(lucas, `/api/clientes/${nuevo.id}/perfil`);
    expect(r.status).toBe(200);
    expect(r.body.resumen).toMatchObject({ procesos: 2, comprados: 0 });
    const [actual, anterior] = r.body.procesos;
    expect(actual).toMatchObject({ actual: true, estado: 'En seguimiento', vendedor: 'Lucas Gómez', origen: 'Referido', cerrado: false });
    expect(actual.demoraMin).toBeGreaterThanOrEqual(0);
    expect(actual.eventos[0].detalle).toMatch(/Lo está analizando\.\nReplanificación: del .+ al .+ · Realizar seguimiento/);
    expect(actual.eventos[1].detalle).toMatch(/\nPlanificación: /);
    expect(anterior).toMatchObject({ actual: false, estado: 'No compró', vendedor: 'Sofía Díaz', motivoNoCompra: 'Postergó la compra', cerrado: true, proximoContacto: null });
    expect(anterior.cierre).toBeTruthy();
    // Otro vendedor no lo puede ver
    expect((await get(sofia, `/api/clientes/${nuevo.id}/perfil`)).status).toBe(404);
  });
});

describe('historial de procesos anteriores', () => {
  test('el vendedor que tiene ahora el cliente ve lo que pasó cuando lo atendía otro', async () => {
    const tel = '291 455-4833';
    const viejo = (await post(gerente, '/api/clientes', { nombre: 'Diego Joaquín Oliver', telefono: tel, origen: 'Salón', tieneUsado: false, vendedorId: sofia.u.id })).body.cliente;
    const quien = sofia;
    const otro = lucas;
    await post(quien, `/api/clientes/${viejo.id}/seguimientos`, { tipo: 'LLAMADO', detalle: 'Solo averigua precios del Onix', proximoContacto: new Date(Date.now() + dia).toISOString() });
    await post(quien, `/api/clientes/${viejo.id}/no-compro`, { motivo: 'Postergó la compra' });

    // Vuelve a consultar y Gerencia se lo asigna al otro vendedor
    const rNuevo = await post(gerente, '/api/clientes', { nombre: 'Diego Joaquín Oliver', telefono: tel, origen: 'Web', tieneUsado: false, vendedorId: otro.u.id });
    expect(rNuevo.body.error).toBeUndefined();
    const nuevo = rNuevo.body.cliente;
    const ficha = await get(otro, `/api/clientes/${nuevo.id}`);
    expect(ficha.status).toBe(200);
    expect(ficha.body.procesosAnteriores).toHaveLength(1);
    const p = ficha.body.procesosAnteriores[0];
    expect(p).toMatchObject({ id: viejo.id, estado: 'No compró', motivoNoCompra: 'Postergó la compra', vendedor: 'Sofía Díaz' });
    expect(p.eventos.map((e) => e.detalle).join(' | ')).toMatch(/Solo averigua precios del Onix/);

    // El proceso viejo en sí no se abre: sigue siendo del otro vendedor
    expect((await get(otro, `/api/clientes/${viejo.id}`)).status).toBe(404);
  });

  test('en el tablero, el lead que ya tuvo gestiones cerradas viene marcado', async () => {
    await cliente('Víctor Guardiola', sofia, { telefonoNormalizado: '5492916423853', estado: 'No compró' });
    await cliente('Víctor Guardiola', lucas, { telefonoNormalizado: '5492916423853', estado: 'Lead nuevo', asignadoEn: new Date() });
    await cliente('Lead sin historia', lucas, { estado: 'Lead nuevo', asignadoEn: new Date() });
    const t = (await get(lucas, '/api/tablero')).body;
    const leads = t.leadsNuevos.derivadosRecientemente.clientes;
    expect(leads.find((c) => c.nombre === 'Víctor Guardiola').gestionesAnteriores).toBe(1);
    expect(leads.find((c) => c.nombre === 'Lead sin historia').gestionesAnteriores).toBe(0);
    expect(leads[0]).not.toHaveProperty('telefonoNormalizado');
  });

  test('a un vendedor no se le muestra un proceso abierto de otro vendedor', async () => {
    await cliente('Ana Gómez', sofia, { telefonoNormalizado: '5492914001111' });
    const mio = await cliente('Ana Gómez', lucas, { telefonoNormalizado: '5492914001111', estado: 'Lead nuevo' });
    expect((await get(lucas, `/api/clientes/${mio.id}`)).body.procesosAnteriores).toHaveLength(0);
    expect((await get(gerente, `/api/clientes/${mio.id}`)).body.procesosAnteriores).toHaveLength(1);
  });
});
