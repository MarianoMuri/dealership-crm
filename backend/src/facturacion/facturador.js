const crypto = require('crypto');
const config = require('../config');

/**
 * Facturador intercambiable. Todos reciben el comprobante ya calculado y devuelven { cae, vencimiento }.
 *
 * - simulado: para desarrollo y demo. Devuelve un CAE de 14 dígitos con vencimiento a 10 días.
 * - arca:     factura electrónica real (WSAA + WSFEv1). Requiere el certificado digital de la empresa
 *             y un punto de venta electrónico dado de alta en ARCA. Se implementa cuando estén
 *             (ver docs/ROADMAP.md); mientras tanto falla con un mensaje claro en vez de facturar mal.
 */
const facturadores = {
  simulado: {
    nombre: 'simulado',
    async solicitarCAE() {
      const cae = String(70000000000000 + crypto.randomInt(0, 9999999999999)).slice(0, 14);
      const vto = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
      return { cae, vencimiento: vto };
    },
  },
  arca: {
    nombre: 'arca',
    async solicitarCAE() {
      const e = new Error('La facturación con ARCA todavía no está configurada: falta el certificado digital y el punto de venta electrónico.');
      e.status = 503;
      throw e;
    },
  },
};

function facturador() {
  const f = facturadores[config.facturacion.proveedor];
  if (!f) throw new Error(`Facturador desconocido: ${config.facturacion.proveedor}`);
  return f;
}

module.exports = { facturador, facturadores };
