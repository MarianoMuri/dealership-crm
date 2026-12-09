const { UniqueConstraintError } = require('sequelize');
const config = require('../config');
const { sequelize, Cliente, Evento, Unidad, Descuento, Factura, Auditoria } = require('../db');
const { normalizarCuit, normalizarDni } = require('./cuit');
const { facturador } = require('./facturador');
const { pesos } = require('../whatsapp/plantillas');
const { ErrorCaja, unidadDelCliente, describir } = require('../caja/servicio');
const { porcentajeComision } = require('../control/panel');
const { verificarUsadoDeclarado } = require('../control/ventas');

const CONDICIONES = ['Consumidor final', 'Responsable inscripto', 'Monotributista', 'Exento'];
const redondear = (n) => Math.round(n * 100) / 100;

/**
 * Calcula el comprobante: total = precio − descuentos aprobados (el usado entregado es un medio de pago,
 * no baja el precio). Neto e IVA según la categoría: autos y utilitarios tienen alícuotas distintas.
 */
function calcular(unidad, descuentos) {
  const total = redondear(Number(unidad.precio) - descuentos);
  const alicuota = unidad.categoria === 'Utilitario' ? config.facturacion.ivaUtilitarios : config.facturacion.ivaAutos;
  const neto = redondear(total / (1 + alicuota / 100));
  return { total, alicuota, neto, iva: redondear(total - neto) };
}

async function emitir(clienteId, datos, actor) {
  if (!['caja', 'admin', 'gerente', 'duenio'].includes(actor.rol)) throw new ErrorCaja('Las facturas las emiten Caja, Administración o Gerencia.', 403);
  const condicionIva = datos.condicionIva || 'Consumidor final';
  if (!CONDICIONES.includes(condicionIva)) throw new ErrorCaja('Condición frente al IVA inválida.');
  const tipo = condicionIva === 'Responsable inscripto' ? 'A' : 'B';

  // Factura A: CUIT válido. Factura B de un auto: se identifica siempre al comprador (DNI o CUIT).
  let docTipo; let docNro;
  if (tipo === 'A' || condicionIva !== 'Consumidor final') {
    docNro = normalizarCuit(datos.documento);
    if (!docNro) throw new ErrorCaja('CUIT inválido (revisá el dígito verificador).');
    docTipo = 'CUIT';
  } else {
    docNro = normalizarCuit(datos.documento) || normalizarDni(datos.documento);
    if (!docNro) throw new ErrorCaja('Cargá el DNI o CUIT del comprador.');
    docTipo = docNro.length === 11 ? 'CUIT' : 'DNI';
  }

  const cliente = await Cliente.findByPk(clienteId);
  if (!cliente) throw new ErrorCaja('Cliente inexistente.', 404);
  const actual = await unidadDelCliente(cliente.id);
  if (!actual) throw new ErrorCaja('El cliente no tiene una unidad reservada.');
  if (actual.tipo !== '0km') {
    throw new ErrorCaja('La factura de usados queda pendiente: el régimen de IVA de bienes usados lo define el contador.', 409);
  }
  if (actual.unidad.estado !== 'Reservada') throw new ErrorCaja(`La unidad está "${actual.unidad.estado}".`, 409);
  if (await Factura.findOne({ where: { unidadTipo: '0km', unidadId: actual.unidad.id } })) throw new ErrorCaja('Esa unidad ya está facturada.', 409);

  const descuentos = Number(await Descuento.sum('monto', { where: { clienteId: cliente.id, estado: 'aprobado' } }) || 0);
  const montos = calcular(actual.unidad, descuentos);
  const pv = config.facturacion.puntoVenta;
  const detalle = `${describir('0km', actual.unidad)} · VIN ${actual.unidad.vin} · Motor ${actual.unidad.motor}`;

  // Numeración correlativa por tipo y punto de venta. Si dos cajas facturan a la vez, el índice único
  // rechaza el número repetido y se reintenta con el siguiente.
  for (let intento = 0; intento < 3; intento += 1) {
    try {
      return await sequelize.transaction(async (transaction) => {
        const ultimo = await Factura.max('numero', { where: { tipo, puntoVenta: pv }, transaction }) || 0;
        const numero = ultimo + 1;
        const { cae, vencimiento } = await facturador().solicitarCAE({ tipo, puntoVenta: pv, numero, docTipo, docNro, ...montos });
        const f = await Factura.create({
          vendedorId: cliente.vendedorId, comisionPct: await porcentajeComision(transaction),
          tipo, puntoVenta: pv, numero, condicionIva, docTipo, docNro, unidadTipo: '0km', unidadId: actual.unidad.id,
          detalle, ...montos, cae, caeVencimiento: vencimiento, proveedor: facturador().nombre, emitidaPor: actor.nombre, clienteId: cliente.id,
        }, { transaction });
        await Unidad.update({ estado: 'Vendida' }, { where: { id: actual.unidad.id }, transaction });
        await cliente.update({ estado: 'Vendido', vendidoEn: new Date() }, { transaction });
        await verificarUsadoDeclarado(cliente, actor, transaction);
        const nro = `${tipo} ${String(pv).padStart(4, '0')}-${String(numero).padStart(8, '0')}`;
        await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Factura ${nro} por ${pesos(montos.total)} · CAE ${cae}` }, { transaction });
        await Auditoria.create({ usuario: actor.nombre, area: 'Factura', accion: `Factura ${tipo} emitida`, detalle: `${nro} · ${cliente.nombre} · ${detalle} · total ${pesos(montos.total)} · CAE ${cae}` }, { transaction });
        return f;
      });
    } catch (err) {
      if (err instanceof UniqueConstraintError && intento < 2 && !(err.fields || []).includes('unidadId')) continue;
      if (err instanceof UniqueConstraintError) throw new ErrorCaja('Esa unidad ya está facturada.', 409);
      if (err.status === 503) throw new ErrorCaja(err.message, 503);
      throw err;
    }
  }
  throw new ErrorCaja('No se pudo asignar número de factura. Probá de nuevo.', 409);
}

const vista = (f) => {
  const j = f.toJSON();
  for (const k of ['neto', 'alicuota', 'iva', 'total']) j[k] = Number(j[k]);
  j.numeroCompleto = `${j.tipo} ${String(j.puntoVenta).padStart(4, '0')}-${String(j.numero).padStart(8, '0')}`;
  return j;
};

module.exports = { CONDICIONES, calcular, emitir, vista };
