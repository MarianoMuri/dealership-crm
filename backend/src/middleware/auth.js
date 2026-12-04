/**
 * Control de permisos por rol.
 *
 * En el CRM completo, req.user lo carga el middleware de login (JWT) con el usuario y su rol.
 * Acá, para poder probar el módulo solo, se acepta el encabezado "x-usuario" en desarrollo:
 *   x-usuario: {"nombre":"Andrea López","rol":"caja"}
 * En producción ese atajo está apagado.
 */
function cargarUsuario(req, _res, next) {
  if (!req.user && process.env.NODE_ENV !== 'production' && req.get('x-usuario')) {
    try { req.user = JSON.parse(req.get('x-usuario')); } catch { /* ignorado */ }
  }
  next();
}

const requiereRol = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Tenés que iniciar sesión.' });
  if (!roles.includes(req.user.rol)) return res.status(403).json({ error: 'Tu rol no puede hacer esta acción.' });
  next();
};

module.exports = { cargarUsuario, requiereRol };
