const { Op } = require('sequelize');
const config = require('../config');
const {
  Cliente, MensajeWA, Evento, Alerta, Auditoria, Configuracion, Usuario,
} = require('../db');
const { llamarClaude, textoDe } = require('./claude');
const { instrucciones } = require('./prompt');
const { DEFINICIONES, EJECUTAR, ABIERTOS, derivar } = require('./herramientas');
const wa = require('../whatsapp/cliente');

const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;
const MAX_VUELTAS = 6; // herramientas encadenadas por respuesta

/** Ajustes que Gerencia puede cambiar desde el sistema (prendido/apagado y modelo). */
async function ajustes() {
  const filas = await Configuracion.findAll({ where: { clave: ['ia_activa', 'ia_modelo'] } });
  const v = Object.fromEntries(filas.map((f) => [f.clave, f.valor]));
  return {
    configurada: !!config.ia.apiKey,
    activa: !!config.ia.apiKey && v.ia_activa !== 'false',
    modelo: v.ia_modelo || config.ia.modelo,
  };
}

/** ¿Está abierta la ventana de 24 h de WhatsApp (se puede escribir texto libre)? */
const ventanaAbierta = (cliente) => !!cliente.ultimoMensajeEn && Date.now() - new Date(cliente.ultimoMensajeEn).getTime() < DIA - 5 * 60 * 1000;

/**
 * Un mensaje entrante de un número: busca el cliente o crea el lead. Devuelve el cliente (o null si no corresponde).
 * Solo crea leads si el asistente está activo; si no, el mensaje queda registrado sin cliente, como antes.
 */
async function clienteParaEntrante({ telefono, nombrePerfil }) {
  const cliente = await Cliente.findOne({ where: { telefonoNormalizado: telefono }, order: [['updatedAt', 'DESC']] });
  const { activa } = await ajustes();
  if (cliente) {
    const cambios = { ultimoMensajeEn: new Date(), seguimientosIA: 0 };
    const cerradoPorAsistente = cliente.asistente === 'ia' && ['No compró', 'Dormido'].includes(cliente.estado);
    if (cerradoPorAsistente || (cliente.noContactar && cliente.asistente !== 'vendedor')) {
      // Volvió a escribir: se reactiva (si había pedido no recibir mensajes, al escribir él la conversación vuelve a abrirse).
      Object.assign(cambios, { estado: 'En seguimiento', noContactar: false, asistente: activa ? 'ia' : cliente.asistente });
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: 'Asistente', detalle: `Volvió a escribir por WhatsApp (estaba "${cliente.estado}"). Se reactiva.` });
    }
    await cliente.update(cambios);
    return cliente;
  }
  if (!activa) return null;
  const nuevo = await Cliente.create({
    nombre: String(nombrePerfil || '').trim().slice(0, 80) || 'Cliente de WhatsApp',
    telefono: `+${telefono}`, telefonoNormalizado: telefono, origen: 'WhatsApp', estado: 'Lead nuevo',
    tieneUsado: false, asistente: 'ia', cargadoPor: 'Asistente', ultimoMensajeEn: new Date(), seguimientosIA: 0,
  });
  await Evento.create({ clienteId: nuevo.id, tipo: 'SISTEMA', autor: 'Asistente', detalle: 'Escribió por WhatsApp. Lo atiende el asistente.' });
  await Auditoria.create({ usuario: 'Asistente', area: 'Cliente', accion: 'Alta de cliente', detalle: `${nuevo.nombre} · WhatsApp · asistente` });
  return nuevo;
}

/** Guarda y manda un mensaje libre (texto o imagen) dentro de la ventana de 24 h. */
async function enviarLibre(cliente, { texto, imagen, caption }, autor = 'Asistente', opciones = {}) {
  const msg = await MensajeWA.create({
    direccion: 'saliente', telefono: cliente.telefonoNormalizado, clienteId: cliente.id, autor,
    texto: imagen ? `[foto] ${caption || ''}`.trim() : texto, estado: 'enviando',
  });
  try {
    const waId = imagen
      ? await wa.enviarImagen(cliente.telefonoNormalizado, imagen, caption, opciones)
      : await wa.enviarTexto(cliente.telefonoNormalizado, texto, opciones);
    await msg.update({ estado: 'enviado', waId, enviadoEn: new Date(), intentos: 1 });
  } catch (e) {
    await msg.update({ estado: 'fallido', error: e.message, intentos: 1 });
    throw e;
  }
  return msg;
}

/** Arma la conversación para Claude: mensajes alternados usuario/asistente, con las últimas fotos del cliente. */
async function historial(cliente, opciones) {
  const mensajes = (await MensajeWA.findAll({ where: { clienteId: cliente.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 40 })).reverse();
  const conFoto = mensajes.filter((m) => m.direccion === 'entrante' && m.mediaId && Date.now() - new Date(m.createdAt) < DIA).slice(-3).map((m) => m.id);
  const turnos = [];
  for (const m of mensajes) {
    const rol = m.direccion === 'entrante' ? 'user' : 'assistant';
    const bloques = [];
    if (rol === 'user' && conFoto.includes(m.id)) {
      try {
        const { buffer, tipo } = await wa.descargarMedia(m.mediaId, opciones);
        bloques.push({ type: 'image', source: { type: 'base64', media_type: /^image\/(jpeg|png|gif|webp)$/.test(tipo) ? tipo : 'image/jpeg', data: buffer.toString('base64') } });
      } catch {
        bloques.push({ type: 'text', text: '[mandó una foto que no se pudo abrir]' });
      }
    }
    let texto = m.texto || '';
    if (rol === 'assistant' && m.plantilla) texto = `[Mensaje automático enviado: ${m.plantilla}]`;
    if (rol === 'assistant' && m.autor && m.autor !== 'Asistente') texto = `[Escribió ${m.autor}, del equipo]: ${texto}`;
    if (texto) bloques.push({ type: 'text', text: texto });
    if (!bloques.length) continue;
    const ultimo = turnos[turnos.length - 1];
    if (ultimo && ultimo.role === rol) ultimo.content.push(...bloques);
    else turnos.push({ role: rol, content: bloques });
  }
  while (turnos.length && turnos[0].role !== 'user') turnos.shift();
  return turnos;
}

/**
 * Responde al cliente. Si el modelo pide herramientas, las ejecuta y vuelve a preguntar (hasta MAX_VUELTAS).
 * Nunca lanza: si algo falla, deriva a una persona y deja una alerta.
 */
async function responder(clienteId, opciones = {}) {
  const cliente = await Cliente.findByPk(clienteId);
  const aj = await ajustes();
  if (!cliente || cliente.asistente !== 'ia' || !aj.activa || !ventanaAbierta(cliente)) return { respondido: false, motivo: 'no corresponde' };

  const ultimaHora = await MensajeWA.count({ where: { clienteId, direccion: 'saliente', autor: 'Asistente', createdAt: { [Op.gte]: new Date(Date.now() - HORA) } } });
  if (ultimaHora >= config.ia.maxRespuestasHora) {
    await derivar(cliente, { resumen: 'El cliente superó el límite de respuestas automáticas por hora.', motivo: 'límite de respuestas' });
    await Alerta.create({ tipo: 'Asistente: límite de respuestas', detalle: `${cliente.nombre} (${cliente.telefono}) superó ${config.ia.maxRespuestasHora} respuestas en una hora. Se derivó a un vendedor.` });
    return { respondido: false, motivo: 'límite' };
  }

  const messages = await historial(cliente, opciones);
  if (!messages.length || messages[messages.length - 1].role !== 'user') return { respondido: false, motivo: 'sin mensajes nuevos' };

  const vendedor = cliente.vendedorId ? await Usuario.findByPk(cliente.vendedorId) : null;
  const ctx = { cliente, enviarImagen: (url, caption) => enviarLibre(cliente, { imagen: url, caption }, 'Asistente', opciones) };
  try {
    let respuesta;
    for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta += 1) {
      await cliente.reload();
      respuesta = await llamarClaude({ system: instrucciones({ cliente, conVendedor: vendedor?.nombre }), messages, tools: DEFINICIONES, modelo: aj.modelo }, opciones);
      const usos = (respuesta.content || []).filter((b) => b.type === 'tool_use');
      if (respuesta.stop_reason !== 'tool_use' || !usos.length) break;
      messages.push({ role: 'assistant', content: respuesta.content });
      const resultados = [];
      for (const u of usos) {
        let salida;
        try {
          salida = EJECUTAR[u.name] ? await EJECUTAR[u.name](u.input || {}, ctx) : { error: 'Herramienta desconocida.' };
        } catch (e) {
          salida = { error: e.message };
        }
        resultados.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(salida) });
      }
      messages.push({ role: 'user', content: resultados });
    }
    const texto = textoDe(respuesta);
    if (texto) await enviarLibre(cliente, { texto }, 'Asistente', opciones);
    await cliente.reload();
    if (cliente.asistente === 'ia' && ABIERTOS.includes(cliente.estado)) {
      const primero = config.ia.seguimientos[0] || 2;
      await cliente.update({ proximoSeguimientoIA: new Date(new Date(cliente.ultimoMensajeEn).getTime() + primero * DIA) });
    }
    return { respondido: !!texto, texto, uso: respuesta.usage };
  } catch (e) {
    await Alerta.create({ tipo: 'Asistente sin respuesta', detalle: `No se pudo responder a ${cliente.nombre} (${cliente.telefono}): ${e.message}. Se derivó a un vendedor.` });
    await cliente.reload();
    if (cliente.asistente === 'ia') {
      await derivar(cliente, { resumen: 'El asistente no pudo responder. Revisar la conversación y contestarle.', motivo: 'error del asistente' });
      await enviarLibre(cliente, { texto: 'Gracias por escribirnos. En breve te contacta un asesor del equipo.' }, 'Asistente', opciones).catch(() => {});
    }
    return { respondido: false, motivo: e.message };
  }
}

// ---------- Espera breve: si el cliente manda varios mensajes seguidos, se contesta una sola vez ----------
const timers = new Map();
let pendientes = Promise.resolve();

function programar(clienteId, opciones = {}) {
  clearTimeout(timers.get(clienteId));
  timers.set(clienteId, setTimeout(() => {
    timers.delete(clienteId);
    pendientes = pendientes.then(() => responder(clienteId, opciones)).catch((e) => console.error('[asistente]', e));
  }, config.ia.esperaMs));
}

/** Para tests y para apagar prolijo: espera a que no quede nada programado ni en curso. */
async function esperar() {
  while (timers.size) await new Promise((r) => { setTimeout(r, Math.max(config.ia.esperaMs, 5)); });
  await pendientes;
}

/** Recupera respuestas perdidas (por ejemplo, si el servidor se reinició durante la espera). */
async function responderPendientes(opciones = {}) {
  if (!(await ajustes()).activa) return 0;
  const candidatos = await Cliente.findAll({ where: { asistente: 'ia', ultimoMensajeEn: { [Op.gte]: new Date(Date.now() - DIA), [Op.lte]: new Date(Date.now() - 60 * 1000) } } });
  let n = 0;
  for (const c of candidatos) {
    const ultimo = await MensajeWA.findOne({ where: { clienteId: c.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']] });
    if (ultimo?.direccion === 'entrante' && !timers.has(c.id)) { await responder(c.id, opciones); n += 1; }
  }
  return n;
}

module.exports = {
  ajustes, ventanaAbierta, clienteParaEntrante, enviarLibre, historial, responder, programar, esperar, responderPendientes,
};
