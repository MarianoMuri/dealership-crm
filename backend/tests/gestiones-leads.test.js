const crypto = require('crypto');
const request = require('supertest');
const { sequelize, Cliente, Unidad, Peritaje, Alerta, Evento } = require('../src/db');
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

describe('presupuestos, pruebas de manejo y archivos', () => {
  test('presupuesto: precio del stock, toma limitada a la que cotizó Gerencia y alerta si hay bonificación', async () => {
    const c = await cliente(lucas, { tieneUsado: true, usadoPatente: 'AB123CD', usadoModelo: 'Gol 2015' });
    const u = await Unidad.create({ vin: '9BGTEST0000000009', motor: 'M9', modelo: 'Tracker', version: 'LTZ', categoria: 'Auto', color: 'Gris', precio: 40000000, estado: 'Disponible' });
    const url = `/api/clientes/${c.id}/presupuestos`;
    expect((await post(sofia, url, { unidadTipo: '0km', unidadId: u.id })).status).toBe(404); // cliente ajeno
    let r = await post(lucas, url, { unidadTipo: '0km', unidadId: u.id, precio: 1, tomaUsado: 5000000 });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/peritado y cotizado/);

    await Peritaje.create({ patente: 'AB123CD', modelo: 'Gol', anio: 2015, km: 90000, vtv: 'Vigente', grabadoAutopartes: true, cubiertas: 'Buenas', peritadoPor: 'Perito', estado: 'Cotizado', toma: 6000000, cotizadoEn: new Date(), clienteId: c.id });
    expect((await post(lucas, url, { unidadTipo: '0km', unidadId: u.id, tomaUsado: 7000000 })).body.error).toMatch(/no puede superar/);
    r = await post(lucas, url, { unidadTipo: '0km', unidadId: u.id, precio: 1, bonificacion: 500000, tomaUsado: 6000000, anticipo: 10000000, formaPago: 'Saldo con crédito prendario', observaciones: 'Entrega en 30 días.' });
    expect(r.status).toBe(201);
    expect(r.body.presupuesto).toMatchObject({ numero: 'P-000001', unidad: 'Tracker LTZ Gris', unidadTipo: '0km' });
    expect(Number(r.body.presupuesto.precio)).toBe(40000000); // el precio sale del stock
    expect(await Alerta.count({ where: { tipo: 'Presupuesto con bonificación' } })).toBe(1);

    const g = await get(lucas, `/api/clientes/${c.id}/gestiones`);
    expect(g.body.presupuestos[0]).toMatchObject({ total: 33500000, saldo: 23500000 });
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
