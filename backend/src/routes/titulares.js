const express = require('express');
const svc = require('../titulares/servicio');

/** Titulares: buscar (sin listado ni exportación), crear, ver y actualizar con historial. */
const router = express.Router();
const h = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof svc.ErrorTitular) return res.status(err.status).json({ error: err.message, ...err.extra });
    return next(err);
  }
};
router.get('/', h(async (req, res) => res.json(await svc.listar(req.user, req.query))));
router.get('/buscar', h(async (req, res) => res.json(await svc.buscar(req.query.q, req.user))));
router.post('/', h(async (req, res) => res.status(201).json({ titular: await svc.crear(req.body, req.user) })));
router.get('/:id', h(async (req, res) => res.json(await svc.ver(req.params.id, req.user, req.query.acceso))));
router.patch('/:id', h(async (req, res) => res.json({ titular: await svc.actualizar(req.params.id, req.body, req.user, req.query.acceso) })));
module.exports = router;
