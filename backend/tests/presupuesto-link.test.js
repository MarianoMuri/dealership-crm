const request = require('supertest');
const { sequelize, Cliente, Evento, Notificacion, Presupuesto } = require('../src/db');
const { crearApp } = require('../src/app');
const { enviados } = require('../src/mail');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const get = (q, url) => api().get(url).set('Authorization', q.auth);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const enUnaSemana = () => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

let gerente; let lucas; let cliente; let presupuesto;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez', { telefono: '291 412-3456' });
  cliente = await Cliente.create({ nombre: 'Diego Oliver', telefono: '291 455-4833', telefonoNormalizado: '5492914554833', estado: 'En seguimiento', vendedorId: lucas.u.id });
  const r = await post(lucas, `/api/clientes/${cliente.id}/presupuestos`, {
    unidadTipo: '0km', validoHasta: enUnaSemana(), condiciones: 'Entrega $10.000.000\n18 cuotas fijas', anticipo: 1000000,
    items: [{ unidad: 'Tracker LTZ <b>Gris</b>', precio: 40000000 }],
  });
  expect(r.status).toBe(201);
  presupuesto = r.body.presupuesto;
});
afterAll(() => sequelize.close());

describe('presupuesto por link', () => {
  test('cada presupuesto tiene su link y la página muestra los datos de la concesionaria y del vendedor', async () => {
    expect(presupuesto.link).toMatch(/\/p\/[A-Za-z0-9_-]{24}$/);
    expect((await api().put('/api/concesionaria').set('Authorization', lucas.auth).send({ nombre: 'X' })).status).toBe(403);
    const k = await api().put('/api/concesionaria').set('Authorization', gerente.auth).send({
      nombre: 'Automotores del Sur', direccion: 'Av. Siempreviva 742', telefono: '291 400-0000', web: 'www.ejemplo.com',
      logo: 'data:image/png;base64,iVBORw0KGgo=', condicionesGenerales: 'a) Condición uno.\nb) Condición dos.',
    });
    expect(k.status).toBe(200);
    expect((await api().put('/api/concesionaria').set('Authorization', gerente.auth).send({ logo: 'javascript:alert(1)' })).status).toBe(400);

    const token = presupuesto.link.split('/p/')[1];
    const r = await api().get(`/p/${token}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-security-policy']).toMatch(/script-src 'nonce-/);
    expect(r.text).toContain('Automotores del Sur');
    expect(r.text).toContain('Av. Siempreviva 742');
    // 0km sin foto: en el lugar de la foto va el logo de la concesionaria.
    expect(r.text).toMatch(/<div class="foto logo"><img src="data:image\/png;base64,iVBORw0KGgo="/);
    expect(r.text).toContain('Lucas Gómez');
    expect(r.text).toContain('https://wa.me/2914123456');
    expect(r.text).toContain('Tracker LTZ &lt;b&gt;Gris&lt;/b&gt;'); // escapado
    // Sin precios: ni precio de lista ni a pagar (los números van en las condiciones comerciales).
    expect(r.text).not.toContain('$40.000.000');
    expect(r.text).not.toMatch(/Precio de lista|A pagar|Tipo de operación/);
    expect(r.text).toContain('Condición dos.');
    expect(r.text).toContain('18 cuotas fijas');
    expect(r.text).toMatch(/Vigente hasta el/);
    expect(r.text).not.toMatch(/Unidad \(/);
    // Abrir la página no cuenta como visto (la vista previa de WhatsApp no corre JavaScript).
    expect((await Presupuesto.findByPk(presupuesto.id)).vistas).toBe(0);

    expect((await api().get('/p/no-existe-este-link-123')).status).toBe(404);
    expect((await api().get('/p/<script>')).status).toBe(404);
  });

  test('cuando el cliente lo abre queda en el historial y le llega el aviso al vendedor', async () => {
    const token = presupuesto.link.split('/p/')[1];
    expect((await api().post(`/p/${token}/visto`)).status).toBe(200);
    const ev = await Evento.findOne({ where: { clienteId: cliente.id, autor: 'Cliente' } });
    expect(ev.detalle).toMatch(/abrió el presupuesto P-\d+ por primera vez/);
    const n = await get(lucas, '/api/notificaciones');
    expect(n.body.noLeidas).toBe(1);
    expect(n.body.notificaciones[0]).toMatchObject({ tipo: 'Presupuesto visto', clienteId: cliente.id });
    expect(n.body.notificaciones[0].texto).toMatch(/Diego Oliver vio el presupuesto P-\d+\./);
    expect(enviados.at(-1)).toMatchObject({ asunto: expect.stringMatching(/Diego Oliver vio el presupuesto/) });
    // El gerente no recibe el aviso del vendedor.
    expect((await get(gerente, '/api/notificaciones')).body.noLeidas).toBe(0);

    // Si recarga enseguida, se cuenta pero no se vuelve a avisar.
    await api().post(`/p/${token}/visto`);
    expect((await Presupuesto.findByPk(presupuesto.id)).vistas).toBe(2);
    expect(await Notificacion.count()).toBe(1);
    // Pasado un rato, sí.
    await Presupuesto.update({ ultimaVistaEn: new Date(Date.now() - 3600000) }, { where: { id: presupuesto.id } });
    await api().post(`/p/${token}/visto`);
    expect(await Notificacion.count()).toBe(2);
    expect((await Evento.findAll({ where: { clienteId: cliente.id, autor: 'Cliente' } })).at(-1).detalle).toMatch(/\(vez 3\)/);

    expect((await post(lucas, '/api/notificaciones/leidas')).status).toBe(200);
    expect((await get(lucas, '/api/notificaciones')).body.noLeidas).toBe(0);
    // El presupuesto muestra cuántas veces lo vio.
    const g = await get(lucas, `/api/clientes/${cliente.id}/gestiones`);
    expect(g.body.presupuestos[0]).toMatchObject({ vistas: 3 });
  });

  test('la vigencia es de 48 hs y la pone el sistema', async () => {
    const r = await post(lucas, `/api/clientes/${cliente.id}/presupuestos`, { unidadTipo: '0km', validoHasta: '2099-01-01', items: [{ unidad: 'Onix', precio: 1 }] });
    const enDosDias = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(Date.now() + 48 * 3600000));
    expect(r.body.presupuesto.validoHasta).toBe(enDosDias);
  });

  test('Gerencia carga el celular del vendedor', async () => {
    const r = await api().patch(`/api/usuarios/${lucas.u.id}`).set('Authorization', gerente.auth).send({ telefono: '291 499-8877' });
    expect(r.status).toBe(200);
    expect(r.body.usuario.telefono).toBe('291 499-8877');
    expect((await api().patch(`/api/usuarios/${lucas.u.id}`).set('Authorization', gerente.auth).send({ telefono: '123' })).status).toBe(400);
  });

  test('cualquier rol sube fotos del 0km y la primera (la del frente) sale en el presupuesto', async () => {
    const { Unidad } = require('../src/db');
    const u = await Unidad.create({ vin: '8AP359A1DTU123456', motor: '552A12345678', modelo: 'Cronos', version: 'Drive 1.3', categoria: 'Auto', color: 'Gris', anio: 2026, costo: 24500000, precio: 28500000, estado: 'Disponible' });
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
    const recepcion = await crearUsuario('recepcion', 'Paula Vega');
    const f = await api().post(`/api/stock/0km/${u.id}/fotos`).set('Authorization', recepcion.auth).attach('fotos', PNG, 'frente.png').attach('fotos', PNG, 'lateral.png');
    expect(f.status).toBe(201);
    expect(f.body.fotos).toHaveLength(2);
    const ficha = await get(lucas, `/api/stock/0km/${u.id}`);
    expect(ficha.body.unidad?.galeria || ficha.body.galeria).toHaveLength(2);
    const r = await post(lucas, `/api/clientes/${cliente.id}/presupuestos`, { unidadTipo: '0km', validoHasta: enUnaSemana(), items: [{ unidadId: u.id }] });
    expect(r.status).toBe(201);
    const pag = await api().get(`/p/${r.body.presupuesto.link.split('/p/')[1]}`);
    expect(pag.text).toMatch(new RegExp(`<div class="foto"><img src="/api/fotos/${f.body.fotos[0].id}\\?exp=`));
  });

  test('sin logo ni foto, en el lugar de la foto va el nombre de la concesionaria', async () => {
    const r = await api().get(`/p/${presupuesto.link.split('/p/')[1]}`);
    expect(r.text).toMatch(/<div class="foto logo"><span class="nomk">Concesionaria Demo<\/span>/);
  });

  test('el link vencido avisa que no está vigente', async () => {
    await Presupuesto.update({ validoHasta: '2020-01-01' }, { where: { id: presupuesto.id } });
    const r = await api().get(`/p/${presupuesto.link.split('/p/')[1]}`);
    expect(r.text).toMatch(/Venció el 1 de enero/);
  });
});
