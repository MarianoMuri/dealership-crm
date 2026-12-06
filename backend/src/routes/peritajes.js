const express = require('express');
const multer = require('multer');
const config = require('../config');
const { VTV, CUBIERTAS } = require('../db');
const svc = require('../peritajes/servicio');

const router = express.Router();
const h = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof svc.ErrorPeritaje) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
};
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.fotosMaxMb * 1024 * 1024, files: 30 } }).array('fotos', 30);
const recibirFotos = (req, res, next) => subir(req, res, (err) => {
  if (!err) return next();
  const msj = err.code === 'LIMIT_FILE_SIZE' ? `Cada foto puede pesar hasta ${config.fotosMaxMb} MB.` : 'Máximo 30 fotos por envío, en el campo "fotos".';
  return res.status(400).json({ error: msj });
});
const jefe = (req) => ['duenio', 'gerente'].includes(req.user.rol);

router.get('/opciones', h(async (req, res) => res.json({
  vtv: VTV, cubiertas: CUBIERTAS, fuentes: svc.FUENTES, ...(jefe(req) ? { descuentoPct: await svc.descuentoVigente() } : {}),
})));
router.put('/ajustes', h(async (req, res) => res.json({ descuentoPct: await svc.guardarDescuento(req.body?.descuentoPct, req.user) })));

router.get('/', h(async (req, res) => res.json({ peritajes: await svc.listar(req.user, req.query) })));
router.post('/', h(async (req, res) => {
  const p = await svc.crear(req.body || {}, req.user);
  res.status(201).json({ peritaje: await svc.ficha(p.id, req.user) });
}));
router.get('/:id', h(async (req, res) => res.json({ peritaje: await svc.ficha(req.params.id, req.user) })));
router.post('/:id/fotos', recibirFotos, h(async (req, res) => res.status(201).json({ peritaje: await svc.subirFotos(req.params.id, req.files, req.user) })));
router.post('/:id/cotizar', h(async (req, res) => res.json({ peritaje: await svc.cotizar(req.params.id, req.body || {}, req.user) })));
router.post('/:id/no-tomado', h(async (req, res) => res.json({ peritaje: await svc.noTomado(req.params.id, req.body || {}, req.user) })));

module.exports = router;
