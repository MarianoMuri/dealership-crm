const request = require('supertest');
const { sequelize, Cliente, Evento, Unidad, Concesionaria } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const get = (q, url) => api().get(url).set('Authorization', q.auth);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const put = (q, url, body) => api().put(url).set('Authorization', q.auth).send(body);

const TITULAR = {
  nombre: 'Pérez, Juan Carlos', dni: '28444555', cuit: '20284445555', fechaNacimiento: '1980-03-15', condicionIva: 'Consumidor final',
  estadoCivil: 'Soltero/a', calle: 'Alsina', numero: '120', codigoPostal: '8000', localidad: 'Bahía Blanca', provincia: 'Buenos Aires', celular: '291 455-1201',
};
// Precio de venta 40.000.000 + gastos 1.700.000 = 41.700.000 a pagar.
const hoja = (extra = {}) => ({
  sucursal: 'Casa central',
  unidad: { marca: 'Chevrolet', modelo: 'Tracker Premier', anio: 2026, color1: 'Gris', nroPosicion: '15' },
  precioLista: 42000000, precioVenta: 40000000,
  pagos: { contadoInmediato: 10000000, contadoAlRetirar: 6700000, usado: 10000000, financiacion: 15000000, financiacionTipo: 'Prendario' },
  usadoEntregado: { marca: 'Volkswagen', modelo: 'Gol Trend', anio: 2018, color: 'Blanco', dominio: 'AB123CD', copiaTitulo: true },
  gastos: { flete: 450000, formularios: 120000, patentamiento: 900000, cedulaAzul: 30000, cedulaAzulCantidad: 2, sellado: 200000 },
  patenta: 'Concesionaria', hojaDeRuta: true,
  financiacion: { entidad: 'Banco Ejemplo', capital: 15000000, plazo: '24 meses', cuotas: 24, tasa: '45%', prenda: true, valorPrimeraCuota: 980000, primerVencimiento: '2027-01-10' },
  ...extra,
});

let gerente; let admin; let caja; let duenio; let lucas; let sofia; let cliente; let tit;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  admin = await crearUsuario('admin', 'Ana Administración');
  caja = await crearUsuario('caja', 'Carla Caja');
  duenio = await crearUsuario('duenio', 'Dueño');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  cliente = await Cliente.create({ nombre: 'Juan Pérez', telefono: '291 455-1201', telefonoNormalizado: '5492914551201', estado: 'En seguimiento', vendedorId: lucas.u.id });
  tit = (await post(lucas, '/api/titulares', TITULAR)).body.titular;
  await Concesionaria.create({ nombre: 'Concesionaria Ejemplo', sucursales: ['Casa central', 'Sucursal Ruta 3'] });
});
afterAll(() => sequelize.close());

const vender = (preventa, quien = lucas) => post(quien, `/api/clientes/${cliente.id}/venta-informada`, {
  tipo: '0km', unidad: 'Tracker Premier Gris', titulares: [{ titularId: tit.id, rol: 'Comprador', porcentaje: 100, acceso: tit.acceso }], preventa,
});

describe('preventa', () => {
  test('al marcar Vendido se carga la hoja completa', async () => {
    const r = await vender(hoja({ vendedores: [{ usuarioId: lucas.u.id, comision: 300000 }, { usuarioId: sofia.u.id, comision: 100000 }] }));
    expect(r.status).toBe(200);
    const p = (await get(admin, `/api/clientes/${cliente.id}/preventa`)).body;
    expect(p.preventa).toMatchObject({
      numero: 'PV-000001', sucursal: 'Casa central', precioLista: 42000000, descuento: 2000000, precioVenta: 40000000, totalGastos: 1700000, totalAPagar: 41700000, totalPagos: 41700000, patenta: 'Concesionaria', hojaDeRuta: true,
      vendedores: [{ usuarioId: lucas.u.id, nombre: 'Lucas Gómez', comision: 300000 }, { usuarioId: sofia.u.id, nombre: 'Sofía Díaz', comision: 100000 }],
    });
    expect(p.preventa.usadoEntregado).toMatchObject({ dominio: 'AB123CD', copiaTitulo: true });
    expect(p.preventa.financiacion).toMatchObject({ entidad: 'Banco Ejemplo', cuotas: 24, prenda: true });
    expect(p.titulares[0].titular.nombre).toBe('Pérez, Juan Carlos');
    expect(p.preventa.firmas).toEqual([expect.objectContaining({ sector: 'Gerente', usuario: null })]);
    const ev = await Evento.findAll({ where: { clienteId: cliente.id } });
    expect(ev.map((e) => e.detalle)).toEqual(expect.arrayContaining(['Preventa PV-000001 cargada (Casa central): Chevrolet Tracker Premier · lista $42.000.000 · descuento $2.000.000 · venta $40.000.000 · gastos $1.700.000.']));
  });

  test('validaciones: lo que paga tiene que dar precio de venta + gastos, y lo que hace falta según cómo paga', async () => {
    expect((await vender(undefined)).body.error).toMatch(/sucursal/);
    expect((await vender(hoja({ sucursal: 'Otra' }))).body.error).toMatch(/Sucursal inexistente/);
    expect((await vender(hoja({ unidad: {} }))).body.error).toMatch(/elegila del stock o cargá al menos el modelo/);
    expect((await vender(hoja({ precioLista: 0 }))).body.error).toMatch(/precio de lista/);
    expect((await vender(hoja({ precioVenta: 43000000 }))).body.error).toMatch(/no puede ser mayor que el de lista/);
    expect((await vender(hoja({ pagos: { contadoInmediato: 40000000 } }))).body.error)
      .toBe('La forma de pago suma $40.000.000 y tiene que dar $41.700.000 (precio de venta $40.000.000 + gastos $1.700.000).');
    expect((await vender(hoja({ usadoEntregado: null }))).body.error).toMatch(/Unidad usada: completá marca, modelo y dominio/);
    expect((await vender(hoja({ financiacion: null }))).body.error).toMatch(/Financiación: indicá la entidad/);
    expect((await vender(hoja({ patenta: 'X' }))).body.error).toMatch(/quién patenta/);
    expect((await vender(hoja({ vendedores: [{ usuarioId: lucas.u.id }, { usuarioId: lucas.u.id }] }))).body.error).toMatch(/vendedor 2 tiene que ser otro/);
    await cliente.reload();
    expect(cliente.estado).toBe('En seguimiento'); // no quedó nada a medias
  });

  test('la unidad sale del stock con su precio de lista; los gastos nuevos y la observación quedan en el historial', async () => {
    const u = await Unidad.create({ vin: '9BGTEST0000000001', motor: 'M2', modelo: 'Tracker', version: '1.2T Premier', categoria: 'Auto', color: 'Gris', anio: 2026, precio: 45000000, estado: 'Disponible' });
    await Unidad.create({ vin: '9BGTEST0000000002', motor: 'M3', modelo: 'Onix', categoria: 'Auto', color: 'Rojo', precio: 30000000, estado: 'Vendida' });
    const st = (await get(lucas, '/api/stock/para-preventa?tipo=0km')).body.unidades;
    expect(st).toEqual([expect.objectContaining({ stockTipo: '0km', stockId: u.id, modelo: 'Tracker', precioLista: 45000000 })]);
    const gastos = { flete: 100000, grabado: 50000, selladoPrenda: 60000, impuestoProvincial: 70000, proporcionalPatente: 80000, otros: 40000, observacion: 'El flete lo bonifica la fábrica a medias.' };
    const r = await vender(hoja({
      unidad: { stockTipo: '0km', stockId: u.id, modelo: 'Inventado', marca: 'Chevrolet' }, precioLista: 1, precioVenta: 44000000, gastos,
      pagos: { contadoInmediato: 44400000 }, usadoEntregado: null, financiacion: null,
    }));
    expect(r.status).toBe(200);
    const p = (await get(gerente, `/api/clientes/${cliente.id}/preventa`)).body.preventa;
    expect(p.unidad).toMatchObject({ stockTipo: '0km', stockId: u.id, interno: String(u.id), marca: 'Chevrolet', modelo: 'Tracker', version: '1.2T Premier', vin: '9BGTEST0000000001' });
    expect(p).toMatchObject({ precioLista: 45000000, descuento: 1000000, precioVenta: 44000000, totalGastos: 400000, totalAPagar: 44400000 });
    expect(p.gastos).toMatchObject({ grabado: 50000, selladoPrenda: 60000, impuestoProvincial: 70000, proporcionalPatente: 80000, otros: 40000 });
    // El gerente cambia la observación: queda quién la escribió.
    const c = await put(gerente, `/api/clientes/${cliente.id}/preventa`, { ...hoja({ unidad: { stockTipo: '0km', stockId: u.id }, precioVenta: 44000000, gastos: { ...gastos, observacion: 'Flete bonificado completo.' }, pagos: { contadoInmediato: 44400000 }, usadoEntregado: null, financiacion: null }) });
    expect(c.status).toBe(200);
    const ev = (await Evento.findAll({ where: { clienteId: cliente.id }, order: [['id', 'ASC']] })).map((e) => `${e.autor}: ${e.detalle}`);
    expect(ev).toEqual(expect.arrayContaining([
      'Lucas Gómez: Preventa PV-000001 · observación de gastos de Lucas Gómez: El flete lo bonifica la fábrica a medias.',
      'Marcelo Ríos: Preventa PV-000001 · observación de gastos de Marcelo Ríos: Flete bonificado completo.',
    ]));
    // Tarjetas, cheques y otros también cuentan; la observación de la forma de pago queda con el nombre.
    const t = await put(lucas, `/api/clientes/${cliente.id}/preventa`, hoja({ unidad: { stockTipo: '0km', stockId: u.id }, precioVenta: 44000000, gastos, usadoEntregado: null, financiacion: null,
      pagos: { contadoInmediato: 30000000, tarjeta: 8000000, cheques: 6000000, otros: 400000, observacion: 'Cheques a 30 y 60 días.' } }));
    expect(t.status).toBe(200);
    expect(t.body.preventa).toMatchObject({ totalPagos: 44400000, pagos: { tarjeta: 8000000, cheques: 6000000, otros: 400000 } });
    expect((await Evento.findAll({ where: { clienteId: cliente.id } })).map((e) => e.detalle))
      .toContain('Preventa PV-000001 · observación de forma de pago de Lucas Gómez: Cheques a 30 y 60 días.');
    // Un 0km vendido no se puede elegir.
    expect((await put(gerente, `/api/clientes/${cliente.id}/preventa`, hoja({ unidad: { stockTipo: '0km', stockId: u.id + 1 } }))).body.error).toMatch(/ya está vendida/);
  });

  test('la numeración es consecutiva', async () => {
    const otro = await Cliente.create({ nombre: 'Ana Ruiz', telefono: '291 455-0002', telefonoNormalizado: '5492914550002', estado: 'En seguimiento', vendedorId: lucas.u.id });
    await vender(hoja({ precioLista: 'x' })); // falla: no consume número
    await vender(hoja());
    await post(lucas, `/api/clientes/${otro.id}/venta-informada`, {
      tipo: '0km', unidad: 'Onix', titulares: [{ titularId: tit.id, rol: 'Comprador', porcentaje: 100, acceso: tit.acceso }], preventa: hoja(),
    });
    expect((await get(admin, `/api/clientes/${cliente.id}/preventa`)).body.preventa.numero).toBe('PV-000001');
    expect((await get(admin, `/api/clientes/${otro.id}/preventa`)).body.preventa.numero).toBe('PV-000002');
  });

  test('la firma solo el gerente (o el dueño); si se corrige, la firma se borra', async () => {
    await vender(hoja());
    const url = `/api/clientes/${cliente.id}/preventa/firmas`;
    for (const q of [lucas, caja, admin]) expect((await post(q, url, {})).status).toBe(403);
    const vistaAdmin = (await get(admin, `/api/clientes/${cliente.id}/preventa`)).body.preventa.firmas;
    expect(vistaAdmin).toEqual([expect.objectContaining({ sector: 'Gerente', puedeFirmar: false })]);
    expect((await get(duenio, `/api/clientes/${cliente.id}/preventa`)).body.preventa.firmas[0].puedeFirmar).toBe(true);
    const r = await post(gerente, url, {});
    expect(r.status).toBe(200);
    expect(r.body.preventa.firmas).toEqual([expect.objectContaining({ sector: 'Gerente', usuario: 'Marcelo Ríos', puedeFirmar: false })]);
    expect((await post(duenio, url, {})).status).toBe(409);
    // Corrección: se borra la firma.
    const c = await put(lucas, `/api/clientes/${cliente.id}/preventa`, hoja({ precioVenta: 39000000, pagos: { contadoInmediato: 9000000, contadoAlRetirar: 6700000, usado: 10000000, financiacion: 15000000, financiacionTipo: 'Prendario' } }));
    expect(c.status).toBe(200);
    expect(c.body.preventa.precioVenta).toBe(39000000);
    expect(c.body.preventa.firmas[0].usuario).toBeNull();
    // El dueño también puede firmar.
    expect((await post(duenio, url, {})).body.preventa.firmas[0].usuario).toBe('Dueño');
    const ev = await Evento.findAll({ where: { clienteId: cliente.id } });
    expect(ev.map((e) => e.detalle)).toEqual(expect.arrayContaining([
      expect.stringMatching(/corregida: se borró la firma del gerente, hay que volver a firmar/),
      expect.stringMatching(/firmada por Marcelo Ríos \(gerente\)/),
      expect.stringMatching(/firmada por Dueño \(dueño\)/),
    ]));
  });

  test('observaciones: cualquiera que ve al cliente escribe, queda quién y no borra la firma', async () => {
    await vender(hoja({ observaciones: 'Entrega antes de fin de mes.' }));
    await post(gerente, `/api/clientes/${cliente.id}/preventa/firmas`, {});
    const url = `/api/clientes/${cliente.id}/preventa/observaciones`;
    expect((await post(caja, url, { texto: ' ' })).status).toBe(400);
    expect((await post(caja, url, { texto: 'Seña recibida en efectivo.' })).status).toBe(201);
    const r = await post(lucas, url, { texto: 'El cliente pide la unidad lavada.' });
    expect(r.body.preventa.notas).toEqual([
      expect.objectContaining({ autor: 'Carla Caja', rol: 'Caja', texto: 'Seña recibida en efectivo.' }),
      expect.objectContaining({ autor: 'Lucas Gómez', rol: 'Vendedor', texto: 'El cliente pide la unidad lavada.' }),
    ]);
    expect(r.body.preventa.firmas[0].usuario).toBe('Marcelo Ríos'); // la firma sigue
    expect((await post(sofia, url, { texto: 'hola' })).status).toBe(404);
    const ev = (await Evento.findAll({ where: { clienteId: cliente.id } })).map((e) => e.detalle);
    expect(ev).toEqual(expect.arrayContaining([
      'Preventa PV-000001 · observaciones de Lucas Gómez: Entrega antes de fin de mes.',
      'Preventa PV-000001 · observación de Carla Caja (Caja): Seña recibida en efectivo.',
      'Preventa PV-000001 · observación de Lucas Gómez (Vendedor): El cliente pide la unidad lavada.',
    ]));
  });

  test('otro vendedor no la ve ni la toca', async () => {
    await vender(hoja());
    expect((await get(sofia, `/api/clientes/${cliente.id}/preventa`)).status).toBe(404);
    expect((await put(sofia, `/api/clientes/${cliente.id}/preventa`, hoja())).status).toBe(404);
    expect((await put(caja, `/api/clientes/${cliente.id}/preventa`, hoja())).status).toBe(403);
  });
});
