const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

function secreto() {
  if (!config.auth.jwtSecret || config.auth.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET no está configurado o tiene menos de 32 caracteres.');
  }
  return config.auth.jwtSecret;
}

/** Token de acceso corto (15 min por defecto). Solo lleva el id: el rol se lee de la base en cada request. */
const firmarAcceso = (usuario) =>
  jwt.sign({ sub: String(usuario.id), tipo: 'acceso' }, secreto(), { expiresIn: config.auth.accessTtl, algorithm: 'HS256' });

function verificarAcceso(token) {
  const p = jwt.verify(token, secreto(), { algorithms: ['HS256'] });
  if (p.tipo !== 'acceso') throw new Error('Tipo de token inválido');
  return Number(p.sub);
}

/** Token opaco al azar (refresh e invitaciones). A la base va solo su hash. */
const tokenAlAzar = () => crypto.randomBytes(48).toString('base64url');
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

module.exports = { firmarAcceso, verificarAcceso, tokenAlAzar, hashToken };
