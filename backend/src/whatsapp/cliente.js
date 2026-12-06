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
 * Envía un mensaje por la Cloud API de Meta (plantilla, texto o imagen).
 * Devuelve el id del mensaje (wamid...). Lanza ErrorWhatsApp indicando si conviene reintentar.
 */
async function enviar(telefonoE164, contenido, { fetchImpl = globalThis.fetch } = {}) {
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
        ...contenido,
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

const enviarPlantilla = (telefono, plantilla, opciones) => enviar(telefono, { type: 'template', template: plantilla }, opciones);

/** Texto libre: solo dentro de las 24 horas desde el último mensaje del cliente (lo controla quien llama). */
const enviarTexto = (telefono, texto, opciones) => enviar(telefono, { type: 'text', text: { body: String(texto).slice(0, 4000), preview_url: false } }, opciones);

/** Imagen por link público (los links firmados de las fotos del stock). */
const enviarImagen = (telefono, url, caption, opciones) => enviar(telefono, { type: 'image', image: { link: url, ...(caption ? { caption: String(caption).slice(0, 900) } : {}) } }, opciones);

/** Baja una imagen que mandó el cliente (foto del título, de la cédula o del auto). */
async function descargarMedia(mediaId, { fetchImpl = globalThis.fetch, maxBytes = 5 * 1024 * 1024 } = {}) {
  const { token, apiVersion } = config.whatsapp;
  const auth = { Authorization: `Bearer ${token}` };
  const meta = await fetchImpl(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(mediaId)}`, { headers: auth });
  const info = await meta.json().catch(() => ({}));
  if (!meta.ok || !info.url) throw new ErrorWhatsApp(`No se pudo obtener la imagen ${mediaId}`, { reintentable: false });
  if (info.file_size && info.file_size > maxBytes) throw new ErrorWhatsApp('La imagen es demasiado grande', { reintentable: false });
  const res = await fetchImpl(info.url, { headers: auth });
  if (!res.ok) throw new ErrorWhatsApp(`No se pudo bajar la imagen (${res.status})`, { reintentable: false });
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > maxBytes) throw new ErrorWhatsApp('La imagen es demasiado grande', { reintentable: false });
  return { buffer, tipo: info.mime_type || res.headers.get?.('content-type') || 'image/jpeg' };
}

module.exports = {
  enviar, enviarPlantilla, enviarTexto, enviarImagen, descargarMedia, ErrorWhatsApp,
};
