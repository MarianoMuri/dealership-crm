const request = require('supertest');
const { sequelize, Cliente, Evento, Alerta, Notificacion, Derivacion } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');
const { leadWeb } = require('../src/leads/servicio');

const app = crearApp();
const api = () => request(app);
const get = (q, url) => api().get(url).set('Authorization', q.auth);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const patch = (q, url, body) => api().patch(url).set('Authorization', q.auth).send(body);
const manana = new Date(Date.now() + 86400000);

let duenio; let gerente; let recepcion; let lucas; let sofia; let lead; let seg; let cerrado;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  duenio = await crearUsuario('duenio', 'Dueño');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  recepcion = await crearUsuario('recepcion', 'Carla Recepción');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  const base = { telefono: '291 455-0001', vendedorId: lucas.u.id, asignadoEn: new Date('2026-01-01') };
  lead = await Cliente.create({ ...base, nombre: 'Ana Lead', telefonoNormalizado: '5492914550001', estado: 'Lead nuevo' });
  seg = await Cliente.create({ ...base, nombre: 'Beto Seguimiento', telefonoNormalizado: '5492914550002', estado: 'En seguimiento', proximoContacto: manana, proximaAccion: 'Llamar por la financiación' });
  cerrado = await Cliente.create({ ...base, nombre: 'Ceci Cerrada', telefonoNormalizado: '5492914550003', estado: 'No compró' });
});
afterAll(() => sequelize.close());

describe('cuando un usuario deja de trabajar', () => {
  test('sus clientes abiertos quedan para Recepción, que se los pasa a otro y siguen en el mismo lugar', async () => {
    const r = await patch(gerente, `/api/usuarios/${lucas.u.id}`, { activo: false });
    expect(r.status).toBe(200);
    expect(r.body.paraReasignar).toBe(2);
    expect(await Alerta.count({ where: { tipo: 'Clientes para reasignar' } })).toBe(1);
    expect((await Notificacion.findOne({ where: { usuarioId: recepcion.u.id } })).texto).toMatch(/Lucas Gómez dejó de trabajar: tenés 2 cliente/);
    // No aparecen en el tablero de todos: están en "Para reasignar".
    expect((await get(recepcion, '/api/tablero')).body.leadsNuevos.cantidad).toBe(0);
    const lista = (await get(recepcion, '/api/clientes/para-reasignar')).body.clientes;
    expect(lista.map((c) => [c.nombre, c.estado, c.loTenia.nombre])).toEqual([['Ana Lead', 'Lead nuevo', 'Lucas Gómez'], ['Beto Seguimiento', 'En seguimiento', 'Lucas Gómez']]);
    expect((await get(lucas, '/api/clientes/para-reasignar')).status).toBe(401); // ya no tiene sesión

    // Recepción se los pasa a Sofía.
    const p = await post(recepcion, '/api/clientes/reasignar', { clienteIds: [lead.id, seg.id], vendedorId: sofia.u.id });
    expect(p.status).toBe(200);
    expect(p.body.resumen).toBe('1 en Leads nuevos, 1 en "En seguimiento"');
    await lead.reload(); await seg.reload();
    expect([lead.vendedorId, lead.estado]).toEqual([sofia.u.id, 'Lead nuevo']);
    expect(Date.now() - lead.asignadoEn.getTime()).toBeLessThan(60000); // la demora cuenta desde ahora
    expect([seg.vendedorId, seg.estado, seg.proximaAccion]).toEqual([sofia.u.id, 'En seguimiento', 'Llamar por la financiación']);
    expect(seg.proximoContacto.getTime()).toBe(manana.getTime());
    // Para Sofía: el lead en sus leads nuevos y el seguimiento en sus seguimientos.
    const t = (await get(sofia, '/api/tablero')).body;
    expect(t.leadsNuevos.derivadosRecientemente.clientes.map((c) => c.nombre)).toEqual(['Ana Lead']);
    expect(t.enSeguimiento.proximosDias.clientes.map((c) => c.nombre)).toEqual(['Beto Seguimiento']);
    expect((await Notificacion.findOne({ where: { usuarioId: sofia.u.id } })).texto).toBe('Carla Recepción te pasó 2 cliente(s) de Lucas Gómez: 1 en Leads nuevos, 1 en "En seguimiento".');
    const ev = (await Evento.findAll({ where: { clienteId: seg.id } })).map((e) => e.detalle);
    expect(ev).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Lucas Gómez dejó de trabajar: el cliente queda en Recepción/),
      expect.stringMatching(/^Recepción \(Carla Recepción\) se lo pasó a Sofía Díaz: lo tenía Lucas Gómez, que dejó de trabajar\. Sigue "En seguimiento" con la próxima acción del .* \(Llamar por la financiación\)\.$/),
    ]));
    expect(await Derivacion.count({ where: { deVendedorId: lucas.u.id, motivo: 'Dejó de trabajar' } })).toBe(2);
    expect((await get(recepcion, '/api/clientes/para-reasignar')).body.clientes).toEqual([]);
    await cerrado.reload();
    expect(cerrado.vendedorId).toBe(lucas.u.id); // lo cerrado no se toca
  });

  test('controles: solo Recepción y Gerencia, a un vendedor activo, y solo clientes de quien dejó de trabajar', async () => {
    expect((await post(recepcion, '/api/clientes/reasignar', { clienteIds: [lead.id], vendedorId: sofia.u.id })).status).toBe(409); // Lucas sigue activo
    await patch(gerente, `/api/usuarios/${lucas.u.id}`, { activo: false });
    expect((await post(sofia, '/api/clientes/reasignar', { clienteIds: [lead.id], vendedorId: sofia.u.id })).status).toBe(403);
    expect((await post(recepcion, '/api/clientes/reasignar', { clienteIds: [lead.id], vendedorId: lucas.u.id })).body.error).toMatch(/vendedor activo/);
    expect((await post(recepcion, '/api/clientes/reasignar', { clienteIds: [cerrado.id], vendedorId: sofia.u.id })).status).toBe(409);
    expect((await post(duenio, '/api/clientes/reasignar', { clienteIds: [lead.id], vendedorId: sofia.u.id })).status).toBe(200);
  });

  test('si vuelve a consultar un cliente de quien ya no trabaja, el aviso le llega a Recepción', async () => {
    await patch(gerente, `/api/usuarios/${lucas.u.id}`, { activo: false });
    await Notificacion.destroy({ where: {} });
    await leadWeb({ nombre: 'Ana Lead', telefono: '291 455-0001' });
    const n = await Notificacion.findAll();
    expect(n.map((x) => [x.usuarioId, x.tipo])).toEqual([[recepcion.u.id, 'Para reasignar']]);
  });
});
