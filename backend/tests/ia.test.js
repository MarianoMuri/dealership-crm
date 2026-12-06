const crypto = require('crypto');
const request = require('supertest');
const config = require('../src/config');
const {
  sequelize, Cliente, Unidad, Usado, MensajeWA, Alerta, Evento, ResumenDiario, Auditoria, Pago,
} = require('../src/db');
const { crearApp } = require('../src/app');
const antifraude = require('../src/ia/antifraude');
const webhookRouter = require('../src/whatsapp/webhook');
const mail = require('../src/mail');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const TEL = '5492914120045';

let guion; let pedidos;
const json = (status, cuerpo) => ({ ok: status < 300, status, json: async () => cuerpo, headers: { get: () => null } });
const responder = (input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name: 'responder', input }] });
const consulta = (name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `tu_${name}`, name, input }] });
const texto = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
function fetchFalso(url, op = {}) {
  if (url.startsWith('https://api.anthropic.com')) { pedidos.push(JSON.parse(op.body)); const r = guion.shift(); return Promise.resolve(r?.status ? json(r.status, { error: { message: 'x' } }) : json(200, r || texto(''))); }
  if (url.endsWith('/messages')) return Promise.resolve(json(200, { messages: [{ id: `wamid.${Math.random()}` }] }));
  return Promise.resolve(json(404, {}));
}
const resultado = (pedido) => JSON.parse(pedido.messages.at(-1).content.find((b) => b.type === 'tool_result').content);
function webhook(t) {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { messages: [{ from: TEL, id: `wamid.in.${Math.random()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: t } }] } }] }] });
  const firma = 'sha256=' + crypto.createHmac('sha256', 'secreto-de-prueba').update(raw).digest('hex');
  return request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('x-hub-signature-256', firma).send(raw).then(() => webhookRouter.esperarProcesamiento());
}
const como = (q) => ({
  get: (u) => request(app).get(u).set('Authorization', q.auth),
  post: (u, b) => request(app).post(u).set('Authorization', q.auth).send(b),
});

let gerente; let duenio; let lucas; let usados; let caja; let carla;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  Object.assign(config.ia, { apiKey: 'sk-test', esperaMs: 10 });
  guion = []; pedidos = [];
  global.fetch = jest.fn(fetchFalso);
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  duenio = await crearUsuario('duenio', 'Valeria Ortiz');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  usados = await crearUsuario('usados', 'Pablo Tasador');
  caja = await crearUsuario('caja', 'Andrea López');
  carla = await Cliente.create({ nombre: 'Carla Medina', telefono: '291 412-0045', telefonoNormalizado: TEL, vendedorId: lucas.u.id, estado: 'En seguimiento', tieneUsado: false, interes: 'SUV', ultimoMensajeEn: new Date() });
});
afterAll(async () => { config.ia.apiKey = ''; await sequelize.close(); });

describe('2. encuesta postventa con IA', () => {
  async function conEncuestaEnviada() {
    await MensajeWA.create({ plantilla: 'encuesta_postventa', telefono: TEL, estado: 'enviado', clienteId: carla.id, parametros: [] });
  }
  test('un comentario conforme no genera alerta', async () => {
    await conEncuestaEnviada();
    guion = [responder({ conforme: true, pagoFueraDeCaja: false, gravedad: 'baja', categoria: 'otro', resumen: 'Contenta con la compra' })];
    await webhook('Todo excelente, Lucas un genio');
    expect(await Alerta.count()).toBe(0);
    expect((await carla.reload()).encuestaRespuesta).toBe('Todo excelente, Lucas un genio');
  });
  test('si menciona un pago fuera de Caja, la alerta es la grave', async () => {
    await conEncuestaEnviada();
    guion = [responder({ conforme: false, pagoFueraDeCaja: true, gravedad: 'alta', categoria: 'pago fuera de caja', resumen: 'Dice que le dio efectivo al vendedor' })];
    await webhook('Bien, aunque le di 300 mil en mano a Lucas para la patente');
    const a = await Alerta.findOne();
    expect(a.tipo).toBe('Posible pago fuera de Caja');
    expect(a.detalle).toMatch(/vendedor Lucas Gómez.*Gravedad alta/);
  });
  test('sin IA, como antes: todo lo que no es "Muy bien" alerta', async () => {
    config.ia.apiKey = '';
    await conEncuestaEnviada();
    await webhook('Todo excelente');
    expect((await Alerta.findOne()).tipo).toBe('Encuesta postventa con reclamo');
  });
});

describe('6. mensajes de clientes que atiende una persona', () => {
  test('lo pone en la agenda del vendedor y alerta si habla de pagar por fuera', async () => {
    guion = [responder({ tipo: 'pago', pagoFueraDeCaja: true, urgente: true, resumen: 'Pregunta si transfiere la seña a la cuenta de Lucas' })];
    await webhook('Hola, ¿la seña se la transfiero a la cuenta de Lucas como me dijo?');
    await carla.reload();
    expect(carla.proximaAccion).toMatch(/Responder WhatsApp: Pregunta si transfiere/);
    expect((await Alerta.findOne()).tipo).toBe('Posible pago fuera de Caja');
    expect(await Evento.count({ where: { autor: 'IA' } })).toBe(1);
    expect(pedidos[0].tool_choice).toEqual({ type: 'tool', name: 'responder' });
  });
  test('una consulta común solo queda en la agenda', async () => {
    guion = [responder({ tipo: 'consulta', pagoFueraDeCaja: false, urgente: false, resumen: 'Pregunta el horario' })];
    await webhook('¿A qué hora abren el sábado?');
    expect(await Alerta.count()).toBe(0);
  });
});

describe('1. resumen diario', () => {
  test('con IA prioriza; se guarda y se manda por mail a Dueño y Gerencia una sola vez', async () => {
    const ayer = antifraude.diaAnterior(antifraude.diaAR());
    const enAyer = new Date(`${ayer}T15:00:00-03:00`);
    await Pago.create({ recibo: 'R-000001', concepto: 'Seña', monto: 500000, medio: 'Efectivo', unidad: 'SUV', clienteId: carla.id, pagador: 'Jorge Medina', pagaTercero: true, registradoPor: 'Andrea López', createdAt: enAyer });
    await Alerta.create({ tipo: 'Pago de un tercero', detalle: 'Jorge Medina pagó por Carla', createdAt: enAyer });
    guion = [responder({ prioridades: ['Llamar a Carla Medina: pagó un tercero (Jorge Medina, $500.000).'], numeros: '1 pago por $500.000.' })];
    const antes = mail.enviados.length;
    const r = await antifraude.resumenProgramado(new Date(`${antifraude.diaAR()}T09:00:00-03:00`));
    expect(r).toMatchObject({ fecha: ayer, conIA: true, enviado: true });
    expect(r.texto).toMatch(/Para mirar primero:\n1\. Llamar a Carla Medina/);
    const datos = JSON.parse(pedidos[0].messages[0].content[0].text.split('\n').slice(1).join('\n'));
    expect(datos.pagos).toMatchObject({ cantidad: 1, total: 500000 });
    expect(mail.enviados.slice(antes).map((m) => m.para).sort()).toEqual([duenio.email, gerente.email].sort());
    expect(await antifraude.resumenProgramado(new Date(`${antifraude.diaAR()}T10:00:00-03:00`))).toBeNull();
  });
  test('antes de las 8 no sale; sin IA sale igual con los datos en limpio', async () => {
    expect(await antifraude.resumenProgramado(new Date(`${antifraude.diaAR()}T07:30:00-03:00`))).toBeNull();
    config.ia.apiKey = '';
    const r = await antifraude.generarResumen(antifraude.diaAnterior(antifraude.diaAR()));
    expect(r.conIA).toBe(false);
    expect(r.texto).toMatch(/Pagos en Caja: 0/);
    expect((await como(gerente).get('/api/ia/resumen-diario')).body.resumen.texto).toMatch(/Resumen del/);
    expect((await como(lucas).get('/api/ia/resumen-diario')).status).toBe(403);
  });
});

describe('3. patrones por vendedor', () => {
  test('manda los indicadores de cada vendedor y devuelve los hallazgos', async () => {
    await Cliente.create({ nombre: 'Ana Ruiz', telefono: '291 400-1111', vendedorId: lucas.u.id, estado: 'No compró', tieneUsado: true, usadoPatente: 'AA 111 BB', motivoNoCompra: 'Precio' });
    guion = [responder({ vendedores: [{ vendedor: 'Lucas Gómez', nivel: 'atención', hallazgos: ['1 de 2 clientes con usado no compró'], sugerencia: 'Revisar' }], general: 'Pocos datos.' })];
    const r = await como(duenio).get('/api/ia/patrones');
    expect(r.body.vendedores[0]).toMatchObject({ vendedor: 'Lucas Gómez', nivel: 'atención' });
    const enviado = JSON.parse(pedidos[0].messages[0].content[0].text.split('\n').slice(1).join('\n'));
    expect(enviado[0]).toMatchObject({ vendedor: 'Lucas Gómez', clientes: 2, noComproConUsado: 1 });
    expect((await como(lucas).get('/api/ia/patrones')).status).toBe(403);
  });
});

describe('4 y 5. ayuda para el vendedor', () => {
  test('resume la ficha, sugiere el próximo paso y un mensaje, con el stock que coincide', async () => {
    await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'SUV Turbo', categoria: 'Auto', color: 'Negro', costo: 1, precio: 45900000, estado: 'Disponible' });
    guion = [responder({ resumen: 'Busca SUV.', proximoPaso: 'Mandarle la SUV Turbo', cuando: 'Hoy', mensaje: 'Hola Carla, ¿te paso la SUV Turbo?' })];
    const r = await como(lucas).post(`/api/ia/clientes/${carla.id}/ayuda`);
    expect(r.body).toMatchObject({ proximoPaso: 'Mandarle la SUV Turbo', ventanaAbierta: true });
    const datos = JSON.parse(pedidos[0].messages[0].content[0].text.split('\n').slice(1).join('\n'));
    expect(datos.stockQueCoincide[0]).toMatchObject({ modelo: 'SUV Turbo', precio: 45900000 });
    expect(JSON.stringify(datos)).not.toContain('291 412'); // no se manda el teléfono
    const otro = await crearUsuario('vendedor', 'Sofía Díaz');
    expect((await como(otro).post(`/api/ia/clientes/${carla.id}/ayuda`)).status).toBe(404);
  });
  test('sin IA responde 503 con un mensaje claro', async () => {
    config.ia.apiKey = '';
    const r = await como(lucas).post(`/api/ia/clientes/${carla.id}/ayuda`);
    expect(r.status).toBe(503);
  });
});

describe('7. documentos con foto', () => {
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);
  test('lee la foto y normaliza la patente; la foto no se guarda', async () => {
    guion = [responder({ tipoDocumento: 'cédula de identificación', patente: 'ab123cd', marca: 'Volkswagen', modelo: 'Gol Trend', anio: 2018, titular: 'Juan Pérez', motor: 'cfz123' })];
    const r = await request(app).post('/api/ia/documento').set('Authorization', usados.auth).attach('foto', jpg, 'cedula.jpg');
    expect(r.body).toMatchObject({ patente: 'AB 123 CD', modelo: 'Gol Trend', titular: 'Juan Pérez', motor: 'CFZ123' });
    expect(pedidos[0].messages[0].content[0]).toMatchObject({ type: 'image', source: { media_type: 'image/jpeg' } });
    expect(await Auditoria.findOne({ where: { accion: 'Documento leído con IA' } })).toBeTruthy();
  });
  test('rechaza lo que no es una imagen y los roles que no cargan documentos', async () => {
    expect((await request(app).post('/api/ia/documento').set('Authorization', usados.auth).attach('foto', Buffer.from('%PDF-1.4 hola mundo'), 'a.pdf')).status).toBe(400);
    expect((await request(app).post('/api/ia/documento').set('Authorization', lucas.auth).attach('foto', jpg, 'c.jpg')).status).toBe(403);
  });
});

describe('8. precio de toma', () => {
  test('usa las tomas propias comparables y la relación con el mercado', async () => {
    await Usado.create({ patente: 'AC 123 BD', modelo: 'Gol Trend', anio: 2017, km: 90000, costo: 8000000, mercado: 10000000, precio: 10000000, titular08: 'Concesionaria', origen: 'Compra directa', estado: 'Vendido', precioVenta: 9800000, ingresoEn: new Date(Date.now() - 20 * 864e5), vendidoEn: new Date() });
    guion = [responder({ tomaMinima: 8200000, tomaMaxima: 8800000, ventaSugerida: 10500000, confianza: 'media', razones: ['La última toma fue el 80% del mercado'] })];
    const r = await como(gerente).post('/api/ia/precio-toma', { modelo: 'gol trend', anio: 2018, km: 85000, mercado: 10800000 });
    expect(r.body).toMatchObject({ tomaMinima: 8200000, confianza: 'media', comparables: 1, tomaPromedioComoPorcentajeDelMercado: 80 });
    const datos = JSON.parse(pedidos[0].messages[0].content[0].text.split('\n').slice(1).join('\n'));
    expect(datos.comparablesPropios[0]).toMatchObject({ toma: 8000000, precioVenta: 9800000, diasHastaVender: 20 });
    // La toma la decide Gerencia: ni el vendedor ni el perito la piden
    expect((await como(lucas).post('/api/ia/precio-toma', { modelo: 'Gol' })).status).toBe(403);
    expect((await como(usados).post('/api/ia/precio-toma', { modelo: 'Gol' })).status).toBe(403);
  });
});

describe('9. preguntas en lenguaje común', () => {
  test('usa consultas de solo lectura y responde', async () => {
    await Pago.create({ recibo: 'R-000001', concepto: 'Seña', monto: 500000, medio: 'Efectivo', unidad: 'SUV', clienteId: carla.id, pagador: 'Carla Medina', pagaTercero: false, registradoPor: 'Andrea López' });
    const hoy = antifraude.diaAR();
    guion = [consulta('pagos', { desde: hoy, hasta: hoy }), texto('Hoy entró un pago de $500.000 en efectivo.')];
    const r = await como(duenio).post('/api/ia/preguntar', { pregunta: '¿Cuánta plata entró hoy en Caja?' });
    expect(r.body).toEqual({ respuesta: 'Hoy entró un pago de $500.000 en efectivo.', consultas: ['pagos'] });
    expect(resultado(pedidos[1])).toMatchObject({ cantidad: 1, total: 500000, porMedio: { Efectivo: 500000 } });
    expect(pedidos[0].tools.map((t) => t.name)).toEqual(['ventas', 'pagos', 'clientes', 'stock', 'descuentos', 'alertas', 'comisiones', 'vendedores']);
    expect((await como(caja).post('/api/ia/preguntar', { pregunta: '¿Cuánto vendimos?' })).status).toBe(403);
  });
  test('si la IA falla, 502 con el motivo', async () => {
    guion = [{ status: 400 }];
    const r = await como(duenio).post('/api/ia/preguntar', { pregunta: '¿Cuánto vendimos?' });
    expect(r.status).toBe(502);
  });
});

describe('ajustes', () => {
  test('Gerencia puede apagar las funciones de IA del equipo', async () => {
    expect((await request(app).put('/api/ia/estado').set('Authorization', gerente.auth).send({ funciones: false })).body.disponible).toBe(false);
    expect((await como(lucas).post(`/api/ia/clientes/${carla.id}/ayuda`)).status).toBe(503);
    expect((await ResumenDiario.count())).toBe(0);
  });
});
