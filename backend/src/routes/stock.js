const express = require('express');
const { TITULAR_08, ORIGEN_USADO } = require('../db');
const svc = require('../stock/servicio');

const router = express.Router();

const h = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof svc.ErrorStock) return res.status(err.status).json({ error: err.message, ...err.extra });
    return next(err);
  }
};
const tipo = (req) => (req.params.tipo === '0km' ? '0km' : req.params.tipo === 'usados' ? 'usado' : null);

router.get('/opciones', (_req, res) => res.json({
  titular08: TITULAR_08, origenUsado: ORIGEN_USADO, motivosBloqueo: svc.MOTIVOS_BLOQUEO, conceptosGasto: svc.CONCEPTOS_GASTO,
}));

// Todos los roles ven el stock; costos y márgenes solo quien corresponde.
router.get('/', h(async (req, res) => {
  const t = req.query.tipo === '0km' ? '0km' : req.query.tipo === 'usados' ? 'usado' : undefined;
  res.json(await svc.listado(req.user, { tipo: t, estado: req.query.estado, q: req.query.q }));
}));

const v = (req, tipo, u) => ({ unidad: svc.vistaUnidad(tipo, u, req.user) });

router.post('/0km', h(async (req, res) => res.status(201).json(v(req, '0km', await svc.alta0km(req.body || {}, req.user)))));
router.post('/usados', h(async (req, res) => res.status(201).json(v(req, 'usado', await svc.altaUsado(req.body || {}, req.user)))));

// Excel: el frontend lee el archivo y manda { filas, confirmar }. Sin confirmar, solo valida.
router.post('/:tipo/importar', h(async (req, res) => {
  const t = tipo(req);
  if (!t) return res.status(404).json({ error: 'No encontrado.' });
  res.json(await svc.importar(t, req.body?.filas, req.body?.confirmar === true, req.user));
}));

router.post('/0km/:id/recibir', h(async (req, res) => res.json(v(req, '0km', await svc.recibir0km(req.params.id, req.body || {}, req.user)))));
router.post('/usados/:id/ingresar', h(async (req, res) => res.json(v(req, 'usado', await svc.ingresarUsado(req.params.id, req.body || {}, req.user)))));
router.post('/usados/:id/gastos', h(async (req, res) => res.status(201).json({ gasto: await svc.agregarGasto(req.params.id, req.body || {}, req.user) })));
router.post('/usados/:id/vender', h(async (req, res) => res.json(v(req, 'usado', await svc.venderUsado(req.params.id, req.body || {}, req.user)))));

router.post('/precios/:cambioId/resolver', h(async (req, res) => {
  if (typeof req.body?.aprobar !== 'boolean') return res.status(400).json({ error: 'Indicá si se aprueba o se rechaza.' });
  res.json(await svc.resolverPrecio(req.params.cambioId, req.body.aprobar, req.user));
}));

router.get('/:tipo/:id', h(async (req, res) => {
  const t = tipo(req);
  if (!t) return res.status(404).json({ error: 'No encontrado.' });
  res.json({ unidad: await svc.ficha(t, req.params.id, req.user) });
}));
router.post('/:tipo/:id/precio', h(async (req, res) => {
  const t = tipo(req);
  if (!t) return res.status(404).json({ error: 'No encontrado.' });
  res.json(await svc.cambiarPrecio(t, req.params.id, req.body || {}, req.user));
}));
router.post('/:tipo/:id/bloquear', h(async (req, res) => {
  const t = tipo(req);
  if (!t) return res.status(404).json({ error: 'No encontrado.' });
  res.json(v(req, t, await svc.bloquear(t, req.params.id, req.body || {}, req.user)));
}));
router.post('/:tipo/:id/desbloquear', h(async (req, res) => {
  const t = tipo(req);
  if (!t) return res.status(404).json({ error: 'No encontrado.' });
  res.json(v(req, t, await svc.desbloquear(t, req.params.id, req.user)));
}));

module.exports = router;
