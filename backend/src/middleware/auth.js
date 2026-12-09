const { Usuario } = require('../db');
const { verificarAcceso } = require('../auth/tokens');

/**
 * Lee el token "Authorization: Bearer ..." y carga el usuario desde la base.
 * El rol y el estado se leen en cada pedido: si el Dueño desactiva a alguien
 * o le cambia el rol, el cambio rige en el momento, sin esperar a que venza el token.
 */
async function autenticar(req, res, next) {
  const h = req.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Tenés que iniciar sesión.' });

  let id;
  try { id = verificarAcceso(token); } catch {
    return res.status(401).json({ error: 'La sesión venció o es inválida.' });
  }
  try {
    const u = await Usuario.findByPk(id);
    if (!u || !u.activo) return res.status(401).json({ error: 'Usuario inexistente o desactivado.' });
    req.user = { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol };
    return next();
  } catch (err) { return next(err); }
}

const requiereRol = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Tenés que iniciar sesión.' });
  // El Gerente y el Dueño tienen permiso para todo (queda todo en el historial igual).
  if (!roles.includes(req.user.rol) && !['gerente', 'duenio'].includes(req.user.rol)) return res.status(403).json({ error: 'Tu rol no puede hacer esta acción.' });
  return next();
};

module.exports = { autenticar, requiereRol };
