const express = require('express');
const { requiereRol } = require('../middleware/auth');
const { datosConcesionaria, guardarConcesionaria } = require('../presupuestos/publico');

/** Datos de la concesionaria que salen en los presupuestos. Los ven todos; los cambian el Dueño y Gerencia. */
const router = express.Router();
router.get('/', async (_req, res, next) => { try { res.json({ concesionaria: await datosConcesionaria() }); } catch (e) { next(e); } });
router.put('/', requiereRol('duenio', 'gerente'), async (req, res, next) => {
  try { res.json({ concesionaria: await guardarConcesionaria(req.body || {}, req.user) }); } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    return next(e);
  }
});
module.exports = router;
