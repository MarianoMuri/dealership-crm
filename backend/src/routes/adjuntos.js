const express = require('express');
const { Adjunto } = require('../db');
const { firmaAdjuntoValida } = require('../gestiones/servicio');
const { rutaAbsoluta } = require('../stock/fotos');

const router = express.Router();

/** GET /api/adjuntos/:id?exp=...&firma=... — link firmado que genera el sistema para un usuario logueado; vence solo. */
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!id || !firmaAdjuntoValida(id, req.query.exp, req.query.firma)) return res.status(403).json({ error: 'Link vencido o inválido.' });
  const a = await Adjunto.findByPk(id);
  if (!a) return res.status(404).json({ error: 'Archivo inexistente.' });
  const nombre = encodeURIComponent(a.nombre);
  res.set({
    'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff', 'Content-Type': a.tipoMime,
    'Content-Disposition': `inline; filename*=UTF-8''${nombre}`, 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  });
  return res.sendFile(rutaAbsoluta(a.archivo), (err) => { if (err && !res.headersSent) res.status(404).json({ error: 'Archivo no encontrado.' }); });
});

module.exports = router;
