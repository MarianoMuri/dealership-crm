const express = require('express');
const multer = require('multer');
const config = require('../config');
const { TITULAR_08, ORIGEN_USADO } = require('../db');
const svc = require('../stock/servicio');
const caja = require('../caja/servicio');

// Las fotos se reciben en memoria y se validan por su contenido antes de guardarse.
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.fotosMaxMb * 1024 * 1024, files: 30 } }).array('fotos', 30);
const recibirFotos = (req, res, next) => subir(req, res, (err) => {
  if (!err) return next();
  const msj = err.code === 'LIMIT_FILE_SIZE' ? `Cada foto puede pesar hasta ${config.fotosMaxMb} MB.` : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Máximo 30 fotos por envío, en el campo "fotos".' : 'No se pudieron leer las fotos.';
  return res.status(400).json({ error: msj });
});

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

// Para la preventa: unidades que se pueden vender, con el precio de lista (lo ven todos los roles, sin costos).
router.get('/para-preventa', h(async (req, res) => {
  // eslint-disable-next-line global-require
  const { stockParaVender } = require('../preventas/servicio');
  res.json({ unidades: await stockParaVender(req.query.tipo === 'Usado' ? 'Usado' : '0km', req.query.q) });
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
router.post('/usados/:id/fotos', recibirFotos, h(async (req, res) => {
  const u = await svc.subirFotos(req.params.id, req.files, req.user);
  res.status(201).json({ unidad: svc.vistaUnidad('usado', u, req.user), fotos: await svc.listarFotos(u.id) });
}));
router.post('/0km/:id/fotos', recibirFotos, h(async (req, res) => {
  const u = await svc.subirFotos0km(req.params.id, req.files, req.user);
  res.status(201).json({ fotos: await svc.listarFotos0km(u.id) });
}));
router.get('/0km/:id/fotos', h(async (req, res) => res.json({ fotos: await svc.listarFotos0km(req.params.id) })));
router.get('/usados/:id/fotos', h(async (req, res) => res.json({ fotos: await svc.listarFotos(req.params.id) })));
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
// Liberar una reserva (Gerencia): la unidad vuelve a estar a la venta y se avisa si había pagos.
router.post('/:tipo/:id/liberar-reserva', async (req, res, next) => {
  const t = tipo(req);
  if (!t) return res.status(404).json({ error: 'No encontrado.' });
  try {
    const r = await caja.liberarReserva(t, req.params.id, req.body || {}, req.user);
    return res.json({ unidad: svc.vistaUnidad(t, r.unidad, req.user), pagado: r.pagado });
  } catch (err) {
    if (err instanceof caja.ErrorCaja) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});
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
