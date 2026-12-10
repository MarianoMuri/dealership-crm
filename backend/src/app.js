require('express-async-errors'); // los errores de handlers async llegan al manejador de errores
const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const config = require('./config');
const { autenticar } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const usuarios = require('./routes/usuarios');
const presupuestoPublico = require('./routes/presupuestoPublico');
const encuestaPublica = require('./routes/encuestaPublica');
const concesionaria = require('./routes/concesionaria');
const notificaciones = require('./routes/notificaciones');
const titulares = require('./routes/titulares');
const pagos = require('./routes/pagos');
const clientes = require('./routes/clientes');
const tablero = require('./routes/tablero');
const stock = require('./routes/stock');
const fotos = require('./routes/fotos');
const peritajes = require('./routes/peritajes');
const caja = require('./routes/caja');
const reportes = require('./routes/reportes');
const asistente = require('./routes/asistente');
const ia = require('./routes/ia');
const control = require('./routes/control');
const leads = require('./routes/leads');
const gestiones = require('./routes/gestiones');
const adjuntos = require('./routes/adjuntos');
const webhook = require('./whatsapp/webhook');

function crearApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // detrás del proxy del hosting: req.ip es la IP real del cliente

  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins, credentials: false }));
  // Se guarda el cuerpo crudo: hace falta para validar la firma de los webhooks de Meta.
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));

  app.get('/salud', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRoutes);
  app.use('/api/usuarios', autenticar, usuarios);
  app.use('/api/concesionaria', autenticar, concesionaria);
  app.use('/api/notificaciones', autenticar, notificaciones);
  app.use('/api/titulares', autenticar, titulares);
  app.use('/api/clientes/:id', autenticar, gestiones); // presupuestos, pruebas de manejo y archivos
  app.use('/api/clientes', autenticar, clientes);
  app.use('/api/tablero', autenticar, tablero);
  app.use('/api/stock', autenticar, stock);
  app.use('/api/peritajes', autenticar, peritajes);
  app.use('/api/adjuntos', adjuntos); // links firmados, igual que las fotos
  app.use('/api/fotos', fotos); // links firmados: sin login, vencen solos
  app.use('/api/pagos', autenticar, pagos);
  app.use('/api/caja', autenticar, caja);
  app.use('/api/reportes', autenticar, reportes);
  app.use('/api/asistente', autenticar, asistente);
  app.use('/api/ia', autenticar, ia);
  app.use('/api', autenticar, control); // /ventas, /panel, /alertas, /auditoria, /comisiones
  app.use('/p', presupuestoPublico); // link del presupuesto para el cliente (sin login)
  app.use('/e', encuestaPublica); // encuesta de venta para el cliente (sin login)
  app.use('/webhooks/leads', leads); // formularios web y de Instagram/Facebook
  app.use('/webhooks/whatsapp', webhook); // lo llama Meta: se valida con la firma, no con login

  // Frontend: los archivos con hash se cachean un año; index.html nunca, así cada deploy se ve al instante.
  const index = path.join(config.webDir, 'index.html');
  if (fs.existsSync(index)) {
    app.use(express.static(config.webDir, {
      index: false,
      setHeaders: (res, archivo) => res.setHeader('Cache-Control', archivo.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    }));
    app.get(/^\/(?!api\/|webhooks\/|p\/|salud$).*/, (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(index));
  }

  app.use((_req, res) => res.status(404).json({ error: 'No encontrado.' }));
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
    console.error(err);
    return res.status(500).json({ error: 'Error interno.' });
  });
  return app;
}

module.exports = { crearApp };
