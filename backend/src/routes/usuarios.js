const express = require('express');
const { sequelize, ROLES, Usuario, Auditoria } = require('../db');
const { requiereRol } = require('../middleware/auth');
const { crearInvitacion, revocarSesiones, usuarioPublico } = require('../auth/servicio');
const { enviarInvitacion } = require('../mail');
const config = require('../config');

const router = express.Router();
// Usuarios: Dueño y Gerente (todos los roles menos Dueño) y Recepción (solo vendedores).
router.use(requiereRol('duenio', 'gerente', 'recepcion'));

const NOMBRE_ROL = { duenio: 'Dueño', gerente: 'Gerente', admin: 'Administración', recepcion: 'Recepción', vendedor: 'Vendedor', caja: 'Caja', usados: 'Usados / Tasación' };

/**
 * Quién crea qué usuarios: el Dueño y el Gerente, todos los roles menos Dueño; Recepción, solo vendedores.
 * Los usuarios con rol Dueño los crea, cambia o desactiva solo el administrador del sistema
 * (ADMINISTRADORES en la configuración, o el comando crear-duenio).
 */
const esAdministrador = (actor) => config.administradores.includes(String(actor.email || '').toLowerCase());
const rolesQueAsigna = (actor) => {
  if (esAdministrador(actor)) return ROLES;
  if (['duenio', 'gerente'].includes(actor.rol)) return ROLES.filter((r) => r !== 'duenio');
  if (actor.rol === 'recepcion') return ['vendedor'];
  return [];
};
const puedeTocar = (actor, usuario) => rolesQueAsigna(actor).includes(usuario.rol);

// En desarrollo y tests se devuelve el link para poder probar sin mail; en producción, nunca.
const conLink = (token) => (config.produccion ? {} : { linkInvitacion: `${config.appUrl.replace(/\/$/, '')}/definir-clave?token=${token}` });

const duenosActivos = (transaction) => Usuario.count({ where: { rol: 'duenio', activo: true }, transaction });

router.get('/', async (req, res) => {
  const usuarios = await Usuario.findAll({ order: [['activo', 'DESC'], ['nombre', 'ASC']] });
  res.json({
    rolesQueAsigna: rolesQueAsigna(req.user),
    administrador: esAdministrador(req.user),
    usuarios: usuarios.map((u) => ({ ...usuarioPublico(u), ultimoIngreso: u.ultimoIngreso })),
  });
});

router.post('/', async (req, res) => {
  const nombre = String(req.body?.nombre || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const { rol } = req.body || {};
  if (nombre.length < 3) return res.status(400).json({ error: 'Cargá nombre y apellido.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Mail inválido.' });
  if (!ROLES.includes(rol)) return res.status(400).json({ error: 'Rol inválido.' });
  if (!rolesQueAsigna(req.user).includes(rol)) return res.status(403).json({ error: `No podés crear usuarios con rol ${NOMBRE_ROL[rol]}.` });
  if (await Usuario.findOne({ where: { email } })) return res.status(409).json({ error: 'Ya existe un usuario con ese mail.' });

  const { usuario, token } = await sequelize.transaction(async (transaction) => {
    const usuario = await Usuario.create({ nombre, email, rol }, { transaction });
    const token = await crearInvitacion(usuario, { transaction });
    await Auditoria.create({ usuario: req.user.nombre, area: 'Usuario', accion: 'Usuario creado', detalle: `${nombre} · ${email} · ${NOMBRE_ROL[rol]}` }, { transaction });
    return { usuario, token };
  });
  const mail = await enviarInvitacion(usuario, token);
  res.status(201).json({ usuario: usuarioPublico(usuario), mailEnviado: mail.enviado, ...conLink(token) });
});

router.patch('/:id', async (req, res) => {
  const u = await Usuario.findByPk(req.params.id);
  if (!u) return res.status(404).json({ error: 'Usuario inexistente.' });
  // El gerente y el dueño también tienen clientes propios: cada uno puede cargar su propio celular.
  const soloSuCelular = u.id === req.user.id && Object.keys(req.body || {}).every((k) => k === 'telefono');
  if (!puedeTocar(req.user, u) && !soloSuCelular) return res.status(403).json({ error: 'No podés modificar a este usuario.' });

  const { rol, activo, nombre, telefono } = req.body || {};
  const cambios = {};
  // Celular del vendedor: sale en el presupuesto para que el cliente le escriba.
  if (telefono !== undefined && String(telefono || '').trim() !== (u.telefono || '')) {
    const t = String(telefono || '').trim();
    // eslint-disable-next-line global-require
    const mal = t && require('../whatsapp/telefono').errorCelular(t);
    if (mal) return res.status(400).json({ error: mal });
    cambios.telefono = t ? t.slice(0, 30) : null;
  }
  if (rol !== undefined && rol !== u.rol) {
    if (!ROLES.includes(rol) || !rolesQueAsigna(req.user).includes(rol)) return res.status(403).json({ error: 'No podés asignar ese rol.' });
    if (u.id === req.user.id) return res.status(400).json({ error: 'No podés cambiar tu propio rol.' });
    cambios.rol = rol;
  }
  if (activo !== undefined && Boolean(activo) !== u.activo) {
    if (u.id === req.user.id) return res.status(400).json({ error: 'No podés desactivarte a vos mismo.' });
    cambios.activo = Boolean(activo);
  }
  if (nombre !== undefined && String(nombre).trim().length >= 3) cambios.nombre = String(nombre).trim();
  if (!Object.keys(cambios).length) return res.json({ usuario: usuarioPublico(u) });

  let paraReasignar = 0;
  try {
    await sequelize.transaction(async (transaction) => {
      const sacaDueno = u.rol === 'duenio' && u.activo && (cambios.activo === false || (cambios.rol && cambios.rol !== 'duenio'));
      if (sacaDueno && (await duenosActivos(transaction)) < 2) {
        const e = new Error('Tiene que quedar al menos un Dueño activo.'); e.status = 400; throw e;
      }
      const antes = `${NOMBRE_ROL[u.rol]}${u.activo ? '' : ' (inactivo)'}`;
      await u.update(cambios, { transaction });
      if (cambios.activo === false) {
        await revocarSesiones(u.id, { transaction }); // se corta en el momento
        // Sus clientes abiertos quedan para que Recepción los reparta.
        // eslint-disable-next-line global-require
        paraReasignar = await require('../clientes/servicio').alDejarDeTrabajar(u, req.user, transaction);
      }
      const accion = cambios.activo === false ? 'Usuario desactivado' : cambios.activo === true ? 'Usuario reactivado' : cambios.rol ? 'Rol cambiado' : 'Usuario editado';
      await Auditoria.create({
        usuario: req.user.nombre, area: 'Usuario', accion,
        detalle: `${u.nombre}: ${antes} → ${NOMBRE_ROL[u.rol]}${u.activo ? '' : ' (inactivo)'}`,
      }, { transaction });
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
  res.json({ usuario: usuarioPublico(u), paraReasignar });
});

/** Reenvía el link para elegir contraseña (por ejemplo, si venció la invitación). */
router.post('/:id/reenviar-invitacion', async (req, res) => {
  const u = await Usuario.findByPk(req.params.id);
  if (!u || !u.activo) return res.status(404).json({ error: 'Usuario inexistente o desactivado.' });
  if (!puedeTocar(req.user, u)) return res.status(403).json({ error: 'No podés modificar a este usuario.' });
  const token = await crearInvitacion(u);
  const mail = await enviarInvitacion(u, token);
  await Auditoria.create({ usuario: req.user.nombre, area: 'Usuario', accion: 'Invitación reenviada', detalle: `${u.nombre} · ${u.email}${mail.enviado ? '' : ' · el mail falló'}` });
  res.json({ ok: true, mailEnviado: mail.enviado, ...conLink(token) });
});

module.exports = router;
