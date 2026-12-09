const { Notificacion } = require('./db');

/**
 * Aviso para un usuario (la campanita del CRM). No falla nunca la operación que lo dispara:
 * si el aviso no se puede guardar, la operación sigue igual.
 */
async function notificar(usuarioId, tipo, texto, clienteId = null, { transaction } = {}) {
  if (!usuarioId) return null;
  return Notificacion.create({ usuarioId, tipo, texto: String(texto).slice(0, 300), clienteId }, { transaction });
}

module.exports = { notificar };
