const express = require('express');
const { exportar } = require('../reportes/servicio');

const router = express.Router();

// GET /api/reportes/ventas.xlsx?mes=2026-12 · pagos.xlsx?mes= · stock.xlsx · clientes.xlsx[?mes=]
router.get('/:tipo.xlsx', async (req, res) => {
  try {
    const { nombreArchivo, buffer } = await exportar(req.params.tipo, req.query.mes, req.user);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nombreArchivo}"`,
      'Cache-Control': 'no-store',
    });
    res.send(buffer);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
});

module.exports = router;
