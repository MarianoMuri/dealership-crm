const express = require('express');
const multer = require('multer');
const { Configuracion, ResumenDiario, Auditoria } = require('../db');
const svc = require('../clientes/servicio');
const { iaDisponible, ErrorIAFuncion } = require('../ia/base');
const { tipoImagen } = require('../stock/fotos');
const antifraude = require('../ia/antifraude');
const trabajo = require('../ia/trabajo');
const config = require('../config');

const router = express.Router();
const roles = (...r) => (req, res, next) => (r.includes(req.user.rol) || ['gerente', 'duenio'].includes(req.user.rol) ? next() : res.status(403).json({ error: 'Tu rol no tiene acceso a esta función.' }));
const soloJefe = roles('duenio', 'gerente');
const h = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof ErrorIAFuncion || err instanceof svc.ErrorCliente) return res.status(err.status).json({ error: err.message });
    if (err.name === 'ErrorIA') return res.status(502).json({ error: `La IA no respondió: ${err.message}` });
    return next(err);
  }
};
const unaFoto = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('foto');

router.get('/estado', h(async (_req, res) => {
  const f = await Configuracion.findByPk('ia_funciones');
  res.json({ disponible: await iaDisponible(), configurada: !!config.ia.apiKey, funciones: f?.valor !== 'false' });
}));

router.put('/estado', soloJefe, h(async (req, res) => {
  await Configuracion.upsert({ clave: 'ia_funciones', valor: req.body?.funciones ? 'true' : 'false' });
  await Auditoria.create({ usuario: req.user.nombre, area: 'IA', accion: 'Funciones de IA', detalle: req.body?.funciones ? 'prendidas' : 'apagadas' });
  res.json({ disponible: await iaDisponible() });
}));

// 1. Resumen diario
router.get('/resumen-diario', soloJefe, h(async (_req, res) => {
  const r = await ResumenDiario.findOne({ order: [['fecha', 'DESC']] });
  res.json({ resumen: r ? { fecha: r.fecha, texto: r.texto, conIA: r.conIA, enviado: r.enviado } : null });
}));
router.post('/resumen-diario', soloJefe, h(async (req, res) => {
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(req.body?.dia || '') ? req.body.dia : antifraude.diaAnterior(antifraude.diaAR());
  const r = await antifraude.generarResumen(dia, { generadoPor: req.user.nombre });
  res.status(201).json({ resumen: { fecha: r.fecha, texto: r.texto, conIA: r.conIA, enviado: r.enviado } });
}));

// 3. Patrones por vendedor
router.get('/patrones', soloJefe, h(async (req, res) => {
  if (!(await iaDisponible())) throw new ErrorIAFuncion('Las funciones de IA no están disponibles.', 503);
  const r = await antifraude.patronesVendedores();
  await Auditoria.create({ usuario: req.user.nombre, area: 'IA', accion: 'Análisis de vendedores con IA', detalle: `${r.vendedores.length} vendedor(es)` });
  res.json(r);
}));

// 4 y 5. Ayuda para el vendedor en la ficha del cliente
router.post('/clientes/:id/ayuda', roles('vendedor', 'gerente', 'duenio'), h(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  res.json(await trabajo.ayudaVendedor(c, req.user));
}));

// 7. Leer documento con foto (no se guarda)
router.post('/documento', roles('usados', 'admin', 'recepcion', 'gerente', 'duenio'), (req, res, next) => unaFoto(req, res, (err) => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'La foto pesa más de 5 MB.' : 'No se pudo leer el archivo.' });
  return next();
}), h(async (req, res) => {
  const t = tipoImagen(req.file?.buffer);
  if (!t) throw new ErrorIAFuncion('Mandá una foto JPG, PNG o WebP.');
  res.json(await trabajo.leerDocumento({ buffer: req.file.buffer, tipo: t.mime }, req.user));
}));

// 8. Precio de toma sugerido
// La toma la decide Gerencia: el perito no ve precios.
router.post('/precio-toma', soloJefe, h(async (req, res) => {
  res.json(await trabajo.precioToma(req.body || {}, req.user));
}));

// 9. Preguntas en lenguaje común
router.post('/preguntar', soloJefe, h(async (req, res) => {
  res.json(await trabajo.preguntar(req.body?.pregunta, req.user));
}));

module.exports = router;
