const crypto = require('crypto');
const request = require('supertest');
const { sequelize, Cliente, Unidad, Usado, Peritaje, Alerta, Evento } = require('../src/db');
const { crearApp } = require('../src/app');
const leadsRouter = require('../src/routes/leads');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const get = (q, url) => api().get(url).set('Authorization', q.auth);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

let gerente; let lucas; let sofia;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
});
afterAll(() => sequelize.close());

const cliente = (vendedor, extra = {}) => Cliente.create({
  nombre: 'Diego Oliver', telefono: '291 455-4833', telefonoNormalizado: '5492914554833', estado: 'En seguimiento', vendedorId: vendedor.u.id, ...extra,
});

describe('leads de formularios', () => {
  const web = (body, clave = 'clave-web-de-prueba') => api().post('/webhooks/leads/web').set('X-Leads-Token', clave).send(body);

  test('el formulario web crea el cliente con los datos de la consulta y lo asigna', async () => {
    expect((await web({ nombre: 'Ana', telefono: '2914000000' }, 'otra')).status).toBe(401);
    const r = await web({
      nombre: 'Ana Pereyra', telefono: '291 432-1100', email: 'ANA@mail.com', producto: 'Tracker Premier', mensaje: '¿Tienen en gris?',
      utm_campaign: 'Tracker diciembre', utm_source: 'google',
    });
    expect(r.status).toBe(201);
    const c = await Cliente.findOne({ where: { nombre: 'Ana Pereyra' } });
    expect(c).toMatchObject({ origen: 'Web', estado: 'Lead nuevo', interes: 'Tracker Premier', email: 'ana@mail.com', tieneUsado: false });
    expect(c.consulta).toMatchObject({ campana: 'Tracker diciembre', producto: 'Tracker Premier', mensaje: '¿Tienen en gris?', formulario: 'google' });
    expect(c.vendedorId).toBeTruthy();
    const ev = await Evento.findOne({ where: { clienteId: c.id } });
    expect(ev.detalle).toMatch(/Consulta: campaña Tracker diciembre/);
  });

  test('si el celular ya tiene un proceso abierto, la consulta se suma a ese cliente y no se reasigna', async () => {
    const c = await cliente(sofia);
    const r = await web({ nombre: 'Diego', telefono: '2914554833', producto: 'S10' });
    expect(r.status).toBe(200);
    expect(await Cliente.count()).toBe(1);
    await c.reload();
    expect(c.vendedorId).toBe(sofia.u.id);
    expect(c.estado).toBe('Lead nuevo'); // vuelve a Leads nuevos como un lead más
    expect(c.consulta.producto).toBe('S10');
  });

  test('Meta Lead Ads: valida la firma, lee el lead y lo carga como Instagram con campaña y anuncio', async () => {
    expect((await api().get('/webhooks/leads/meta?hub.mode=subscribe&hub.verify_token=verificar-leads&hub.challenge=42')).text).toBe('42');
    const cuerpo = JSON.stringify({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: '9001', form_id: '77' } }] }] });
    expect((await api().post('/webhooks/leads/meta').set('Content-Type', 'application/json').set('X-Hub-Signature-256', 'sha256=falsa').send(cuerpo)).status).toBe(401);

    const original = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        platform: 'ig', campaign_name: 'Onix 0km', adset_name: 'Bahía 25-45', ad_name: 'Video Onix', form_id: '77',
        field_data: [{ name: 'full_name', values: ['Rocío Paz'] }, { name: 'phone_number', values: ['+54 9 291 411-2233'] }, { name: 'email', values: ['rocio@mail.com'] }, { name: '¿tenés_usado?', values: ['Sí, un Gol 2015'] }],
      }),
    }));
    try {
      const firma = `sha256=${crypto.createHmac('sha256', 'secreto-de-prueba').update(cuerpo).digest('hex')}`;
      const envio = () => api().post('/webhooks/leads/meta').set('Content-Type', 'application/json').set('X-Hub-Signature-256', firma).send(cuerpo);
      expect((await envio()).status).toBe(200);
      await leadsRouter.esperarProcesamiento();
      await envio(); await leadsRouter.esperarProcesamiento(); // Meta reenvía: no se duplica
      expect(global.fetch).toHaveBeenCalledTimes(1);
      const c = await Cliente.findOne({ where: { nombre: 'Rocío Paz' } });
      expect(c).toMatchObject({ origen: 'Instagram', email: 'rocio@mail.com' });
      expect(c.consulta).toMatchObject({ plataforma: 'Instagram', campana: 'Onix 0km', anuncio: 'Video Onix', leadId: '9001' });
      expect(c.consulta.mensaje).toMatch(/tenés usado\?: Sí, un Gol 2015/);
    } finally { global.fetch = original; }
  });
});

describe('historial: queda quién hizo cada paso', () => {
  test('el alta dice quién lo recibió; si vuelve a consultar no se duplica: Recepción ve quién lo tiene y elige a quién dárselo', async () => {
    const recepcion = await crearUsuario('recepcion', 'Paula Vega');
    const alta = (b) => post(recepcion, '/api/clientes', { nombre: 'Jorge López', telefono: '291 432-1100', tieneUsado: false, ...b });
    const r = await alta({ origen: 'Salón' });
    expect(r.status).toBe(201);
    const id = r.body.cliente.id;
    const duenoOriginal = (await Cliente.findByPk(id)).vendedorId;
    const otro = [lucas, sofia].find((v) => v.u.id !== duenoOriginal);

    // Recepción carga el celular y el sistema le avisa quién lo tiene
    const co = await get(recepcion, '/api/clientes/coincidencia?telefono=2914321100');
    expect(co.body.coincidencia).toMatchObject({ cliente: { id, nombre: 'Jorge López' }, vendedor: { id: duenoOriginal } });
    expect(co.body.coincidencia.vendedores.map((v) => v.nombre).sort()).toEqual(['Lucas Gómez', 'Marcelo Ríos (Gerente)', 'Sofía Díaz']);
    expect((await get(lucas, '/api/clientes/coincidencia?telefono=2914321100')).status).toBe(403);
    const dup = await alta({ origen: 'Teléfono' });
    expect(dup.status).toBe(409);
    expect(dup.body.coincidencia.cliente.id).toBe(id);
    expect(await Cliente.count()).toBe(1);

    // Lo atiende, y después vuelve: entra otra vez en "Leads nuevos" del mismo vendedor
    const dueno = [lucas, sofia].find((v) => v.u.id === duenoOriginal);
    await post(dueno, `/api/clientes/${id}/seguimientos`, { tipo: 'LLAMADO', detalle: 'Lo llamé, viene el sábado.', proximoContacto: new Date(Date.now() + 86400000).toISOString() });
    let t = await get(dueno, '/api/tablero');
    expect(t.body.leadsNuevos.cantidad).toBe(0);
    expect((await post(recepcion, `/api/clientes/${id}/reconsulta`, { origen: 'Teléfono', interes: 'Tracker' })).status).toBe(200);
    t = await get(dueno, '/api/tablero');
    expect(t.body.leadsNuevos.cantidad).toBe(1);
    expect(t.body.leadsNuevos.derivadosRecientemente.clientes[0]).toMatchObject({ id, reconsulta: true });
    expect(t.body.enSeguimiento.cantidad).toBe(0); // no aparece dos veces
    expect(await Cliente.findByPk(id)).toMatchObject({ estado: 'Lead nuevo', proximoContacto: null, primerContactoEn: null }); // mismo tratamiento que un lead nuevo

    // Vuelve otra vez y Recepción se lo da a otro vendedor: aviso a Gerencia
    const r2 = await post(recepcion, `/api/clientes/${id}/reconsulta`, { origen: 'Salón', vendedorId: otro.u.id });
    expect(r2.body).toMatchObject({ cambio: true, vendedor: { id: otro.u.id } });
    expect((await get(otro, '/api/tablero')).body.leadsNuevos.cantidad).toBe(1);
    expect((await get(dueno, '/api/tablero')).body.leadsNuevos.cantidad).toBe(0);
    expect(await Alerta.count({ where: { tipo: 'Cliente pasado a otro vendedor' } })).toBe(1);

    // Dato derivado: el que lo tenía lo sigue viendo, pero no puede cargar nada
    const pd = await get(dueno, `/api/clientes/${id}/perfil`);
    expect(pd.status).toBe(200);
    expect(pd.body).toMatchObject({ soloLectura: true, derivado: { a: otro.u.nombre, motivo: 'Volvió a consultar' } });
    expect(pd.body.procesos[0].eventos.length).toBeGreaterThan(2);
    expect((await post(dueno, `/api/clientes/${id}/seguimientos`, { tipo: 'LLAMADO', detalle: 'Intento cargar algo.', proximoContacto: new Date(Date.now() + 86400000).toISOString() })).status).toBe(404);
    expect((await post(dueno, `/api/clientes/${id}/presupuestos`, { unidadTipo: '0km', items: [{ unidad: 'X', precio: 1 }] })).status).toBe(404);
    expect((await get(dueno, `/api/clientes/${id}`)).status).toBe(404);
    const lista = await get(dueno, '/api/clientes');
    expect(lista.body.clientes.find((x) => x.id === id)).toMatchObject({ derivado: { a: otro.u.nombre } });
    expect((await get(dueno, '/api/tablero')).body.datosDerivados).toEqual([expect.objectContaining({ id, a: otro.u.nombre })]);
    expect((await get(otro, `/api/clientes/${id}/perfil`)).body.soloLectura).toBe(false);
    const tercero = await crearUsuario('vendedor', 'Pedro Sosa');
    expect((await get(tercero, `/api/clientes/${id}/perfil`)).status).toBe(404); // nadie más

    // Al atenderlo sale de "Leads nuevos"
    await post(otro, `/api/clientes/${id}/seguimientos`, { tipo: 'LLAMADO', detalle: 'Le pasé precio de la Tracker.', proximoContacto: new Date(Date.now() + 86400000).toISOString() });
    expect((await get(otro, '/api/tablero')).body.leadsNuevos.cantidad).toBe(0);

    const evs = await Evento.findAll({ where: { clienteId: id }, order: [['id', 'ASC']] });
    expect(evs.map((e) => e.detalle)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Alta \(Salón\)\. Lo cargó Recepción \(Paula Vega\) y se asignó a /),
      expect.stringMatching(/^Volvió a consultar \(Teléfono\)\. Lo recibió Recepción \(Paula Vega\) y se lo dio de nuevo a .*Pregunta por Tracker\./),
      expect.stringMatching(new RegExp(`^Volvió a consultar \\(Salón\\)\\. Lo recibió Recepción \\(Paula Vega\\) y se lo dio a ${otro.u.nombre} \\(antes lo tenía `)),
    ]));
  });
});

describe('presupuestos, pruebas de manejo y archivos', () => {
  test('presupuesto con varias unidades: precio de lista del stock, sin bonificación, toma limitada a la que cotizó Gerencia', async () => {
    const c = await cliente(lucas, { tieneUsado: true, usadoPatente: 'AB123CD', usadoModelo: 'Gol 2015' });
    const u1 = await Unidad.create({ vin: '9BGTEST0000000009', motor: 'M9', modelo: 'Tracker', version: 'LTZ', categoria: 'Auto', color: 'Gris', precio: 40000000, estado: 'Disponible' });
    const u2 = await Unidad.create({ vin: '9BGTEST0000000010', motor: 'M10', modelo: 'Onix', version: 'RS', categoria: 'Auto', color: 'Rojo', precio: 30000000, estado: 'Disponible' });
    const url = `/api/clientes/${c.id}/presupuestos`;
    const usado = { marca: 'Volkswagen', modelo: 'Gol', anio: 2015, km: 90000, dominio: 'ab123cd', permuta: true };
    expect((await post(sofia, url, { unidadTipo: '0km', items: [{ unidadId: u1.id }] })).status).toBe(404); // cliente ajeno
    expect((await post(lucas, url, { unidadTipo: '0km', items: [] })).body.error).toMatch(/al menos una unidad/);
    expect((await post(lucas, url, { unidadTipo: '0km', items: [{ unidadId: u1.id }, { unidadId: u1.id }] })).body.error).toMatch(/repetida/);
    let r = await post(lucas, url, { unidadTipo: '0km', items: [{ unidadId: u1.id }], usadoCliente: usado, tomaUsado: 5000000 });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/peritado y cotizado/);

    await Peritaje.create({ patente: 'AB123CD', modelo: 'Gol', anio: 2015, km: 90000, vtv: 'Vigente', grabadoAutopartes: true, cubiertas: 'Buenas', peritadoPor: 'Perito', estado: 'Cotizado', toma: 6000000, cotizadoEn: new Date(), clienteId: c.id });
    expect((await post(lucas, url, { unidadTipo: '0km', items: [{ unidadId: u1.id }], usadoCliente: usado, tomaUsado: 7000000 })).body.error).toMatch(/no puede superar/);
    r = await post(lucas, url, {
      unidadTipo: '0km', tipoOperacion: 'Contado y financiado', anticipo: 10000000, usadoCliente: usado, tomaUsado: 6000000, condiciones: 'Entrega en 30 días.',
      items: [{ unidadId: u1.id, precio: 1 }, { unidadId: u2.id }, { unidad: 'Montana Premier', precio: 35000000 }],
    });
    expect(r.status).toBe(201);
    const p = r.body.presupuesto;
    expect(p).toMatchObject({ numero: 'P-000001', unidadTipo: '0km', formaPago: 'Contado y financiado', usadoCliente: { dominio: 'AB123CD', permuta: true } });
    expect(p.items.map((i) => [i.unidad, i.precio, i.aPagar, i.saldo])).toEqual([
      ['Tracker LTZ Gris', 40000000, 34000000, 24000000], // el precio sale del stock
      ['Onix RS Rojo', 30000000, 24000000, 14000000],
      ['Montana Premier', 35000000, 29000000, 19000000],
    ]);
    // El vendedor no bonifica: el precio final lo ponen Gerencia o el Dueño
    expect((await post(lucas, url, { unidadTipo: '0km', items: [{ unidadId: u1.id, bonificacion: 500000 }] })).body.error).toMatch(/precio de lista/);

    // No permuta: no se descuenta la toma. Y el cliente puede tener otro presupuesto, de usados.
    const us = await Usado.create({ patente: 'AE111BB', modelo: 'Cruze', anio: 2020, km: 50000, costo: 20000000, mercado: 26000000, precio: 25000000, estado: 'En stock' });
    r = await post(lucas, url, { unidadTipo: 'Usado', usadoCliente: { ...usado, permuta: false }, tomaUsado: 6000000, items: [{ unidadId: us.id }, { unidad: 'Tracker 2021', precio: 28000000 }] });
    expect(r.status).toBe(201);
    expect(r.body.presupuesto.tomaUsado).toBe(0);
    const g = await get(lucas, `/api/clientes/${c.id}/gestiones`);
    expect(g.body.presupuestos).toHaveLength(2);

    // Enviar: por WhatsApp arma el link; por mail exige el mail del cliente.
    const w = await post(lucas, `${url}/${p.id}/enviar`, { canal: 'whatsapp' });
    expect(w.body.link).toMatch(/^https:\/\/wa\.me\/5492914554833\?text=/);
    // Va el link al presupuesto (como en Tecnom), no el texto largo.
    expect(w.body.texto).toMatch(/te paso el presupuesto P-\d+ de .* \(3 unidades\)\.\s+Lo podés ver acá: http:\/\/crm\.test\/p\/[A-Za-z0-9_-]{24}/);
    expect((await post(lucas, `${url}/${p.id}/enviar`, { canal: 'email' })).body.error).toMatch(/no tiene mail/);
    await c.update({ email: 'diego@mail.com' });
    expect((await post(lucas, `${url}/${p.id}/enviar`, { canal: 'email' })).status).toBe(200);
  });

  test('prueba de manejo: se agenda y al realizarla exige el registro verificado', async () => {
    const c = await cliente(lucas);
    const manana = new Date(Date.now() + 86400000).toISOString();
    const r = await post(lucas, `/api/clientes/${c.id}/pruebas`, { unidad: 'Onix RS', fecha: manana });
    expect(r.status).toBe(201);
    const cerrar = `/api/clientes/${c.id}/pruebas/${r.body.prueba.id}/cerrar`;
    expect((await post(lucas, cerrar, { estado: 'Realizada', resultado: 'Le encantó' })).body.error).toMatch(/registro/);
    const ok = await post(lucas, cerrar, { estado: 'Realizada', registroVerificado: true, resultado: 'Le encantó, pide presupuesto' });
    expect(ok.body.prueba).toMatchObject({ estado: 'Realizada', registroVerificado: true });
    expect((await post(lucas, cerrar, { estado: 'Cancelada' })).status).toBe(409);

    // Ofrecida y no aceptada / sin unidad disponible: queda registrada al momento
    const u = await Unidad.create({ vin: '9BGTEST0000000077', motor: 'M77', modelo: 'Montana', version: 'LT', categoria: 'Utilitario', color: 'Blanco', precio: 35000000, estado: 'Disponible' });
    const na = await post(lucas, `/api/clientes/${c.id}/pruebas`, { resultado: 'No aceptada', unidadTipo: '0km', unidadId: u.id, observaciones: 'Ya la manejó un amigo' });
    expect(na.body.prueba).toMatchObject({ estado: 'No aceptada', unidad: 'Montana LT Blanco' });
    expect((await post(lucas, `/api/clientes/${c.id}/pruebas`, { resultado: 'No disponible' })).body.prueba).toMatchObject({ estado: 'No disponible', unidad: 'Sin especificar' });
    const perfil = await get(gerente, `/api/clientes/${c.id}/perfil`);
    expect(perfil.body.procesos[0].pruebas.map((p) => p.estado).sort()).toEqual(['No aceptada', 'No disponible', 'Realizada']);
    expect(perfil.body.procesos[0].eventos.map((e) => e.detalle)).toEqual(expect.arrayContaining([
      'Prueba de manejo ofrecida (Montana LT Blanco): el cliente no la quiso · Ya la manejó un amigo.',
      'Prueba de manejo ofrecida: la unidad no estaba disponible.',
    ]));
  });

  test('la prueba agendada aparece en el calendario del vendedor', async () => {
    const c = await cliente(lucas);
    await post(lucas, `/api/clientes/${c.id}/pruebas`, { unidad: 'Onix RS', fecha: new Date(Date.now() + 2 * 86400000).toISOString() });
    const rango = `desde=${new Date().toISOString()}&hasta=${new Date(Date.now() + 10 * 86400000).toISOString()}`;
    expect((await get(lucas, `/api/clientes/agenda?${rango}`)).body.eventos).toEqual([expect.objectContaining({ accion: 'Prueba de manejo: Onix RS', prueba: true })]);
    expect((await get(sofia, `/api/clientes/agenda?${rango}`)).body.eventos).toEqual([]);
  });

  test('archivos: solo PDF o imágenes, con link firmado; el perfil muestra todo y los totales', async () => {
    const c = await cliente(lucas, { origen: 'Instagram', consulta: { campana: 'Onix 0km', anuncio: 'Video' } });
    const subir = (buf, nombre) => api().post(`/api/clientes/${c.id}/adjuntos`).set('Authorization', lucas.auth).attach('archivos', buf, nombre);
    expect((await subir(Buffer.from('MZ ejecutable falso....'), 'virus.pdf')).status).toBe(400);
    const r = await api().post(`/api/clientes/${c.id}/adjuntos`).set('Authorization', lucas.auth).field('nombres', 'DNI frente').attach('archivos', PDF, 'dni.pdf');
    expect(r.status).toBe(201);
    const { url, nombre } = r.body.adjuntos[0];
    expect(nombre).toBe('DNI frente');
    const bajada = await api().get(url);
    expect(bajada.status).toBe(200);
    expect(bajada.headers['content-type']).toMatch(/application\/pdf/);
    expect((await api().get(url.replace(/firma=[^&]+/, 'firma=x'))).status).toBe(403);

    const p = await get(gerente, `/api/clientes/${c.id}/perfil`);
    expect(p.body.resumen).toMatchObject({ procesos: 1, adjuntos: 1, presupuestos: 0 });
    expect(p.body.procesos[0].consulta).toMatchObject({ campana: 'Onix 0km' });
    expect(p.body.procesos[0].adjuntos[0].nombre).toBe('DNI frente');
  });
});
