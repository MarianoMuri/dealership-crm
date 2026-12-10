const crypto = require('crypto');
const request = require('supertest');
const { Op } = require('sequelize');
const config = require('../src/config');
const { sequelize, Cliente, Unidad, MensajeWA, Alerta, Evento, EncuestaVenta } = require('../src/db');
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
afterEach(() => { config.whatsapp.encuestaDias = 3; });
afterAll(() => sequelize.close());

describe('sin mensaje de bienvenida', () => {
  test('al cargar un cliente no se le manda ningún WhatsApp', async () => {
    const r = await post(recepcion, '/api/clientes', { nombre: 'Carla Medina', telefono: '2914120045', origen: 'Salón', tieneUsado: false });
    expect(r.status).toBe(201);
    expect(await MensajeWA.count()).toBe(0);
  });
});

describe('encuesta de venta (link propio, por WhatsApp y mail)', () => {
  let carla;
  const { enviarMailsPendientes } = require('../src/encuestas/servicio'); // eslint-disable-line global-require
  const mail = require('../src/mail'); // eslint-disable-line global-require
  /** Venta completa de un 0km hasta la entrega. */
  async function ventaEntregada(email = 'carla@mail.com') {
    carla = await Cliente.create({ nombre: 'Carla Medina', telefono: '2914120045', telefonoNormalizado: '5492914120045', email, vendedorId: lucas.u.id, estado: 'Venta informada', tieneUsado: false });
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
    return EncuestaVenta.findOne({ where: { clienteId: carla.id } });
  }
  /** Simula que pasaron los días y corre la cola (WhatsApp y mail). */
  async function pasanLosDias(enc) {
    await MensajeWA.update({ proximoIntento: new Date(Date.now() - 1000) }, { where: { plantilla: 'encuesta_venta' } });
    await enc.update({ enviarDesde: new Date(Date.now() - 1000) });
    await procesarPendientes();
    await enviarMailsPendientes();
  }
  const pagina = (token) => request(app).get(`/e/${token}`);
  const responder = (token, d) => request(app).post(`/e/${token}`).type('form').send(d);
  const bien = { experiencia: '9', atencion: '5', entrega: 'si', pagos: 'si' };

  test('se programa al entregar, sale a los días por WhatsApp y por mail con el mismo link', async () => {
    const enc = await ventaEntregada();
    const wa = await MensajeWA.findOne({ where: { plantilla: 'encuesta_venta' } });
    const dias = (new Date(wa.proximoIntento) - Date.now()) / (24 * 3600 * 1000);
    expect(dias).toBeGreaterThan(2.9);
    expect(dias).toBeLessThan(3.1);
    expect(wa.parametros).toEqual(['Carla', expect.stringContaining('Strada'), 'Concesionaria Demo', `${config.appUrl.replace(/\/$/, '')}/e/${enc.token}`]);
    expect(enc.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    mail.enviados.length = 0;
    await enviarMailsPendientes();
    expect(mail.enviados).toHaveLength(0); // todavía no
    await pasanLosDias(enc);
    expect((await wa.reload()).estado).toBe('enviado');
    expect(mail.enviados).toEqual([expect.objectContaining({ para: 'carla@mail.com', texto: expect.stringContaining(`/e/${enc.token}`) })]);
    await enviarMailsPendientes();
    expect(mail.enviados).toHaveLength(1); // una sola vez
  });

  test('todo bien: queda en la ficha, sin alertas, y no se puede responder dos veces', async () => {
    const enc = await ventaEntregada();
    await pasanLosDias(enc);
    const g = await pagina(enc.token);
    expect(g.status).toBe(200);
    expect(g.text).toMatch(/Hola <b>Carla<\/b>/);
    expect(g.text).toMatch(/atención de Lucas/);
    expect(g.headers['content-security-policy']).toMatch(/form-action 'self'/);
    const r = await responder(enc.token, bien);
    expect(r.text).toMatch(/Gracias por responder/);
    expect((await carla.reload()).encuestaRespuesta).toBe('Experiencia 9/10 · atención 5/5 · entrega como le prometieron: sí · todo lo que pagó figura en los recibos: sí');
    expect(await Alerta.count({ where: { tipo: ['Encuesta de venta con reclamo', 'Posible pago fuera de Caja'] } })).toBe(0);
    expect((await responder(enc.token, { ...bien, experiencia: '0' })).text).toMatch(/Ya respondiste/);
    expect((await enc.reload()).experiencia).toBe(9);
    const f = (await request(app).get(`/api/clientes/${carla.id}/encuesta`).set('Authorization', gerente.auth)).body.encuesta;
    expect(f).toMatchObject({ experiencia: 9, atencion: 5, entregaOk: true, pagosOk: true });
    expect(f.token).toBeUndefined();
    expect((await request(app).get(`/api/clientes/${carla.id}/encuesta`).set('Authorization', lucas.auth)).status).toBe(403);
  });

  test('algo mal: alerta a Gerencia; si pagó algo fuera de recibo, alerta de pago fuera de Caja', async () => {
    const enc = await ventaEntregada();
    await pasanLosDias(enc);
    await responder(enc.token, { experiencia: '5', atencion: '2', entrega: 'no', pagos: 'no', comentario: 'Le dejé 500 mil al vendedor en efectivo' });
    const fuera = await Alerta.findOne({ where: { tipo: 'Posible pago fuera de Caja' } });
    expect(fuera.detalle).toMatch(/Carla Medina \(vendedor Lucas Gómez\).*no figura en sus recibos.*500 mil/);
    const rec = await Alerta.findOne({ where: { tipo: 'Encuesta de venta con reclamo' } });
    expect(rec.detalle).toMatch(/experiencia 5\/10 · atención 2\/5 · la entrega no fue como le prometieron · comentario/);
  });

  test('sin responder todo no se guarda; link inexistente o vencido', async () => {
    const enc = await ventaEntregada();
    await pasanLosDias(enc);
    const r = await responder(enc.token, { experiencia: '9' });
    expect(r.status).toBe(422);
    expect(r.text).toMatch(/Te faltó responder/);
    expect((await enc.reload()).respondidaEn).toBeNull();
    expect((await pagina('x'.repeat(32))).status).toBe(404);
    await enc.update({ venceEn: new Date(Date.now() - 1000) });
    expect((await pagina(enc.token)).status).toBe(410);
    expect((await responder(enc.token, bien)).status).toBe(410);
  });

  test('sin mail cargado sale solo por WhatsApp; con WA_ENCUESTA_DIAS=0 no se manda', async () => {
    const enc = await ventaEntregada(null);
    mail.enviados.length = 0;
    await pasanLosDias(enc);
    expect(mail.enviados).toHaveLength(0);
    expect((await MensajeWA.findOne({ where: { plantilla: 'encuesta_venta' } })).estado).toBe('enviado');
  });

  test('con WA_ENCUESTA_DIAS=0 no se programa', async () => {
    config.whatsapp.encuestaDias = 0;
    expect(await ventaEntregada()).toBeNull();
    expect(await MensajeWA.count({ where: { plantilla: 'encuesta_venta' } })).toBe(0);
  });
});
