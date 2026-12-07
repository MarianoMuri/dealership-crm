const crypto = require('crypto');
const request = require('supertest');
const config = require('../src/config');
const {
  sequelize, Cliente, Unidad, Usado, Foto, MensajeWA, Alerta, Evento, LineaFinanciacion,
} = require('../src/db');
const { crearApp } = require('../src/app');
const agente = require('../src/asistente/agente');
const { procesarSeguimientos, avisarIngresoStock } = require('../src/asistente/seguimiento');
const { procesarPendientes } = require('../src/whatsapp/servicio');
const { cuotaFija } = require('../src/asistente/financiacion');
const webhookRouter = require('../src/whatsapp/webhook');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const DIA = 24 * 60 * 60 * 1000;
const TEL = '5492914120045';

// ---------- Simulación de Meta y de Claude ----------
let guion; // respuestas que va a dar "Claude", en orden
let pedidosClaude; let enviadosMeta;
const texto = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }], usage: { input_tokens: 10, output_tokens: 5 } });
const herramienta = (name, input, id = `tu_${Math.random().toString(36).slice(2, 8)}`) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] });
const json = (status, cuerpo, extra = {}) => ({ ok: status < 300, status, json: async () => cuerpo, headers: { get: () => null }, ...extra });

function fetchFalso(url, op = {}) {
  if (url.startsWith('https://api.anthropic.com')) {
    pedidosClaude.push(JSON.parse(op.body));
    const r = guion.shift();
    if (!r) return Promise.resolve(json(200, texto('(sin guion)')));
    if (r.status) return Promise.resolve(json(r.status, { error: { message: r.mensaje || 'error' } }));
    return Promise.resolve(json(200, r));
  }
  if (url.endsWith('/messages')) {
    enviadosMeta.push(JSON.parse(op.body));
    return Promise.resolve(json(200, { messages: [{ id: `wamid.${Math.random()}` }] }));
  }
  if (url.includes('graph.facebook.com') && url.includes('MEDIA')) return Promise.resolve(json(200, { url: 'https://lookaside.test/foto', mime_type: 'image/jpeg', file_size: 3 }));
  if (url === 'https://lookaside.test/foto') return Promise.resolve(json(200, {}, { arrayBuffer: async () => Buffer.from([0xff, 0xd8, 0xff]) }));
  return Promise.resolve(json(404, {}));
}

function webhook(mensajes, nombre = 'Carla Medina') {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: TEL, profile: { name: nombre } }], messages: mensajes } }] }] });
  const firma = 'sha256=' + crypto.createHmac('sha256', 'secreto-de-prueba').update(raw).digest('hex');
  return request(app).post('/webhooks/whatsapp').set('Content-Type', 'application/json').set('x-hub-signature-256', firma).send(raw)
    .then(() => webhookRouter.esperarProcesamiento()).then(() => agente.esperar());
}
let n = 0;
const msg = (t) => ({ from: TEL, id: `wamid.in.${n += 1}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: t } });
const textosEnviados = () => enviadosMeta.filter((m) => m.type === 'text').map((m) => m.text.body);
const resultadoHerramienta = (pedido) => JSON.parse(pedido.messages.at(-1).content.find((b) => b.type === 'tool_result').content);

let gerente; let lucas; let sofia; let suv;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  Object.assign(config.ia, { apiKey: 'sk-test', esperaMs: 15, maxRespuestasHora: 20 });
  guion = []; pedidosClaude = []; enviadosMeta = [];
  global.fetch = jest.fn(fetchFalso);
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  suv = await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'SUV Turbo', version: 'Premier', categoria: 'Auto', color: 'Negro', costo: 38000000, precio: 45900000, estado: 'Disponible' });
});
afterAll(async () => { config.ia.apiKey = ''; await sequelize.close(); });

describe('asistente de ventas por WhatsApp', () => {
  test('un número nuevo crea el lead, busca en stock, califica y responde', async () => {
    guion = [
      herramienta('buscar_stock', { texto: 'SUV' }),
      herramienta('registrar_calificacion', { busca: 'SUV 0km', puntaje: 35, motivo_puntaje: 'Interesado, falta forma de pago' }),
      texto('¡Hola Carla! Tenemos una SUV Turbo Premier 0km a $45.900.000. ¿Cómo pensás pagarla?'),
    ];
    await webhook([msg('Hola, busco una SUV')]);
    const c = await Cliente.findOne({ where: { telefonoNormalizado: TEL } });
    expect(c).toMatchObject({ nombre: 'Carla Medina', origen: 'WhatsApp', asistente: 'ia', estado: 'Lead nuevo', puntaje: 35, interes: 'SUV 0km', vendedorId: null });
    expect(textosEnviados()).toEqual([expect.stringContaining('SUV Turbo')]);
    // El modelo recibe las reglas y las herramientas; el stock nunca incluye costos
    expect(pedidosClaude[0].system[0].text).toContain('Concesionaria Demo');
    expect(pedidosClaude[0].tools.map((t) => t.name)).toContain('derivar_a_vendedor');
    const stock = resultadoHerramienta(pedidosClaude[1]);
    expect(stock.unidades[0]).toMatchObject({ modelo: 'SUV Turbo', precio: 45900000 });
    expect(JSON.stringify(stock)).not.toContain('38000000');
    expect((await MensajeWA.findOne({ where: { direccion: 'saliente' } })).autor).toBe('Asistente');
    expect(c.proximoSeguimientoIA).toBeTruthy();
  });

  test('varios mensajes seguidos se contestan con una sola respuesta', async () => {
    guion = [texto('¡Hola! ¿Qué estás buscando?')];
    // Espera más larga que el resto de los tests: en CI, guardar tres mensajes puede tardar más de 15 ms
    // y la respuesta saldría antes del tercero.
    config.ia.esperaMs = 500;
    try {
      await webhook([msg('Hola'), msg('quería consultar'), msg('por un auto')]);
    } finally { config.ia.esperaMs = 15; }
    expect(pedidosClaude).toHaveLength(1);
    expect(JSON.stringify(pedidosClaude[0].messages)).toContain('por un auto');
  });

  test('listo para comprar: lo deriva por turno, deja de responder y el vendedor ve el resumen', async () => {
    guion = [
      herramienta('registrar_calificacion', { busca: 'SUV Turbo', forma_pago: 'contado', plazo: 'este mes', puntaje: 85, motivo_puntaje: 'Quiere señar' }),
      herramienta('derivar_a_vendedor', { resumen: 'Quiere la SUV Turbo negra, paga contado, compra este mes.', motivo: 'quiere señar' }),
      texto('¡Genial! Te paso con Lucas, que te escribe en un rato.'),
    ];
    await webhook([msg('La quiero, ¿cómo la seño?')]);
    const c = await Cliente.findOne({ where: { telefonoNormalizado: TEL } });
    expect(c).toMatchObject({ asistente: 'vendedor', vendedorId: lucas.u.id, estado: 'Próximo a vender', resumenIA: expect.stringContaining('paga contado') });
    expect(await Evento.findOne({ where: { clienteId: c.id, detalle: { [require('sequelize').Op.like]: 'Derivado a Lucas Gómez%' } } })).toBeTruthy();
    // El cliente vuelve a escribir: ya no contesta el asistente (la IA solo clasifica el mensaje para el vendedor)
    const enviadosAntes = textosEnviados().length;
    await webhook([msg('¿Me confirman?')]);
    expect(pedidosClaude).toHaveLength(4);
    expect(pedidosClaude[3].tool_choice).toEqual({ type: 'tool', name: 'responder' });
    expect(textosEnviados()).toHaveLength(enviadosAntes);
  });

  test('sin stock: avisa al equipo (queda un vendedor responsable) y el asistente sigue', async () => {
    guion = [
      herramienta('buscar_stock', { texto: 'Hilux' }),
      herramienta('avisar_busqueda_sin_stock', { busca: 'pick-up Hilux' }),
      texto('Hoy no tenemos, pero es posible que entre algo similar. Ya le avisé al equipo.'),
    ];
    await webhook([msg('Busco una Hilux')]);
    const c = await Cliente.findOne({ where: { telefonoNormalizado: TEL } });
    expect(resultadoHerramienta(pedidosClaude[1])).toMatchObject({ unidades: [] });
    expect(c).toMatchObject({ asistente: 'ia', vendedorId: lucas.u.id });
    expect(c.calificacion.sinStock).toBe('pick-up Hilux');
  });

  test('lee la foto del título: el usado queda declarado con su patente para el control de fraude', async () => {
    guion = [
      herramienta('registrar_calificacion', { usado: { modelo: 'Gol Trend', anio: 2018, km: 90000, patente: 'ab123cd' }, puntaje: 60, motivo_puntaje: 'Entrega usado' }),
      texto('Gracias, ya tengo los datos de tu Gol Trend 2018 para que lo pueda ver el equipo.'),
    ];
    await webhook([{ from: TEL, id: 'wamid.foto', timestamp: String(Math.floor(Date.now() / 1000)), type: 'image', image: { id: 'MEDIA1', caption: 'el título' } }]);
    const bloques = pedidosClaude[0].messages.at(-1).content;
    expect(bloques[0]).toMatchObject({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg' } });
    const c = await Cliente.findOne({ where: { telefonoNormalizado: TEL } });
    expect(c).toMatchObject({ tieneUsado: true, usadoPatente: 'AB 123 CD', usadoModelo: 'Gol Trend 2018' });
  });

  test('manda fotos de un usado en stock y simula financiación con las tasas de Gerencia', async () => {
    const u = await Usado.create({ patente: 'AC 123 BD', modelo: 'Sedán 1.8', anio: 2020, km: 61000, costo: 11900000, mercado: 14700000, precio: 14700000, titular08: 'Concesionaria', origen: 'Compra directa', estado: 'En stock', fotos: 2 });
    await Foto.create({ usadoId: u.id, archivo: 'a.jpg', tipoMime: 'image/jpeg', bytes: 10, subidaPor: 'x' });
    await Foto.create({ usadoId: u.id, archivo: 'b.jpg', tipoMime: 'image/jpeg', bytes: 10, subidaPor: 'x' });
    await LineaFinanciacion.create({ nombre: 'Prendario 24', tipo: 'Crédito prendario', entidad: 'Banco X', tna: 60, cuotasMax: 24, porcentajeMax: 50, aplicaA: 'ambos' });
    guion = [
      herramienta('enviar_fotos', { id_usado: u.id }),
      herramienta('simular_financiacion', { precio: 14700000, anticipo: 7350000, cuotas: 24, tipo_unidad: 'usado' }),
      texto('Te mandé las fotos. Financiando la mitad, serían 24 cuotas de alrededor de $462.000, sujeto a aprobación.'),
    ];
    await webhook([msg('¿Tenés fotos del sedán? ¿Y en cuotas?')]);
    const imagenes = enviadosMeta.filter((m) => m.type === 'image');
    expect(imagenes).toHaveLength(2);
    expect(imagenes[0].image.link).toMatch(/^http:\/\/crm\.test\/api\/fotos\/\d+\?exp=\d+&firma=/);
    const sim = resultadoHerramienta(pedidosClaude[2]);
    expect(sim.opciones[0]).toMatchObject({ entidad: 'Banco X', cuotas: 24, montoFinanciado: 7350000, cuota: Math.round(cuotaFija(7350000, 60, 24)) });
    expect(sim.aviso).toMatch(/sujetos a aprobación/);
  });

  test('si Claude falla, el cliente recibe un aviso y queda en manos de un vendedor', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    guion = [{ status: 400, mensaje: 'invalid request' }];
    await webhook([msg('Hola')]);
    const c = await Cliente.findOne({ where: { telefonoNormalizado: TEL } });
    expect(c.asistente).toBe('vendedor');
    expect(textosEnviados()).toEqual([expect.stringContaining('te contacta un asesor')]);
    expect(await Alerta.findOne({ where: { tipo: 'Asistente sin respuesta' } })).toBeTruthy();
  });

  test('límite de respuestas por hora: deriva y avisa', async () => {
    config.ia.maxRespuestasHora = 1;
    guion = [texto('Hola!')];
    await webhook([msg('Hola')]);
    await webhook([msg('otra')]);
    expect(pedidosClaude).toHaveLength(1);
    expect((await Cliente.findOne()).asistente).toBe('vendedor');
    expect(await Alerta.count({ where: { tipo: 'Asistente: límite de respuestas' } })).toBe(1);
  });

  test('pide no recibir más mensajes: se cierra, no se le hace seguimiento; si vuelve a escribir, se reabre', async () => {
    guion = [herramienta('cerrar_lead', { motivo: 'Otro', detalle: 'pidió la baja', no_contactar: true }), texto('Listo, no te vamos a escribir más.')];
    await webhook([msg('BAJA')]);
    let c = await Cliente.findOne();
    expect(c).toMatchObject({ estado: 'No compró', noContactar: true, proximoSeguimientoIA: null });
    expect((await procesarSeguimientos()).enviados).toBe(0);
    guion = [texto('¡Hola de nuevo! ¿En qué te ayudo?')];
    await webhook([msg('Hola, ahora sí quiero ver autos')]);
    c = await c.reload();
    expect(c).toMatchObject({ estado: 'En seguimiento', noContactar: false, asistente: 'ia' });
  });

  test('sin clave de IA no crea leads (como antes)', async () => {
    config.ia.apiKey = '';
    await webhook([msg('Hola')]);
    expect(await Cliente.count()).toBe(0);
    expect(await MensajeWA.count({ where: { direccion: 'entrante', clienteId: null } })).toBe(1);
  });
});

describe('alternativas y reglas', () => {
  test('si no está la Hilux, ofrece pick-ups similares del stock', async () => {
    await Usado.create({ patente: 'AF 111 GG', modelo: 'Amarok V6', anio: 2022, km: 40000, costo: 1, mercado: 52000000, precio: 52000000, titular08: 'Concesionaria', origen: 'Compra directa', estado: 'En stock', fotos: 1 });
    await Unidad.create({ vin: '9BGTEST0000000001', motor: 'M2', modelo: 'S10', version: 'LTZ 4x4', categoria: 'Utilitario', color: 'Blanco', precio: 48000000, estado: 'Disponible' });
    guion = [
      herramienta('buscar_stock', { texto: 'Hilux', alternativas: ['Amarok', 'S10', 'Ranger'] }),
      texto('Hilux no tenemos, pero sí una Amarok V6 2022 y una S10 LTZ 4x4 0km. ¿Te paso más info?'),
    ];
    await webhook([msg('Busco una Hilux')]);
    const r = resultadoHerramienta(pedidosClaude[1]);
    expect(r.unidades.map((u) => u.modelo).sort()).toEqual(['Amarok V6', 'S10']);
    expect(r.nota).toMatch(/alternativas similares/);
    expect((await Cliente.findOne()).vendedorId).toBeNull(); // hubo alternativas: no hace falta avisar sin stock
  });

  test('las instrucciones: no pide patente ni fotos, y no promete lo que la concesionaria no vende', async () => {
    guion = [texto('Hola!')];
    await webhook([msg('Hola')]);
    const sys = pedidosClaude[0].system[0].text;
    expect(sys).toMatch(/NO le pidas la patente ni fotos/);
    expect(sys).toMatch(/Hilux → Amarok, S10/);
    expect(sys).toMatch(/un avión.*no lo trabajamos/s);
    expect(sys).not.toMatch(/pedile una foto/);
    // La toma del usado no se cotiza por WhatsApp: hay que peritarlo en la concesionaria
    expect(sys).toMatch(/no des ningún número, ni rango/);
    expect(sys).toMatch(/peritar la unidad.*invitalo a venir a la concesionaria/s);
  });
});

describe('seguimientos y "Dormido"', () => {
  async function leadQueNoResponde(diasSinResponder, enviados = 0) {
    return Cliente.create({
      nombre: 'Carla Medina', telefono: '+5492914120045', telefonoNormalizado: TEL, origen: 'WhatsApp', estado: 'Lead nuevo', tieneUsado: false,
      asistente: 'ia', interes: 'SUV', calificacion: { busca: 'SUV' }, ultimoMensajeEn: new Date(Date.now() - diasSinResponder * DIA),
      seguimientosIA: enviados, proximoSeguimientoIA: new Date(Date.now() - 1000),
    });
  }

  test('manda el seguimiento con datos reales del stock (plantilla aprobada) y programa el próximo', async () => {
    const c = await leadQueNoResponde(3);
    expect(await procesarSeguimientos()).toEqual({ enviados: 1, dormidos: 0 });
    const m = await MensajeWA.findOne({ where: { plantilla: 'seguimiento_lead' } });
    expect(m.parametros).toEqual(['Carla', 'Concesionaria Demo', 'Tenemos una opción de SUV disponibles, desde $45.900.000.']);
    await c.reload();
    expect(c.seguimientosIA).toBe(1);
    const proximo = (new Date(c.proximoSeguimientoIA) - new Date(c.ultimoMensajeEn)) / DIA;
    expect(Math.round(proximo)).toBe(5);
    await procesarPendientes();
    expect(enviadosMeta.at(-1).template.name).toBe('seguimiento_lead');
  });

  test('después de todos los intentos (o 30 días) pasa a "Dormido"', async () => {
    const c = await leadQueNoResponde(26, config.ia.seguimientos.length);
    expect(await procesarSeguimientos()).toEqual({ enviados: 0, dormidos: 1 });
    expect((await c.reload()).estado).toBe('Dormido');
  });

  test('si entra lo que buscaba, el "Dormido" se reactiva y recibe la novedad', async () => {
    const c = await leadQueNoResponde(40, 5);
    await c.update({ estado: 'Dormido', proximoSeguimientoIA: null });
    const u = await Usado.create({ patente: 'AE 789 HJ', modelo: 'SUV 1.6', anio: 2021, km: 45000, costo: 1, mercado: 19200000, precio: 19200000, titular08: 'Concesionaria', origen: 'Compra directa', estado: 'En stock', fotos: 1 });
    expect(await avisarIngresoStock('usado', u.id)).toBe(1);
    expect(await avisarIngresoStock('usado', u.id)).toBe(0); // no avisa dos veces la misma unidad
    await c.reload();
    expect(c.estado).toBe('En seguimiento');
    // Dejó de responder hace 40 días, pero la novedad igual sale una vez
    await c.update({ ultimoMensajeEn: new Date(Date.now() - 3 * DIA) });
    expect((await procesarSeguimientos()).enviados).toBe(1);
    expect((await MensajeWA.findOne({ where: { plantilla: 'seguimiento_lead' } })).parametros[2]).toMatch(/Entró un usado SUV 1\.6 2021/);
  });
});

describe('pantallas del asistente', () => {
  const pedir = (q) => ({
    get: (u) => request(app).get(u).set('Authorization', q.auth),
    post: (u, b) => request(app).post(u).set('Authorization', q.auth).send(b),
    put: (u, b) => request(app).put(u).set('Authorization', q.auth).send(b),
  });

  test('Gerencia prende, apaga y elige el modelo; el vendedor no', async () => {
    expect((await pedir(lucas).put('/api/asistente/ajustes', { activa: false })).status).toBe(403);
    const r = await pedir(gerente).put('/api/asistente/ajustes', { activa: false, modelo: 'claude-haiku-5-5' });
    expect(r.body).toMatchObject({ activa: false, modelo: 'claude-haiku-5-5' });
    expect((await pedir(gerente).put('/api/asistente/ajustes', { modelo: 'gpt' })).status).toBe(400);
    await webhook([msg('Hola')]); // apagado: no atiende
    expect(pedidosClaude).toHaveLength(0);
  });

  test('conversaciones, tomar la conversación y responder a mano dentro de las 24 h', async () => {
    guion = [texto('¡Hola! ¿Qué buscás?')];
    await webhook([msg('Hola')]);
    const c = await Cliente.findOne();
    const lista = await pedir(gerente).get('/api/asistente/conversaciones');
    expect(lista.body.conversaciones[0]).toMatchObject({ nombre: 'Carla Medina', asistente: 'ia', ultimo: { direccion: 'saliente', autor: 'Asistente' } });
    expect((await pedir(lucas).get(`/api/asistente/clientes/${c.id}/conversacion`)).status).toBe(404); // no es su cliente
    const conv = await pedir(gerente).get(`/api/asistente/clientes/${c.id}/conversacion`);
    expect(conv.body.mensajes.map((m) => m.autor)).toEqual(['Carla Medina', 'Asistente']);

    const r = await pedir(gerente).post(`/api/asistente/clientes/${c.id}/whatsapp`, { texto: 'Hola Carla, soy Marcelo. ¿Te llamo?' });
    expect(r.status).toBe(201);
    expect((await c.reload()).asistente).toBe('vendedor'); // escribió una persona: la IA deja de hablar
    expect(textosEnviados().at(-1)).toContain('soy Marcelo');

    await c.update({ ultimoMensajeEn: new Date(Date.now() - 2 * DIA) });
    expect((await pedir(gerente).post(`/api/asistente/clientes/${c.id}/whatsapp`, { texto: 'Hola' })).status).toBe(409);
  });

  test('líneas de financiación: solo Gerencia las carga; cualquiera simula', async () => {
    const linea = { nombre: 'Prendario 12', tipo: 'Crédito prendario', entidad: 'Banco X', tna: 0, cuotasMax: 12, porcentajeMax: 100 };
    expect((await pedir(lucas).post('/api/asistente/financiacion', linea)).status).toBe(403);
    expect((await pedir(gerente).post('/api/asistente/financiacion', { ...linea, tna: -1 })).status).toBe(400);
    const r = await pedir(gerente).post('/api/asistente/financiacion', linea);
    expect(r.status).toBe(201);
    const s = await pedir(lucas).post('/api/asistente/financiacion/simular', { precio: 1200000, cuotas: 12, tipoUnidad: '0km' });
    expect(s.body.opciones[0]).toMatchObject({ cuota: 100000, montoFinanciado: 1200000 });
    const p = await pedir(gerente).put(`/api/asistente/financiacion/${r.body.linea.id}`, { tna: 45.5 });
    expect(p.body.linea.tna).toBe(45.5);
  });
});

describe('cálculo de cuotas', () => {
  test('sistema francés', () => {
    expect(Math.round(cuotaFija(1000000, 60, 12))).toBe(112825); // 5 % mensual
    expect(cuotaFija(1200000, 0, 12)).toBe(100000);
  });
});
