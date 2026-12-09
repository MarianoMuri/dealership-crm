const express = require('express');
const { Notificacion } = require('../db');

/** La campanita: avisos del usuario (por ejemplo, "el cliente vio el presupuesto"). */
const router = express.Router();
router.get('/', async (req, res, next) => {
  try {
    const where = { usuarioId: req.user.id };
    const [noLeidas, notificaciones] = await Promise.all([
      Notificacion.count({ where: { ...where, leida: false } }),
      Notificacion.findAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 30 }),
    ]);
    res.json({ noLeidas, notificaciones });
  } catch (e) { next(e); }
});
router.post('/leidas', async (req, res, next) => {
  try {
    await Notificacion.update({ leida: true }, { where: { usuarioId: req.user.id, leida: false } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
module.exports = router;
