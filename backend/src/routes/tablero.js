const express = require('express');
const { Usuario } = require('../db');
const { tablero } = require('../clientes/servicio');

const router = express.Router();

/**
 * GET /api/tablero          → el vendedor ve el suyo
 * GET /api/tablero?vendedorId=7 → Gerente y Dueño eligen de qué vendedor verlo
 */
router.get('/', async (req, res) => {
  let id = req.user.id;
  if (req.user.rol !== 'vendedor') {
    if (!['gerente', 'duenio'].includes(req.user.rol)) return res.status(403).json({ error: 'Tu rol no tiene tablero de ventas.' });
    id = Number(req.query.vendedorId);
    const v = id && await Usuario.findOne({ where: { id, rol: 'vendedor' } });
    if (!v) return res.status(400).json({ error: 'Elegí un vendedor.' });
  }
  res.json(await tablero(id));
});

module.exports = router;
