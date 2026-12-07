const express = require('express');
const { Op, fn, col } = require('sequelize');
const config = require('../config');
const {
  Cliente, MensajeWA, Usuario, Evento, Auditoria, Configuracion, LineaFinanciacion, TIPOS_FINANCIACION,
} = require('../db');
const svc = require('../clientes/servicio');
const agente = require('../asistente/agente');
const { simular } = require('../asistente/financiacion');

const router = express.Router();
const MODELOS = { 'claude-sonnet-5-5': 'Sonnet 5.5 (mejor conversación)', 'claude-haiku-5-5': 'Haiku 5.5 (más económico)' };
const esJefe = (u) => ['duenio', 'gerente'].includes(u.rol);
const soloJefe = (req, res, next) => (esJefe(req.user) ? next() : res.status(403).json({ error: 'Solo Gerencia y el Dueño.' }));
const conErrores = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof svc.ErrorCliente) return res.status(err.status).json({ error: err.message });
    if (err.status) return res.status(err.status).json({ error: err.message });
    return next(err);
  }
};
const error = (mensaje, status = 400) => Object.assign(new Error(mensaje), { status });

// ---------- Ajustes (Gerencia) ----------
router.get('/ajustes', soloJefe, conErrores(async (_req, res) => {
  res.json({ ...(await agente.ajustes()), modelos: MODELOS, seguimientos: config.ia.seguimientos, dormidoDias: config.ia.dormidoDias });
}));

router.put('/ajustes', soloJefe, conErrores(async (req, res) => {
  const { activa, modelo } = req.body || {};
  if (modelo !== undefined && !MODELOS[modelo]) throw error('Modelo inválido.');
  if (activa !== undefined) await Configuracion.upsert({ clave: 'ia_activa', valor: activa ? 'true' : 'false' });
  if (modelo !== undefined) await Configuracion.upsert({ clave: 'ia_modelo', valor: modelo });
  await Auditoria.create({ usuario: req.user.nombre, area: 'Asistente', accion: 'Ajustes del asistente', detalle: [activa !== undefined && (activa ? 'prendido' : 'apagado'), modelo && MODELOS[modelo]].filter(Boolean).join(' · ') });
  res.json(await agente.ajustes());
}));

// ---------- Conversaciones (Gerencia) ----------
router.get('/conversaciones', soloJefe, conErrores(async (req, res) => {
  const where = { asistente: { [Op.ne]: null } };
  if (req.query.estado) where.estado = String(req.query.estado).split(',');
  if (req.query.atiende) where.asistente = req.query.atiende;
  const clientes = await Cliente.findAll({
    where, include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }],
    order: [[fn('COALESCE', col('ultimoMensajeEn'), col('Cliente.createdAt')), 'DESC']], limit: 300,
  });
  const ultimos = await MensajeWA.findAll({
    where: { clienteId: clientes.map((c) => c.id) }, order: [['createdAt', 'DESC'], ['id', 'DESC']],
  });
  const ultimoDe = new Map();
  for (const m of ultimos) if (!ultimoDe.has(m.clienteId)) ultimoDe.set(m.clienteId, m);
  const todos = await Cliente.findAll({ where: { asistente: { [Op.ne]: null } }, attributes: ['estado', 'asistente', 'puntaje', 'derivadoEn', 'createdAt'] });
  const hoy = new Date(Date.now() - 24 * 60 * 60 * 1000);
  res.json({
    resumen: {
      conversando: todos.filter((c) => c.asistente === 'ia' && ['Lead nuevo', 'En seguimiento', 'Próximo a vender'].includes(c.estado)).length,
      derivados24h: todos.filter((c) => c.derivadoEn && new Date(c.derivadoEn) > hoy).length,
      nuevos24h: todos.filter((c) => new Date(c.createdAt) > hoy).length,
      dormidos: todos.filter((c) => c.estado === 'Dormido').length,
      derivados: todos.filter((c) => c.derivadoEn).length,
      total: todos.length,
    },
    conversaciones: clientes.map((c) => {
      const m = ultimoDe.get(c.id);
      return {
        id: c.id, nombre: c.nombre, estado: c.estado, asistente: c.asistente, puntaje: c.puntaje, puntajeMotivo: c.puntajeMotivo,
        busca: c.calificacion?.busca || c.interes, vendedor: c.vendedor?.nombre || null, ultimoMensajeEn: c.ultimoMensajeEn,
        ultimo: m ? { texto: m.texto || `[${m.plantilla}]`, direccion: m.direccion, autor: m.autor, fecha: m.createdAt } : null,
      };
    }),
  });
}));

// ---------- Conversación de un cliente (su vendedor o Gerencia) ----------
router.get('/clientes/:id/conversacion', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  const mensajes = await MensajeWA.findAll({ where: { clienteId: c.id }, order: [['createdAt', 'ASC'], ['id', 'ASC']], limit: 500 });
  res.json({
    asistente: c.asistente, puntaje: c.puntaje, puntajeMotivo: c.puntajeMotivo, calificacion: c.calificacion, resumenIA: c.resumenIA,
    ventanaAbierta: agente.ventanaAbierta(c), noContactar: c.noContactar,
    mensajes: mensajes.map((m) => ({
      id: m.id, direccion: m.direccion, autor: m.direccion === 'entrante' ? c.nombre : m.autor || (m.plantilla ? 'Mensaje automático' : 'Sistema'),
      texto: m.texto || (m.plantilla ? `[${m.plantilla}]` : ''), plantilla: m.plantilla, estado: m.estado, fecha: m.createdAt,
    })),
  });
}));

/** Una persona toma la conversación: el asistente deja de responder. */
router.post('/clientes/:id/tomar', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  if (!esJefe(req.user) && req.user.rol !== 'vendedor') throw error('Tu rol no atiende clientes.', 403);
  const cambios = { asistente: 'vendedor', proximoSeguimientoIA: null };
  if (!c.vendedorId && req.user.rol === 'vendedor') Object.assign(cambios, { vendedorId: req.user.id, asignadoEn: new Date() });
  await c.update(cambios);
  await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: req.user.nombre, detalle: 'Tomó la conversación de WhatsApp: el asistente deja de responder.' });
  res.json({ ok: true, asistente: c.asistente });
}));

/** Gerencia: devolver al asistente o apagarlo para este cliente. */
router.post('/clientes/:id/asistente', soloJefe, conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  const { atiende } = req.body || {};
  if (!['ia', 'apagado'].includes(atiende)) throw error('Indicá "ia" o "apagado".');
  if (atiende === 'ia' && !(await agente.ajustes()).activa) throw error('El asistente está apagado o sin configurar.', 409);
  await c.update({ asistente: atiende, proximoSeguimientoIA: atiende === 'ia' ? new Date(Date.now() + 60 * 60 * 1000) : null });
  await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: req.user.nombre, detalle: atiende === 'ia' ? 'Devolvió el cliente al asistente.' : 'Apagó el asistente para este cliente.' });
  res.json({ ok: true, asistente: c.asistente });
}));

/** Respuesta escrita por una persona desde el CRM (solo dentro de las 24 h). Queda en la conversación. */
router.post('/clientes/:id/whatsapp', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  if (!esJefe(req.user) && !(req.user.rol === 'vendedor' && c.vendedorId === req.user.id)) throw error('Solo su vendedor o Gerencia.', 403);
  const texto = String(req.body?.texto || '').trim();
  if (texto.length < 2) throw error('Escribí el mensaje.');
  if (!agente.ventanaAbierta(c)) throw error('Pasaron más de 24 horas desde el último mensaje del cliente: WhatsApp solo permite mensajes aprobados. Llamalo o esperá que escriba.', 409);
  if (c.asistente === 'ia') await c.update({ asistente: 'vendedor', proximoSeguimientoIA: null });
  const msg = await agente.enviarLibre(c, { texto }, req.user.nombre).catch((e) => { throw error(`No se pudo enviar: ${e.message}`, 502); });
  await Evento.create({ clienteId: c.id, tipo: 'WHATSAPP', autor: req.user.nombre, detalle: `Le escribió por WhatsApp desde el CRM: «${texto.slice(0, 300)}${texto.length > 300 ? '…' : ''}»` });
  res.status(201).json({ id: msg.id, estado: msg.estado });
}));

// ---------- Líneas de financiación (las ve cualquiera; las cambia Gerencia) ----------
const vistaLinea = (l) => ({ ...l.toJSON(), tna: Number(l.tna) });

router.get('/financiacion', conErrores(async (_req, res) => {
  const lineas = await LineaFinanciacion.findAll({ order: [['activa', 'DESC'], ['tna', 'ASC']] });
  res.json({ lineas: lineas.map(vistaLinea), tipos: TIPOS_FINANCIACION });
}));

function validarLinea(b) {
  const d = {
    nombre: String(b.nombre || '').trim(), tipo: b.tipo, entidad: String(b.entidad || '').trim(), tna: Number(b.tna),
    cuotasMax: Number(b.cuotasMax), porcentajeMax: Number(b.porcentajeMax ?? 70), aplicaA: b.aplicaA || 'ambos',
    activa: b.activa !== false, notas: b.notas ? String(b.notas).slice(0, 250) : null,
  };
  if (d.nombre.length < 3 || d.entidad.length < 2) throw error('Completá nombre y entidad.');
  if (!TIPOS_FINANCIACION.includes(d.tipo)) throw error('Tipo de financiación inválido.');
  if (!(d.tna >= 0 && d.tna <= 500)) throw error('La TNA tiene que estar entre 0 y 500 %.');
  if (!(Number.isInteger(d.cuotasMax) && d.cuotasMax >= 1 && d.cuotasMax <= 120)) throw error('Cuotas: entre 1 y 120.');
  if (!(d.porcentajeMax >= 1 && d.porcentajeMax <= 100)) throw error('El % financiable va de 1 a 100.');
  if (!['0km', 'usado', 'ambos'].includes(d.aplicaA)) throw error('Indicá si aplica a 0km, usados o ambos.');
  return d;
}

router.post('/financiacion', soloJefe, conErrores(async (req, res) => {
  const l = await LineaFinanciacion.create({ ...validarLinea(req.body || {}), actualizadaPor: req.user.nombre });
  await Auditoria.create({ usuario: req.user.nombre, area: 'Financiación', accion: 'Línea de financiación creada', detalle: `${l.nombre} · TNA ${l.tna}% · hasta ${l.cuotasMax} cuotas` });
  res.status(201).json({ linea: vistaLinea(l) });
}));

router.put('/financiacion/:id', soloJefe, conErrores(async (req, res) => {
  const l = await LineaFinanciacion.findByPk(req.params.id);
  if (!l) throw error('Línea inexistente.', 404);
  const antes = `TNA ${Number(l.tna)}% · ${l.cuotasMax} cuotas · ${l.activa ? 'activa' : 'inactiva'}`;
  await l.update({ ...validarLinea({ ...l.toJSON(), ...req.body }), actualizadaPor: req.user.nombre });
  await Auditoria.create({ usuario: req.user.nombre, area: 'Financiación', accion: 'Línea de financiación actualizada', detalle: `${l.nombre}: ${antes} → TNA ${Number(l.tna)}% · ${l.cuotasMax} cuotas · ${l.activa ? 'activa' : 'inactiva'}` });
  res.json({ linea: vistaLinea(l) });
}));

router.post('/financiacion/simular', conErrores(async (req, res) => {
  const b = req.body || {};
  res.json(await simular({ precio: b.precio, anticipo: b.anticipo, cuotas: b.cuotas, tipoUnidad: b.tipoUnidad === 'usado' ? 'usado' : '0km' }));
}));

module.exports = router;
