/**
 * Crea el primer usuario Dueño y muestra el link para que elija su contraseña.
 * Uso: npm run crear-duenio -- "Nombre Apellido" mail@empresa.com
 * Solo funciona si todavía no hay ningún Dueño activo (después, los usuarios se crean desde el sistema).
 */
const { sequelize, Usuario, Auditoria } = require('../src/db');
const { prepararBase } = require('../src/migraciones');
const { crearInvitacion } = require('../src/auth/servicio');
const config = require('../src/config');

(async () => {
  const [nombre, email] = process.argv.slice(2);
  if (!nombre || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Uso: npm run crear-duenio -- "Nombre Apellido" mail@empresa.com');
    process.exit(1);
  }
  await prepararBase();
  if (await Usuario.count({ where: { rol: 'duenio', activo: true } })) {
    console.error('Ya hay un Dueño activo. Los demás usuarios se crean desde el sistema.');
    process.exit(1);
  }
  const u = await Usuario.create({ nombre, email, rol: 'duenio' });
  const token = await crearInvitacion(u);
  await Auditoria.create({ usuario: 'Instalación', area: 'Usuario', accion: 'Primer Dueño creado', detalle: `${nombre} · ${u.email}` });
  console.log(`\nDueño creado: ${nombre} <${u.email}>`);
  console.log(`Link para elegir la contraseña (vence en ${config.auth.invitacionHoras} h, un solo uso):`);
  console.log(`${config.appUrl.replace(/\/$/, '')}/definir-clave?token=${token}\n`);
  await sequelize.close();
})().catch((e) => { console.error(e); process.exit(1); });
