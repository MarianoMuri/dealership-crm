const { Op } = require('sequelize');
const {
  sequelize, Cliente, Evento, Unidad, Usado, Pago, Factura, Financiacion, Documento, MensajeWA, Alerta, Auditoria, Descuento, Usuario,
} = require('../db');
const { ErrorCaja, unidadDelCliente, estadoCuenta, describir } = require('../caja/servicio');
const { normalizarPatente } = require('../util/patente');
const { pesos } = require('../whatsapp/plantillas');
const encuestas = require('../encuestas/servicio');

const esJefe = (a) => ['duenio', 'gerente'].includes(a.rol);
const PUEDEN_DOCS = ['admin', 'gerente', 'duenio'];

const DOCS = {
  '0km': [
    ['boleto', 'Boleto de compraventa firmado'],
    ['factura', 'Factura emitida'], // se completa sola al facturar
    ['certificado', 'Certificado de fabricación'],
    ['f01', 'Formulario 01 firmado por el cliente'],
    ['registro', 'Inscripción en el Registro (patentamiento)'],
    ['prenda', 'Prenda inscripta'], // solo si hay crédito prendario
    ['seguro', 'Seguro contratado'],
    ['dominio', 'Patente asignada'], // valor: la patente
  ],
  usado: [
    ['boleto', 'Boleto de compraventa firmado'],
    ['informe', 'Informe de dominio (sin deudas ni inhibiciones)'],
    ['verificacion', 'Verificación policial'],
    ['transferencia', 'Formulario 08 firmado a nombre del comprador'],
    ['prenda', 'Prenda inscripta'],
    ['seguro', 'Seguro contratado'],
  ],
};

async function tienePrendario(clienteId, transaction) {
  return !!(await Financiacion.findOne({ where: { clienteId, tipo: 'Crédito prendario', estado: { [Op.ne]: 'Rechazada' } }, transaction }));
}

/** Checklist de la venta: qué se necesita según la unidad (0km o usado) y si hay crédito prendario. */
async function documentacion(clienteId, actor, transaction) {
  const c = await Cliente.findByPk(clienteId, { transaction });
  if (!c || (actor.rol === 'vendedor' && c.vendedorId !== actor.id)) throw new ErrorCaja('Cliente inexistente.', 404);
  const actual = await unidadDelCliente(c.id, transaction);
  if (!actual) throw new ErrorCaja('El cliente no tiene una unidad reservada.', 404);
  const prenda = await tienePrendario(c.id, transaction);
  const factura = actual.tipo === '0km' ? await Factura.findOne({ where: { unidadTipo: '0km', unidadId: actual.unidad.id }, transaction }) : null;
  const cargados = new Map((await Documento.findAll({ where: { clienteId: c.id }, transaction })).map((d) => [d.clave, d]));
  const items = DOCS[actual.tipo].filter(([k]) => k !== 'prenda' || prenda).map(([clave, nombre]) => {
    if (clave === 'factura') return { clave, nombre, completo: !!factura, automatico: true, valor: factura ? `${factura.tipo} ${String(factura.puntoVenta).padStart(4, '0')}-${String(factura.numero).padStart(8, '0')}` : null };
    const d = cargados.get(clave);
    return { clave, nombre, completo: !!d?.completo, valor: d?.valor || null, actualizadoPor: d?.actualizadoPor || null };
  });
  const hechos = items.filter((i) => i.completo).length;
  return {
    cliente: { id: c.id, nombre: c.nombre, estado: c.estado },
    unidad: { tipo: actual.tipo, id: actual.unidad.id, descripcion: describir(actual.tipo, actual.unidad), estado: actual.unidad.estado },
    items, hechos, total: items.length, completa: hechos === items.length,
  };
}

async function marcarDocumento(clienteId, clave, datos, actor) {
  if (!PUEDEN_DOCS.includes(actor.rol)) throw new ErrorCaja('La documentación la carga Administración o Gerencia.', 403);
  const doc = await documentacion(clienteId, actor);
  const item = doc.items.find((i) => i.clave === clave);
  if (!item) throw new ErrorCaja('Ese documento no corresponde a esta venta.', 400);
  if (item.automatico) throw new ErrorCaja('La factura se marca sola al emitirla.', 400);
  if (doc.cliente.estado === 'Entregado') throw new ErrorCaja('La unidad ya se entregó.', 400);
  const completo = datos.completo === true;
  let valor = null;
  if (clave === 'dominio' && completo) {
    valor = normalizarPatente(datos.valor);
    if (!valor) throw new ErrorCaja('Patente inválida (AB 123 CD).');
  }
  await sequelize.transaction(async (transaction) => {
    const [d] = await Documento.findOrCreate({ where: { clienteId: doc.cliente.id, clave }, defaults: { completo, valor, actualizadoPor: actor.nombre }, transaction });
    await d.update({ completo, valor, actualizadoPor: actor.nombre }, { transaction });
    await Auditoria.create({
      usuario: actor.nombre, area: 'Documentación', accion: completo ? 'Documento completado' : 'Documento desmarcado',
      detalle: `${doc.cliente.nombre} · ${item.nombre}${valor ? ` · ${valor}` : ''}`,
    }, { transaction });
    await Evento.create({
      clienteId: doc.cliente.id, tipo: 'SISTEMA', autor: actor.nombre,
      detalle: completo ? `Documentación: ${item.nombre} completo${valor ? ` (${valor})` : ''}.` : `Documentación: desmarcó ${item.nombre}.`,
    }, { transaction });
    if (!completo && item.completo) {
      await Alerta.create({ tipo: 'Documento desmarcado', detalle: `${actor.nombre} desmarcó "${item.nombre}" de ${doc.cliente.nombre} (${doc.unidad.descripcion}).` }, { transaction });
    }
  });
  return documentacion(clienteId, actor);
}

/**
 * Alerta clave del sistema: el cliente declaró un usado al llegar y compró sin entregarlo.
 * Es la maniobra del usado que se vende por afuera. Se genera una sola vez por cliente.
 */
async function verificarUsadoDeclarado(cliente, actor, transaction) {
  if (!cliente.tieneUsado) return null;
  const entro = await Usado.findOne({ where: { clienteId: cliente.id, origen: 'Parte de pago' }, transaction });
  if (entro) return null;
  const marca = `[cliente #${cliente.id}]`;
  const ya = await Alerta.findOne({ where: { tipo: 'Usado declarado que no entró', detalle: { [Op.like]: `%${marca}%` } }, transaction });
  if (ya) return null;
  return Alerta.create({
    tipo: 'Usado declarado que no entró',
    detalle: `${cliente.nombre} declaró ${cliente.usadoModelo} (${cliente.usadoPatente}) y compró sin entregarlo. Pedir informe de dominio de la patente y llamar al cliente. ${marca}`,
  }, { transaction });
}

/**
 * Entrega de la unidad (Gerencia o el Dueño). Requisitos:
 * documentación completa, saldo cero y estado de cuenta enviado al cliente después del último pago.
 */
async function entregar(clienteId, actor) {
  if (!esJefe(actor)) throw new ErrorCaja('La entrega la autorizan Gerencia o el Dueño.', 403);
  return sequelize.transaction(async (transaction) => {
    const c = await Cliente.findByPk(clienteId, { transaction });
    if (!c) throw new ErrorCaja('Cliente inexistente.', 404);
    if (c.estado === 'Entregado') throw new ErrorCaja('La unidad ya se entregó.', 409);
    const doc = await documentacion(c.id, actor, transaction);
    const faltan = [];
    if (doc.unidad.tipo === '0km' && doc.unidad.estado !== 'Vendida') faltan.push('Facturar la unidad');
    for (const i of doc.items) if (!i.completo) faltan.push(i.nombre);
    const ec = await estadoCuenta(c.id, actor, transaction);
    if (ec.totales.saldo > 0) faltan.push(`Saldo pendiente: ${pesos(ec.totales.saldo)}`);
    const ultimoPago = await Pago.max('createdAt', { where: { clienteId: c.id }, transaction });
    const enviado = await MensajeWA.findOne({ where: { clienteId: c.id, plantilla: 'estado_cuenta', estado: { [Op.ne]: 'fallido' }, ...(ultimoPago ? { createdAt: { [Op.gte]: ultimoPago } } : {}) }, transaction });
    if (!enviado) faltan.push('Enviar el estado de cuenta al cliente (después del último pago)');
    if (faltan.length) throw new ErrorCaja('Todavía no se puede entregar.', 409, { faltan });

    const def = doc.unidad.tipo === '0km' ? { modelo: Unidad, cambios: { estado: 'Entregada' } } : { modelo: Usado };
    if (doc.unidad.tipo === 'usado') {
      const desc = Number(await Descuento.sum('monto', { where: { clienteId: c.id, estado: 'aprobado' }, transaction }) || 0);
      def.cambios = { estado: 'Vendido', comprador: c.nombre, precioVenta: ec.precio - desc, vendidoEn: new Date() };
    }
    await def.modelo.update(def.cambios, { where: { id: doc.unidad.id }, transaction });
    await c.update({ estado: 'Entregado', vendidoEn: c.vendidoEn || new Date() }, { transaction });
    const patente = doc.items.find((i) => i.clave === 'dominio')?.valor;
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Unidad entregada: ${doc.unidad.descripcion}${patente ? ` · patente ${patente}` : ''}.` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Entrega', accion: 'Unidad entregada', detalle: `${c.nombre} · ${doc.unidad.descripcion}${patente ? ` · ${patente}` : ''}` }, { transaction });
    await verificarUsadoDeclarado(c, actor, transaction);
    const vendedor = c.vendedorId ? await Usuario.findByPk(c.vendedorId, { transaction }) : null;
    // Encuesta de venta: sale sola a los días, por WhatsApp y por mail, con un link propio del cliente.
    await encuestas.programar({ cliente: c, unidad: doc.unidad.descripcion, vendedor: vendedor?.nombre, transaction });
    return { entregado: true, unidad: doc.unidad.descripcion };
  });
}

module.exports = { DOCS, documentacion, marcarDocumento, entregar, verificarUsadoDeclarado };
