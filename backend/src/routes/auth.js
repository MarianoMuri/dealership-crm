const express = require('express');
const rateLimit = require('express-rate-limit');
const { Usuario } = require('../db');
const { autenticar } = require('../middleware/auth');
const auth = require('../auth/servicio');
const { enviarRecuperacion } = require('../mail');

const router = express.Router();

// Por IP. El bloqueo por usuario (5 intentos → 15 min) lo maneja el servicio de login.
const limitarLogin = rateLimit({
  windowMs: 15 * 60 * 1000, limit: Number(process.env.LOGIN_LIMITE_IP || 30),
  standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Demasiados intentos desde esta conexión. Esperá unos minutos.' },
});

const contexto = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });
const conErrores = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof auth.ErrorAuth) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
};

router.post('/login', limitarLogin, conErrores(async (req, res) => {
  const { email, clave } = req.body || {};
  res.json(await auth.login({ email, clave, ...contexto(req) }));
}));

router.post('/renovar', limitarLogin, conErrores(async (req, res) => {
  res.json(await auth.renovar({ refreshToken: req.body?.refreshToken, ...contexto(req) }));
}));

router.post('/logout', conErrores(async (req, res) => {
  await auth.logout({ refreshToken: req.body?.refreshToken });
  res.status(204).end();
}));

router.post('/definir-clave', limitarLogin, conErrores(async (req, res) => {
  const usuario = await auth.definirClave({ token: req.body?.token, clave: req.body?.clave });
  res.json({ ok: true, usuario });
}));

// Siempre responde lo mismo: no revela si el mail está registrado.
router.post('/olvide-clave', limitarLogin, conErrores(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const u = email && await Usuario.findOne({ where: { email, activo: true } });
  if (u) await enviarRecuperacion(u, await auth.crearInvitacion(u));
  res.json({ ok: true, mensaje: 'Si el mail está registrado, te llega un link para cambiar la contraseña.' });
}));

router.get('/yo', autenticar, (req, res) => res.json(req.user));

module.exports = router;
