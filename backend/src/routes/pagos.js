const express = require('express');
const { MensajeWA } = require('../db');
const { requiereRol } = require('../middleware/auth');
const { procesarMensaje } = require('../whatsapp/servicio');
const caja = require('../caja/servicio');

const router = express.Router();

/**
 * Caja registra un pago. La seña indica la unidad (0km o usado) y la reserva de forma atómica;
 * los pagos siguientes van sobre la unidad reservada del cliente.
 * El WhatsApp se manda recién con todo guardado; si Meta falla, la cola reintenta sola.
 */
router.post('/', requiereRol('caja'), async (req, res) => {
  try {
    const { pago, mensaje, unidad } = await caja.registrarPago(req.body || {}, req.user);
    const enviado = mensaje.estado === 'pendiente' ? await procesarMensaje(mensaje.id) : mensaje;
    const j = pago.toJSON(); j.monto = Number(j.monto);
    return res.status(201).json({ pago: j, unidad, whatsapp: { estado: enviado.estado, telefono: enviado.telefono, error: enviado.error || null } });
  } catch (err) {
    if (err instanceof caja.ErrorCaja) return res.status(err.status).json({ error: err.message, ...err.extra });
    throw err;
  }
});

/** Reservas y pagos agrupados por cliente: el vendedor ve los suyos; Dueño, Gerencia, Caja y Administración, todos. */
router.get('/por-cliente', async (req, res) => {
  try {
    return res.json({ clientes: await caja.pagosPorCliente(req.user, req.query) });
  } catch (err) {
    if (err instanceof caja.ErrorCaja) return res.status(err.status).json({ error: err.message });
    throw err;
  }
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
