const request = require('supertest');
const { sequelize, Cliente, Unidad, Usado, Pago, MensajeWA, Alerta, Auditoria, Factura, Evento } = require('../src/db');
const { crearApp } = require('../src/app');
const config = require('../src/config');
const { normalizarCuit } = require('../src/facturacion/cuit');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const get = (q, url) => api().get(url).set('Authorization', q.auth);

/** Arma un CUIT válido (calcula el dígito verificador). */
function cuit(prefijo, dni) {
  const base = `${prefijo}${String(dni).padStart(8, '0')}`;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let dv = 11 - (pesos.reduce((a, p, i) => a + p * Number(base[i]), 0) % 11);
  if (dv === 11) dv = 0;
  return dv === 10 ? cuit(prefijo, dni + 1) : `${base}${dv}`;
}

let caja; let admin; let gerente; let duenio; let lucas; let sofia; let usadosU;
let carla; let diego; let strada; let cronos; let gol;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${Math.random()}` }] }) });
  caja = await crearUsuario('caja', 'Andrea López');
  admin = await crearUsuario('admin', 'Laura Sosa');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  duenio = await crearUsuario('duenio', 'Dueño Demo');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  usadosU = await crearUsuario('usados', 'Raúl Méndez');
  carla = await Cliente.create({ nombre: 'Carla Medina', telefono: '291 412-0045', telefonoNormalizado: '5492914120045', vendedorId: lucas.u.id, estado: 'Venta informada' });
  diego = await Cliente.create({ nombre: 'Diego Sosa', telefono: '291 470-3321', telefonoNormalizado: '5492914703321', vendedorId: sofia.u.id, estado: 'En seguimiento' });
  strada = await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'Strada', version: 'Volcano', categoria: 'Utilitario', color: 'Negro', precio: 31800000, estado: 'Disponible' });
  cronos = await Unidad.create({ vin: '8AP359A1DTU123459', motor: 'M2', modelo: 'Cronos', version: 'Drive', categoria: 'Auto', color: 'Gris', precio: 28500000, estado: 'Disponible' });
  gol = await Usado.create({ patente: 'AB 123 CD', modelo: 'Gol Trend 2018', anio: 2018, km: 85000, costo: 9800000, mercado: 11000000, precio: 11000000, titular08: 'Concesionaria', fotos: 2, estado: 'En stock', ingresoEn: new Date() });
});
afterAll(() => sequelize.close());

const seña = (cliente, extra = {}) => post(caja, '/api/pagos', { clienteId: cliente.id, concepto: 'Seña', monto: 1000000, medio: 'Transferencia', unidadTipo: '0km', unidadId: strada.id, ...extra });

describe('la seña reserva la unidad', () => {
  test('0km: queda Reservada para ese cliente y nadie más la puede señar', async () => {
    const r = await seña(carla);
    expect(r.status).toBe(201);
    expect(r.body.unidad).toMatchObject({ tipo: '0km', descripcion: 'Strada Volcano Negro', estado: 'Reservada' });
    expect(await Unidad.findByPk(strada.id)).toMatchObject({ estado: 'Reservada', compradorId: carla.id });
    expect((await Cliente.findByPk(carla.id)).estado).toBe('Reservado');
    const otra = await seña(diego);
    expect(otra.status).toBe(409);
    expect(otra.body.error).toMatch(/Reservada/);
    expect(await Auditoria.count({ where: { accion: 'Unidad reservada' } })).toBe(1);
  });

  test('usado: queda Reservado y Usados ya no lo puede vender a otro', async () => {
    const r = await seña(diego, { unidadTipo: 'usado', unidadId: gol.id });
    expect(r.body.unidad).toMatchObject({ tipo: 'usado', estado: 'Reservado', descripcion: 'Gol Trend 2018 (AB 123 CD)' });
    expect((await post(usadosU, `/api/stock/usados/${gol.id}/vender`, { comprador: 'Otro Comprador', precio: 11000000 })).status).toBe(400);
  });

  test('sin seña no hay saldo; la seña tiene que decir qué unidad; los pagos van a la unidad reservada', async () => {
    expect((await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 5, medio: 'x' })).status).toBe(400);
    expect((await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Seña', monto: 5, medio: 'x' })).body.error).toMatch(/qué unidad/);
    await seña(carla);
    const saldo = await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 5000000, medio: 'Transferencia' });
    expect(saldo.status).toBe(201);
    expect(saldo.body.pago).toMatchObject({ unidadTipo: '0km', unidadId: strada.id, unidad: 'Strada Volcano Negro', monto: 5000000 });
    const otraUnidad = await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 1, medio: 'x', unidadTipo: '0km', unidadId: cronos.id });
    expect(otraUnidad.status).toBe(409);
  });

  test('una unidad bloqueada o pendiente de recepción no se puede señar', async () => {
    await cronos.update({ estado: 'Pendiente de recepción' });
    expect((await seña(carla, { unidadId: cronos.id })).status).toBe(409);
  });

  test('Gerencia libera la reserva: la unidad vuelve a la venta y se avisa la devolución', async () => {
    await seña(carla);
    expect((await post(caja, `/api/stock/0km/${strada.id}/liberar-reserva`, { motivo: 'El cliente se arrepintió' })).status).toBe(403);
    expect((await post(gerente, `/api/stock/0km/${strada.id}/liberar-reserva`, { motivo: 'x' })).status).toBe(400);
    const r = await post(gerente, `/api/stock/0km/${strada.id}/liberar-reserva`, { motivo: 'El cliente se arrepintió' });
    expect(r.body).toMatchObject({ unidad: { estado: 'Disponible' }, pagado: 1000000 });
    expect((await Cliente.findByPk(carla.id)).estado).toBe('En seguimiento');
    expect((await Alerta.findOne({ where: { tipo: 'Reserva liberada con pagos' } })).detalle).toMatch(/\$1\.000\.000/);
    expect((await seña(diego)).status).toBe(201); // ahora sí la puede señar otro
  });
});

describe('descuentos y estado de cuenta', () => {
  test('el vendedor no pide descuentos: Gerencia pone el precio final y el estado de cuenta lo toma', async () => {
    expect((await post(lucas, '/api/caja/descuentos', { clienteId: carla.id, monto: 500000, motivo: 'Igualar otra agencia' })).status).toBe(403);
    expect((await post(gerente, '/api/caja/precio-final', { clienteId: carla.id, precio: 31300000 })).status).toBe(409); // sin reserva
    await seña(carla);
    expect((await post(lucas, '/api/caja/precio-final', { clienteId: carla.id, precio: 30000000 })).status).toBe(403);
    expect((await post(caja, '/api/caja/precio-final', { clienteId: carla.id, precio: 30000000 })).status).toBe(403);
    const r = await post(gerente, '/api/caja/precio-final', { clienteId: carla.id, precio: 31300000, motivo: 'Igualar otra agencia.' });
    expect(r.status).toBe(201);
    expect(r.body.ajuste).toMatchObject({ monto: 500000, estado: 'aprobado' });
    expect((await post(gerente, '/api/caja/precio-final', { clienteId: carla.id, precio: 31300000 })).body.error).toMatch(/ya es el precio/);
    // lo puede volver a cambiar (también para arriba)
    expect((await post(duenio, '/api/caja/precio-final', { clienteId: carla.id, precio: 31500000 })).body.ajuste.monto).toBe(-200000);
    const ev = await Evento.findOne({ where: { clienteId: carla.id, autor: 'Marcelo Ríos' }, order: [['id', 'DESC']] });
    expect(ev.detalle).toMatch(/Precio de la operación: \$31\.800\.000 → \$31\.300\.000 \(lista \$31\.800\.000\) · Igualar otra agencia\./);

    await Usado.create({ patente: 'AD 117 MN', modelo: 'Fiesta 2018', anio: 2018, costo: 8000000, mercado: 9000000, origen: 'Parte de pago', clienteId: carla.id, titular08: 'Concesionaria', estado: 'En stock' });
    await post(caja, '/api/pagos', { clienteId: carla.id, concepto: 'Saldo', monto: 7300000, medio: 'Transferencia' });

    const ec = (await get(lucas, `/api/caja/estado-cuenta/${carla.id}`)).body;
    expect(ec.precio).toBe(31800000);
    expect(ec.totales).toEqual({ descuentos: 300000, usado: 8000000, pagos: 8300000, saldo: 15200000 });
    expect(ec.pagos).toHaveLength(2);
    expect((await get(sofia, `/api/caja/estado-cuenta/${carla.id}`)).status).toBe(404);
  });

  test('el estado de cuenta se manda por WhatsApp desde la empresa', async () => {
    await seña(carla);
    fetch.mockClear();
    expect((await post(lucas, `/api/caja/estado-cuenta/${carla.id}/enviar`)).status).toBe(403);
    const r = await post(admin, `/api/caja/estado-cuenta/${carla.id}/enviar`);
    expect(r.body.whatsapp.estado).toBe('enviado');
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.template.name).toBe('estado_cuenta');
    expect(body.template.components[0].parameters.map((p) => p.text)).toEqual(['Carla', 'Concesionaria Demo', 'Strada Volcano Negro', '$1.000.000', '$30.800.000', '291 400-0000']);
    expect(await Auditoria.count({ where: { accion: 'Estado de cuenta enviado', usuario: 'Laura Sosa' } })).toBe(1);
  });
});

describe('facturación', () => {
  const facturar = (q, cliente, datos) => post(q, '/api/caja/facturas', { clienteId: cliente.id, ...datos });

  test('factura B a consumidor final con DNI: IVA de utilitario, unidad vendida', async () => {
    await seña(carla);
    const r = await facturar(caja, carla, { condicionIva: 'Consumidor final', documento: '30.123.456' });
    expect(r.status).toBe(201);
    expect(r.body.factura).toMatchObject({ tipo: 'B', numero: 1, docTipo: 'DNI', alicuota: 10.5, total: 31800000, proveedor: 'simulado' });
    expect(r.body.factura.neto + r.body.factura.iva).toBeCloseTo(31800000, 2);
    expect(r.body.factura.cae).toMatch(/^\d{14}$/);
    expect(r.body.factura.numeroCompleto).toBe('B 0003-00000001');
    expect((await Unidad.findByPk(strada.id)).estado).toBe('Vendida');
    expect((await Cliente.findByPk(carla.id)).estado).toBe('Vendido');
    expect((await facturar(caja, carla, { documento: '30123456' })).status).toBe(409); // ya vendida: no se factura de nuevo
  });

  test('factura A exige CUIT válido; auto con IVA 21%; el precio final de Gerencia baja el total', async () => {
    await seña(diego, { unidadId: cronos.id });
    await post(gerente, '/api/caja/precio-final', { clienteId: diego.id, precio: 28200000, motivo: 'Pago contado' });
    const valido = cuit('30', 71234567);
    const malDigito = valido.slice(0, 10) + String((Number(valido[10]) + 1) % 10);
    expect((await facturar(caja, diego, { condicionIva: 'Responsable inscripto', documento: malDigito })).body.error).toMatch(/CUIT inválido/);
    expect(normalizarCuit(valido)).toBe(valido);
    const r = await facturar(admin, diego, { condicionIva: 'Responsable inscripto', documento: valido });
    expect(r.body.factura).toMatchObject({ tipo: 'A', docTipo: 'CUIT', docNro: valido, alicuota: 21, total: 28200000 });
    expect(r.body.factura.neto).toBeCloseTo(28200000 / 1.21, 2);
  });

  test('numeración correlativa por tipo; una unidad no se factura dos veces', async () => {
    await seña(carla);
    await seña(diego, { unidadId: cronos.id });
    expect((await facturar(caja, carla, { documento: '30123456' })).body.factura.numero).toBe(1);
    expect((await facturar(caja, diego, { documento: '28999888' })).body.factura.numero).toBe(2);
    expect(await Factura.count()).toBe(2);
  });

  test('usados y roles: el usado queda pendiente del contador; el vendedor no factura', async () => {
    await seña(diego, { unidadTipo: 'usado', unidadId: gol.id });
    expect((await facturar(caja, diego, { documento: '30123456' })).body.error).toMatch(/contador/);
    await seña(carla);
    expect((await facturar(lucas, carla, { documento: '30123456' })).status).toBe(403);
  });

  test('con ARCA sin configurar, avisa claro y no factura', async () => {
    await seña(carla);
    config.facturacion.proveedor = 'arca';
    try {
      const r = await facturar(caja, carla, { documento: '30123456' });
      expect(r.status).toBe(503);
      expect(r.body.error).toMatch(/certificado/);
      expect(await Factura.count()).toBe(0);
      expect((await Unidad.findByPk(strada.id)).estado).toBe('Reservada');
    } finally { config.facturacion.proveedor = 'simulado'; }
  });
});

describe('financiación', () => {
  test('el vendedor la pide; Administración la avanza; al liquidarse entra como pago en Caja', async () => {
    await seña(carla);
    expect((await post(sofia, '/api/caja/financiaciones', { clienteId: carla.id, tipo: 'Crédito prendario', entidad: 'Banco Nación', monto: 15000000, cuotas: 36 })).status).toBe(404);
    const f = (await post(lucas, '/api/caja/financiaciones', { clienteId: carla.id, tipo: 'Crédito prendario', entidad: 'Banco Nación', monto: 15000000, cuotas: 36 })).body.financiacion;
    expect(f.estado).toBe('Carpeta en armado');
    expect((await post(lucas, `/api/caja/financiaciones/${f.id}/avanzar`)).status).toBe(403);
    for (const e of ['Enviada a la entidad', 'Aprobada', 'Prenda firmada']) {
      expect((await post(admin, `/api/caja/financiaciones/${f.id}/avanzar`)).body.financiacion.estado).toBe(e);
    }
    fetch.mockClear();
    const liq = await post(admin, `/api/caja/financiaciones/${f.id}/avanzar`);
    expect(liq.body.financiacion.estado).toBe('Liquidada');
    expect(liq.body.pago).toMatchObject({ concepto: 'Liquidación de crédito', monto: 15000000, pagador: 'Banco Nación', pagaTercero: false, unidadId: strada.id });
    expect(liq.body.whatsapp.estado).toBe('enviado');
    expect(await Alerta.count({ where: { tipo: 'Pago de un tercero' } })).toBe(0); // la entidad no es un "tercero sospechoso"
    expect((await get(caja, `/api/caja/estado-cuenta/${carla.id}`)).body.totales.pagos).toBe(16000000);
    expect((await post(admin, `/api/caja/financiaciones/${f.id}/avanzar`)).status).toBe(400);
  });

  test('crédito personal, entidad "Otro" con detalle y gastos del crédito', async () => {
    const op = (await get(lucas, '/api/caja/financiaciones/opciones')).body;
    expect(op.tipos).toContain('Crédito personal');
    expect(op.entidades.at(-1)).toBe('Otro');
    const base = { clienteId: carla.id, tipo: 'Crédito personal', entidad: 'Otro', monto: 5000000, cuotas: 12, gastos: 185000.5 };
    expect((await post(lucas, '/api/caja/financiaciones', base)).body.error).toMatch(/escribí en observaciones cuál es/);
    expect((await post(lucas, '/api/caja/financiaciones', { ...base, gastos: -1, observaciones: 'Mutual del sindicato' })).body.error).toMatch(/gastos del crédito/);
    const r = await post(lucas, '/api/caja/financiaciones', { ...base, observaciones: 'Mutual del sindicato' });
    expect(r.status).toBe(201);
    expect(r.body.financiacion).toMatchObject({ tipo: 'Crédito personal', entidad: 'Otro', gastos: 185000.5, observaciones: 'Mutual del sindicato' });
    expect((await get(admin, '/api/caja/financiaciones')).body.financiaciones[0].gastos).toBe(185000.5);
  });

  test('sin unidad reservada no se liquida: la carpeta no avanza', async () => {
    const f = (await post(admin, '/api/caja/financiaciones', { clienteId: diego.id, tipo: 'Plan de ahorro', entidad: 'Plan de ahorro de la marca', monto: 20000000, cuotas: 84 })).body.financiacion;
    for (let i = 0; i < 3; i++) await post(admin, `/api/caja/financiaciones/${f.id}/avanzar`);
    const r = await post(admin, `/api/caja/financiaciones/${f.id}/avanzar`);
    expect(r.status).toBe(400);
    expect((await get(admin, '/api/caja/financiaciones')).body.financiaciones[0].estado).toBe('Prenda firmada');
    expect(await Pago.count()).toBe(0);
  });

  test('rechazo con motivo', async () => {
    const f = (await post(lucas, '/api/caja/financiaciones', { clienteId: carla.id, tipo: 'Leasing', entidad: 'Banco Galicia', monto: 10000000, cuotas: 24 })).body.financiacion;
    expect((await post(caja, `/api/caja/financiaciones/${f.id}/rechazar`, {})).status).toBe(400);
    expect((await post(caja, `/api/caja/financiaciones/${f.id}/rechazar`, { motivo: 'Ingresos insuficientes' })).body.financiacion.estado).toBe('Rechazada');
    expect((await get(lucas, '/api/caja/financiaciones')).body.financiaciones).toHaveLength(1);
    expect((await get(sofia, '/api/caja/financiaciones')).body.financiaciones).toHaveLength(0);
    expect(await MensajeWA.count()).toBe(0);
  });
});

describe('reservas y pagos por cliente', () => {
  test('el vendedor ve solo los pagos de sus clientes, con observaciones; Caja, Administración y Gerencia ven todos', async () => {
    await seña(carla, { observaciones: 'Transfirió desde la cuenta del hermano, mismo apellido' });
    await seña(diego, { unidadTipo: 'usado', unidadId: gol.id });
    const ver = (quien) => api().get('/api/pagos/por-cliente').set('Authorization', quien.auth);
    const deLucas = (await ver(lucas)).body.clientes;
    expect(deLucas.map((c) => c.nombre)).toEqual(['Carla Medina']);
    expect(deLucas[0]).toMatchObject({ total: 1000000, vendedor: 'Lucas Gómez' });
    expect(deLucas[0].pagos[0]).toMatchObject({ concepto: 'Seña', monto: 1000000, medio: 'Transferencia', observaciones: 'Transfirió desde la cuenta del hermano, mismo apellido' });
    expect((await ver(sofia)).body.clientes.map((c) => c.nombre)).toEqual(['Diego Sosa']);
    for (const q of [caja, admin, gerente]) expect((await ver(q)).body.clientes.map((c) => c.nombre)).toEqual(['Carla Medina', 'Diego Sosa']);
    expect((await ver(usadosU)).status).toBe(403);
  });
});
