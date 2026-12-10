const { sequelize, Cliente, Evento, Financiacion, Auditoria, ETAPAS_FINANCIACION, TIPOS_FINANCIACION } = require('../db');
const { ErrorCaja, registrarPago } = require('../caja/servicio');
const { pesos } = require('../whatsapp/plantillas');

const TRAMITAN = ['admin', 'caja', 'gerente', 'duenio'];

/** El vendedor la pide para su cliente (o la carga Administración/Gerencia). */
async function pedir(clienteId, datos, actor) {
  if (![...TRAMITAN, 'vendedor'].includes(actor.rol)) throw new ErrorCaja('Tu rol no puede pedir financiaciones.', 403);
  const c = await Cliente.findByPk(clienteId);
  if (!c || (actor.rol === 'vendedor' && c.vendedorId !== actor.id)) throw new ErrorCaja('Cliente inexistente.', 404);
  if (['Entregado', 'No compró'].includes(c.estado)) throw new ErrorCaja(`El cliente está "${c.estado}".`);
  if (!TIPOS_FINANCIACION.includes(datos.tipo)) throw new ErrorCaja('Tipo de financiación inválido.');
  const entidad = String(datos.entidad || '').trim().slice(0, 120);
  if (entidad.length < 3) throw new ErrorCaja('Indicá la entidad (banco o financiera).');
  const observaciones = String(datos.observaciones || '').trim().slice(0, 1000) || null;
  if (entidad === 'Otro' && (!observaciones || observaciones.length < 3)) throw new ErrorCaja('Entidad "Otro": escribí en observaciones cuál es.');
  const monto = Number(datos.monto); const cuotas = Number(datos.cuotas);
  const gastos = datos.gastos === undefined || datos.gastos === '' ? 0 : Math.round(Number(datos.gastos) * 100) / 100;
  if (!(monto > 0)) throw new ErrorCaja('El monto tiene que ser mayor a cero.');
  if (!(gastos >= 0) || gastos > 1e12) throw new ErrorCaja('Los gastos del crédito tienen que ser un monto válido.');
  if (!(Number.isInteger(cuotas) && cuotas >= 1 && cuotas <= 120)) throw new ErrorCaja('Cuotas inválidas (1 a 120).');

  return sequelize.transaction(async (transaction) => {
    const f = await Financiacion.create({ clienteId: c.id, tipo: datos.tipo, entidad, monto, cuotas, gastos, observaciones, pedidoPor: actor.nombre }, { transaction });
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Financiación pedida: ${datos.tipo} ${entidad} · ${pesos(monto)} en ${cuotas} cuotas${gastos ? ` · gastos del crédito ${pesos(gastos)}` : ''}${observaciones ? ` · ${observaciones}` : ''}` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Financiación', accion: 'Solicitud de financiación', detalle: `${c.nombre} · ${datos.tipo} ${entidad} · ${pesos(monto)} en ${cuotas} cuotas` }, { transaction });
    return f;
  });
}

/**
 * Avanza una etapa. Al llegar a "Liquidada", la plata de la entidad entra como pago en Caja
 * (sobre la unidad reservada del cliente), con su WhatsApp de confirmación.
 */
async function avanzar(id, actor) {
  if (!TRAMITAN.includes(actor.rol)) throw new ErrorCaja('Las carpetas las tramitan Administración, Caja o Gerencia.', 403);
  const f = await Financiacion.findByPk(id, { include: [Cliente] });
  if (!f) throw new ErrorCaja('Financiación inexistente.', 404);
  const i = ETAPAS_FINANCIACION.indexOf(f.estado);
  if (i < 0 || i === ETAPAS_FINANCIACION.length - 1) throw new ErrorCaja(`La carpeta está "${f.estado}".`);
  const siguiente = ETAPAS_FINANCIACION[i + 1];

  if (siguiente === 'Liquidada') {
    // Primero el pago (si el cliente no tiene unidad reservada, falla y la carpeta no avanza).
    const { pago, mensaje } = await registrarPago({
      clienteId: f.clienteId, concepto: 'Liquidación de crédito', monto: f.monto, medio: `Transferencia de ${f.entidad}`, pagador: f.entidad,
    }, actor, { exceptuarTercero: true });
    const [n] = await Financiacion.update({ estado: 'Liquidada', pagoId: pago.id }, { where: { id: f.id, estado: f.estado } });
    if (!n) throw new ErrorCaja('La carpeta cambió mientras tanto. Recargá.', 409);
    await Auditoria.create({ usuario: actor.nombre, area: 'Financiación', accion: 'Financiación: Liquidada', detalle: `${f.Cliente.nombre} · ${f.tipo} ${f.entidad} · ${pesos(f.monto)} · ingresó como pago ${pago.recibo}` });
    return { financiacion: await f.reload(), pago, mensaje };
  }

  const [n] = await Financiacion.update({ estado: siguiente }, { where: { id: f.id, estado: f.estado } });
  if (!n) throw new ErrorCaja('La carpeta cambió mientras tanto. Recargá.', 409);
  await Evento.create({ clienteId: f.clienteId, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Financiación ${f.tipo} ${f.entidad}: ${siguiente}` });
  await Auditoria.create({ usuario: actor.nombre, area: 'Financiación', accion: `Financiación: ${siguiente}`, detalle: `${f.Cliente.nombre} · ${f.tipo} ${f.entidad} · ${pesos(f.monto)}` });
  return { financiacion: await f.reload() };
}

async function rechazar(id, { motivo }, actor) {
  if (!TRAMITAN.includes(actor.rol)) throw new ErrorCaja('Las carpetas las tramitan Administración, Caja o Gerencia.', 403);
  const f = await Financiacion.findByPk(id, { include: [Cliente] });
  if (!f) throw new ErrorCaja('Financiación inexistente.', 404);
  if (['Liquidada', 'Rechazada'].includes(f.estado)) throw new ErrorCaja(`La carpeta está "${f.estado}".`);
  const m = String(motivo || '').trim();
  if (m.length < 3) throw new ErrorCaja('Indicá el motivo del rechazo.');
  await sequelize.transaction(async (transaction) => {
    await f.update({ estado: 'Rechazada' }, { transaction });
    await Evento.create({ clienteId: f.clienteId, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Financiación ${f.tipo} ${f.entidad} rechazada · ${m}` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Financiación', accion: 'Financiación rechazada', detalle: `${f.Cliente.nombre} · ${f.tipo} ${f.entidad} · ${pesos(f.monto)} · ${m}` }, { transaction });
  });
  return { financiacion: f };
}

module.exports = { pedir, avanzar, rechazar };
