const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const config = require('../config');

/**
 * Tipo real del archivo según sus primeros bytes (no se confía en la extensión ni en lo que dice el navegador).
 * Solo se aceptan JPG, PNG y WEBP.
 */
function tipoImagen(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

/** Guarda el archivo con un nombre al azar dentro de uploads/<carpeta>/<id>/ (usados, 0km o peritajes). Devuelve la ruta relativa. */
async function guardar(id, buf, ext, carpeta = 'usados') {
  const rel = path.posix.join(['peritajes', '0km'].includes(carpeta) ? carpeta : 'usados', String(Number(id)), `${crypto.randomUUID()}.${ext}`);
  const abs = path.join(config.uploadsDir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, buf, { flag: 'wx' });
  return rel;
}

/** Ruta absoluta segura: nunca sale de la carpeta de almacenamiento. */
function rutaAbsoluta(rel) {
  const base = path.resolve(config.uploadsDir);
  const abs = path.resolve(base, rel);
  if (!abs.startsWith(base + path.sep)) throw new Error('Ruta inválida');
  return abs;
}

// Links firmados: sirven para <img src> sin mandar el token, y vencen solos.
const firmar = (id, exp) => crypto.createHmac('sha256', config.auth.jwtSecret).update(`foto:${id}:${exp}`).digest('base64url');

function linkFirmado(id) {
  const exp = Math.floor(Date.now() / 1000) + config.fotosLinkMinutos * 60;
  return `/api/fotos/${id}?exp=${exp}&firma=${firmar(id, exp)}`;
}

function firmaValida(id, exp, firma) {
  if (!/^\d+$/.test(String(exp)) || Number(exp) < Date.now() / 1000 || !firma) return false;
  const a = Buffer.from(String(firma)); const b = Buffer.from(firmar(Number(id), Number(exp)));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { tipoImagen, guardar, rutaAbsoluta, linkFirmado, firmaValida };
