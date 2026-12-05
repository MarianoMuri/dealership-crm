const express = require('express');
const { ErrorCaja } = require('../caja/servicio');
const ventas = require('../control/ventas');
const control = require('../control/panel');

/** Documentación y entrega de cada venta, panel del dueño, historial y comisiones. */
const router = express.Router();

const h = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof ErrorCaja) return res.status(err.status).json({ error: err.message, ...err.extra });
    return next(err);
  }
};

router.get('/ventas/:clienteId/documentacion', h(async (req, res) => {
  if (['recepcion', 'usados', 'caja'].includes(req.user.rol)) return res.status(403).json({ error: 'Tu rol no ve la documentación.' });
  res.json(await ventas.documentacion(req.params.clienteId, req.user));
}));
router.put('/ventas/:clienteId/documentacion/:clave', h(async (req, res) => {
  res.json(await ventas.marcarDocumento(req.params.clienteId, req.params.clave, req.body || {}, req.user));
}));
router.post('/ventas/:clienteId/entregar', h(async (req, res) => res.json(await ventas.entregar(req.params.clienteId, req.user))));

router.get('/panel', h(async (req, res) => res.json(await control.panel(req.user))));
router.post('/alertas/:id/resolver', h(async (req, res) => res.json({ alerta: await control.resolverAlerta(req.params.id, req.body || {}, req.user) })));
router.get('/auditoria', h(async (req, res) => res.json(await control.auditoria(req.user, req.query))));

router.get('/comisiones', h(async (req, res) => res.json(await control.comisiones(req.user, req.query.mes))));
router.put('/comisiones/porcentaje', h(async (req, res) => res.json(await control.cambiarPorcentaje(req.body?.porcentaje, req.user))));

module.exports = router;
