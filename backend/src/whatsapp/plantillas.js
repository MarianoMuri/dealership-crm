const config = require('../config');

const pesos = (n) => '$' + Math.round(Number(n)).toLocaleString('es-AR');

// Meta no acepta saltos de línea, tabs ni más de 4 espacios seguidos dentro de un parámetro.
const limpiar = (s) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 200);

/**
 * Plantilla "confirmacion_pago" (categoría Utility). El texto aprobado está en
 * plantillas/confirmacion_pago.json. El orden de los parámetros tiene que coincidir.
 */
function confirmacionPago({ cliente, pago }) {
  const primerNombre = limpiar(cliente.nombre).split(' ')[0];
  return {
    nombre: 'confirmacion_pago',
    parametros: [
      primerNombre,                           // {{1}} Hola Carla
      limpiar(config.whatsapp.empresa),       // {{2}} Concesionaria Demo
      limpiar(pago.concepto).toLowerCase(),   // {{3}} seña
      pesos(pago.monto),                      // {{4}} $1.200.000
      limpiar(pago.unidad),                   // {{5}} Strada Volcano Negro
      limpiar(pago.recibo),                   // {{6}} R-0007
      limpiar(config.whatsapp.telefonoAdministracion) || 'Administración', // {{7}}
    ],
  };
}

/**
 * Plantilla "estado_cuenta" (Utility): antes de la entrega, el cliente recibe lo que la empresa
 * tiene registrado. Si pagó algo que no figura, lo reclama antes de retirar la unidad.
 */
function estadoCuenta({ cliente, unidad, pagado, saldo }) {
  return {
    nombre: 'estado_cuenta',
    parametros: [
      limpiar(cliente.nombre).split(' ')[0],          // {{1}}
      limpiar(config.whatsapp.empresa),               // {{2}}
      limpiar(unidad),                                // {{3}}
      pesos(pagado),                                  // {{4}} total registrado en Caja
      pesos(Math.max(saldo, 0)),                      // {{5}} saldo
      limpiar(config.whatsapp.telefonoAdministracion) || 'Administración', // {{6}}
    ],
  };
}

/**
 * Plantilla "bienvenida" (Utility): llega cuando Recepción carga al cliente. Le dice quién lo atiende
 * y, sobre todo, que los pagos se hacen solo en Caja: así un pago "por afuera" se vuelve sospechoso para él.
 */
function bienvenida({ cliente, vendedor }) {
  return {
    nombre: 'bienvenida',
    parametros: [
      limpiar(cliente.nombre).split(' ')[0],          // {{1}}
      limpiar(config.whatsapp.empresa),               // {{2}}
      limpiar(vendedor).split(' ')[0] || 'un asesor', // {{3}}
      limpiar(config.whatsapp.telefonoAdministracion) || 'Administración', // {{4}}
    ],
  };
}

/**
 * Plantilla "encuesta_postventa" (Utility, con 3 botones de respuesta rápida): días después de la entrega.
 * Cualquier respuesta que no sea "Muy bien" genera una alerta para el Dueño.
 */
function encuestaPostventa({ cliente, unidad, vendedor }) {
  return {
    nombre: 'encuesta_postventa',
    parametros: [
      limpiar(cliente.nombre).split(' ')[0],          // {{1}}
      limpiar(unidad),                                // {{2}}
      limpiar(config.whatsapp.empresa),               // {{3}}
      limpiar(vendedor).split(' ')[0] || 'tu asesor', // {{4}}
    ],
  };
}

const RESPUESTA_POSITIVA = 'Muy bien';

function cuerpoPlantilla({ nombre, parametros }) {
  return {
    name: nombre,
    language: { code: config.whatsapp.templateLang },
    components: [{
      type: 'body',
      parameters: parametros.map((text) => ({ type: 'text', text })),
    }],
  };
}

module.exports = {
  confirmacionPago, estadoCuenta, bienvenida, encuestaPostventa, RESPUESTA_POSITIVA, cuerpoPlantilla, pesos,
};
