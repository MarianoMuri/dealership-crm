const crypto = require('crypto');
const request = require('supertest');
const { Op } = require('sequelize');
const config = require('../src/config');
const { sequelize, Cliente, Unidad, MensajeWA, Alerta, Evento } = require('../src/db');
const { crearApp } = require('../src/app');
const { procesarPendientes } = require('../src/whatsapp/servicio');
const webhookRouter = require('../src/whatsapp/webhook');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const post = (q, url, body) => request(app).post(url).set('Authorization', q.auth).send(body);
const put = (q, url, body) => request(app).put(url).set('Authorization', q.auth).send(body);

function webhook(mensaje) {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { messages: [mensaje] } }] }] });
  const firma = 'sha256=' + crypto.createHmac('sha256', 'secreto-de-prueba').update(raw).digest('hex');
  return request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('x-hub-signature-256', firma).send(raw)
    .then(() => webhookRouter.esperarProcesamiento());
}
const boton = (texto, id = `wamid.in.${Math.random()}`) => ({ from: '5492914120045', id, timestamp: '1763080000', type: 'button', button: { text: texto, payload: texto } });
const textoLibre = (texto) => ({ from: '5492914120045', id: `wamid.in.${Math.random()}`, timestamp: '1763080000', type: 'text', text: { body: texto } });

let recepcion; let caja; let admin; let gerente; let lucas;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${Math.random()}` }] }) });
  recepcion = await crearUsuario('recepcion', 'Paula Recepción');
  caja = await crearUsuario('caja', 'Andrea López');
  admin = await crearUsuario('admin', 'Laura Sosa');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
});
afterEach(() => { config.whatsapp.bienvenida = true; config.whatsapp.encuestaDias = 3; });
afterAll(() => sequelize.close());

describe('WhatsApp de bienvenida', () => {
  test('al cargar un cliente le llega quién lo atiende y que se paga solo en Caja', async () => {
    const r = await post(recepcion, '/api/clientes', { nombre: 'Carla Medina', telefono: '291 412-0045', origen: 'Salón', tieneUsado: false });
    expect(r.status).toBe(201);
    const msg = await MensajeWA.findOne({ where: { plantilla: 'bienvenida' } });
    expect(msg).toMatchObject({ estado: 'pendiente', telefono: '5492914120045', clienteId: r.body.cliente.id });
    expect(msg.parametros.slice(0, 3)).toEqual(['Carla', 'Concesionaria Demo', 'Lucas']);
    await procesarPendientes();
    expect((await msg.reload()).estado).toBe('enviado');
    const cuerpo = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(cuerpo.template.name).toBe('bienvenida');
  });

  test('se puede apagar con WA_BIENVENIDA=false', async () => {
    config.whatsapp.bienvenida = false;
    await post(recepcion, '/api/clientes', { nombre: 'Carla Medina', telefono: '291 412-0045', origen: 'Salón', tieneUsado: false });
    expect(await MensajeWA.count({ where: { plantilla: 'bienvenida' } })).toBe(0);
  });
});

describe('encuesta postventa', () => {
  let carla;
  /** Venta completa de un 0km hasta la entrega. */
  async function ventaEntregada() {
    carla = await Cliente.create({ nombre: 'Carla Medina', telefono: '291 412-0045', telefonoNormalizado: '5492914120045', vendedorId: lucas.u.id, estado: 'Venta informada', tieneUsado: false });
    const u = await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'Strada', version: 'Volcano', categoria: 'Utilitario', color: 'Negro', precio: 31800000, estado: 'Disponible' });
    await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Seña', monto: 1800000, medio: 'Transferencia', unidadTipo: '0km', unidadId: u.id });
    await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 30000000, medio: 'Transferencia' });
    await post(caja, '/api/caja/facturas', { clienteId: carla.id, condicionIva: 'Consumidor final', documento: '30123456' });
    for (const k of ['boleto', 'certificado', 'f01', 'registro', 'seguro']) await put(admin, `/api/ventas/${carla.id}/documentacion/${k}`, { completo: true });
    await put(admin, `/api/ventas/${carla.id}/documentacion/dominio`, { completo: true, valor: 'AF123BC' });
    await new Promise((r) => setTimeout(r, 15));
    await post(admin, `/api/caja/estado-cuenta/${carla.id}/enviar`);
    const r = await post(gerente, `/api/ventas/${carla.id}/entregar`);
    expect(r.status).toBe(200);
  }
  /** Simula que pasaron los días y corre la cola. */
  async function pasanLosDias() {
    await MensajeWA.update({ proximoIntento: new Date(Date.now() - 1000) }, { where: { plantilla: 'encuesta_postventa' } });
    await procesarPendientes();
  }

  test('se programa al entregar y sale recién a los días configurados', async () => {
    await ventaEntregada();
    const enc = await MensajeWA.findOne({ where: { plantilla: 'encuesta_postventa' } });
    expect(enc.estado).toBe('pendiente');
    const dias = (new Date(enc.proximoIntento) - Date.now()) / (24 * 3600 * 1000);
    expect(dias).toBeGreaterThan(2.9);
    expect(dias).toBeLessThan(3.1);
    expect(enc.parametros).toEqual(['Carla', expect.stringContaining('Strada'), 'Concesionaria Demo', 'Lucas']);

    await procesarPendientes();
    expect((await enc.reload()).estado).toBe('pendiente'); // todavía no
    await pasanLosDias();
    expect((await enc.reload()).estado).toBe('enviado');
  });

  test('"Muy bien" queda en la ficha sin alertas', async () => {
    await ventaEntregada();
    await pasanLosDias();
    await webhook(boton('Muy bien'));
    expect((await carla.reload()).encuestaRespuesta).toBe('Muy bien');
    expect(await Alerta.count({ where: { tipo: 'Encuesta postventa con reclamo' } })).toBe(0);
    expect(await Evento.count({ where: { clienteId: carla.id, detalle: { [Op.like]: '%encuesta%' } } })).toBe(1);
  });

  test('"Mal" o un comentario le llegan al Dueño como alerta, con el vendedor', async () => {
    await ventaEntregada();
    await pasanLosDias();
    await webhook(textoLibre('Le dejé 500 mil al vendedor en efectivo y no figura'));
    const a = await Alerta.findOne({ where: { tipo: 'Encuesta postventa con reclamo' } });
    expect(a.detalle).toMatch(/Carla Medina \(vendedor Lucas Gómez\).*500 mil/);
    // solo cuenta la primera respuesta
    await webhook(boton('Muy bien'));
    expect((await carla.reload()).encuestaRespuesta).toMatch(/500 mil/);
    expect(await Alerta.count({ where: { tipo: 'Encuesta postventa con reclamo' } })).toBe(1);
  });

  test('un mensaje antes de que salga la encuesta no se toma como respuesta', async () => {
    await ventaEntregada();
    await webhook(boton('Mal'));
    expect((await carla.reload()).encuestaRespuesta).toBeNull();
    expect(await Alerta.count({ where: { tipo: 'Encuesta postventa con reclamo' } })).toBe(0);
  });

  test('con WA_ENCUESTA_DIAS=0 no se manda', async () => {
    config.whatsapp.encuestaDias = 0;
    await ventaEntregada();
    expect(await MensajeWA.count({ where: { plantilla: 'encuesta_postventa' } })).toBe(0);
  });
});
