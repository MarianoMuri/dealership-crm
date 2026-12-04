const config = require('./config');

/**
 * Envío de mails. En este sprint deja el mail registrado (consola y memoria);
 * el proveedor real (por ejemplo Resend o SMTP) se conecta acá sin tocar el resto.
 */
const enviados = [];

async function enviarMail({ para, asunto, texto }) {
  const mail = { para, asunto, texto, fecha: new Date() };
  enviados.push(mail);
  if (!config.produccion && process.env.NODE_ENV !== 'test') {
    console.log(`\n[mail] Para: ${para}\n[mail] Asunto: ${asunto}\n${texto}\n`);
  }
  return mail;
}

function linkClave(token) {
  return `${config.appUrl.replace(/\/$/, '')}/definir-clave?token=${encodeURIComponent(token)}`;
}

const enviarInvitacion = (usuario, token) => enviarMail({
  para: usuario.email,
  asunto: 'Tu usuario en el CRM',
  texto: `Hola ${usuario.nombre.split(' ')[0]}, te crearon un usuario en el CRM.\n\nElegí tu contraseña acá (el link vence en ${config.auth.invitacionHoras} horas y sirve una sola vez):\n${linkClave(token)}`,
});

const enviarRecuperacion = (usuario, token) => enviarMail({
  para: usuario.email,
  asunto: 'Cambiar tu contraseña del CRM',
  texto: `Hola ${usuario.nombre.split(' ')[0]}, pediste cambiar tu contraseña.\n\nElegí una nueva acá (vence en ${config.auth.invitacionHoras} horas):\n${linkClave(token)}\n\nSi no fuiste vos, ignorá este mail.`,
});

module.exports = { enviarMail, enviarInvitacion, enviarRecuperacion, enviados };
