const crypto = require('crypto');
const config = require('./config');
const empresa = require('./empresa');

/**
 * Envío de mails.
 * - MAIL_PROVEEDOR=resend: API HTTP de Resend (el dominio del remitente tiene que estar verificado en Resend).
 * - Sin proveedor (desarrollo y tests): el mail se muestra en la consola y queda en memoria.
 *
 * Nunca lanza: devuelve { enviado, error }. Un mail caído no puede dejar a medias el alta de un usuario;
 * la pantalla avisa y se puede reenviar la invitación.
 */
const enviados = [];
const esperar = (ms) => new Promise((r) => { setTimeout(r, ms); });
const escapar = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** HTML simple: párrafos y un botón. Los clientes de mail no aceptan CSS externo. */
function html({ parrafos, boton }) {
  const ps = parrafos.map((p) => `<p style="margin:0 0 14px;font:15px/1.5 Arial,sans-serif;color:#1c2230">${escapar(p)}</p>`).join('');
  const b = boton ? `<p style="margin:22px 0"><a href="${escapar(boton.url)}" style="background:#1f4fd8;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font:bold 15px Arial,sans-serif">${escapar(boton.texto)}</a></p><p style="font:12px Arial,sans-serif;color:#6b7385">Si el botón no funciona, copiá este link: ${escapar(boton.url)}</p>` : '';
  return `<div style="max-width:520px;margin:0 auto;padding:24px">${ps}${b}<p style="font:12px Arial,sans-serif;color:#6b7385;margin-top:28px">${escapar(empresa.nombre())} · mensaje automático</p></div>`;
}

async function enviarConResend({ para, asunto, texto, contenidoHtml }, { fetchImpl = global.fetch, intentos = 3, pausaMs = 500 } = {}) {
  const clave = crypto.randomUUID(); // la misma en los reintentos: Resend no manda el mail dos veces
  let ultimo;
  for (let i = 1; i <= intentos; i += 1) {
    try {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.mail.resendApiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': clave },
        body: JSON.stringify({
          from: config.mail.remitente, to: [para], subject: asunto, text: texto, html: contenidoHtml,
          ...(config.mail.responderA ? { reply_to: config.mail.responderA } : {}),
        }),
      });
      const datos = await res.json().catch(() => ({}));
      if (res.ok) return { enviado: true, id: datos.id };
      ultimo = `Resend ${res.status}: ${datos.message || datos.name || 'error'}`;
      if (res.status !== 429 && res.status < 500) break; // error nuestro (dominio, clave): no sirve reintentar
    } catch (e) {
      ultimo = `Sin conexión con Resend: ${e.message}`;
    }
    if (i < intentos) await esperar(pausaMs * 2 ** (i - 1));
  }
  return { enviado: false, error: ultimo };
}

async function enviarMail({ para, asunto, texto, parrafos, boton }, opciones = {}) {
  const mail = { para, asunto, texto, fecha: new Date() };
  enviados.push(mail);
  if (config.mail.proveedor === 'resend') {
    const r = await enviarConResend({ para, asunto, texto, contenidoHtml: html({ parrafos, boton }) }, opciones);
    if (!r.enviado) console.error(`[mail] no se pudo enviar "${asunto}" a ${para}: ${r.error}`);
    return { ...mail, ...r };
  }
  if (process.env.NODE_ENV !== 'test') console.log(`\n[mail] Para: ${para}\n[mail] Asunto: ${asunto}\n${texto}\n`);
  return { ...mail, enviado: true, simulado: true };
}

function linkClave(token) {
  return `${config.appUrl.replace(/\/$/, '')}/definir-clave?token=${encodeURIComponent(token)}`;
}

/** Arma texto plano y HTML a partir de los mismos párrafos. */
function armar({ para, asunto, parrafos, boton }, opciones) {
  const texto = [...parrafos, boton ? `${boton.texto}: ${boton.url}` : ''].filter(Boolean).join('\n\n');
  return enviarMail({ para, asunto, texto, parrafos, boton }, opciones);
}

const enviarInvitacion = (usuario, token, opciones) => armar({
  para: usuario.email,
  asunto: `Tu usuario en el CRM de ${empresa.nombre()}`,
  parrafos: [
    `Hola ${usuario.nombre.split(' ')[0]}, te crearon un usuario en el CRM.`,
    `Elegí tu contraseña con el botón. El link vence en ${config.auth.invitacionHoras} horas y sirve una sola vez.`,
  ],
  boton: { texto: 'Elegir mi contraseña', url: linkClave(token) },
}, opciones);

const enviarRecuperacion = (usuario, token, opciones) => armar({
  para: usuario.email,
  asunto: 'Cambiar tu contraseña del CRM',
  parrafos: [
    `Hola ${usuario.nombre.split(' ')[0]}, pediste cambiar tu contraseña.`,
    `Elegí una nueva con el botón (vence en ${config.auth.invitacionHoras} horas).`,
    'Si no fuiste vos, ignorá este mail: tu contraseña actual sigue igual.',
  ],
  boton: { texto: 'Cambiar mi contraseña', url: linkClave(token) },
}, opciones);

module.exports = { enviarMail, enviarInvitacion, enviarRecuperacion, enviados, html };
