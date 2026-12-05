const crypto = require('crypto');
const request = require('supertest');
const { sequelize, Cliente, Unidad, MensajeWA, Alerta, Auditoria } = require('../src/db');
const { crearApp } = require('../src/app');
const { procesarPendientes } = require('../src/whatsapp/servicio');
const webhookRouter = require('../src/whatsapp/webhook');

const app = crearApp();
const { crearUsuario } = require('./helpers');
let CAJA, VENDEDOR;

const respuestaMeta = (id = 'wamid.ABC123') => ({ ok: true, status: 200, json: async () => ({ messages: [{ id }] }) });
const errorMeta = (status, code, message) => ({ ok: false, status, json: async () => ({ error: { code, message } }) });

function firmar(body) {
  const raw = JSON.stringify(body);
  return { raw, firma: 'sha256=' + crypto.createHmac('sha256', 'secreto-de-prueba').update(raw).digest('hex') };
}
const webhookEstado = (id, status, extra = {}) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id, status, timestamp: '1763080000', ...extra }] } }] }],
});

let carla; let strada;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  CAJA = (await crearUsuario('caja', 'Andrea López')).auth;
  const vend = await crearUsuario('vendedor', 'Lucas Gómez');
  VENDEDOR = vend.auth;
  carla = await Cliente.create({ nombre: 'Carla Medina', telefono: '291 412-0045', telefonoNormalizado: '5492914120045', vendedorId: vend.u.id, estado: 'Venta informada' });
  strada = await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'Strada', version: 'Volcano', categoria: 'Utilitario', color: 'Negro', precio: 31800000, estado: 'Disponible' });
  global.fetch = jest.fn().mockResolvedValue(respuestaMeta());
});
afterAll(() => sequelize.close());

const registrarSeña = (extra = {}, usuario = CAJA) => request(app).post('/api/pagos').set('Authorization', usuario)
  .send({ clienteId: carla.id, concepto: 'Seña', monto: 1200000, medio: 'Transferencia', unidadTipo: '0km', unidadId: strada.id, ...extra });

test('Caja registra la seña y el cliente recibe el WhatsApp con la plantilla correcta', async () => {
  const res = await registrarSeña();
  expect(res.status).toBe(201);
  expect(res.body.whatsapp).toMatchObject({ estado: 'enviado', telefono: '5492914120045' });

  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, opts] = fetch.mock.calls[0];
  expect(url).toBe('https://graph.facebook.com/v21.0/123456789/messages');
  expect(opts.headers.Authorization).toBe('Bearer token-de-prueba');
  const body = JSON.parse(opts.body);
  expect(body).toMatchObject({ messaging_product: 'whatsapp', to: '5492914120045', type: 'template' });
  expect(body.template.name).toBe('confirmacion_pago');
  expect(body.template.components[0].parameters.map((p) => p.text)).toEqual([
    'Carla', 'Concesionaria Demo', 'seña', '$1.200.000', 'Strada Volcano Negro', 'R-000001', '291 400-0000',
  ]);

  const msg = await MensajeWA.findOne();
  expect(msg).toMatchObject({ estado: 'enviado', waId: 'wamid.ABC123', intentos: 1 });
  expect(await Auditoria.count({ where: { accion: 'Confirmación de pago enviada' } })).toBe(1);
});

test('sin login no se puede registrar un pago', async () => {
  const res = await request(app).post('/api/pagos').send({ clienteId: carla.id, concepto: 'Seña', monto: 1, medio: 'x', unidad: 'y' });
  expect(res.status).toBe(401);
  expect(fetch).not.toHaveBeenCalled();
});

test('el pago queda a nombre del usuario logueado', async () => {
  const { body } = await registrarSeña();
  expect(body.pago.registradoPor).toBe('Andrea López');
});

test('la seña en Caja confirma la venta informada: el cliente pasa a Reservado', async () => {
  await registrarSeña();
  await carla.reload();
  expect(carla.estado).toBe('Reservado');
});

test('el vendedor no puede registrar pagos ni disparar mensajes', async () => {
  const res = await registrarSeña({}, VENDEDOR);
  expect(res.status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

test('si Meta está caído, el pago queda guardado y la cola reintenta sola', async () => {
  fetch.mockResolvedValueOnce(errorMeta(503, 2, 'Service unavailable'));
  const res = await registrarSeña();
  expect(res.status).toBe(201);
  expect(res.body.whatsapp.estado).toBe('pendiente');

  const msg = await MensajeWA.findOne();
  expect(msg.intentos).toBe(1);
  expect(msg.proximoIntento.getTime()).toBeGreaterThan(Date.now());

  await msg.update({ proximoIntento: new Date(Date.now() - 1000) }); // ya pasó el tiempo de espera
  await procesarPendientes();
  await msg.reload();
  expect(msg.estado).toBe('enviado');
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('un error definitivo (plantilla inexistente) no reintenta y genera alerta', async () => {
  fetch.mockResolvedValueOnce(errorMeta(404, 132001, 'Template name does not exist'));
  const res = await registrarSeña();
  expect(res.body.whatsapp.estado).toBe('fallido');
  const alerta = await Alerta.findOne({ where: { tipo: 'WhatsApp de pago sin enviar' } });
  expect(alerta.detalle).toMatch(/Carla Medina/);
  await procesarPendientes();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('teléfono inválido: no se manda a cualquier número, se alerta para llamar', async () => {
  await carla.update({ telefono: '455-1201' });
  const res = await registrarSeña();
  expect(res.status).toBe(201);
  expect(res.body.whatsapp.estado).toBe('fallido');
  expect(fetch).not.toHaveBeenCalled();
  expect(await Alerta.count({ where: { tipo: 'WhatsApp de pago sin enviar' } })).toBe(1);
});

test('pago de un tercero: además del WhatsApp, alerta para administración', async () => {
  await registrarSeña({ pagador: 'Automotores Del Sur SRL' });
  expect(await Alerta.count({ where: { tipo: 'Pago de un tercero' } })).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('nunca se manda dos veces el mismo aviso, aunque la cola corra de nuevo', async () => {
  await registrarSeña();
  await procesarPendientes();
  await procesarPendientes();
  expect(fetch).toHaveBeenCalledTimes(1);
});

describe('webhook de Meta', () => {
  test('verificación inicial (GET)', async () => {
    const ok = await request(app).get('/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verificar-zn', 'hub.challenge': '777' });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('777');
    const mal = await request(app).get('/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'otro', 'hub.challenge': '777' });
    expect(mal.status).toBe(403);
  });

  test('rechaza eventos sin firma válida', async () => {
    await registrarSeña();
    const res = await request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json')
      .set('x-hub-signature-256', 'sha256=falsa').send(JSON.stringify(webhookEstado('wamid.ABC123', 'read')));
    expect(res.status).toBe(401);
    expect((await MensajeWA.findOne()).estado).toBe('enviado');
  });

  const enviarWebhook = (body) => {
    const { raw, firma } = firmar(body);
    return request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('x-hub-signature-256', firma).send(raw);
  };
  const esperar = () => webhookRouter.esperarProcesamiento();

  test('entregado y leído quedan registrados (y no retrocede si llegan desordenados)', async () => {
    await registrarSeña();
    expect((await enviarWebhook(webhookEstado('wamid.ABC123', 'read'))).status).toBe(200);
    await esperar();
    await enviarWebhook(webhookEstado('wamid.ABC123', 'delivered'));
    await esperar();
    const msg = await MensajeWA.findOne();
    expect(msg.estado).toBe('leido');
    expect(msg.entregadoEn).toBeTruthy();
    expect(msg.leidoEn).toBeTruthy();
  });

  test('si Meta no lo pudo entregar, se marca fallido y se alerta', async () => {
    await registrarSeña();
    await enviarWebhook(webhookEstado('wamid.ABC123', 'failed', { errors: [{ code: 131026, title: 'Message undeliverable' }] }));
    await esperar();
    expect((await MensajeWA.findOne()).estado).toBe('fallido');
    expect(await Alerta.count({ where: { tipo: 'WhatsApp de pago no entregado' } })).toBe(1);
  });

  test('guarda lo que responde el cliente en su ficha', async () => {
    await enviarWebhook({ entry: [{ changes: [{ value: { messages: [{ from: '5492914120045', id: 'wamid.IN1', type: 'text', text: { body: 'Gracias! Yo dejé 1.500.000' }, timestamp: '1763080100' }] } }] }] });
    await esperar();
    const m = await MensajeWA.findOne({ where: { direccion: 'entrante' } });
    expect(m).toMatchObject({ clienteId: carla.id, texto: 'Gracias! Yo dejé 1.500.000', estado: 'recibido' });
  });
});

// SQLite en memoria no admite dos transacciones a la vez: esta prueba corre contra PostgreSQL (DATABASE_URL).
(process.env.DATABASE_URL ? test : test.skip)('dos pagos simultáneos reciben recibos distintos', async () => {
  const otro = await Cliente.create({ nombre: 'Diego Sosa', telefono: '291 470-3321', telefonoNormalizado: '5492914703321', estado: 'En seguimiento' });
  const cronos = await Unidad.create({ vin: '8AP359A1DTU123459', motor: 'M2', modelo: 'Cronos', color: 'Gris', precio: 28500000, estado: 'Disponible' });
  const [a, b] = await Promise.all([registrarSeña(), registrarSeña({ clienteId: otro.id, unidadId: cronos.id })]);
  expect(a.status).toBe(201);
  expect(b.status).toBe(201);
  expect(a.body.pago.recibo).not.toBe(b.body.pago.recibo);
});

(process.env.DATABASE_URL ? test : test.skip)('dos cajas señando la misma unidad a la vez: una sola reserva', async () => {
  const otro = await Cliente.create({ nombre: 'Diego Sosa', telefono: '291 470-3321', telefonoNormalizado: '5492914703321', estado: 'En seguimiento' });
  const r = await Promise.all([registrarSeña(), registrarSeña({ clienteId: otro.id })]);
  expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
  expect((await Unidad.findByPk(strada.id)).estado).toBe('Reservada');
});

test('cada pago tiene su propio recibo', async () => {
  const a = await registrarSeña();
  const b = await registrarSeña({ concepto: 'Saldo', monto: 5000000 });
  expect([a.body.pago.recibo, b.body.pago.recibo]).toEqual(['R-000001', 'R-000002']);
});

test('estado del aviso visible para Caja / Gerencia', async () => {
  const { body } = await registrarSeña();
  const res = await request(app).get(`/api/pagos/${body.pago.id}/whatsapp`).set('Authorization', CAJA);
  expect(res.body[0]).toMatchObject({ plantilla: 'confirmacion_pago', estado: 'enviado', intentos: 1 });
});
