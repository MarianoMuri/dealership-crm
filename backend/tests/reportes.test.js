const request = require('supertest');
const ExcelJS = require('exceljs');
const {
  sequelize, Cliente, Unidad, Usado, Auditoria,
} = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const mesActual = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);

/** Baja el Excel como binario y lo abre. */
async function bajar(q, url) {
  const r = await request(app).get(url).set('Authorization', q.auth).buffer(true)
    .parse((res, cb) => { const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
  if (r.status !== 200) return { r };
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(r.body);
  return { r, libro };
}
const filas = (h) => h.getSheetValues().slice(1).map((f) => (f ? f.slice(1) : f)).filter(Boolean);

let caja; let gerente; let duenio; let lucas; let carla;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${Math.random()}` }] }) });
  caja = await crearUsuario('caja', 'Andrea López');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  duenio = await crearUsuario('duenio', 'Valeria Ortiz');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  carla = await Cliente.create({ nombre: 'Carla Medina', telefono: '291 412-0045', telefonoNormalizado: '5492914120045', vendedorId: lucas.u.id, estado: 'Venta informada', tieneUsado: true, usadoPatente: 'AD 117 MN', usadoModelo: 'Fiesta 2018' });
  const u = await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'Strada', version: 'Volcano', categoria: 'Utilitario', color: 'Negro', costo: 25000000, precio: 31800000, estado: 'Disponible' });
  await Usado.create({ patente: 'AC 123 BD', modelo: 'Hatch 1.4', anio: 2018, km: 82000, costo: 8200000, mercado: 10400000, precio: 10400000, titular08: 'Otro (tercero)', titularNombre: 'Carlos Rivas', origen: 'Compra directa', estado: 'En stock' });
  await request(app).post('/api/pagos').set('Authorization', caja.auth).send({ clienteId: carla.id, concepto: 'Seña', monto: 1800000, medio: 'Transferencia', unidadTipo: '0km', unidadId: u.id, pagador: 'Jorge Medina' });
  await request(app).post('/api/pagos').set('Authorization', caja.auth).send({ clienteId: carla.id, concepto: 'Saldo', monto: 30000000, medio: 'Transferencia' });
  await request(app).post('/api/caja/facturas').set('Authorization', caja.auth).send({ clienteId: carla.id, condicionIva: 'Consumidor final', documento: '30123456' });
});
afterAll(() => sequelize.close());

describe('reportes en Excel', () => {
  test('ventas del mes: detalle con neto y comisión, totales con fórmula y hoja por vendedor', async () => {
    const { r, libro } = await bajar(gerente, `/api/reportes/ventas.xlsx?mes=${mesActual()}`);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.headers['content-disposition']).toContain(`ventas-${mesActual()}.xlsx`);
    const h = libro.getWorksheet('Ventas facturadas');
    const [enc, venta, total] = filas(h);
    expect(enc).toEqual(['Fecha', 'Factura', 'Cliente', 'Unidad', 'Vendedor', 'Total', 'IVA %', 'Neto sin IVA', 'Comisión %', 'Comisión']);
    expect(venta.slice(1, 10)).toEqual(['B 0003-00000001', 'Carla Medina', expect.stringContaining('Strada'), 'Lucas Gómez', 31800000, 10.5, 28778280.54, 1, 287782.81]);
    expect(total[0]).toBe('Total');
    expect(total[5]).toMatchObject({ formula: 'SUM(F2:F2)' });
    expect(filas(libro.getWorksheet('Comisiones por vendedor'))[1]).toEqual(['Lucas Gómez', 1, 28778280.54, 287782.81]);
  });

  test('pagos del mes con el tercero marcado; la hora es la de Argentina', async () => {
    const { libro } = await bajar(duenio, `/api/reportes/pagos.xlsx?mes=${mesActual()}`);
    const [, sena, saldo] = filas(libro.getWorksheet('Pagos'));
    expect(sena.slice(1, 10)).toEqual(['R-000001', 'Carla Medina', 'Seña', expect.stringContaining('Strada'), 'Transferencia', 1800000, 'Jorge Medina', 'Sí', 'Andrea López']);
    expect(saldo[7]).toBe('Carla Medina');
    const ahoraAR = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
    expect(String(sena[0].getUTCHours()).padStart(2, '0')).toBe(ahoraAR);
  });

  test('stock con costos, titular del 08 y gastos', async () => {
    const { libro } = await bajar(gerente, '/api/reportes/stock.xlsx');
    expect(filas(libro.getWorksheet('0km'))[1]).toEqual(expect.arrayContaining(['Vendida', 'Strada', 25000000, 31800000]));
    expect(filas(libro.getWorksheet('Usados'))[1]).toEqual(expect.arrayContaining(['AC 123 BD', 'Carlos Rivas (Otro (tercero))', 8200000]));
  });

  test('clientes con usado declarado; cada exportación queda en el historial', async () => {
    const { libro } = await bajar(gerente, '/api/reportes/clientes.xlsx');
    expect(filas(libro.getWorksheet('Clientes'))[1]).toEqual(expect.arrayContaining(['Carla Medina', 'Lucas Gómez', 'AD 117 MN · Fiesta 2018']));
    expect(await Auditoria.findOne({ where: { accion: 'Reporte exportado' } })).toMatchObject({ usuario: 'Marcelo Ríos', detalle: 'Clientes' });
  });

  test('solo Gerencia y el Dueño; mes y tipo validados', async () => {
    expect((await bajar(lucas, `/api/reportes/ventas.xlsx?mes=${mesActual()}`)).r.status).toBe(403);
    expect((await bajar(caja, '/api/reportes/pagos.xlsx?mes=2026-12')).r.status).toBe(403);
    expect((await bajar(gerente, '/api/reportes/ventas.xlsx?mes=diciembre')).r.status).toBe(400);
    expect((await bajar(gerente, '/api/reportes/sueldos.xlsx')).r.status).toBe(404);
    expect((await request(app).get('/api/reportes/stock.xlsx')).status).toBe(401);
  });
});
