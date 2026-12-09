const request = require('supertest');
const { sequelize, Cliente, Evento } = require('../src/db');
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
const hoja = (extra = {}) => ({
  unidad: { interno: '1234', marca: 'Chevrolet', modelo: 'Tracker Premier', anio: 2026, color1: 'Gris', dominio: '', nroPosicion: '15' },
  precioVenta: 40000000,
  pagos: { contadoInmediato: 10000000, contadoAlRetirar: 5000000, usado: 10000000, financiacion: 15000000, financiacionTipo: 'Prendario' },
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
      numero: expect.stringMatching(/^PV-\d{6}$/), precioVenta: 40000000, totalPagos: 40000000, totalGastos: 1700000, patenta: 'Concesionaria', hojaDeRuta: true,
      vendedores: [{ usuarioId: lucas.u.id, nombre: 'Lucas Gómez', comision: 300000 }, { usuarioId: sofia.u.id, nombre: 'Sofía Díaz', comision: 100000 }],
    });
    expect(p.preventa.usadoEntregado).toMatchObject({ dominio: 'AB123CD', copiaTitulo: true });
    expect(p.preventa.financiacion).toMatchObject({ entidad: 'Banco Ejemplo', cuotas: 24, prenda: true });
    expect(p.titulares[0].titular.nombre).toBe('Pérez, Juan Carlos');
    expect(p.preventa.firmas).toHaveLength(7);
    const ev = await Evento.findAll({ where: { clienteId: cliente.id } });
    expect(ev.map((e) => e.detalle)).toEqual(expect.arrayContaining([expect.stringMatching(/^Preventa PV-\d+ cargada: Chevrolet Tracker Premier · precio \$40\.000\.000\.$/)]));
  });

  test('validaciones: la forma de pago tiene que dar el precio, y lo que hace falta según cómo paga', async () => {
    expect((await vender(undefined)).body.error).toMatch(/marca y modelo/);
    expect((await vender(hoja({ pagos: { contadoInmediato: 1000 } }))).body.error).toMatch(/La forma de pago suma \$1\.000 y el precio de venta es \$40\.000\.000/);
    expect((await vender(hoja({ usadoEntregado: null }))).body.error).toMatch(/Unidad usada: completá marca, modelo y dominio/);
    expect((await vender(hoja({ financiacion: null }))).body.error).toMatch(/Financiación: indicá la entidad/);
    expect((await vender(hoja({ patenta: 'X' }))).body.error).toMatch(/quién patenta/);
    expect((await vender(hoja({ vendedores: [{ usuarioId: lucas.u.id }, { usuarioId: lucas.u.id }] }))).body.error).toMatch(/vendedor 2 tiene que ser otro/);
    await cliente.reload();
    expect(cliente.estado).toBe('En seguimiento'); // no quedó nada a medias
  });

  test('cada sector firma lo suyo; si se corrige, las firmas se borran', async () => {
    await vender(hoja());
    const url = `/api/clientes/${cliente.id}/preventa/firmas`;
    expect((await post(lucas, url, { sector: 'Gte. Ventas' })).status).toBe(403);
    expect((await post(caja, url, { sector: 'Gte. Ventas' })).status).toBe(403);
    expect((await post(gerente, url, { sector: 'Gte. Ventas' })).status).toBe(200);
    expect((await post(gerente, url, { sector: 'Gte. Ventas' })).status).toBe(409);
    expect((await post(caja, url, { sector: 'Tesorería' })).status).toBe(200);
    const r = await post(duenio, url, { sector: 'Gte. General' });
    const f = Object.fromEntries(r.body.preventa.firmas.map((x) => [x.sector, x.usuario]));
    expect(f).toMatchObject({ 'Gte. Ventas': 'Marcelo Ríos', Tesorería: 'Carla Caja', 'Gte. General': 'Dueño', Gestoría: null });
    // Lo que puede firmar Administración.
    const vistaAdmin = (await get(admin, `/api/clientes/${cliente.id}/preventa`)).body.preventa.firmas.filter((x) => x.puedeFirmar).map((x) => x.sector);
    expect(vistaAdmin).toEqual(['Sec. Comercial', 'Gestoría', 'Repuestos', 'Gte. Administrativo']);
    // Corrección: se borran las firmas.
    const c = await put(lucas, `/api/clientes/${cliente.id}/preventa`, hoja({ precioVenta: 39000000, pagos: { contadoInmediato: 9000000, contadoAlRetirar: 5000000, usado: 10000000, financiacion: 15000000, financiacionTipo: 'Prendario' } }));
    expect(c.status).toBe(200);
    expect(c.body.preventa.precioVenta).toBe(39000000);
    expect(c.body.preventa.firmas.every((x) => x.usuario === null)).toBe(true);
    const ev = await Evento.findAll({ where: { clienteId: cliente.id } });
    expect(ev.map((e) => e.detalle)).toEqual(expect.arrayContaining([expect.stringMatching(/corregida: se borraron 3 firma\(s\), hay que volver a firmar/)]));
  });

  test('otro vendedor no la ve ni la toca', async () => {
    await vender(hoja());
    expect((await get(sofia, `/api/clientes/${cliente.id}/preventa`)).status).toBe(404);
    expect((await put(sofia, `/api/clientes/${cliente.id}/preventa`, hoja())).status).toBe(404);
    expect((await put(caja, `/api/clientes/${cliente.id}/preventa`, hoja())).status).toBe(403);
  });
});
