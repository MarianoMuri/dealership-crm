const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const config = require('../config');
const {
  sequelize, Evento, Alerta, Auditoria, Unidad, Usado, Peritaje, Presupuesto, PruebaManejo, Adjunto,
} = require('../db');
const { buscarVisible, ErrorCliente } = require('../clientes/servicio');
const { rutaAbsoluta } = require('../stock/fotos');

const ATIENDEN = ['vendedor', 'gerente', 'duenio'];
const ABIERTOS = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada', 'Reservado'];
const pesos = (n) => `$${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 0 })}`;
const fechaAR = (d, hora = true) => new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', ...(hora ? { timeStyle: 'short' } : {}) }).format(new Date(d));
const texto = (v, max = 2000) => (v == null ? null : String(v).trim().replace(/\.+$/, '').slice(0, max) || null);
const monto = (v, campo) => {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new ErrorCliente(`${campo}: monto inválido.`);
  return Math.round(n * 100) / 100;
};

/** Solo quien atiende al cliente (su vendedor) o Gerencia carga gestiones. */
async function clienteQueAtiende(id, actor) {
  if (!ATIENDEN.includes(actor.rol)) throw new ErrorCliente('Tu rol no carga gestiones comerciales.', 403);
  return buscarVisible(actor, id);
}

// ---------- Presupuestos ----------
/**
 * El precio sale del stock (el vendedor no lo puede cambiar). Si no está en stock ("Otro"), lo carga a mano.
 * La toma del usado no puede superar la que cotizó Gerencia en el peritaje. Si hay bonificación, avisa a Gerencia.
 */
async function crearPresupuesto(clienteId, datos, actor) {
  const c = await clienteQueAtiende(clienteId, actor);
  if (!ABIERTOS.includes(c.estado)) throw new ErrorCliente('El cliente está cerrado: no se le pueden hacer presupuestos.', 409);
  const tipo = datos.unidadTipo === 'Usado' ? 'Usado' : datos.unidadTipo === '0km' ? '0km' : null;
  if (!tipo) throw new ErrorCliente('Elegí si es 0km o usado.');

  let unidad; let precio; let unidadId = null;
  if (datos.unidadId) {
    const u = await (tipo === '0km' ? Unidad : Usado).findByPk(datos.unidadId);
    if (!u || u.precio == null) throw new ErrorCliente('La unidad no existe o no tiene precio publicado.');
    unidad = tipo === '0km' ? `${u.modelo}${u.version ? ` ${u.version}` : ''} ${u.color}` : `${u.modelo} (${u.patente})`;
    precio = Number(u.precio); unidadId = u.id;
  } else {
    unidad = texto(datos.unidad, 200);
    if (!unidad) throw new ErrorCliente('Elegí la unidad o escribí cuál es.');
    precio = monto(datos.precio, 'Precio');
  }
  if (!(precio > 0)) throw new ErrorCliente('Falta el precio.');
  const bonificacion = monto(datos.bonificacion, 'Bonificación');
  const tomaUsado = monto(datos.tomaUsado, 'Toma del usado');
  const anticipo = monto(datos.anticipo, 'Anticipo');
  if (bonificacion >= precio) throw new ErrorCliente('La bonificación no puede ser igual o mayor al precio.');

  if (tomaUsado > 0) {
    const p = await Peritaje.findOne({ where: { clienteId: c.id, estado: ['Cotizado', 'Tomado'] }, order: [['cotizadoEn', 'DESC']] });
    if (!p || p.toma == null) throw new ErrorCliente('Para poner la toma del usado primero tiene que estar peritado y cotizado por Gerencia.', 409);
    if (tomaUsado > Number(p.toma)) throw new ErrorCliente(`La toma no puede superar la que cotizó Gerencia (${pesos(p.toma)}).`, 409);
  }
  const total = precio - bonificacion - tomaUsado;
  if (anticipo > total) throw new ErrorCliente('El anticipo no puede superar el total.');

  const hoy = new Date().toISOString().slice(0, 10);
  const validoHasta = datos.validoHasta || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validoHasta) || validoHasta < hoy) throw new ErrorCliente('La validez tiene que ser hoy o una fecha futura.');

  return sequelize.transaction(async (transaction) => {
    const p = await Presupuesto.create({
      numero: `tmp-${crypto.randomUUID().slice(0, 12)}`, clienteId: c.id, unidad, unidadTipo: tipo, precio, bonificacion, tomaUsado, anticipo,
      formaPago: texto(datos.formaPago, 200), validoHasta, observaciones: texto(datos.observaciones), autor: actor.nombre,
    }, { transaction });
    await p.update({ numero: `P-${String(p.id).padStart(6, '0')}` }, { transaction });
    const partes = [`Presupuesto ${p.numero}: ${unidad} (${tipo}${unidadId ? ', del stock' : ''})`, `precio ${pesos(precio)}`];
    if (bonificacion) partes.push(`bonificación ${pesos(bonificacion)}`);
    if (tomaUsado) partes.push(`toma del usado ${pesos(tomaUsado)}`);
    partes.push(`total ${pesos(total)}`);
    if (anticipo) partes.push(`anticipo ${pesos(anticipo)}`);
    if (p.formaPago) partes.push(p.formaPago);
    partes.push(`válido hasta ${fechaAR(`${validoHasta}T12:00:00Z`, false)}`);
    if (p.observaciones) partes.push(p.observaciones);
    await Evento.create({ clienteId: c.id, tipo: 'GENERAL', autor: actor.nombre, detalle: `${partes.join(' · ')}.` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Presupuesto', detalle: `${p.numero} · ${c.nombre} · ${unidad} · total ${pesos(total)}` }, { transaction });
    if (bonificacion && actor.rol === 'vendedor') {
      await Alerta.create({ tipo: 'Presupuesto con bonificación', detalle: `${actor.nombre} presupuestó a ${c.nombre} ${unidad} con ${pesos(bonificacion)} de bonificación (${p.numero}). Verificar que esté autorizada.` }, { transaction });
    }
    return p;
  });
}

// ---------- Pruebas de manejo ----------
async function agendarPrueba(clienteId, datos, actor) {
  const c = await clienteQueAtiende(clienteId, actor);
  if (!ABIERTOS.includes(c.estado)) throw new ErrorCliente('El cliente está cerrado.', 409);
  const unidad = texto(datos.unidad, 200);
  if (!unidad) throw new ErrorCliente('Elegí la unidad de la prueba.');
  const fecha = new Date(datos.fecha);
  if (Number.isNaN(fecha.getTime())) throw new ErrorCliente('Fecha inválida.');
  if (fecha < Date.now() - 12 * 3600000) throw new ErrorCliente('La fecha no puede ser anterior a hoy.');
  return sequelize.transaction(async (transaction) => {
    const p = await PruebaManejo.create({ clienteId: c.id, unidad, fecha, observaciones: texto(datos.observaciones), autor: actor.nombre }, { transaction });
    await Evento.create({ clienteId: c.id, tipo: 'GENERAL', autor: actor.nombre, detalle: `Prueba de manejo agendada: ${unidad} · ${fechaAR(fecha)}${p.observaciones ? ` · ${p.observaciones}` : ''}.` }, { transaction });
    return p;
  });
}

/** Cierra la prueba: realizada (con el registro de conducir verificado) o cancelada. */
async function cerrarPrueba(clienteId, pruebaId, datos, actor) {
  const c = await clienteQueAtiende(clienteId, actor);
  const p = await PruebaManejo.findOne({ where: { id: pruebaId, clienteId: c.id } });
  if (!p) throw new ErrorCliente('Prueba inexistente.', 404);
  if (p.estado !== 'Agendada') throw new ErrorCliente('La prueba ya está cerrada.', 409);
  const estado = datos.estado;
  if (!['Realizada', 'Cancelada'].includes(estado)) throw new ErrorCliente('Indicá si se realizó o se canceló.');
  if (estado === 'Realizada' && datos.registroVerificado !== true) throw new ErrorCliente('Antes de manejar, verificá el registro de conducir vigente.');
  const resultado = texto(datos.resultado);
  if (estado === 'Realizada' && !resultado) throw new ErrorCliente('Contá cómo le fue al cliente con la prueba.');
  return sequelize.transaction(async (transaction) => {
    await p.update({ estado, registroVerificado: estado === 'Realizada', resultado }, { transaction });
    await Evento.create({
      clienteId: c.id, tipo: 'VISITA', autor: actor.nombre,
      detalle: estado === 'Realizada' ? `Prueba de manejo realizada: ${p.unidad} · registro verificado · ${resultado}.` : `Prueba de manejo cancelada: ${p.unidad}${resultado ? ` · ${resultado}` : ''}.`,
    }, { transaction });
    return p;
  });
}

// ---------- Archivos adjuntos ----------
const MAX_MB = 10;
function tipoArchivo(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

async function subirAdjuntos(clienteId, archivos, nombres, actor) {
  const c = await clienteQueAtiende(clienteId, actor);
  if (!archivos?.length) throw new ErrorCliente('No llegó ningún archivo.');
  const tipos = archivos.map((a) => tipoArchivo(a.buffer));
  const malo = archivos.find((a, i) => !tipos[i]);
  if (malo) throw new ErrorCliente(`"${malo.originalname}" no es PDF, JPG, PNG ni WEBP.`);
  const lista = [].concat(nombres || []);
  const creados = [];
  for (let i = 0; i < archivos.length; i += 1) {
    const a = archivos[i]; const t = tipos[i];
    const rel = path.posix.join('adjuntos', String(c.id), `${crypto.randomUUID()}.${t.ext}`);
    const abs = rutaAbsoluta(rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, a.buffer, { flag: 'wx' });
    const nombre = (texto(lista[i], 120) || String(a.originalname || `archivo.${t.ext}`).slice(0, 120));
    creados.push(await Adjunto.create({ clienteId: c.id, nombre, archivo: rel, tipoMime: t.mime, bytes: a.size, subidoPor: actor.nombre }));
  }
  await Evento.create({ clienteId: c.id, tipo: 'GENERAL', autor: actor.nombre, detalle: `Adjuntó ${creados.length === 1 ? 'el archivo' : `${creados.length} archivos`}: ${creados.map((x) => x.nombre).join(', ')}.` });
  return creados.map(vistaAdjunto);
}

// Links firmados para abrir el archivo sin mandar el token (vencen solos).
const firmar = (id, exp) => crypto.createHmac('sha256', config.auth.jwtSecret).update(`adjunto:${id}:${exp}`).digest('base64url');
function linkAdjunto(id) {
  const exp = Math.floor(Date.now() / 1000) + config.fotosLinkMinutos * 60;
  return `/api/adjuntos/${id}?exp=${exp}&firma=${firmar(id, exp)}`;
}
function firmaAdjuntoValida(id, exp, firma) {
  if (!/^\d+$/.test(String(exp)) || Number(exp) < Date.now() / 1000 || !firma) return false;
  const a = Buffer.from(String(firma)); const b = Buffer.from(firmar(Number(id), Number(exp)));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const vistaAdjunto = (a) => ({ id: a.id, nombre: a.nombre, tipoMime: a.tipoMime, bytes: a.bytes, subidoPor: a.subidoPor, createdAt: a.createdAt, url: linkAdjunto(a.id) });

const vistaPresupuesto = (p) => {
  const j = p.toJSON();
  for (const k of ['precio', 'bonificacion', 'tomaUsado', 'anticipo']) j[k] = Number(j[k]);
  j.total = j.precio - j.bonificacion - j.tomaUsado;
  j.saldo = j.total - j.anticipo;
  return j;
};

/** Todo lo cargado de un proceso (cliente). Lo usan la ficha y "Ver cliente". */
async function deCliente(clienteIds) {
  const where = { clienteId: clienteIds };
  const [pres, pruebas, adj] = await Promise.all([
    Presupuesto.findAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']] }),
    PruebaManejo.findAll({ where, order: [['fecha', 'DESC']] }),
    Adjunto.findAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']] }),
  ]);
  const por = (lista, f) => clienteIds.reduce((m, id) => ({ ...m, [id]: lista.filter((x) => x.clienteId === id).map(f) }), {});
  return {
    presupuestos: por(pres, vistaPresupuesto),
    pruebas: por(pruebas, (p) => p.toJSON()),
    adjuntos: por(adj, vistaAdjunto),
  };
}

async function gestiones(clienteId, actor) {
  const c = await buscarVisible(actor, clienteId);
  const d = await deCliente([c.id]);
  return { presupuestos: d.presupuestos[c.id], pruebas: d.pruebas[c.id], adjuntos: d.adjuntos[c.id] };
}

module.exports = {
  crearPresupuesto, agendarPrueba, cerrarPrueba, subirAdjuntos, gestiones, deCliente, firmaAdjuntoValida, MAX_MB, tipoArchivo,
};
