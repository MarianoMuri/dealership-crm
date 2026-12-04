const { Usuario } = require('../src/db');
const { firmarAcceso } = require('../src/auth/tokens');
const { hashear } = require('../src/auth/claves');

const CLAVE = 'Concesionaria2026';

/** Crea un usuario con contraseña ya definida y devuelve el encabezado Authorization listo. */
async function crearUsuario(rol, nombre = `Usuario ${rol}`, extra = {}) {
  const email = `${rol}.${Math.random().toString(36).slice(2, 8)}@crm.test`;
  const u = await Usuario.create({ nombre, email, rol, claveHash: await hashear(CLAVE), ...extra });
  return { u, auth: `Bearer ${firmarAcceso(u)}`, email, clave: CLAVE };
}

module.exports = { crearUsuario, CLAVE };
