const crypto = require('crypto');
const { Op } = require('sequelize');
const config = require('../config');
const empresa = require('../empresa');
const { sequelize, Cliente, EncuestaVenta, Evento, Alerta, Usuario } = require('../db');
const { enviarMail } = require('../mail');

/**
 * Encuesta de venta: a los días de la entrega le llega al cliente un link propio por WhatsApp y por mail
 * (si tiene mail). Se responde una sola vez, vence a los 30 días y las respuestas quedan en su ficha.
 * Si algo no salió bien, Gerencia recibe una alerta; si dice que pagó algo que no figura en los recibos,
 * la alerta es la de posible pago fuera de Caja.
 */
const DIAS_VIGENCIA = 30;
const DIA = 24 * 3600 * 1000;
const link = (token) => `${config.appUrl.replace(/\/$/, '')}/e/${token}`;
const primerNombre = (n) => String(n || '').trim().split(/\s+/)[0] || '';

/** Se llama al entregar la unidad (dentro de la misma transacción). Una por cliente. */
async function programar({ cliente, unidad, vendedor, transaction }) {
  if (!config.whatsapp.encuestaDias) return null;
  const ya = await EncuestaVenta.findOne({ where: { clienteId: cliente.id }, transaction });
  if (ya) return ya;
  const enviarDesde = new Date(Date.now() + config.whatsapp.encuestaDias * DIA);
  const e = await EncuestaVenta.create({
    clienteId: cliente.id, token: crypto.randomBytes(24).toString('base64url'), unidad, vendedor,
    enviarDesde, venceEn: new Date(enviarDesde.getTime() + DIAS_VIGENCIA * DIA),
  }, { transaction });
  // eslint-disable-next-line global-require
  const { encolarPlantilla } = require('../whatsapp/servicio');
  // eslint-disable-next-line global-require
  const { encuestaVenta } = require('../whatsapp/plantillas');
  await encolarPlantilla({ plantilla: encuestaVenta({ cliente, unidad, link: link(e.token) }), cliente, enviarDesde, transaction });
  return e;
}

/** Manda por mail las encuestas que ya tienen que salir (a los clientes con mail). Lo corre la cola cada minuto. */
async function enviarMailsPendientes() {
  const lista = await EncuestaVenta.findAll({
    where: { mailEnviadoEn: null, respondidaEn: null, enviarDesde: { [Op.lte]: new Date() }, venceEn: { [Op.gt]: new Date() } },
    include: [{ model: Cliente, where: { email: { [Op.ne]: null } }, required: true }], limit: 50,
  });
  for (const e of lista) {
    const c = e.Cliente;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email || '')) { await e.update({ mailEnviadoEn: new Date() }); continue; } // mail inválido: no se reintenta
    const r = await enviarMail({
      para: c.email,
      asunto: `¿Cómo fue tu compra en ${empresa.nombre()}?`,
      texto: `Hola ${primerNombre(c.nombre)}, ¿cómo va todo con tu ${e.unidad}? Nos ayudás con esta encuesta de 1 minuto: ${link(e.token)}`,
      parrafos: [`Hola ${primerNombre(c.nombre)}, ¿cómo va todo con tu ${e.unidad}?`, `En ${empresa.nombre()} queremos saber cómo fue tu compra. Nos ayudás con esta encuesta de 1 minuto.`],
      boton: { texto: 'Responder la encuesta', url: link(e.token) },
    });
    if (r.enviado) {
      await e.update({ mailEnviadoEn: new Date() });
      await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: 'Sistema', detalle: `Encuesta de venta enviada por mail a ${c.email}.` });
    }
  }
  return lista.length;
}

/** Datos para la página del cliente. null si el link no existe. */
async function porToken(token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ''))) return null;
  const e = await EncuestaVenta.findOne({ where: { token }, include: [Cliente] });
  if (!e) return null;
  return { e, cliente: e.Cliente, vencida: e.venceEn < new Date(), respondida: Boolean(e.respondidaEn) };
}

const ROTULO = (e) => [
  `Experiencia ${e.experiencia}/10`, `atención ${e.atencion}/5`,
  `entrega como le prometieron: ${e.entregaOk ? 'sí' : 'NO'}`, `todo lo que pagó figura en los recibos: ${e.pagosOk ? 'sí' : 'NO'}`,
].join(' · ') + (e.comentario ? ` · comentario: "${e.comentario}"` : '');

/** Guarda la respuesta (una sola vez) y avisa a Gerencia si algo no salió bien. */
async function responder(token, d, origen = {}) {
  const r = await porToken(token);
  if (!r) return { estado: 'no-existe' };
  if (r.respondida) return { estado: 'ya-respondida', ...r };
  if (r.vencida) return { estado: 'vencida', ...r };
  const num = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };
  const sino = (v) => (v === 'si' ? true : v === 'no' ? false : null);
  const datos = {
    experiencia: num(d.experiencia, 0, 10), atencion: num(d.atencion, 1, 5), entregaOk: sino(d.entrega), pagosOk: sino(d.pagos),
    comentario: String(d.comentario || '').trim().slice(0, 1000) || null,
  };
  const faltan = ['experiencia', 'atencion', 'entregaOk', 'pagosOk'].filter((k) => datos[k] === null);
  if (faltan.length) return { estado: 'incompleta', faltan, datos, ...r };

  await sequelize.transaction(async (transaction) => {
    // Evita dos respuestas a la vez: solo gana la que encuentra la encuesta sin responder.
    const [n] = await EncuestaVenta.update(
      { ...datos, respondidaEn: new Date(), ip: String(origen.ip || '').slice(0, 64), dispositivo: String(origen.dispositivo || '').slice(0, 300) },
      { where: { id: r.e.id, respondidaEn: null }, transaction },
    );
    if (!n) return;
    const e = { ...datos };
    const c = r.cliente;
    await c.update({ encuestaRespuesta: ROTULO(e), encuestaRespondidaEn: new Date() }, { transaction });
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: 'Cliente (encuesta)', detalle: `Respondió la encuesta de venta: ${ROTULO(e)}.` }, { transaction });
    const vendedor = c.vendedorId ? await Usuario.findByPk(c.vendedorId, { transaction }) : null;
    const quien = `${c.nombre} (vendedor ${vendedor?.nombre || r.e.vendedor || '—'})`;
    if (!e.pagosOk) {
      await Alerta.create({ tipo: 'Posible pago fuera de Caja', detalle: `${quien} respondió en la encuesta que pagó algo que no figura en sus recibos.${e.comentario ? ` Comentario: "${e.comentario}".` : ''} Llamarlo hoy.` }, { transaction });
    }
    const problemas = [
      e.experiencia <= 6 && `experiencia ${e.experiencia}/10`, e.atencion <= 3 && `atención ${e.atencion}/5`,
      !e.entregaOk && 'la entrega no fue como le prometieron', e.comentario && `comentario: "${e.comentario}"`,
    ].filter(Boolean);
    if (problemas.length) {
      await Alerta.create({ tipo: 'Encuesta de venta con reclamo', detalle: `${quien}: ${problemas.join(' · ')}.` }, { transaction });
    }
  });
  return { estado: 'gracias', ...r };
}

/** Lo que se ve en la ficha (solo Gerencia y Administración). */
async function deCliente(clienteId) {
  const e = await EncuestaVenta.findOne({ where: { clienteId } });
  if (!e) return null;
  const { token, ip, dispositivo, ...resto } = e.toJSON();
  return { ...resto, link: link(token), vencida: !e.respondidaEn && e.venceEn < new Date() };
}

module.exports = { programar, enviarMailsPendientes, porToken, responder, deCliente, link, DIAS_VIGENCIA };
