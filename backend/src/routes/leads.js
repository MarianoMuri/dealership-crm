const crypto = require('crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { leadWeb, leadMeta } = require('../leads/servicio');

const router = express.Router();
const iguales = (a, b) => {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------- Formulario web ----------
// La web manda el lead con la clave LEADS_WEB_TOKEN en el encabezado X-Leads-Token.
const limitarWeb = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Demasiadas consultas. Probá en un minuto.' } });
router.post('/web', limitarWeb, async (req, res, next) => {
  try {
    if (!config.leads.webToken || !iguales(req.get('x-leads-token'), config.leads.webToken)) return res.status(401).json({ error: 'Clave inválida.' });
    const r = await leadWeb(req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    return res.status(r.nuevo ? 201 : 200).json({ ok: true, nuevo: r.nuevo });
  } catch (err) { return next(err); }
});

// ---------- Meta Lead Ads (Instagram y Facebook) ----------
router.get('/meta', (req, res) => {
  const { 'hub.mode': modo, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (modo === 'subscribe' && config.leads.meta.verifyToken && iguales(token, config.leads.meta.verifyToken)) return res.status(200).send(challenge);
  return res.sendStatus(403);
});

function firmaValida(req) {
  const secreto = config.leads.meta.appSecret;
  const firma = req.get('x-hub-signature-256') || '';
  if (!secreto || !firma.startsWith('sha256=') || !req.rawBody) return false;
  return iguales(firma, `sha256=${crypto.createHmac('sha256', secreto).update(req.rawBody).digest('hex')}`);
}

let cola = Promise.resolve();
router.post('/meta', (req, res) => {
  if (!firmaValida(req)) return res.sendStatus(401);
  res.sendStatus(200); // Meta reintenta si tardamos: respondemos ya y procesamos en orden
  const cambios = (req.body?.entry || []).flatMap((e) => e.changes || []).filter((c) => c.field === 'leadgen' && c.value);
  for (const c of cambios) {
    cola = cola.then(() => leadMeta(c.value)).catch((err) => console.error('[leads] error con un lead de Meta:', err.message));
  }
});
router.esperarProcesamiento = () => cola;

module.exports = router;
