const { Op } = require('sequelize');
const config = require('../config');
const { MensajeWA, Alerta, Auditoria, Cliente, Pago } = require('../db');
const { normalizarCelularAR } = require('./telefono');
const { confirmacionPago, cuerpoPlantilla, pesos } = require('./plantillas');
const { enviarPlantilla } = require('./cliente');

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

/** Deja en cola cualquier plantilla para un cliente (dentro de la transacción del llamador). */
async function encolarPlantilla({ plantilla, cliente, pagoId = null, transaction }) {
  const telefono = normalizarCelularAR(cliente.telefono);
  if (!telefono) {
    await Alerta.create({ tipo: 'WhatsApp sin enviar', detalle: `El teléfono "${cliente.telefono}" de ${cliente.nombre} no es un celular válido (plantilla ${plantilla.nombre}).` }, { transaction });
    return MensajeWA.create({ plantilla: plantilla.nombre, telefono: String(cliente.telefono), parametros: plantilla.parametros, estado: 'fallido', error: 'Teléfono inválido', clienteId: cliente.id, pagoId }, { transaction });
  }
  return MensajeWA.create({ plantilla: plantilla.nombre, telefono, parametros: plantilla.parametros, estado: 'pendiente', clienteId: cliente.id, pagoId }, { transaction });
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
      accion: msg.plantilla === 'confirmacion_pago' ? 'Confirmación de pago enviada' : msg.plantilla === 'estado_cuenta' ? 'Estado de cuenta enviado' : `WhatsApp enviado (${msg.plantilla})`,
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
    if (agotado) {
      await Alerta.create({
        tipo: 'WhatsApp de pago sin enviar',
        detalle: `No se pudo avisar a ${msg.Cliente?.nombre} (${msg.telefono}) del recibo ${msg.Pago?.recibo}. ${err.message}. Llamar al cliente para confirmar el pago.`,
      });
    }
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
  const t = setInterval(() => procesarPendientes().catch((e) => console.error('[whatsapp] cola:', e)), intervaloMs);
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
    await Alerta.create({
      tipo: 'WhatsApp de pago no entregado',
      detalle: `Meta no pudo entregar el aviso a ${msg.Cliente?.nombre} (${msg.telefono}) del recibo ${msg.Pago?.recibo}: ${motivo}. Llamar al cliente para confirmar el pago.`,
    });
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

/** Guarda un mensaje que escribió el cliente (queda en su ficha). */
async function registrarEntrante({ from, id, text, type, timestamp }) {
  const existe = await MensajeWA.findOne({ where: { waId: id } });
  if (existe) return existe; // Meta puede reenviar el mismo webhook
  const cliente = await Cliente.findOne({ where: { telefonoNormalizado: from }, order: [['updatedAt', 'DESC']] });
  return MensajeWA.create({
    direccion: 'entrante', telefono: from, waId: id, estado: 'recibido',
    texto: type === 'text' ? text?.body : `[${type}]`,
    clienteId: cliente?.id || null,
    createdAt: timestamp ? new Date(Number(timestamp) * 1000) : new Date(),
  });
}

module.exports = {
  encolarConfirmacionPago, encolarPlantilla, procesarMensaje, procesarPendientes, iniciarProcesador, aplicarEstado, registrarEntrante,
};
