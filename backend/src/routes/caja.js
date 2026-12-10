const express = require('express');
const { Cliente, Descuento, Factura, Financiacion, LineaFinanciacion, TIPOS_FINANCIACION, ETAPAS_FINANCIACION, ENTIDADES_FINANCIACION } = require('../db');
const { procesarMensaje } = require('../whatsapp/servicio');
const caja = require('../caja/servicio');
const facturacion = require('../facturacion/servicio');
const financiacion = require('../financiacion/servicio');

/** Rutas de Caja: estado de cuenta, descuentos, facturas y financiaciones. Todas requieren login. */
const router = express.Router();

const h = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof caja.ErrorCaja) return res.status(err.status).json({ error: err.message, ...err.extra });
    return next(err);
  }
};
const enviarSiPendiente = async (m) => (m && m.estado === 'pendiente' ? procesarMensaje(m.id) : m);
const numeros = (o, campos) => { const j = o.toJSON ? o.toJSON() : o; for (const k of campos) if (j[k] != null) j[k] = Number(j[k]); return j; };
const soloSusClientes = (req) => (req.user.rol === 'vendedor' ? { vendedorId: req.user.id } : {});

// ---------- Estado de cuenta ----------
router.get('/estado-cuenta/:clienteId', h(async (req, res) => {
  if (['recepcion', 'usados'].includes(req.user.rol)) return res.status(403).json({ error: 'Tu rol no ve estados de cuenta.' });
  res.json(await caja.estadoCuenta(req.params.clienteId, req.user));
}));
router.post('/estado-cuenta/:clienteId/enviar', h(async (req, res) => {
  const { estadoCuenta, mensaje } = await caja.enviarEstadoCuenta(req.params.clienteId, req.user);
  const m = await enviarSiPendiente(mensaje);
  res.json({ estadoCuenta, whatsapp: { estado: m.estado, telefono: m.telefono, error: m.error || null } });
}));

// ---------- Descuentos ----------
router.post('/descuentos', h(async (req, res) => {
  const d = await caja.pedirDescuento(req.body?.clienteId, req.body || {}, req.user);
  res.status(201).json({ descuento: numeros(d, ['monto']) });
}));
router.post('/precio-final', h(async (req, res) => {
  const d = await caja.precioFinal(req.body.clienteId, req.body, req.user);
  res.status(201).json({ ajuste: numeros(d, ['monto']) });
}));
router.get('/descuentos', h(async (req, res) => {
  const where = {};
  if (req.query.estado) where.estado = req.query.estado;
  const lista = await Descuento.findAll({ where, include: [{ model: Cliente, attributes: ['id', 'nombre', 'vendedorId'], where: soloSusClientes(req) }], order: [['createdAt', 'DESC']], limit: 200 });
  res.json({ descuentos: lista.map((d) => numeros(d, ['monto'])) });
}));
router.post('/descuentos/:id/resolver', h(async (req, res) => {
  if (typeof req.body?.aprobar !== 'boolean') return res.status(400).json({ error: 'Indicá si se aprueba o se rechaza.' });
  res.json({ descuento: numeros(await caja.resolverDescuento(req.params.id, req.body.aprobar, req.user), ['monto']) });
}));

// ---------- Facturas ----------
router.get('/facturas/opciones', (_req, res) => res.json({ condicionesIva: facturacion.CONDICIONES }));
router.post('/facturas', h(async (req, res) => {
  const f = await facturacion.emitir(req.body?.clienteId, req.body || {}, req.user);
  res.status(201).json({ factura: facturacion.vista(f) });
}));
router.get('/facturas', h(async (req, res) => {
  if (!['caja', 'admin', 'gerente', 'duenio'].includes(req.user.rol)) return res.status(403).json({ error: 'Tu rol no ve facturas.' });
  const lista = await Factura.findAll({ include: [{ model: Cliente, attributes: ['id', 'nombre'] }], order: [['createdAt', 'DESC']], limit: 200 });
  res.json({ facturas: lista.map(facturacion.vista) });
}));

// ---------- Financiaciones ----------
router.get('/financiaciones/opciones', h(async (_req, res) => {
  // Entidades: las habituales más las de las líneas cargadas en el asistente; al final "Otro" (con detalle).
  const lineas = await LineaFinanciacion.findAll({ attributes: ['entidad'], where: { activa: true } });
  const entidades = [...new Set([...ENTIDADES_FINANCIACION, ...lineas.map((l) => l.entidad)])].sort((a, b) => a.localeCompare(b, 'es'));
  res.json({ tipos: TIPOS_FINANCIACION, etapas: ETAPAS_FINANCIACION, entidades: [...entidades, 'Otro'] });
}));
router.post('/financiaciones', h(async (req, res) => {
  const f = await financiacion.pedir(req.body?.clienteId, req.body || {}, req.user);
  res.status(201).json({ financiacion: numeros(f, ['monto', 'gastos']) });
}));
router.get('/financiaciones', h(async (req, res) => {
  if (['recepcion', 'usados'].includes(req.user.rol)) return res.status(403).json({ error: 'Tu rol no ve financiaciones.' });
  const lista = await Financiacion.findAll({ include: [{ model: Cliente, attributes: ['id', 'nombre', 'vendedorId'], where: soloSusClientes(req) }], order: [['updatedAt', 'DESC']], limit: 200 });
  res.json({ financiaciones: lista.map((f) => numeros(f, ['monto', 'gastos'])) });
}));
router.post('/financiaciones/:id/avanzar', h(async (req, res) => {
  const r = await financiacion.avanzar(req.params.id, req.user);
  const m = await enviarSiPendiente(r.mensaje);
  res.json({ financiacion: numeros(r.financiacion, ['monto']), pago: r.pago ? numeros(r.pago, ['monto']) : undefined, whatsapp: m ? { estado: m.estado } : undefined });
}));
router.post('/financiaciones/:id/rechazar', h(async (req, res) => {
  const r = await financiacion.rechazar(req.params.id, req.body || {}, req.user);
  res.json({ financiacion: numeros(r.financiacion, ['monto']) });
}));

module.exports = router;
