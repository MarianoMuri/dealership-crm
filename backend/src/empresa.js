const config = require('./config');

/**
 * Nombre de la empresa en todos los mensajes automáticos (WhatsApp, mail, asistente).
 * Sale de la pantalla Concesionaria; EMPRESA_NOMBRE queda solo de respaldo mientras
 * esa pantalla está vacía. Se guarda en memoria para que los mensajes lo usen sin
 * consultar la base: se carga al arrancar y se actualiza cada vez que se guarda la
 * Concesionaria (hook del modelo).
 */
let guardado = null;

function nombre() {
  return guardado || config.whatsapp.empresa;
}

function recordar(valor) {
  guardado = (valor || '').trim() || null;
}

async function refrescar() {
  const { Concesionaria } = require('./db');
  const c = await Concesionaria.findOne({ order: [['id', 'ASC']], attributes: ['nombre'] });
  recordar(c?.nombre);
  return nombre();
}

module.exports = { nombre, recordar, refrescar };
