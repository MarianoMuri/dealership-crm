const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { aplicarEstado, registrarEntrante } = require('./servicio');

const router = express.Router();

// 1) Verificación: Meta llama una vez con GET al configurar la URL del webhook.
router.get('/', (req, res) => {
  const { 'hub.mode': modo, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (modo === 'subscribe' && config.whatsapp.verifyToken && token === config.whatsapp.verifyToken) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

function firmaValida(req) {
  const firma = req.get('x-hub-signature-256') || '';
  if (!config.whatsapp.appSecret || !firma.startsWith('sha256=') || !req.rawBody) return false;
  const esperada = 'sha256=' + crypto.createHmac('sha256', config.whatsapp.appSecret).update(req.rawBody).digest('hex');
  const a = Buffer.from(firma), b = Buffer.from(esperada);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Los eventos se procesan en orden, uno detrás del otro, para no pisar estados de un mismo mensaje.
let cola = Promise.resolve();

async function procesarEventos(body) {
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      for (const st of v.statuses || []) await aplicarEstado(st);
      const perfiles = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of v.messages || []) await registrarEntrante({ ...m, nombrePerfil: perfiles[m.from] });
    }
  }
}

// 2) Eventos: estados de los mensajes (enviado, entregado, leído, fallido) y mensajes de clientes.
router.post('/', (req, res) => {
  if (!firmaValida(req)) return res.sendStatus(401); // nadie puede inventar un "entregado"

  // Meta reintenta si no respondemos rápido: contestamos 200 y procesamos.
  res.sendStatus(200);
  const body = req.body;
  cola = cola
    .then(() => procesarEventos(body))
    .catch((err) => console.error('[whatsapp] error procesando webhook:', err));
});

/** Espera a que terminen los eventos recibidos (para tests y para apagar el servidor prolijamente). */
router.esperarProcesamiento = () => cola;

module.exports = router;
