const crypto = require('crypto');
const { Op } = require('sequelize');
const config = require('../config');
const { sequelize, Usuario, Sesion, Invitacion, Alerta, Auditoria } = require('../db');
const { firmarAcceso, tokenAlAzar, hashToken } = require('./tokens');
const { problemaClave, hashear, comparar, HASH_FALSO } = require('./claves');

class ErrorAuth extends Error {
  constructor(mensaje, status = 401) { super(mensaje); this.status = status; }
}

const horas = (n) => n * 3600 * 1000;
const usuarioPublico = (u) => ({ id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, activo: u.activo, telefono: u.telefono || null });

/** Crea un link de un solo uso para elegir contraseña. Invalida los anteriores del mismo usuario. */
async function crearInvitacion(usuario, { transaction } = {}) {
  await Invitacion.update({ usada: true }, { where: { usuarioId: usuario.id, usada: false }, transaction });
  const token = tokenAlAzar();
  await Invitacion.create({
    usuarioId: usuario.id, tokenHash: hashToken(token), expira: new Date(Date.now() + horas(config.auth.invitacionHoras)),
  }, { transaction });
  return token;
}

async function emitirSesion(usuario, { familia = crypto.randomUUID(), ip, userAgent, transaction } = {}) {
  const refreshToken = tokenAlAzar();
  await Sesion.create({
    usuarioId: usuario.id, tokenHash: hashToken(refreshToken), familia,
    expira: new Date(Date.now() + config.auth.refreshDias * 24 * horas(1)),
    ip, userAgent: userAgent ? String(userAgent).slice(0, 300) : null,
  }, { transaction });
  return { accessToken: firmarAcceso(usuario), refreshToken, usuario: usuarioPublico(usuario) };
}

async function login({ email, clave, ip, userAgent }) {
  const mail = String(email || '').trim().toLowerCase();
  const u = await Usuario.scope('conClave').findOne({ where: { email: mail } });

  // Siempre se compara contra algo, para no revelar por el tiempo de respuesta si el mail existe.
  const ok = await comparar(clave, u?.claveHash || HASH_FALSO);
  const generico = new ErrorAuth('Mail o contraseña incorrectos.');

  if (!u || !u.activo || !u.claveHash) throw generico;

  if (u.bloqueadoHasta && u.bloqueadoHasta > new Date()) {
    const min = Math.ceil((u.bloqueadoHasta - new Date()) / 60000);
    throw new ErrorAuth(`Usuario bloqueado por intentos fallidos. Probá de nuevo en ${min} minuto(s).`, 423);
  }

  if (!ok) {
    const intentos = u.intentosFallidos + 1;
    const bloquear = intentos >= config.auth.maxIntentos;
    await u.update({
      intentosFallidos: bloquear ? 0 : intentos,
      bloqueadoHasta: bloquear ? new Date(Date.now() + config.auth.bloqueoMinutos * 60000) : u.bloqueadoHasta,
    });
    if (bloquear) {
      await Alerta.create({ tipo: 'Usuario bloqueado', detalle: `${u.nombre} (${u.email}) quedó bloqueado ${config.auth.bloqueoMinutos} minutos por ${config.auth.maxIntentos} intentos fallidos. IP ${ip || '—'}.` });
      await Auditoria.create({ usuario: 'Sistema', area: 'Usuario', accion: 'Usuario bloqueado por intentos', detalle: `${u.nombre} · IP ${ip || '—'}` });
    }
    throw generico;
  }

  await u.update({ intentosFallidos: 0, bloqueadoHasta: null, ultimoIngreso: new Date() });
  await Auditoria.create({ usuario: u.nombre, area: 'Sesión', accion: 'Ingreso al sistema', detalle: `IP ${ip || '—'}` });
  return emitirSesion(u, { ip, userAgent });
}

/** Rota el refresh token. Si llega uno ya usado, es señal de robo: se corta toda la familia. */
async function renovar({ refreshToken, ip, userAgent }) {
  if (!refreshToken) throw new ErrorAuth('Falta el token de sesión.');
  const s = await Sesion.findOne({ where: { tokenHash: hashToken(refreshToken) }, include: [Usuario] });
  if (!s) throw new ErrorAuth('Sesión inválida.');

  // Estos rechazos guardan sus cambios ANTES de responder (fuera de una transacción que se desharía).
  if (s.revocada) {
    await cortarFamilia(s, ip);
    throw new ErrorAuth('Sesión inválida.');
  }
  if (s.expira < new Date() || !s.Usuario?.activo) {
    await s.update({ revocada: true });
    throw new ErrorAuth('La sesión venció. Ingresá de nuevo.');
  }

  // Revocación atómica: si dos pedidos usan el mismo token a la vez, solo uno gana; el otro es un reuso.
  const [n] = await Sesion.update({ revocada: true }, { where: { id: s.id, revocada: false } });
  if (!n) {
    await cortarFamilia(s, ip);
    throw new ErrorAuth('Sesión inválida.');
  }
  return emitirSesion(s.Usuario, { familia: s.familia, ip, userAgent });
}

async function cortarFamilia(sesion, ip) {
  await Sesion.update({ revocada: true }, { where: { familia: sesion.familia } });
  await Alerta.create({
    tipo: 'Posible robo de sesión',
    detalle: `Se reusó una sesión ya renovada de ${sesion.Usuario?.nombre} (IP ${ip || '—'}). Se cerraron todas sus sesiones de ese dispositivo.`,
  });
  await Auditoria.create({ usuario: 'Sistema', area: 'Sesión', accion: 'Sesión cortada por reuso de token', detalle: `${sesion.Usuario?.nombre} · IP ${ip || '—'}` });
}

async function logout({ refreshToken }) {
  if (!refreshToken) return;
  await Sesion.update({ revocada: true }, { where: { tokenHash: hashToken(refreshToken) } });
}

const revocarSesiones = (usuarioId, { transaction } = {}) =>
  Sesion.update({ revocada: true }, { where: { usuarioId, revocada: false }, transaction });

/** Usa el link de invitación o recuperación para elegir contraseña. */
async function definirClave({ token, clave }) {
  if (!token) throw new ErrorAuth('Link inválido.', 400);
  return sequelize.transaction(async (transaction) => {
    const inv = await Invitacion.findOne({
      where: { tokenHash: hashToken(token), usada: false, expira: { [Op.gt]: new Date() } },
      include: [Usuario], transaction,
    });
    if (!inv || !inv.Usuario?.activo) throw new ErrorAuth('El link venció o ya se usó. Pedí uno nuevo.', 400);

    const problema = problemaClave(clave, inv.Usuario);
    if (problema) throw new ErrorAuth(problema, 400);

    const [n] = await Invitacion.update({ usada: true }, { where: { id: inv.id, usada: false }, transaction });
    if (!n) throw new ErrorAuth('El link venció o ya se usó. Pedí uno nuevo.', 400);

    await Usuario.update(
      { claveHash: await hashear(clave), intentosFallidos: 0, bloqueadoHasta: null },
      { where: { id: inv.usuarioId }, transaction },
    );
    await revocarSesiones(inv.usuarioId, { transaction }); // cambia la clave: se cierran las sesiones abiertas
    await Auditoria.create({ usuario: inv.Usuario.nombre, area: 'Usuario', accion: 'Contraseña definida', detalle: inv.Usuario.email }, { transaction });
    return usuarioPublico(inv.Usuario);
  });
}

module.exports = {
  ErrorAuth, usuarioPublico, crearInvitacion, login, renovar, logout, revocarSesiones, definirClave,
};
