const express = require('express');
const { cargarUsuario } = require('./middleware/auth');
const pagos = require('./routes/pagos');
const webhook = require('./whatsapp/webhook');

function crearApp() {
  const app = express();
  // Se guarda el cuerpo crudo: hace falta para validar la firma de los webhooks de Meta.
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use(cargarUsuario);

  app.get('/salud', (_req, res) => res.json({ ok: true }));
  app.use('/api/pagos', pagos);
  app.use('/webhooks/whatsapp', webhook);

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Error interno.' });
  });
  return app;
}

module.exports = { crearApp };
