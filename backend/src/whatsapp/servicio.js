const { Op } = require('sequelize');
const config = require('../config');
const { MensajeWA, Alerta, Auditoria, Cliente, Pago, Evento, Usuario } = require('../db');
const { normalizarCelularAR } = require('./telefono');
const {
  confirmacionPago, encuestaPostventa, RESPUESTA_POSITIVA, cuerpoPlantilla, pesos,
} = require('./plantillas');
const { enviarPlantilla } = require('./cliente');
const asistente = require('../asistente/agente');
const { analizarEncuesta, leerEntrante } = require('../ia/antifraude');

const minutos = (n) => n * 60 * 1000;

/**
 * Deja en cola el WhatsApp de confirmación de un pago.
 * Se llama DENTRO de la misma transacción que crea el pago: si el pago se guarda, el aviso existe.
 */
async function encolarConfirmacionPago({ pago, cliente, transaction }) {
  const telefono = normalizarCelularAR(cliente.telefono);
  const plantilla = confirmacionPago({ cliente, pago });

  if (!telefono) {
    await Alerta.create({
      tipo: 'WhatsApp de pago sin enviar',
      detalle: `El teléfono "${cliente.telefono}" de ${cliente.nombre} no es un celular válido. Recibo ${pago.recibo} por ${pesos(pago.monto)}. Llamar al cliente para confirmar el pago.`,
    }, { transaction });
    return MensajeWA.create({
      plantilla: plantilla.nombre, telefono: String(cliente.telefono), parametros: plantilla.parametros,
      estado: 'fallido', error: 'Teléfono inválido', clienteId: cliente.id, pagoId: pago.id,
    }, { transaction });
  }

  return MensajeWA.create({
    plantilla: plantilla.nombre, telefono, parametros: plantilla.parametros,
    estado: 'pendiente', clienteId: cliente.id, pagoId: pago.id,
  }, { transaction });
}

/**
 * Deja en cola cualquier plantilla para un cliente (dentro de la transacción del llamador).
 * Con "enviarDesde" el mensaje espera hasta esa fecha (la encuesta postventa sale días después).
 */
async function encolarPlantilla({ plantilla, cliente, pagoId = null, enviarDesde = null, transaction }) {
  const telefono = normalizarCelularAR(cliente.telefono);
  if (!telefono) {
    await Alerta.create({ tipo: 'WhatsApp sin enviar', detalle: `El teléfono "${cliente.telefono}" de ${cliente.nombre} no es un celular válido (plantilla ${plantilla.nombre}).` }, { transaction });
    return MensajeWA.create({ plantilla: plantilla.nombre, telefono: String(cliente.telefono), parametros: plantilla.parametros, estado: 'fallido', error: 'Teléfono inválido', clienteId: cliente.id, pagoId }, { transaction });
  }
  return MensajeWA.create({
    plantilla: plantilla.nombre, telefono, parametros: plantilla.parametros, estado: 'pendiente', clienteId: cliente.id, pagoId, proximoIntento: enviarDesde,
  }, { transaction });
}

/** Encuesta postventa: se programa al entregar y sale a los N días. Una por cliente. */
async function encolarEncuesta({ cliente, unidad, vendedor, transaction }) {
  if (!config.whatsapp.encuestaDias) return null;
  const ya = await MensajeWA.findOne({ where: { clienteId: cliente.id, plantilla: 'encuesta_postventa' }, transaction });
  if (ya) return ya;
  const enviarDesde = new Date(Date.now() + config.whatsapp.encuestaDias * 24 * 3600 * 1000);
  return encolarPlantilla({ plantilla: encuestaPostventa({ cliente, unidad, vendedor }), cliente, enviarDesde, transaction });
}

const ACCIONES = {
  confirmacion_pago: 'Confirmación de pago enviada',
  estado_cuenta: 'Estado de cuenta enviado',
  encuesta_postventa: 'Encuesta postventa enviada',
  encuesta_venta: 'Encuesta de venta enviada por WhatsApp',
};

/** Texto de la alerta cuando un WhatsApp no sale o Meta no lo entrega. */
function alertaNoEnviado(msg, motivo, entrega = false) {
  if (msg.Pago) {
    return {
      tipo: entrega ? 'WhatsApp de pago no entregado' : 'WhatsApp de pago sin enviar',
      detalle: `${entrega ? 'Meta no pudo entregar' : 'No se pudo enviar'} el aviso a ${msg.Cliente?.nombre} (${msg.telefono}) del recibo ${msg.Pago.recibo}: ${motivo}. Llamar al cliente para confirmar el pago.`,
    };
  }
  return {
    tipo: 'WhatsApp sin enviar',
    detalle: `${entrega ? 'Meta no pudo entregar' : 'No se pudo enviar'} "${msg.plantilla}" a ${msg.Cliente?.nombre} (${msg.telefono}): ${motivo}.`,
  };
}

/** Intenta enviar un mensaje pendiente. Nunca lanza: los errores quedan en el mensaje y en Alertas. */
async function procesarMensaje(id, opciones = {}) {
  // Se "toma" el mensaje de forma atómica para que dos procesos no lo manden dos veces.
  const [tomados] = await MensajeWA.update(
    { estado: 'enviando' },
    { where: { id, estado: 'pendiente' } },
  );
  if (!tomados) return MensajeWA.findByPk(id);

  const msg = await MensajeWA.findByPk(id, { include: [Cliente, Pago] });
  const intentos = msg.intentos + 1;

  try {
    const waId = await enviarPlantilla(msg.telefono, cuerpoPlantilla({ nombre: msg.plantilla, parametros: msg.parametros }), opciones);
    await msg.update({ estado: 'enviado', waId, intentos, enviadoEn: new Date(), error: null, proximoIntento: null });
    await Auditoria.create({
      usuario: 'Sistema', area: 'WhatsApp',
      accion: ACCIONES[msg.plantilla] || `WhatsApp enviado (${msg.plantilla})`,
      detalle: `${msg.Cliente?.nombre}${msg.Pago ? ` · recibo ${msg.Pago.recibo}` : ''} · ${msg.telefono}`,
    });
  } catch (err) {
    const agotado = !err.reintentable || intentos >= config.whatsapp.maxIntentos;
    await msg.update({
      estado: agotado ? 'fallido' : 'pendiente',
      intentos,
      error: err.message,
      proximoIntento: agotado ? null : new Date(Date.now() + minutos(2 ** intentos)), // 2, 4, 8, 16 min
    });
    if (agotado) await Alerta.create(alertaNoEnviado(msg, err.message));
  }
  return msg.reload();
}

/** Recorre la cola: lo que quedó pendiente (reintentos o caídas) y lo que quedó trabado "enviando". */
async function procesarPendientes(opciones = {}) {
  await MensajeWA.update(
    { estado: 'pendiente' },
    { where: { estado: 'enviando', updatedAt: { [Op.lt]: new Date(Date.now() - minutos(10)) } } },
  );
  const pendientes = await MensajeWA.findAll({
    where: {
      direccion: 'saliente', estado: 'pendiente',
      [Op.or]: [{ proximoIntento: null }, { proximoIntento: { [Op.lte]: new Date() } }],
    },
    order: [['createdAt', 'ASC']], limit: 50,
  });
  for (const m of pendientes) await procesarMensaje(m.id, opciones);
  return pendientes.length;
}

function iniciarProcesador(intervaloMs = 60 * 1000) {
  const t = setInterval(() => {
    procesarPendientes().catch((e) => console.error('[whatsapp] cola:', e));
    // Las encuestas de venta salen también por mail (si el cliente tiene mail).
    // eslint-disable-next-line global-require
    require('../encuestas/servicio').enviarMailsPendientes().catch((e) => console.error('[encuesta] mail:', e));
  }, intervaloMs);
  t.unref();
  return t;
}

const ORDEN = { pendiente: 0, enviando: 1, enviado: 2, entregado: 3, leido: 4 };

/** Aplica un estado que manda Meta por webhook (sent, delivered, read, failed). */
async function aplicarEstado({ id, status, timestamp, errors }) {
  const msg = await MensajeWA.findOne({ where: { waId: id }, include: [Cliente, Pago] });
  if (!msg) return null;
  const cuando = timestamp ? new Date(Number(timestamp) * 1000) : new Date();

  if (status === 'failed') {
    const motivo = (errors || []).map((e) => `${e.title || e.message} (código ${e.code})`).join('; ') || 'sin detalle';
    await msg.update({ estado: 'fallido', error: motivo });
    await Alerta.create(alertaNoEnviado(msg, motivo, true));
    if (msg.clienteId) await Evento.create({ clienteId: msg.clienteId, tipo: 'SISTEMA', autor: 'Sistema', detalle: `No se pudo entregar un WhatsApp al cliente (${motivo}).` });
    return msg;
  }

  const nuevo = { sent: 'enviado', delivered: 'entregado', read: 'leido' }[status];
  if (!nuevo) return msg;
  // Los webhooks pueden llegar desordenados: nunca se retrocede (un "leído" no vuelve a "entregado").
  const cambios = {};
  if ((ORDEN[nuevo] ?? 0) > (ORDEN[msg.estado] ?? -1)) cambios.estado = nuevo;
  if (nuevo === 'entregado' && !msg.entregadoEn) cambios.entregadoEn = cuando;
  if (nuevo === 'leido') { cambios.leidoEn = cuando; if (!msg.entregadoEn) cambios.entregadoEn = cuando; }
  if (Object.keys(cambios).length) await msg.update(cambios);
  return msg;
}

/** Texto de un mensaje entrante: texto libre o el botón que tocó (respuesta rápida de una plantilla). */
function textoEntrante({ type, text, button, interactive, image }) {
  if (type === 'text') return text?.body || '';
  if (type === 'image') return image?.caption ? `[foto] ${image.caption}` : '[foto]';
  if (type === 'button') return button?.text || button?.payload || '';
  if (type === 'interactive') return interactive?.button_reply?.title || interactive?.list_reply?.title || '';
  return `[${type}]`;
}

/**
 * Si el cliente recibió la encuesta y todavía no respondió, su primer mensaje es la respuesta.
 * Lo que no sea "Muy bien" (un "Regular", un "Mal" o un comentario) le llega al Dueño como alerta.
 */
async function registrarRespuestaEncuesta(cliente, texto) {
  if (!cliente || cliente.encuestaRespuesta) return false;
  const encuesta = await MensajeWA.findOne({
    where: { clienteId: cliente.id, plantilla: 'encuesta_postventa', estado: { [Op.in]: ['enviado', 'entregado', 'leido'] } },
  });
  if (!encuesta) return false;
  const respuesta = String(texto).trim().slice(0, 1000) || '[sin texto]';
  await cliente.update({ encuestaRespuesta: respuesta, encuestaRespondidaEn: new Date() });
  await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: 'Cliente (WhatsApp)', detalle: `Respondió la encuesta postventa: "${respuesta}".` });
  if (respuesta.toLowerCase() === RESPUESTA_POSITIVA.toLowerCase()) return true;

  // Con IA se separa un reclamo grave (pago fuera de Caja) de una queja común, y un comentario conforme no alerta.
  const analisis = await analizarEncuesta(respuesta);
  if (analisis?.conforme && !analisis.pagoFueraDeCaja) {
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: 'IA', detalle: `Encuesta: conforme (${analisis.resumen}).` });
    return true;
  }
  const vendedor = cliente.vendedorId ? await Usuario.findByPk(cliente.vendedorId) : null;
  const quien = `${cliente.nombre} (vendedor ${vendedor?.nombre || '—'})`;
  if (analisis?.pagoFueraDeCaja) {
    await Alerta.create({ tipo: 'Posible pago fuera de Caja', detalle: `${quien} respondió la encuesta: "${respuesta}". Gravedad ${analisis.gravedad}: ${analisis.resumen}. Llamarlo hoy.` });
  } else {
    await Alerta.create({
      tipo: 'Encuesta postventa con reclamo',
      detalle: analisis
        ? `${quien} respondió: "${respuesta}". ${analisis.categoria}, gravedad ${analisis.gravedad}: ${analisis.resumen}.`
        : `${quien} respondió: "${respuesta}". Llamarlo y preguntar si pagó algo fuera de Caja.`,
    });
  }
  return true;
}

/**
 * Guarda un mensaje que escribió el cliente (queda en su ficha). Si no existe, y el asistente está activo,
 * se crea el lead; si lo atiende el asistente, se programa la respuesta.
 */
async function registrarEntrante(m, opciones = {}) {
  const { from, id, timestamp } = m;
  const existe = await MensajeWA.findOne({ where: { waId: id } });
  if (existe) return existe; // Meta puede reenviar el mismo webhook
  const cliente = await asistente.clienteParaEntrante({ telefono: from, nombrePerfil: m.nombrePerfil });
  const texto = textoEntrante(m);
  const msg = await MensajeWA.create({
    direccion: 'entrante', telefono: from, waId: id, estado: 'recibido', texto,
    mediaId: m.type === 'image' ? m.image?.id || null : null,
    clienteId: cliente?.id || null,
    createdAt: timestamp ? new Date(Number(timestamp) * 1000) : new Date(),
  });
  // En el historial queda cuando el cliente vuelve a escribir (no cada mensaje: la charla completa está en la conversación).
  if (cliente) {
    const reciente = await MensajeWA.count({ where: { clienteId: cliente.id, direccion: 'entrante', id: { [Op.ne]: msg.id }, createdAt: { [Op.gt]: new Date(msg.createdAt.getTime() - 12 * 3600 * 1000) } } });
    if (!reciente) await Evento.create({ clienteId: cliente.id, tipo: 'WHATSAPP', autor: cliente.nombre, detalle: `El cliente escribió por WhatsApp: «${String(texto || '').slice(0, 300)}»` });
  }
  const eraEncuesta = await registrarRespuestaEncuesta(cliente, texto);
  if (cliente?.asistente === 'ia') asistente.programar(cliente.id, opciones);
  else if (cliente && !eraEncuesta) await leerEntrante(cliente, texto, opciones); // lo atiende una persona: se lo ordena la IA
  return msg;
}

module.exports = {
  encolarConfirmacionPago, encolarPlantilla, encolarEncuesta, procesarMensaje, procesarPendientes, iniciarProcesador, aplicarEstado, registrarEntrante,
};
