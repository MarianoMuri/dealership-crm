const express = require('express');
const multer = require('multer');
const svc = require('../gestiones/servicio');
const { ErrorCliente } = require('../clientes/servicio');

/** Presupuestos, pruebas de manejo y archivos de un cliente: /api/clientes/:id/... */
const router = express.Router({ mergeParams: true });
const h = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof ErrorCliente) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
};
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: svc.MAX_MB * 1024 * 1024, files: 10 } }).array('archivos', 10);
const recibir = (req, res, next) => subir(req, res, (err) => {
  if (!err) return next();
  return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Cada archivo puede pesar hasta ${svc.MAX_MB} MB.` : 'Hasta 10 archivos por envío, en el campo "archivos".' });
});

router.get('/gestiones', h(async (req, res) => res.json(await svc.gestiones(req.params.id, req.user))));
router.post('/presupuestos', h(async (req, res) => res.status(201).json({ presupuesto: await svc.crearPresupuesto(req.params.id, req.body || {}, req.user) })));
router.post('/presupuestos/:presupuestoId/enviar', h(async (req, res) => res.json(await svc.enviarPresupuesto(req.params.id, req.params.presupuestoId, req.body?.canal, req.user))));
router.post('/pruebas', h(async (req, res) => res.status(201).json({ prueba: await svc.agendarPrueba(req.params.id, req.body || {}, req.user) })));
router.post('/pruebas/:pruebaId/cerrar', h(async (req, res) => res.json({ prueba: await svc.cerrarPrueba(req.params.id, req.params.pruebaId, req.body || {}, req.user) })));
router.post('/adjuntos', recibir, h(async (req, res) => res.status(201).json({ adjuntos: await svc.subirAdjuntos(req.params.id, req.files, req.body?.nombres, req.user) })));

module.exports = router;
