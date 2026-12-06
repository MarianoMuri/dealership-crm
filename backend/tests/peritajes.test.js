const request = require('supertest');
const { sequelize, Cliente, Evento, Alerta, Auditoria, Peritaje, Usado } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const post = (quien, url, body) => api().post(url).set('Authorization', quien.auth).send(body);
const put = (quien, url, body) => api().put(url).set('Authorization', quien.auth).send(body);
const get = (quien, url) => api().get(url).set('Authorization', quien.auth);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);

let perito; let gerente; let duenio; let lucas; let sofia; let recepcion; let cliente;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  perito = await crearUsuario('usados', 'Raúl Méndez');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  duenio = await crearUsuario('duenio', 'Valeria Ortiz');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  recepcion = await crearUsuario('recepcion', 'Paula Ruiz');
  cliente = await Cliente.create({ nombre: 'Carla Medina', telefono: '291 412 3456', telefonoNormalizado: '5492914123456', vendedorId: lucas.u.id, tieneUsado: true, usadoPatente: 'AB 123 CD', usadoModelo: 'Gol Trend 2018' });
});
afterAll(async () => {
  await sequelize.close();
  await require('fs/promises').rm(process.env.UPLOADS_DIR, { recursive: true, force: true });
});

const datos = (extra = {}) => ({
  patente: 'ab123cd', modelo: 'Gol Trend', version: '1.6 Highline', anio: 2018, km: 85000, color: 'Blanco',
  vtv: 'Vigente', vtvVence: '2027-03-31', grabadoAutopartes: true, cubiertas: 'Regulares', llaves: 2, serviceAlDia: true,
  arreglos: [{ detalle: 'Paragolpe trasero rayado', costo: 180000 }, { detalle: 'Cambiar pastillas de freno' }, { detalle: '  ' }],
  observaciones: 'Interior impecable. Un solo dueño.', clienteId: cliente.id, ...extra,
});
const peritar = async (extra) => (await post(perito, '/api/peritajes', datos(extra))).body.peritaje;

describe('el perito solo perita', () => {
  test('carga el estado del auto, sin precios, y queda en la ficha del cliente', async () => {
    const r = await post(perito, '/api/peritajes', datos());
    expect(r.status).toBe(201);
    expect(r.body.peritaje).toMatchObject({
      patente: 'AB 123 CD', estado: 'Pendiente de cotización', vtv: 'Vigente', vtvVence: '2027-03-31', grabadoAutopartes: true,
      cubiertas: 'Regulares', llaves: 2, peritadoPor: 'Raúl Méndez', cliente: { id: cliente.id, nombre: 'Carla Medina' },
    });
    expect(r.body.peritaje.arreglos).toEqual([{ detalle: 'Paragolpe trasero rayado', costo: 180000 }, { detalle: 'Cambiar pastillas de freno', costo: null }]);
    expect(r.body.peritaje).not.toHaveProperty('valorGuia');
    expect(r.body.peritaje).not.toHaveProperty('toma');
    expect((await Evento.findOne({ where: { clienteId: cliente.id } })).detalle).toMatch(/Se peritó su usado Gol Trend.*Falta la cotización/);
  });

  test('exige VTV, grabado de autopartes y cubiertas', async () => {
    expect((await post(perito, '/api/peritajes', datos({ vtv: undefined }))).body.error).toMatch(/VTV/);
    expect((await post(perito, '/api/peritajes', datos({ grabadoAutopartes: undefined }))).body.error).toMatch(/grabado/);
    expect((await post(perito, '/api/peritajes', datos({ cubiertas: 'Nuevas' }))).body.error).toMatch(/cubiertas/);
    expect((await post(perito, '/api/peritajes', datos({ patente: '123' }))).status).toBe(400);
  });

  test('no cotiza, no pide la toma a la IA y no da de alta un usado con valores propios', async () => {
    const p = await peritar();
    expect((await post(perito, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 10000000 })).status).toBe(403);
    expect((await post(perito, '/api/ia/precio-toma', { modelo: 'Gol' })).status).toBe(403);
    const manual = await post(perito, '/api/stock/usados', { patente: 'AC456EF', modelo: 'Onix', anio: 2019, km: 1, costo: 1, mercado: 2, titular08: 'Concesionaria' });
    expect(manual.status).toBe(403);
    expect(manual.body.error).toMatch(/Gerencia/);
    expect((await put(perito, '/api/peritajes/ajustes', { descuentoPct: 5 })).status).toBe(403);
  });

  test('Recepción y Caja no acceden; un vendedor no peritá', async () => {
    expect((await get(recepcion, '/api/peritajes')).status).toBe(403);
    expect((await post(lucas, '/api/peritajes', datos())).status).toBe(403);
  });

  test('fotos del peritaje: solo imágenes, con links firmados', async () => {
    const p = await peritar();
    const r = await api().post(`/api/peritajes/${p.id}/fotos`).set('Authorization', perito.auth).attach('fotos', PNG, 'golpe.png');
    expect(r.status).toBe(201);
    expect(r.body.peritaje.fotos).toBe(1);
    expect((await api().get(r.body.peritaje.galeria[0].url)).status).toBe(200);
    const mala = await api().post(`/api/peritajes/${p.id}/fotos`).set('Authorization', perito.auth).attach('fotos', Buffer.from('no es imagen'), 'x.png');
    expect(mala.status).toBe(400);
  });
});

describe('Gerencia cotiza la toma', () => {
  test('sugiere el valor de la guía menos 15 %, y decide la toma final', async () => {
    const p = await peritar();
    const ficha = (await get(gerente, `/api/peritajes/${p.id}`)).body.peritaje;
    expect(ficha.descuentoVigente).toBe(15);

    const r = await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: '12.000.000', fuenteGuia: 'ACARA' });
    expect(r.body.peritaje).toMatchObject({ estado: 'Cotizado', valorGuia: 12000000, descuentoPct: 15, tomaSugerida: 10200000, toma: 10200000, cotizadoPor: 'Marcelo Ríos' });
    expect((await Auditoria.findOne({ where: { accion: 'Toma cotizada' } })).detalle).toMatch(/ACARA \$12\.000\.000 −15 % · toma \$10\.200\.000, igual a la sugerida/);

    // Recotiza por encima de la sugerida: queda registrado
    await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 12000000, toma: 10500000 });
    expect((await Auditoria.findOne({ where: { accion: 'Toma recotizada' } })).detalle).toMatch(/\$10\.200\.000 → \$10\.500\.000, por encima de la sugerida/);
    const ev = await Evento.findAll({ where: { clienteId: cliente.id }, order: [['id', 'ASC']] });
    expect(ev.at(-1).detalle).toMatch(/recotizó la toma .*\$10\.500\.000/);
  });

  test('el % lo define Gerencia', async () => {
    expect((await put(gerente, '/api/peritajes/ajustes', { descuentoPct: 60 })).status).toBe(400);
    expect((await put(gerente, '/api/peritajes/ajustes', { descuentoPct: 20 })).body.descuentoPct).toBe(20);
    const p = await peritar();
    const r = await post(duenio, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 10000000 });
    expect(r.body.peritaje).toMatchObject({ descuentoPct: 20, tomaSugerida: 8000000 });
    expect((await Auditoria.findOne({ where: { accion: 'Descuento de toma' } })).detalle).toBe('15 % → 20 % sobre el valor de la guía');
  });

  test('el vendedor ve la toma final de sus clientes, sin el valor de la guía; otro vendedor no ve nada', async () => {
    const p = await peritar();
    await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 12000000 });
    const suyo = (await get(lucas, `/api/peritajes?clienteId=${cliente.id}`)).body.peritajes;
    expect(suyo).toHaveLength(1);
    expect(suyo[0].toma).toBe(10200000);
    expect(suyo[0]).not.toHaveProperty('valorGuia');
    expect(suyo[0]).not.toHaveProperty('tomaSugerida');
    expect((await get(sofia, '/api/peritajes')).body.peritajes).toHaveLength(0);
    expect((await get(sofia, `/api/peritajes/${p.id}`)).status).toBe(404);
  });

  test('si el cliente no acepta, lo marca su vendedor con el motivo', async () => {
    const p = await peritar();
    await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 12000000 });
    expect((await post(sofia, `/api/peritajes/${p.id}/no-tomado`, { motivo: 'No aceptó' })).status).toBe(404);
    expect((await post(lucas, `/api/peritajes/${p.id}/no-tomado`, {})).status).toBe(400);
    const r = await post(lucas, `/api/peritajes/${p.id}/no-tomado`, { motivo: 'El cliente no aceptó la toma' });
    expect(r.body.peritaje).toMatchObject({ estado: 'No tomado', motivoNoTomado: 'El cliente no aceptó la toma' });
    expect((await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 12000000 })).status).toBe(400);
  });
});

describe('alta del usado desde el peritaje', () => {
  test('Usados lo da de alta con la toma de Gerencia; el peritaje queda tomado y no se reusa', async () => {
    const p = await peritar();
    const pendiente = await post(perito, '/api/stock/usados', { peritajeId: p.id, origen: 'Parte de pago', titular08: 'Concesionaria' });
    expect(pendiente.status).toBe(409);
    expect(pendiente.body.error).toMatch(/Falta que Gerencia cotice/);

    await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: 12000000 });
    expect((await get(perito, `/api/peritajes/${p.id}`)).body.peritaje).not.toHaveProperty('toma');
    const r = await post(perito, '/api/stock/usados', { peritajeId: p.id, origen: 'Parte de pago', titular08: 'Concesionaria', costo: 1 });
    expect(r.status).toBe(201);
    expect(r.body.unidad).toMatchObject({ patente: 'AB 123 CD', modelo: 'Gol Trend 1.6 Highline', km: 85000, costo: 10200000, mercado: 12000000, clienteId: cliente.id });
    // El descuento sobre la guía lo decidió Gerencia: no es una alerta
    expect(await Alerta.count({ where: { tipo: 'Toma muy por debajo del mercado' } })).toBe(0);
    expect(await Peritaje.findByPk(p.id)).toMatchObject({ estado: 'Tomado', usadoId: r.body.unidad.id });
    expect((await Auditoria.findOne({ where: { accion: 'Alta de usado' } })).detalle).toMatch(/peritaje #\d+, cotizó Marcelo Ríos/);

    expect((await post(perito, '/api/stock/usados', { peritajeId: p.id, origen: 'Compra directa', titular08: 'Concesionaria' })).status).toBe(409);
    expect(await Usado.count()).toBe(1);
  });
});
