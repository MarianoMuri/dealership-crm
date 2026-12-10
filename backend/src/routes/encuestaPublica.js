const crypto = require('crypto');
const express = require('express');
const encuestas = require('../encuestas/servicio');
const { formulario, final } = require('../encuestas/pagina');
const { datosConcesionaria } = require('../presupuestos/publico');

/** Encuesta de venta para el cliente (link /e/:token): sin login, se responde una sola vez. */
const router = express.Router();
router.use(express.urlencoded({ extended: false, limit: '8kb' }));

function cabeceras(res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.set({
    'Content-Security-Policy': `default-src 'none'; img-src 'self' data:; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
    'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
  });
  return nonce;
}

function mostrar(res, r, k, nonce, extra = {}) {
  if (!r || r.estado === 'no-existe') return res.status(404).type('html').send(final({ k, nonce, ico: '🔎', titulo: 'Encuesta no encontrada', texto: 'Revisá que el link esté completo.' }));
  if (r.estado === 'ya-respondida') return res.type('html').send(final({ k, nonce, ico: '✅', titulo: 'Ya respondiste, ¡gracias!', texto: 'Tus respuestas ya nos llegaron.' }));
  if (r.estado === 'vencida') return res.status(410).type('html').send(final({ k, nonce, ico: '⌛', titulo: 'La encuesta venció', texto: 'Si querés contarnos algo, escribinos por WhatsApp.' }));
  if (r.estado === 'gracias') return res.type('html').send(final({ k, nonce, ico: '🙌', titulo: '¡Gracias por responder!', texto: 'Tu opinión nos ayuda a atenderte mejor.' }));
  return res.status(extra.faltan ? 422 : 200).type('html').send(formulario({ ...r, k, nonce, ...extra }));
}

router.get('/:token', async (req, res, next) => {
  try {
    const nonce = cabeceras(res);
    const k = await datosConcesionaria();
    const r = await encuestas.porToken(req.params.token);
    if (!r) return mostrar(res, null, k, nonce);
    return mostrar(res, { ...r, estado: r.respondida ? 'ya-respondida' : r.vencida ? 'vencida' : 'abierta' }, k, nonce);
  } catch (err) { return next(err); }
});

router.post('/:token', async (req, res, next) => {
  try {
    const nonce = cabeceras(res);
    const k = await datosConcesionaria();
    const r = await encuestas.responder(req.params.token, req.body || {}, { ip: req.ip, dispositivo: req.get('user-agent') });
    if (r.estado === 'incompleta') return mostrar(res, r, k, nonce, { faltan: r.faltan, datos: r.datos });
    return mostrar(res, r, k, nonce);
  } catch (err) { return next(err); }
});

module.exports = router;
