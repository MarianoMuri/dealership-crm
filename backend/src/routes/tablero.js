const express = require('express');
const { Usuario } = require('../db');
const { tablero, noVendidos, vendidosPorMes, ErrorCliente, ATIENDEN_CLIENTES } = require('../clientes/servicio');

const router = express.Router();

/**
 * GET /api/tablero                 → el vendedor ve el suyo
 * GET /api/tablero                 → Recepción ve la suma de todos los vendedores
 * GET /api/tablero?vendedorId=7    → Gerente y Dueño eligen un vendedor (sin vendedorId: todos)
 * GET /api/tablero?vendedorId=yo   → Gerente y Dueño ven su propio tablero (los clientes que atienden ellos)
 * GET /api/tablero?q=texto         → Buscador: el vendedor busca en todos sus clientes (también los históricos);
 *                                    Recepción, en los de todos; Gerente y Dueño, en lo que tengan elegido (todos por defecto).
 */
router.get('/', async (req, res) => {
  const { rol } = req.user;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  if (rol === 'vendedor') return res.json(await tablero(req.user.id, { q }));
  if (rol === 'recepcion') {
    // Recepción ve la suma de los leads, pero no el ranking de ventas.
    const { ranking, posicion, ...t } = await tablero(null, { q });
    return res.json(t);
  }
  if (!['gerente', 'duenio'].includes(rol)) return res.status(403).json({ error: 'Tu rol no tiene tablero de ventas.' });
  if (!req.query.vendedorId || req.query.vendedorId === 'todos') return res.json(await tablero(null, { q }));
  if (req.query.vendedorId === 'yo') return res.json(await tablero(req.user.id, { q }));
  const id = Number(req.query.vendedorId);
  const v = id && await Usuario.findOne({ where: { id, rol: ATIENDEN_CLIENTES } });
  if (!v) return res.status(400).json({ error: 'Vendedor inexistente.' });
  return res.json(await tablero(id, { q }));
});

/** GET /api/tablero/no-vendidos|vendidos?desde=AAAA-MM-DD&hasta=AAAA-MM-DD → "Cálculo entre fechas" (mismo alcance que el tablero). */
router.get(['/no-vendidos', '/vendidos'], async (req, res, next) => {
  const { rol } = req.user;
  let id = null;
  if (rol === 'vendedor') id = req.user.id;
  else if (['gerente', 'duenio'].includes(rol) && req.query.vendedorId === 'yo') id = req.user.id;
  else if (['gerente', 'duenio'].includes(rol) && req.query.vendedorId && req.query.vendedorId !== 'todos') id = Number(req.query.vendedorId);
  else if (!['recepcion', 'gerente', 'duenio'].includes(rol)) return res.status(403).json({ error: 'Tu rol no tiene tablero de ventas.' });
  try {
    const fn = req.path === '/vendidos' ? vendidosPorMes : noVendidos;
    return res.json(await fn(id, { desde: req.query.desde, hasta: req.query.hasta }));
  } catch (err) {
    if (err instanceof ErrorCliente) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
});

module.exports = router;
