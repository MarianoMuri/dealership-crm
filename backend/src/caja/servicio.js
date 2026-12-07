const { Op } = require('sequelize');
const {
  sequelize, Usuario, Cliente, Evento, Pago, Unidad, Usado, Descuento, Alerta, Auditoria, Factura,
} = require('../db');
const { encolarConfirmacionPago, encolarPlantilla } = require('../whatsapp/servicio');
const { estadoCuenta: plantillaEstadoCuenta, pesos } = require('../whatsapp/plantillas');

class ErrorCaja extends Error {
  constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}
const exigir = (cond, mensaje = 'Tu rol no puede hacer esta acción.') => { if (!cond) throw new ErrorCaja(mensaje, 403); };
const esJefe = (a) => ['duenio', 'gerente'].includes(a.rol);

const CONCEPTOS = ['Seña', 'Saldo', 'Liquidación de crédito'];
const ABIERTOS = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada'];
const numeroRecibo = (id) => 'R-' + String(id).padStart(6, '0');

const T = {
  '0km': { modelo: Unidad, libre: 'Disponible', reservada: 'Reservada', vendidos: ['Reservada', 'Vendida', 'Entregada'] },
  usado: { modelo: Usado, libre: 'En stock', reservada: 'Reservado', vendidos: ['Reservado', 'Vendido'] },
};
const describir = (tipo, u) => (tipo === '0km' ? `${u.modelo}${u.version ? ' ' + u.version : ''} ${u.color}` : `${u.modelo} (${u.patente})`);

/** La unidad que el cliente tiene reservada o comprada (0km o usado). */
async function unidadDelCliente(clienteId, transaction) {
  const k = await Unidad.findOne({ where: { compradorId: clienteId, estado: T['0km'].vendidos }, transaction });
  if (k) return { tipo: '0km', unidad: k };
  const u = await Usado.findOne({ where: { compradorId: clienteId, estado: T.usado.vendidos }, transaction });
  if (u) return { tipo: 'usado', unidad: u };
  return null;
}

/**
 * Reserva atómica: el UPDATE solo prospera si la unidad sigue libre.
 * Si dos cajas señan la misma unidad a la vez, una gana y la otra recibe "ya está reservada".
 */
async function reservar(tipo, unidadId, cliente, transaction) {
  const def = T[tipo];
  if (!def) throw new ErrorCaja('Tipo de unidad inválido.');
  const u = await def.modelo.findByPk(unidadId, { transaction });
  if (!u) throw new ErrorCaja('Unidad inexistente.', 404);
  const [n] = await def.modelo.update(
    { estado: def.reservada, compradorId: cliente.id, [tipo === '0km' ? 'reservadaEn' : 'reservadoEn']: new Date() },
    { where: { id: u.id, estado: def.libre }, transaction },
  );
  if (!n) throw new ErrorCaja(`La unidad no está disponible: está "${u.estado}".`, 409);
  await u.reload({ transaction });
  return u;
}

/**
 * Caja registra un pago. En la misma transacción: reserva (si es la seña), pago, historial,
 * alerta por pago de terceros y WhatsApp en cola. Devuelve el mensaje para enviarlo fuera de la transacción.
 */
async function registrarPago(datos, actor, { exceptuarTercero = false } = {}) {
  const { clienteId, concepto, medio, pagador } = datos;
  const monto = Number(datos.monto);
  if (!CONCEPTOS.includes(concepto)) throw new ErrorCaja('Concepto inválido.');
  if (!(monto > 0)) throw new ErrorCaja('El monto tiene que ser mayor a cero.');
  if (!String(medio || '').trim()) throw new ErrorCaja('Falta el medio de pago.');

  return sequelize.transaction(async (transaction) => {
    const cliente = await Cliente.findByPk(clienteId, { include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }], transaction });
    if (!cliente) throw new ErrorCaja('Cliente inexistente.', 404);

    let actual = await unidadDelCliente(cliente.id, transaction);
    let reservaNueva = false;
    if (concepto === 'Seña' && !actual) {
      if (!datos.unidadTipo || !datos.unidadId) throw new ErrorCaja('La seña tiene que indicar qué unidad se reserva (0km o usado).');
      const u = await reservar(datos.unidadTipo, datos.unidadId, cliente, transaction);
      actual = { tipo: datos.unidadTipo, unidad: u };
      reservaNueva = true;
    } else if (!actual) {
      throw new ErrorCaja('El cliente no tiene una unidad reservada: el primer pago tiene que ser la seña.');
    } else if (datos.unidadId && (datos.unidadTipo !== actual.tipo || Number(datos.unidadId) !== actual.unidad.id)) {
      throw new ErrorCaja(`El cliente ya tiene reservada otra unidad: ${describir(actual.tipo, actual.unidad)}.`, 409);
    }
    const unidadTxt = describir(actual.tipo, actual.unidad);

    const pagadorFinal = String(pagador || '').trim() || cliente.nombre;
    const pagaTercero = !exceptuarTercero && pagadorFinal.toLowerCase() !== cliente.nombre.trim().toLowerCase();

    const pago = await Pago.create({
      recibo: `TMP-${Date.now()}-${Math.random().toString(36).slice(2)}`, concepto, monto, medio: String(medio).trim(),
      unidad: unidadTxt, unidadTipo: actual.tipo, unidadId: actual.unidad.id,
      pagador: pagadorFinal, pagaTercero, registradoPor: actor.nombre, clienteId: cliente.id,
      observaciones: String(datos.observaciones || '').trim().slice(0, 1990) || null,
    }, { transaction });
    await pago.update({ recibo: numeroRecibo(pago.id) }, { transaction });

    await Auditoria.create({
      usuario: actor.nombre, area: 'Pago', accion: 'Pago registrado',
      detalle: `${pago.recibo} · ${concepto} ${pesos(monto)} de ${cliente.nombre} · ${unidadTxt} · ${pago.medio}${pagaTercero ? ` · PAGÓ UN TERCERO: ${pagadorFinal}` : ''}`,
    }, { transaction });
    if (reservaNueva) {
      await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Unidad reservada', detalle: `${unidadTxt} para ${cliente.nombre} (seña ${pago.recibo})` }, { transaction });
    }
    if (pagaTercero) {
      await Alerta.create({ tipo: 'Pago de un tercero', detalle: `${pagadorFinal} pagó ${pesos(monto)} de la operación de ${cliente.nombre} (recibo ${pago.recibo}). Vendedor: ${cliente.vendedor?.nombre || '—'}.` }, { transaction });
    }

    if (concepto === 'Seña' && ABIERTOS.includes(cliente.estado)) {
      const antes = cliente.estado;
      await cliente.update({ estado: 'Reservado', proximoContacto: null }, { transaction });
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Seña ${pesos(monto)} en Caja (recibo ${pago.recibo}). Reserva ${unidadTxt}. ${antes} → Reservado.` }, { transaction });
    } else {
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `${concepto} ${pesos(monto)} en Caja (recibo ${pago.recibo}).` }, { transaction });
    }

    const mensaje = await encolarConfirmacionPago({ pago, cliente, transaction });
    return { pago, mensaje, unidad: { tipo: actual.tipo, id: actual.unidad.id, descripcion: unidadTxt, estado: actual.unidad.estado } };
  });
}

/** Libera una reserva (el cliente se arrepintió, por ejemplo). Los pagos quedan y se avisa la devolución. */
async function liberarReserva(tipo, unidadId, { motivo }, actor) {
  exigir(esJefe(actor), 'Liberar una reserva es de Gerencia o el Dueño.');
  const def = T[tipo];
  if (!def) throw new ErrorCaja('Tipo de unidad inválido.', 404);
  if (String(motivo || '').trim().length < 5) throw new ErrorCaja('Explicá el motivo.');
  return sequelize.transaction(async (transaction) => {
    const u = await def.modelo.findByPk(unidadId, { transaction });
    if (!u) throw new ErrorCaja('Unidad inexistente.', 404);
    if (u.estado !== def.reservada) throw new ErrorCaja(`Solo se libera una unidad "${def.reservada}". Esta está "${u.estado}".`);
    const cliente = await Cliente.findByPk(u.compradorId, { transaction });
    const pagado = await Pago.sum('monto', { where: { clienteId: u.compradorId, unidadTipo: tipo, unidadId: u.id }, transaction }) || 0;

    await u.update({ estado: def.libre, compradorId: null, [tipo === '0km' ? 'reservadaEn' : 'reservadoEn']: null }, { transaction });
    if (cliente) {
      await cliente.update({ estado: 'En seguimiento', proximoContacto: new Date(Date.now() + 86400000), proximaAccion: 'Reserva liberada: contactar al cliente' }, { transaction });
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Reserva liberada de ${describir(tipo, u)} · ${motivo}` }, { transaction });
    }
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Reserva liberada', detalle: `${describir(tipo, u)} · ${cliente?.nombre || '—'} · ${motivo}` }, { transaction });
    if (Number(pagado) > 0) {
      await Alerta.create({ tipo: 'Reserva liberada con pagos', detalle: `${cliente?.nombre} tenía ${pesos(pagado)} pagados por ${describir(tipo, u)}. Definir devolución o aplicarlo a otra unidad. Liberó ${actor.nombre}: ${motivo}.` }, { transaction });
    }
    return { unidad: u, pagado: Number(pagado) };
  });
}

// ---------- Descuentos ----------

/**
 * Precio final de la operación: cuando se cierra el negocio, Gerencia o el Dueño le ponen el precio.
 * El vendedor no pide descuentos. Queda como un ajuste aprobado (baja o sube el precio de lista),
 * en el historial y en la auditoría, y lo toman el estado de cuenta y la factura.
 */
async function precioFinal(clienteId, { precio, motivo }, actor) {
  exigir(esJefe(actor), 'El precio final lo ponen Gerencia o el Dueño.');
  const p = Math.round(Number(precio) * 100) / 100;
  if (!(p > 0)) throw new ErrorCaja('Poné el precio final.');
  return sequelize.transaction(async (transaction) => {
    const ec = await estadoCuenta(clienteId, actor, transaction).catch((e) => {
      throw e.status === 404 ? new ErrorCaja('Primero tiene que estar reservada la unidad (seña en Caja).', 409) : e;
    });
    const c = await Cliente.findByPk(clienteId, { transaction });
    if (['Entregado'].includes(c.estado) || await Factura.findOne({ where: { clienteId: c.id }, transaction })) throw new ErrorCaja('La operación ya está facturada: el precio no se puede cambiar.', 409);
    const actual = ec.precio - ec.totales.descuentos;
    const ajuste = Math.round((actual - p) * 100) / 100;
    if (!ajuste) throw new ErrorCaja('Ese ya es el precio de la operación.');
    const texto = String(motivo || '').trim().replace(/\.+$/, '').slice(0, 200);
    const d = await Descuento.create({
      clienteId: c.id, monto: ajuste, estado: 'aprobado', pedidoPor: actor.nombre, resueltoPor: actor.nombre,
      motivo: `Precio final ${pesos(p)}${texto ? ` · ${texto}` : ''}`,
    }, { transaction });
    const detalle = `Precio de la operación: ${pesos(actual)} → ${pesos(p)} (lista ${pesos(ec.precio)})${texto ? ` · ${texto}` : ''}`;
    await Auditoria.create({ usuario: actor.nombre, area: 'Descuento', accion: 'Precio final de la operación', detalle: `${c.nombre} · ${ec.unidad.descripcion} · ${detalle}` }, { transaction });
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `${detalle}.` }, { transaction });
    return d;
  });
}

async function pedirDescuento(clienteId, { monto, motivo }, actor) {
  exigir(esJefe(actor), 'El vendedor no pide descuentos: el precio final lo ponen Gerencia o el Dueño al cerrar el negocio.');
  const c = await Cliente.findByPk(clienteId);
  if (!c || (actor.rol === 'vendedor' && c.vendedorId !== actor.id)) throw new ErrorCaja('Cliente inexistente.', 404);
  if (['Vendido', 'Entregado', 'No compró'].includes(c.estado)) throw new ErrorCaja(`El cliente está "${c.estado}".`);
  const m = Number(monto);
  if (!(m > 0)) throw new ErrorCaja('El monto tiene que ser mayor a cero.');
  if (String(motivo || '').trim().length < 5) throw new ErrorCaja('Explicá el motivo del descuento.');
  return sequelize.transaction(async (transaction) => {
    if (await Descuento.findOne({ where: { clienteId: c.id, estado: 'pendiente' }, transaction })) throw new ErrorCaja('Ya hay un descuento pendiente para este cliente.', 409);
    const d = await Descuento.create({ clienteId: c.id, monto: m, motivo: String(motivo).trim(), pedidoPor: actor.nombre }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Descuento', accion: 'Pedido de descuento', detalle: `${pesos(m)} para ${c.nombre} · ${d.motivo}` }, { transaction });
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Pidió descuento de ${pesos(m)} · ${d.motivo}` }, { transaction });
    return d;
  });
}

async function resolverDescuento(id, aprobar, actor) {
  exigir(esJefe(actor), 'Los descuentos los aprueban Gerencia o el Dueño.');
  return sequelize.transaction(async (transaction) => {
    const d = await Descuento.findOne({ where: { id, estado: 'pendiente' }, include: [Cliente], transaction });
    if (!d) throw new ErrorCaja('No hay un descuento pendiente con ese número.', 404);
    await d.update({ estado: aprobar ? 'aprobado' : 'rechazado', resueltoPor: actor.nombre }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Descuento', accion: aprobar ? 'Descuento aprobado' : 'Descuento rechazado', detalle: `${pesos(d.monto)} para ${d.Cliente.nombre} (pedido por ${d.pedidoPor}) · ${d.motivo}` }, { transaction });
    await Evento.create({ clienteId: d.clienteId, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Descuento de ${pesos(d.monto)} ${aprobar ? 'aprobado' : 'rechazado'}` }, { transaction });
    return d;
  });
}

// ---------- Estado de cuenta ----------

/** precio − descuentos aprobados − usado tomado en parte de pago − pagos en Caja = saldo. */
async function estadoCuenta(clienteId, actor, transaction) {
  const c = await Cliente.findByPk(clienteId, { transaction });
  if (!c || (actor?.rol === 'vendedor' && c.vendedorId !== actor.id)) throw new ErrorCaja('Cliente inexistente.', 404);
  const actual = await unidadDelCliente(c.id, transaction);
  if (!actual) throw new ErrorCaja('El cliente no tiene una unidad reservada.', 404);
  const descuentos = await Descuento.findAll({ where: { clienteId: c.id, estado: 'aprobado' }, transaction });
  const usados = await Usado.findAll({ where: { clienteId: c.id, origen: 'Parte de pago' }, transaction });
  const pagos = await Pago.findAll({ where: { clienteId: c.id, unidadTipo: actual.tipo, unidadId: actual.unidad.id }, order: [['id', 'ASC']], transaction });
  const precio = Number(actual.unidad.precio);
  const totalDescuentos = descuentos.reduce((a, d) => a + Number(d.monto), 0);
  const totalUsado = usados.reduce((a, u) => a + Number(u.costo), 0);
  const totalPagos = pagos.reduce((a, p) => a + Number(p.monto), 0);
  return {
    cliente: { id: c.id, nombre: c.nombre },
    unidad: { tipo: actual.tipo, id: actual.unidad.id, descripcion: describir(actual.tipo, actual.unidad), estado: actual.unidad.estado },
    precio,
    descuentos: descuentos.map((d) => ({ monto: Number(d.monto), motivo: d.motivo, aprobadoPor: d.resueltoPor })),
    usadosEntregados: usados.map((u) => ({ descripcion: `${u.modelo} (${u.patente})`, valorToma: Number(u.costo) })),
    pagos: pagos.map((p) => ({ recibo: p.recibo, fecha: p.createdAt, concepto: p.concepto, monto: Number(p.monto), medio: p.medio, pagador: p.pagador })),
    totales: { descuentos: totalDescuentos, usado: totalUsado, pagos: totalPagos, saldo: precio - totalDescuentos - totalUsado - totalPagos },
  };
}

/** Manda el estado de cuenta al cliente por WhatsApp desde el número de la empresa. */
async function enviarEstadoCuenta(clienteId, actor) {
  exigir(esJefe(actor) || ['admin', 'caja'].includes(actor.rol), 'El estado de cuenta lo envía Administración, Caja o Gerencia.');
  return sequelize.transaction(async (transaction) => {
    const ec = await estadoCuenta(clienteId, actor, transaction);
    const cliente = await Cliente.findByPk(clienteId, { transaction });
    const mensaje = await encolarPlantilla({ plantilla: plantillaEstadoCuenta({ cliente, unidad: ec.unidad.descripcion, pagado: ec.totales.pagos, saldo: ec.totales.saldo }), cliente, transaction });
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Estado de cuenta enviado por WhatsApp: pagos ${pesos(ec.totales.pagos)}, saldo ${pesos(ec.totales.saldo)}.` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Estado de cuenta enviado', detalle: `${cliente.nombre} · ${ec.unidad.descripcion} · saldo ${pesos(ec.totales.saldo)}` }, { transaction });
    return { estadoCuenta: ec, mensaje };
  });
}

/**
 * Reservas y pagos por cliente: cada cliente con sus pagos (fecha, monto, concepto, medio, quién pagó, observaciones).
 * El vendedor ve solo sus clientes; Dueño, Gerencia, Caja y Administración ven todos.
 */
const VEN_PAGOS = ['vendedor', 'duenio', 'gerente', 'caja', 'admin'];
async function pagosPorCliente(actor, filtros = {}) {
  if (!VEN_PAGOS.includes(actor.rol)) throw new ErrorCaja('Tu rol no ve los pagos.', 403);
  const whereCliente = actor.rol === 'vendedor' ? { vendedorId: actor.id } : {};
  const q = String(filtros.q || '').trim().replace(/[%_\\]/g, '');
  if (q) whereCliente.nombre = { [sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like]: `%${q}%` };
  const pagos = await Pago.findAll({
    include: [{ model: Cliente, where: whereCliente, required: true, attributes: ['id', 'nombre', 'estado', 'vendedorId'], include: [{ model: Usuario, as: 'vendedor', attributes: ['nombre'] }] }],
    order: [['createdAt', 'ASC'], ['id', 'ASC']], limit: 5000,
  });
  const porCliente = new Map();
  for (const p of pagos) {
    const c = p.Cliente;
    if (!porCliente.has(c.id)) porCliente.set(c.id, { id: c.id, nombre: c.nombre, estado: c.estado, vendedor: c.vendedor?.nombre || null, total: 0, ultimo: null, pagos: [] });
    const g = porCliente.get(c.id);
    const monto = Number(p.monto);
    g.total += monto;
    g.ultimo = p.createdAt;
    g.pagos.push({
      id: p.id, recibo: p.recibo, fecha: p.createdAt, concepto: p.concepto, monto, medio: p.medio, unidad: p.unidad,
      pagador: p.pagador, pagaTercero: p.pagaTercero, observaciones: p.observaciones, registradoPor: p.registradoPor,
    });
  }
  return [...porCliente.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

module.exports = { pagosPorCliente,
  ErrorCaja, CONCEPTOS, unidadDelCliente, registrarPago, liberarReserva,
  pedirDescuento, precioFinal, resolverDescuento, estadoCuenta, enviarEstadoCuenta, describir,
};
