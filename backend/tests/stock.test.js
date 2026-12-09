const request = require('supertest');
const { sequelize, Cliente, Unidad, Usado, CambioPrecio, Alerta, Auditoria } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const DIA = 86400000;

let admin; let usados; let gerente; let duenio; let vendedor; let caja;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  admin = await crearUsuario('admin', 'Laura Sosa');
  usados = await crearUsuario('usados', 'Raúl Méndez');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  duenio = await crearUsuario('duenio', 'Valeria Ortiz');
  vendedor = await crearUsuario('vendedor', 'Lucas Gómez');
  caja = await crearUsuario('caja', 'Andrea López');
});
afterAll(async () => {
  await sequelize.close();
  await require('fs/promises').rm(process.env.UPLOADS_DIR, { recursive: true, force: true });
});

const km0 = (extra = {}) => ({ vin: '8AP359A1DTU123456', motor: '552A12345678', modelo: 'Cronos', version: 'Drive 1.3', categoria: 'Auto', color: 'Gris', anio: 2026, costo: 24500000, precio: 28500000, ...extra });
const usado = (extra = {}) => ({ patente: 'AB123CD', modelo: 'Gol Trend', anio: 2018, km: 85000, color: 'Blanco', costo: 9800000, mercado: 11000000, origen: 'Compra directa', titular08: 'Concesionaria', ...extra });
const post = (quien, url, body) => api().post(url).set('Authorization', quien.auth).send(body);
const get = (quien, url) => api().get(url).set('Authorization', quien.auth);

// Fotos de prueba: alcanza con la firma del formato (el servidor valida por contenido, no por extensión).
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 3)]);
const subirFotos = (quien, id, archivos = [['frente.png', PNG]]) => {
  let r = api().post(`/api/stock/usados/${id}/fotos`).set('Authorization', quien.auth);
  for (const [nombre, buf] of archivos) r = r.attach('fotos', buf, nombre);
  return r;
};
/** Alta como en la concesionaria: Usados perita, Gerencia cotiza la toma y Usados da de alta desde el peritaje. */
async function altaUsado(extra = {}) {
  const d = usado(extra);
  const p = (await post(usados, '/api/peritajes', {
    patente: d.patente, modelo: d.modelo, anio: d.anio, km: d.km, color: d.color, clienteId: d.clienteId,
    vtv: 'Vigente', grabadoAutopartes: true, cubiertas: 'Buenas',
  })).body.peritaje;
  await post(gerente, `/api/peritajes/${p.id}/cotizar`, { valorGuia: d.mercado, toma: d.costo });
  return post(usados, '/api/stock/usados', { peritajeId: p.id, origen: d.origen, titular08: d.titular08, titularNombre: d.titularNombre, clienteId: d.clienteId });
}
/** Alta + una foto: queda "En stock". */
async function usadoEnStock(extra = {}) {
  const u = (await altaUsado(extra)).body.unidad;
  return (await subirFotos(usados, u.id)).body.unidad;
}

describe('alta de 0km', () => {
  test('Administración da de alta: queda pendiente de recepción con el precio de alta en el historial', async () => {
    const r = await post(admin, '/api/stock/0km', km0());
    expect(r.status).toBe(201);
    expect(r.body.unidad).toMatchObject({ vin: '8AP359A1DTU123456', estado: 'Pendiente de recepción', cargadaPor: 'Laura Sosa' });
    expect(await CambioPrecio.count({ where: { tipo: '0km', estado: 'aplicado' } })).toBe(1);
  });

  test('valida VIN de 17 caracteres y no repetido', async () => {
    expect((await post(admin, '/api/stock/0km', km0({ vin: '8AP359A1' }))).status).toBe(400);
    expect((await post(admin, '/api/stock/0km', km0({ vin: '8AP359A1DTU12345O' }))).status).toBe(400); // letra O no va en un VIN
    await post(admin, '/api/stock/0km', km0());
    expect((await post(admin, '/api/stock/0km', km0({ motor: 'otro' }))).status).toBe(409);
  });

  test('solo Administración da de alta 0km', async () => {
    for (const q of [usados, vendedor, caja]) expect((await post(q, '/api/stock/0km', km0())).status).toBe(403);
    // El Gerente y el Dueño tienen permiso para todo.
    expect((await post(gerente, '/api/stock/0km', km0({ vin: '8AP359A1DTU999999' }))).status).toBe(201);
  });

  test('recepción en playa: con todo bien queda Disponible; con daños, Bloqueada y alerta', async () => {
    const a = (await post(admin, '/api/stock/0km', km0())).body.unidad;
    const b = (await post(admin, '/api/stock/0km', km0({ vin: '8AP359A1DTU123457' }))).body.unidad;
    expect((await post(admin, `/api/stock/0km/${a.id}/recibir`, { km: 5, llaves: true })).status).toBe(400);
    expect((await post(admin, `/api/stock/0km/${a.id}/recibir`, { km: 5, llaves: true, kit: true })).body.unidad.estado).toBe('Disponible');
    const conDanio = await post(admin, `/api/stock/0km/${b.id}/recibir`, { km: 8, llaves: true, kit: false, danios: 'Rayón puerta trasera' });
    expect(conDanio.body.unidad).toMatchObject({ estado: 'Bloqueada', motivoBloqueo: 'Daños al recibir: Rayón puerta trasera' });
    const al = await Alerta.findOne({ where: { tipo: 'Recepción de 0km con observaciones' } });
    expect(al.detalle).toMatch(/Rayón puerta trasera/);
    expect(al.detalle).toMatch(/falta el kit/);
  });
});

describe('importación desde Excel', () => {
  const filas = [
    km0(),
    km0({ vin: '8AP359A1DTU123457', modelo: 'Strada', version: 'Volcano', categoria: 'Utilitario', precio: 31800000 }),
    km0({ vin: '8AP359A1DTU123457' }), // repetida en el archivo
    km0({ vin: 'CORTO', precio: 0 }),
  ];

  test('vista previa: valida fila por fila sin guardar nada', async () => {
    const r = await post(admin, '/api/stock/0km/importar', { filas });
    expect(r.body).toMatchObject({ total: 4, validas: 2, conErrores: 2, importadas: 0 });
    expect(r.body.filas[2]).toMatchObject({ fila: 4, errores: ['VIN repetido en el archivo'] });
    expect(r.body.filas[3].errores.length).toBeGreaterThanOrEqual(2);
    expect(await Unidad.count()).toBe(0);
  });

  test('al confirmar importa solo las válidas, y detecta las que ya estaban cargadas', async () => {
    const r = await post(admin, '/api/stock/0km/importar', { filas, confirmar: true });
    expect(r.body.importadas).toBe(2);
    expect(await Unidad.count()).toBe(2);
    expect((await Unidad.findOne({ where: { modelo: 'Strada' } })).categoria).toBe('Utilitario');
    const otra = await post(admin, '/api/stock/0km/importar', { filas: [km0()] });
    expect(otra.body.filas[0].errores).toContain('Ese VIN ya está cargado');
  });

  test('usados importados entran como pendientes de ingreso (sin fotos)', async () => {
    const r = await post(gerente, '/api/stock/usados/importar', { filas: [usado(), usado({ patente: 'AC456EF', modelo: 'Onix' })], confirmar: true });
    expect(r.body.importadas).toBe(2);
    expect(await Usado.count({ where: { estado: 'Pendiente de ingreso' } })).toBe(2);
  });

  test('límite de filas y rol', async () => {
    expect((await post(admin, '/api/stock/0km/importar', { filas: Array(501).fill(km0()) })).status).toBe(400);
    expect((await post(admin, '/api/stock/usados/importar', { filas: [usado()] })).status).toBe(403);
  });
});

describe('usados: alta e ingreso', () => {
  test('el alta queda pendiente y la primera foto lo pasa al stock', async () => {
    const r = await altaUsado();
    expect(r.body.unidad).toMatchObject({ patente: 'AB 123 CD', estado: 'Pendiente de ingreso', precio: 11000000, fotos: 0 });
    expect(r.body.unidad.fotosUrl).toBe(`/api/stock/usados/${r.body.unidad.id}/fotos`);
    const f = await subirFotos(usados, r.body.unidad.id, [['frente.png', PNG], ['lateral.jpg', JPG]]);
    expect(f.status).toBe(201);
    expect(f.body.unidad).toMatchObject({ estado: 'En stock', fotos: 2 });
    expect(f.body.fotos).toHaveLength(2);
    expect(await Auditoria.count({ where: { accion: 'Ingreso de usado' } })).toBe(1);
  });

  test('si el 08 no es de la concesionaria, entra igual pero hay que decir a nombre de quién está', async () => {
    const sinNombre = await altaUsado({ titular08: 'Otro (tercero)' });
    expect(sinNombre.status).toBe(400);
    expect(sinNombre.body.error).toMatch(/a nombre de quién/);
    const r = await altaUsado({ titular08: 'Otro (tercero)', titularNombre: 'Jorge Benítez' });
    expect(r.body.unidad).toMatchObject({ titular08: 'Otro (tercero)', titularNombre: 'Jorge Benítez' });
    const al = await Alerta.findOne({ where: { tipo: '08 a nombre de un tercero' } });
    expect(al.detalle).toMatch(/Jorge Benítez/);
    expect((await subirFotos(usados, r.body.unidad.id)).body.unidad.estado).toBe('En stock');
    expect((await Auditoria.findOne({ where: { accion: 'Ingreso de usado' } })).detalle).toMatch(/a nombre de Jorge Benítez/);
  });

  test('"sin 08 todavía" también exige el nombre del titular', async () => {
    expect((await altaUsado({ titular08: 'Sin 08 todavía' })).status).toBe(400);
    expect((await altaUsado({ titular08: 'Sin 08 todavía', titularNombre: 'María Gómez' })).status).toBe(201);
  });

  test('corregir el titular de un pendiente queda registrado; si ya tenía fotos, entra al stock', async () => {
    const u = (await post(gerente, '/api/stock/usados/importar', { filas: [usado()], confirmar: true }), await Usado.findOne());
    expect(u.estado).toBe('Pendiente de ingreso');
    const r = await post(usados, `/api/stock/usados/${u.id}/ingresar`, { titular08: 'Otro (tercero)', titularNombre: 'Ana Ruiz', km: 86000 });
    expect(r.body.unidad).toMatchObject({ estado: 'Pendiente de ingreso', titularNombre: 'Ana Ruiz', km: 86000 });
    expect((await Auditoria.findOne({ where: { accion: 'Titular del usado actualizado' } })).detalle).toMatch(/la concesionaria → Ana Ruiz/);
  });

  test('fotos: solo imágenes reales, links firmados que vencen', async () => {
    const u = (await altaUsado()).body.unidad;
    const trucha = await subirFotos(usados, u.id, [['virus.png', Buffer.from('MZ esto no es una imagen, aunque diga .png')]]);
    expect(trucha.status).toBe(400);
    expect(trucha.body.error).toMatch(/JPG, PNG o WEBP/);
    expect((await subirFotos(vendedor, u.id)).status).toBe(403);
    await subirFotos(usados, u.id);

    // Cualquier rol ve las fotos (el vendedor se las muestra al cliente)
    const lista = (await get(vendedor, `/api/stock/usados/${u.id}/fotos`)).body.fotos;
    expect(lista).toHaveLength(1);
    const img = await api().get(lista[0].url);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(img.body, PNG)).toBe(0);
    // Sin firma, con firma adulterada o vencida: no
    const id = lista[0].id;
    expect((await api().get(`/api/fotos/${id}`)).status).toBe(403);
    expect((await api().get(lista[0].url.replace(/firma=.{4}/, 'firma=XXXX'))).status).toBe(403);
    const vencida = lista[0].url.replace(/exp=\d+/, 'exp=1000');
    expect((await api().get(vencida)).status).toBe(403);
    // La ficha trae la galería
    expect((await get(vendedor, `/api/stock/usados/${u.id}`)).body.unidad.galeria).toHaveLength(1);
  });

  test('toma muy por debajo del mercado genera alerta', async () => {
    await post(gerente, '/api/stock/usados', usado({ costo: 8000000, mercado: 11000000 }));
    expect(await Alerta.count({ where: { tipo: 'Toma muy por debajo del mercado' } })).toBe(1);
  });

  test('parte de pago: se vincula al cliente y alerta si la patente no coincide con la declarada', async () => {
    const c = await Cliente.create({ nombre: 'Pablo Ibáñez', telefono: '291 488-7712', telefonoNormalizado: '5492914887712', tieneUsado: true, usadoPatente: 'AD 117 MN', usadoModelo: 'Fiesta 2018', vendedorId: vendedor.u.id });
    expect((await altaUsado({ origen: 'Parte de pago' })).status).toBe(400);
    const r = await altaUsado({ origen: 'Parte de pago', clienteId: c.id });
    expect(r.body.unidad.clienteId).toBe(c.id);
    const al = await Alerta.findOne({ where: { tipo: 'Usado distinto al declarado' } });
    expect(al.detalle).toMatch(/AD 117 MN/);
    expect(al.detalle).toMatch(/AB 123 CD/);
  });

  test('no se repite una patente que ya está en stock', async () => {
    await usadoEnStock();
    expect((await altaUsado({ modelo: 'Otro' })).status).toBe(409);
  });
});

describe('precios', () => {
  let u; let k;
  beforeEach(async () => {
    u = await usadoEnStock();
    k = (await post(admin, '/api/stock/0km', km0())).body.unidad;
  });
  const precio = (quien, tipo, id, body) => post(quien, `/api/stock/${tipo}/${id}/precio`, body);

  test('0km: solo Gerencia o el Dueño cambian el precio, con motivo', async () => {
    expect((await precio(admin, '0km', k.id, { precio: 29000000, motivo: 'Aumento de lista' })).status).toBe(403);
    expect((await precio(gerente, '0km', k.id, { precio: 29000000 })).status).toBe(400);
    const r = await precio(gerente, '0km', k.id, { precio: 29900000, motivo: 'Aumento de lista de fábrica' });
    expect(r.body.pendiente).toBe(false);
    expect(Number((await Unidad.findByPk(k.id)).precio)).toBe(29900000);
  });

  test('usado: Usados sube directo; si baja, queda pendiente con alerta y no cambia el precio', async () => {
    expect((await precio(usados, 'usados', u.id, { precio: 11500000, motivo: 'Mucha demanda' })).body.pendiente).toBe(false);
    const baja = await precio(usados, 'usados', u.id, { precio: 10100000, motivo: 'Oferta firme de un cliente' });
    expect(baja.body.pendiente).toBe(true);
    expect(Number((await Usado.findByPk(u.id)).precio)).toBe(11500000);
    expect(await Alerta.count({ where: { tipo: 'Baja de precio pendiente' } })).toBe(1);
    // No se apilan bajas pendientes
    expect((await precio(usados, 'usados', u.id, { precio: 9000000, motivo: 'Otra baja' })).status).toBe(409);
  });

  test('Gerencia aprueba la baja: queda en el historial quién la pidió y quién la aprobó', async () => {
    const { body } = await precio(usados, 'usados', u.id, { precio: 10100000, motivo: 'Oferta firme de un cliente' });
    expect((await post(usados, `/api/stock/precios/${body.cambio.id}/resolver`, { aprobar: true })).status).toBe(403);
    expect((await post(gerente, `/api/stock/precios/${body.cambio.id}/resolver`, { aprobar: true })).body.aprobada).toBe(true);
    const f = (await get(gerente, `/api/stock/usados/${u.id}`)).body.unidad;
    expect(f.precio).toBe(10100000);
    expect(f.bajaPendiente).toBeNull();
    expect(f.precios[0]).toMatchObject({ de: 11000000, a: 10100000, estado: 'aplicado', pedidoPor: 'Raúl Méndez', resueltoPor: 'Marcelo Ríos' });
    expect(await Auditoria.count({ where: { accion: 'Baja de precio aprobada' } })).toBe(1);
  });

  test('una baja rechazada no cambia el precio', async () => {
    const { body } = await precio(usados, 'usados', u.id, { precio: 9000000, motivo: 'Liquidar rápido' });
    await post(duenio, `/api/stock/precios/${body.cambio.id}/resolver`, { aprobar: false });
    expect(Number((await Usado.findByPk(u.id)).precio)).toBe(11000000);
    expect((await CambioPrecio.findByPk(body.cambio.id)).estado).toBe('rechazado');
  });
});

describe('bloqueo, gastos, venta y visibilidad', () => {
  let u;
  beforeEach(async () => { u = await usadoEnStock(); });

  test('Gerencia bloquea y desbloquea; un bloqueado no se vende', async () => {
    expect((await post(usados, `/api/stock/usados/${u.id}/bloquear`, { motivo: 'En reparación' })).status).toBe(403);
    expect((await post(gerente, `/api/stock/usados/${u.id}/bloquear`, { motivo: 'cualquiera' })).status).toBe(400);
    expect((await post(gerente, `/api/stock/usados/${u.id}/bloquear`, { motivo: 'En reparación' })).body.unidad.estado).toBe('Bloqueado');
    expect((await post(usados, `/api/stock/usados/${u.id}/vender`, { comprador: 'Juan Comprador', precio: 11000000 })).status).toBe(400);
    expect((await post(gerente, `/api/stock/usados/${u.id}/desbloquear`)).body.unidad.estado).toBe('En stock');
  });

  test('gastos suman al costo y bajan el margen; un gasto alto genera alerta', async () => {
    await post(usados, `/api/stock/usados/${u.id}/gastos`, { concepto: 'Lavado y detailing', monto: 30000, proveedor: 'Lavadero Centro' });
    await post(usados, `/api/stock/usados/${u.id}/gastos`, { concepto: 'Chapa y pintura', monto: 900000, proveedor: 'Taller Ruiz' });
    const f = (await get(gerente, `/api/stock/usados/${u.id}`)).body.unidad;
    expect(f.margen).toMatchObject({ toma: 9800000, gastos: 930000, costoTotal: 10730000, precio: 11000000, margen: 270000, real: false });
    expect(await Alerta.count({ where: { tipo: 'Gasto alto en usado' } })).toBe(1);
    expect((await post(vendedor, `/api/stock/usados/${u.id}/gastos`, { concepto: 'Otro', monto: 1, proveedor: 'X' })).status).toBe(403);
  });

  test('el vendedor ve el stock y el precio, pero no costos, gastos ni margen', async () => {
    await post(usados, `/api/stock/usados/${u.id}/gastos`, { concepto: 'Neumáticos', monto: 200000, proveedor: 'Gomería Sur' });
    const lista = (await get(vendedor, '/api/stock')).body;
    expect(lista.unidades[0].precio).toBe(11000000);
    expect(lista.unidades[0].costo).toBeUndefined();
    const f = (await get(vendedor, `/api/stock/usados/${u.id}`)).body.unidad;
    expect(f.costo).toBeUndefined();
    expect(f.margen).toBeUndefined();
    expect(f.Gastos).toBeUndefined();
    expect((await get(usados, `/api/stock/usados/${u.id}`)).body.unidad.costo).toBe(9800000);
  });

  test('venta rápida y barata genera alerta; un comprador que se repite también', async () => {
    const r = await post(usados, `/api/stock/usados/${u.id}/vender`, { comprador: 'Automotores Del Sur SRL', precio: 10000000 });
    expect(r.body.unidad).toMatchObject({ estado: 'Vendido', comprador: 'Automotores Del Sur SRL' });
    expect(await Alerta.count({ where: { tipo: 'Usado vendido rápido y barato' } })).toBe(1);

    const otro = await usadoEnStock({ patente: 'AE220PL', modelo: 'Onix', mercado: 15000000, costo: 13900000 });
    await Usado.update({ ingresoEn: new Date(Date.now() - 20 * DIA) }, { where: { id: otro.id } });
    await post(usados, `/api/stock/usados/${otro.id}/vender`, { comprador: 'automotores del sur srl', precio: 15000000 });
    expect(await Alerta.count({ where: { tipo: 'Usado vendido rápido y barato' } })).toBe(1); // este no fue barato
    expect(await Alerta.count({ where: { tipo: 'Comprador de usados que se repite' } })).toBe(1);
    // Ya vendido: no se puede volver a vender ni cambiar el precio
    expect((await post(usados, `/api/stock/usados/${otro.id}/vender`, { comprador: 'X Y Z', precio: 1 })).status).toBe(400);
    expect((await post(gerente, `/api/stock/usados/${otro.id}/precio`, { precio: 1, motivo: 'test' })).status).toBe(400);
  });

  test('resumen del stock y búsqueda', async () => {
    const k = (await post(admin, '/api/stock/0km', km0())).body.unidad;
    await post(admin, `/api/stock/0km/${k.id}/recibir`, { km: 3, llaves: true, kit: true });
    const r = (await get(caja, '/api/stock?q=gol')).body;
    expect(r.unidades.map((x) => x.modelo)).toEqual(['Gol Trend']);
    const todo = (await get(gerente, '/api/stock')).body.resumen;
    expect(todo).toMatchObject({ disponibles0km: 1, usadosEnStock: 1, valorDisponible: 28500000 + 11000000 });
  });
});
