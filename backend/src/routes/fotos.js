const express = require('express');
const { Foto } = require('../db');
const { firmaValida, rutaAbsoluta } = require('../stock/fotos');

const router = express.Router();

/**
 * GET /api/fotos/:id?exp=...&firma=...
 * No pide login: el link lo genera el sistema para un usuario logueado, está firmado y vence solo.
 */
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!id || !firmaValida(id, req.query.exp, req.query.firma)) return res.status(403).json({ error: 'Link vencido o inválido.' });
  const f = await Foto.findByPk(id);
  if (!f) return res.status(404).json({ error: 'Foto inexistente.' });
  res.set({ 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Type': f.tipoMime, 'Cross-Origin-Resource-Policy': 'cross-origin' });
  return res.sendFile(rutaAbsoluta(f.archivo), (err) => { if (err && !res.headersSent) res.status(404).json({ error: 'Archivo no encontrado.' }); });
});

module.exports = router;
