const config = require('../config');

class ErrorWhatsApp extends Error {
  constructor(mensaje, { reintentable, codigo, http } = {}) {
    super(mensaje);
    this.reintentable = !!reintentable;
    this.codigo = codigo;
    this.http = http;
  }
}

/**
 * Envía un mensaje de plantilla por la Cloud API de Meta.
 * Devuelve el id del mensaje (wamid...). Lanza ErrorWhatsApp indicando si conviene reintentar.
 */
async function enviarPlantilla(telefonoE164, plantilla, { fetchImpl = globalThis.fetch } = {}) {
  const { phoneNumberId, token, apiVersion, simular } = config.whatsapp;

  if (simular) return `wamid.SIMULADO.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  if (!phoneNumberId || !token) {
    throw new ErrorWhatsApp('Falta configurar WA_PHONE_NUMBER_ID o WA_TOKEN', { reintentable: false });
  }

  let res;
  try {
    res = await fetchImpl(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: telefonoE164,
        type: 'template',
        template: plantilla,
      }),
    });
  } catch (err) {
    // Sin conexión, DNS, timeout: se reintenta más tarde
    throw new ErrorWhatsApp(`No se pudo conectar con Meta: ${err.message}`, { reintentable: true });
  }

  let data = {};
  try { data = await res.json(); } catch { /* cuerpo vacío */ }

  if (res.ok && data.messages?.[0]?.id) return data.messages[0].id;

  const e = data.error || {};
  const reintentable = res.status === 429 || res.status >= 500 || e.code === 4 || e.code === 80007 || e.code === 130429;
  throw new ErrorWhatsApp(
    `Meta respondió ${res.status}: ${e.message || 'sin detalle'}${e.code ? ` (código ${e.code})` : ''}`,
    { reintentable, codigo: e.code, http: res.status },
  );
}

module.exports = { enviarPlantilla, ErrorWhatsApp };
