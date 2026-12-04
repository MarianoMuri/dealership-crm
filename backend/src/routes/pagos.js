const express = require('express');
const { sequelize, Usuario, Cliente, Evento, Pago, MensajeWA, Alerta, Auditoria } = require('../db');
const { requiereRol } = require('../middleware/auth');
const { encolarConfirmacionPago, procesarMensaje } = require('../whatsapp/servicio');
const { pesos } = require('../whatsapp/plantillas');

const router = express.Router();
const CONCEPTOS = ['Seña', 'Saldo', 'Liquidación de crédito'];

// El número de recibo sale del id que asigna la base: nunca se repite aunque dos cajas cobren a la vez.
const numeroRecibo = (id) => 'R-' + String(id).padStart(6, '0');

/**
 * Caja registra un pago. En la MISMA transacción:
 *   pago + historial + WhatsApp en cola (+ alerta si paga un tercero).
 * Recién con todo guardado se manda el WhatsApp. Si Meta falla, la cola reintenta sola.
 */
router.post('/', requiereRol('caja'), async (req, res) => {
  const { clienteId, concepto, monto, medio, unidad, pagador } = req.body || {};
  if (!CONCEPTOS.includes(concepto)) return res.status(400).json({ error: 'Concepto inválido.' });
  if (!(Number(monto) > 0)) return res.status(400).json({ error: 'El monto tiene que ser mayor a cero.' });
  if (!medio || !unidad) return res.status(400).json({ error: 'Faltan el medio de pago o la unidad.' });

  const cliente = await Cliente.findByPk(clienteId, { include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }] });
  if (!cliente) return res.status(404).json({ error: 'Cliente inexistente.' });

  const pagaTercero = !!pagador && pagador.trim().toLowerCase() !== cliente.nombre.trim().toLowerCase();

  const { pago, mensaje } = await sequelize.transaction(async (transaction) => {
    const pago = await Pago.create({
      recibo: `TMP-${Date.now()}-${Math.random().toString(36).slice(2)}`, concepto, monto, medio, unidad,
      pagador: pagador?.trim() || cliente.nombre, pagaTercero,
      registradoPor: req.user.nombre, clienteId: cliente.id,
    }, { transaction });
    await pago.update({ recibo: numeroRecibo(pago.id) }, { transaction });

    await Auditoria.create({
      usuario: req.user.nombre, area: 'Pago', accion: 'Pago registrado',
      detalle: `${pago.recibo} · ${concepto} ${pesos(monto)} de ${cliente.nombre} · ${medio}${pagaTercero ? ` · PAGÓ UN TERCERO: ${pago.pagador}` : ''}`,
    }, { transaction });

    if (pagaTercero) {
      await Alerta.create({
        tipo: 'Pago de un tercero',
        detalle: `${pago.pagador} pagó ${pesos(monto)} de la operación de ${cliente.nombre} (recibo ${pago.recibo}). Vendedor: ${cliente.vendedor?.nombre || '—'}.`,
      }, { transaction });
    }

    // La seña confirma la venta que el vendedor informó (o la reserva si no la había informado).
    if (concepto === 'Seña' && ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada'].includes(cliente.estado)) {
      const antes = cliente.estado;
      await cliente.update({ estado: 'Reservado', proximoContacto: null }, { transaction });
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: req.user.nombre, detalle: `Seña ${pesos(monto)} en Caja (recibo ${pago.recibo}). ${antes} → Reservado.` }, { transaction });
    } else {
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: req.user.nombre, detalle: `${concepto} ${pesos(monto)} en Caja (recibo ${pago.recibo}).` }, { transaction });
    }

    const mensaje = await encolarConfirmacionPago({ pago, cliente, transaction });
    return { pago, mensaje };
  });

  // Fuera de la transacción: si Meta tarda o falla, el pago ya quedó guardado.
  const enviado = mensaje.estado === 'pendiente' ? await procesarMensaje(mensaje.id) : mensaje;

  res.status(201).json({
    pago,
    whatsapp: { estado: enviado.estado, telefono: enviado.telefono, error: enviado.error || null },
  });
});

/** Estado del aviso de un pago (para mostrar en la ficha: enviado / entregado / leído / fallido). */
router.get('/:id/whatsapp', requiereRol('caja', 'admin', 'gerente', 'duenio'), async (req, res) => {
  const mensajes = await MensajeWA.findAll({ where: { pagoId: req.params.id }, order: [['createdAt', 'ASC']] });
  res.json(mensajes.map((m) => ({
    plantilla: m.plantilla, telefono: m.telefono, estado: m.estado, intentos: m.intentos, error: m.error,
    enviadoEn: m.enviadoEn, entregadoEn: m.entregadoEn, leidoEn: m.leidoEn,
  })));
});

module.exports = router;
