const request = require('supertest');
const { sequelize, Cliente, Unidad, Usado, Alerta, Auditoria, Evento, Factura } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const put = (q, url, body) => api().put(url).set('Authorization', q.auth).send(body);
const get = (q, url) => api().get(url).set('Authorization', q.auth);
const mesActual = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);

let caja; let admin; let gerente; let duenio; let lucas; let sofia;
let carla; let strada;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${Math.random()}` }] }) });
  caja = await crearUsuario('caja', 'Andrea López');
  admin = await crearUsuario('admin', 'Laura Sosa');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  duenio = await crearUsuario('duenio', 'Valeria Ortiz');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  carla = await Cliente.create({ nombre: 'Carla Medina', telefono: '291 412-0045', telefonoNormalizado: '5492914120045', vendedorId: lucas.u.id, estado: 'Venta informada', tieneUsado: true, usadoPatente: 'AD 117 MN', usadoModelo: 'Fiesta 2018' });
  strada = await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'Strada', version: 'Volcano', categoria: 'Utilitario', color: 'Negro', precio: 31800000, estado: 'Disponible' });
});
afterAll(() => sequelize.close());

/** Seña + saldo total + factura: deja la venta lista para documentar y entregar. */
async function ventaPagadaYFacturada() {
  await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Seña', monto: 1800000, medio: 'Transferencia', unidadTipo: '0km', unidadId: strada.id });
  await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 30000000, medio: 'Transferencia' });
  return post(caja, '/api/caja/facturas', { clienteId: carla.id, condicionIva: 'Consumidor final', documento: '30123456' });
}
const DOCS_0KM = ['boleto', 'certificado', 'f01', 'registro', 'seguro'];

describe('documentación y entrega', () => {
  test('checklist del 0km: la factura se marca sola; la patente se valida', async () => {
    await ventaPagadaYFacturada();
    const d = (await get(admin, `/api/ventas/${carla.id}/documentacion`)).body;
    expect(d.items.map((i) => i.clave)).toEqual(['boleto', 'factura', 'certificado', 'f01', 'registro', 'seguro', 'dominio']);
    expect(d.items.find((i) => i.clave === 'factura')).toMatchObject({ completo: true, valor: 'B 0003-00000001' });
    expect((await put(admin, `/api/ventas/${carla.id}/documentacion/factura`, { completo: false })).status).toBe(400);
    expect((await put(admin, `/api/ventas/${carla.id}/documentacion/dominio`, { completo: true, valor: 'XX' })).status).toBe(400);
    const r = await put(admin, `/api/ventas/${carla.id}/documentacion/dominio`, { completo: true, valor: 'af123bc' });
    expect(r.body.items.find((i) => i.clave === 'dominio')).toMatchObject({ completo: true, valor: 'AF 123 BC', actualizadoPor: 'Laura Sosa' });
    expect((await put(caja, `/api/ventas/${carla.id}/documentacion/boleto`, { completo: true })).status).toBe(403);
    expect((await get(sofia, `/api/ventas/${carla.id}/documentacion`)).status).toBe(404);
  });

  test('con crédito prendario se exige la prenda; desmarcar un documento genera alerta', async () => {
    await ventaPagadaYFacturada();
    await post(lucas, '/api/caja/financiaciones', { clienteId: carla.id, tipo: 'Crédito prendario', entidad: 'Banco Nación', monto: 10000000, cuotas: 36 });
    const d = (await get(admin, `/api/ventas/${carla.id}/documentacion`)).body;
    expect(d.items.map((i) => i.clave)).toContain('prenda');
    await put(admin, `/api/ventas/${carla.id}/documentacion/boleto`, { completo: true });
    await put(gerente, `/api/ventas/${carla.id}/documentacion/boleto`, { completo: false });
    expect((await Alerta.findOne({ where: { tipo: 'Documento desmarcado' } })).detalle).toMatch(/Marcelo Ríos desmarcó "Boleto/);
  });

  test('la entrega exige todo: documentación, saldo cero y estado de cuenta enviado después del último pago', async () => {
    await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Seña', monto: 1800000, medio: 'Transferencia', unidadTipo: '0km', unidadId: strada.id });
    expect((await post(caja, `/api/ventas/${carla.id}/entregar`)).status).toBe(403);
    const r1 = await post(gerente, `/api/ventas/${carla.id}/entregar`);
    expect(r1.status).toBe(409);
    expect(r1.body.faltan).toEqual(expect.arrayContaining(['Facturar la unidad', 'Boleto de compraventa firmado', 'Saldo pendiente: $30.000.000', 'Enviar el estado de cuenta al cliente (después del último pago)']));

    await post(admin, `/api/caja/estado-cuenta/${carla.id}/enviar`); // se manda ANTES del último pago: no vale
    await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 30000000, medio: 'Transferencia' });
    await post(caja, '/api/caja/facturas', { clienteId: carla.id, condicionIva: 'Consumidor final', documento: '30123456' });
    for (const k of DOCS_0KM) await put(admin, `/api/ventas/${carla.id}/documentacion/${k}`, { completo: true });
    await put(admin, `/api/ventas/${carla.id}/documentacion/dominio`, { completo: true, valor: 'AF123BC' });
    const r2 = await post(gerente, `/api/ventas/${carla.id}/entregar`);
    expect(r2.body.faltan).toEqual(['Enviar el estado de cuenta al cliente (después del último pago)']);

    await new Promise((r) => setTimeout(r, 15));
    await post(admin, `/api/caja/estado-cuenta/${carla.id}/enviar`);
    const ok = await post(gerente, `/api/ventas/${carla.id}/entregar`);
    expect(ok.status).toBe(200);
    expect((await Unidad.findByPk(strada.id)).estado).toBe('Entregada');
    expect((await Cliente.findByPk(carla.id)).estado).toBe('Entregado');
    expect((await Auditoria.findOne({ where: { accion: 'Unidad entregada' } })).detalle).toMatch(/AF 123 BC/);
    expect((await post(gerente, `/api/ventas/${carla.id}/entregar`)).status).toBe(409);
  });
});

describe('usado declarado que no entró', () => {
  test('al facturar sin haber entregado el usado declarado, se genera la alerta (una sola vez)', async () => {
    await ventaPagadaYFacturada();
    const a = await Alerta.findAll({ where: { tipo: 'Usado declarado que no entró' } });
    expect(a).toHaveLength(1);
    expect(a[0].detalle).toMatch(/Fiesta 2018 \(AD 117 MN\)/);
  });

  test('si el usado entró en parte de pago, no hay alerta', async () => {
    await Usado.create({ patente: 'AD 117 MN', modelo: 'Fiesta 2018', anio: 2018, costo: 8000000, mercado: 9000000, origen: 'Parte de pago', clienteId: carla.id, titular08: 'Concesionaria', estado: 'En stock' });
    await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Seña', monto: 1800000, medio: 'Transferencia', unidadTipo: '0km', unidadId: strada.id });
    await post(caja, '/api/caja/facturas', { clienteId: carla.id, condicionIva: 'Consumidor final', documento: '30123456' });
    expect(await Alerta.count({ where: { tipo: 'Usado declarado que no entró' } })).toBe(0);
  });
});

describe('panel del dueño', () => {
  test('alertas abiertas e indicadores por vendedor; solo Gerencia y Dueño', async () => {
    await ventaPagadaYFacturada();
    await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 1, medio: 'Efectivo', pagador: 'Automotores Del Sur SRL' });
    expect((await get(lucas, '/api/panel')).status).toBe(403);
    const p = (await get(duenio, '/api/panel')).body;
    expect(p.alertasPorTipo).toMatchObject({ 'Usado declarado que no entró': 1, 'Pago de un tercero': 1 });
    const l = p.indicadores.find((i) => i.nombre === 'Lucas Gómez');
    expect(l).toMatchObject({ clientes: 1, ventas: 1, conversion: 100, ventasConUsadoDeclarado: 1, usadoDeclaradoQueNoEntro: 1, pagosDeTerceros: 1 });
    expect(p.indicadores.find((i) => i.nombre === 'Sofía Díaz')).toMatchObject({ ventas: 0, banderas: 0 });
  });

  test('cerrar una alerta exige decir qué se verificó, y queda en el historial', async () => {
    await ventaPagadaYFacturada();
    const a = await Alerta.findOne({ where: { tipo: 'Usado declarado que no entró' } });
    expect((await post(gerente, `/api/alertas/${a.id}/resolver`, { resolucion: 'ok' })).status).toBe(400);
    const r = await post(gerente, `/api/alertas/${a.id}/resolver`, { resolucion: 'Llamé a la clienta: vendió el Fiesta a su hermano. Verificado con informe de dominio.' });
    expect(r.body.alerta).toMatchObject({ resuelta: true, resueltaPor: 'Marcelo Ríos' });
    expect((await get(duenio, '/api/panel')).body.alertas.find((x) => x.id === a.id)).toBeUndefined();
    expect(await Auditoria.count({ where: { accion: 'Alerta resuelta' } })).toBe(1);
    expect((await post(gerente, `/api/alertas/${a.id}/resolver`, { resolucion: 'De nuevo resuelta' })).status).toBe(409);
  });
});

describe('historial inalterable', () => {
  test('filtros por área, usuario y texto; solo Gerencia y Dueño', async () => {
    await ventaPagadaYFacturada();
    expect((await get(caja, '/api/auditoria')).status).toBe(403);
    const todo = (await get(duenio, '/api/auditoria')).body;
    expect(todo.total).toBeGreaterThanOrEqual(4);
    expect(todo.areas).toEqual(expect.arrayContaining(['Pago', 'Factura', 'Stock']));
    const pagos = (await get(duenio, '/api/auditoria?area=Pago')).body;
    expect(pagos.registros.every((r) => r.area === 'Pago')).toBe(true);
    expect((await get(duenio, '/api/auditoria?usuario=andrea&q=seña')).body.total).toBe(2); // el pago y la reserva
    expect((await get(duenio, '/api/auditoria?area=Pago&usuario=andrea&q=seña')).body.total).toBe(1);
  });

  test('la aplicación no puede editar ni borrar el historial', async () => {
    const a = await Auditoria.create({ usuario: 'X', area: 'Test', accion: 'Algo', detalle: 'd' });
    await expect(a.update({ detalle: 'cambiado' })).rejects.toThrow(/no se puede modificar/);
    await expect(a.destroy()).rejects.toThrow(/no se puede modificar/);
    await expect(Auditoria.destroy({ where: {} })).rejects.toThrow(/no se puede modificar/);
    await expect(Evento.update({ detalle: 'x' }, { where: {} })).rejects.toThrow(/no se puede modificar/);
  });

  (process.env.DATABASE_URL ? test : test.skip)('ni siquiera entrando directo a PostgreSQL', async () => {
    await Auditoria.create({ usuario: 'X', area: 'Test', accion: 'Algo', detalle: 'd' });
    await expect(sequelize.query("UPDATE auditoria SET detalle = 'trucho'")).rejects.toThrow(/no se puede modificar ni borrar/);
    await expect(sequelize.query('DELETE FROM auditoria')).rejects.toThrow(/no se puede modificar ni borrar/);
  });
});

describe('comisiones', () => {
  test('1% sobre el neto sin IVA; el vendedor ve su total y Gerencia el detalle', async () => {
    await ventaPagadaYFacturada();
    const mes = mesActual();
    const g = (await get(gerente, `/api/comisiones?mes=${mes}`)).body;
    const neto = 31800000 / 1.105;
    expect(g.detalle[0]).toMatchObject({ vendedor: 'Lucas Gómez', alicuota: 10.5, porcentaje: 1 });
    expect(g.detalle[0].neto).toBeCloseTo(neto, 1);
    expect(g.total).toBeCloseTo(neto / 100, 1);
    expect(g.porVendedor).toEqual([expect.objectContaining({ vendedor: 'Lucas Gómez', ventas: 1 })]);

    const v = (await get(lucas, `/api/comisiones?mes=${mes}`)).body;
    expect(v.total).toBeCloseTo(neto / 100, 1);
    expect(v.ventas[0]).toEqual({ factura: 'B 0003-00000001', fecha: expect.any(String), cliente: 'Carla Medina', unidad: 'Strada Volcano Negro', comision: expect.any(Number) });
    expect(v.ventas[0].neto).toBeUndefined();
    expect((await get(sofia, `/api/comisiones?mes=${mes}`)).body.total).toBe(0);
    expect((await get(caja, `/api/comisiones?mes=${mes}`)).status).toBe(403);
    expect((await get(gerente, '/api/comisiones?mes=2026-13')).status).toBe(400);
  });

  test('el vendedor y el % quedan fijos al facturar: reasignar o cambiar el % no altera lo facturado', async () => {
    await ventaPagadaYFacturada();
    expect((await put(gerente, '/api/comisiones/porcentaje', { porcentaje: 2 })).status).toBe(403);
    expect((await put(duenio, '/api/comisiones/porcentaje', { porcentaje: 1.5 })).body.porcentaje).toBe(1.5);
    await carla.update({ vendedorId: sofia.u.id });
    const g = (await get(duenio, `/api/comisiones?mes=${mesActual()}`)).body;
    expect(g.porcentajeActual).toBe(1.5);
    expect(g.detalle[0]).toMatchObject({ vendedor: 'Lucas Gómez', porcentaje: 1 });
    expect((await Auditoria.findOne({ where: { accion: 'Porcentaje de comisión cambiado' } })).detalle).toMatch(/1% → 1.5%/);
    expect(Number((await Factura.findOne()).comisionPct)).toBe(1);
  });
});
