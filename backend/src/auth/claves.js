const bcrypt = require('bcryptjs');

const COSTO = process.env.NODE_ENV === 'test' ? 4 : 12;

/** Devuelve el motivo si la contraseña no sirve, o null si está bien. */
function problemaClave(clave, { email, nombre } = {}) {
  const c = String(clave || '');
  if (c.length < 10) return 'La contraseña tiene que tener al menos 10 caracteres.';
  if (c.length > 128) return 'La contraseña es demasiado larga.';
  if (!/[a-zA-Z]/.test(c) || !/\d/.test(c)) return 'La contraseña tiene que tener letras y números.';
  const bajo = c.toLowerCase();
  const usuario = String(email || '').split('@')[0].toLowerCase();
  if (usuario.length >= 4 && bajo.includes(usuario)) return 'La contraseña no puede contener tu usuario.';
  const nombres = String(nombre || '').toLowerCase().split(/\s+/).filter((n) => n.length >= 4);
  if (nombres.some((n) => bajo.includes(n))) return 'La contraseña no puede contener tu nombre.';
  return null;
}

const hashear = (clave) => bcrypt.hash(String(clave), COSTO);
const comparar = (clave, hash) => (hash ? bcrypt.compare(String(clave), hash) : Promise.resolve(false));

// Para comparar contra algo aunque el usuario no exista (mismo tiempo de respuesta: no revela si el mail existe).
const HASH_FALSO = bcrypt.hashSync('clave-inexistente-para-tiempo-constante', COSTO);

module.exports = { problemaClave, hashear, comparar, HASH_FALSO };
