const crypto = require('crypto');
const express = require('express');
const { datosPublicos, registrarVista } = require('../presupuestos/publico');
const { pagina, noEncontrado } = require('../presupuestos/pagina');

/** Link del presupuesto para el cliente: sin login, el token no se puede adivinar. */
const router = express.Router();

router.get('/:token', async (req, res, next) => {
  try {
    const d = await datosPublicos(req.params.token);
    const nonce = crypto.randomBytes(16).toString('base64');
    res.set({
      'Content-Security-Policy': `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
    });
    if (!d) return res.status(404).type('html').send(noEncontrado());
    return res.type('html').send(pagina(d, { nonce, token: req.params.token }));
  } catch (err) { return next(err); }
});

// Lo llama la página al abrirse (la vista previa de WhatsApp no corre JavaScript, así que no cuenta).
router.post('/:token/visto', async (req, res, next) => {
  try {
    const r = await registrarVista(req.params.token);
    if (!r) return res.status(404).json({ error: 'No encontrado.' });
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

module.exports = router;
