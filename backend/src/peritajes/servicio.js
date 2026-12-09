const { Op } = require('sequelize');
const { notificar } = require('../notificaciones');
const {
  sequelize, Peritaje, Foto, Cliente, Evento, Auditoria, Configuracion, VTV, CUBIERTAS,
} = require('../db');
const fotos = require('../stock/fotos');
const { normalizarPatente } = require('../util/patente');

/**
 * Peritaje y cotización de la toma.
 * - El perito (sector Usados) solo perita: datos, estado, arreglos y fotos. No carga ni ve precios.
 * - Gerencia (o el Dueño) cotiza: carga el valor de la guía (ACARA u otra) y el sistema sugiere la toma
 *   con el % de descuento que define Gerencia (15 % por defecto). La toma final la decide Gerencia.
 * - El vendedor ve la toma final de los peritajes de sus clientes, para pasársela al cliente.
 */
class ErrorPeritaje extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

const JEFES = ['duenio', 'gerente'];
const esJefe = (a) => JEFES.includes(a.rol);
const exigir = (cond, mensaje = 'Tu rol no puede hacer esta acción.') => { if (!cond) throw new ErrorPeritaje(mensaje, 403); };
const pesos = (n) => '$' + Math.round(Number(n)).toLocaleString('es-AR');
const num = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[$\s.]/g, '').replace(',', '.')));
const texto = (v, max) => String(v ?? '').trim().slice(0, max);
const describir = (p) => `${p.modelo}${p.version ? ' ' + p.version : ''} ${p.anio} (${p.patente})`;

const CLAVE_DESCUENTO = 'toma_descuento_pct';
const DESCUENTO_DEFECTO = 15;
const MAX_FOTOS = 40;
const FUENTES = ['ACARA', 'CCA', 'InfoAuto', 'Otra'];

async function descuentoVigente() {
  const c = await Configuracion.findByPk(CLAVE_DESCUENTO);
  const v = Number(c?.valor);
  return Number.isFinite(v) ? v : DESCUENTO_DEFECTO;
}

async function guardarDescuento(pct, actor) {
  exigir(esJefe(actor), 'El % de descuento de la toma lo define Gerencia.');
  const v = Number(pct);
  if (!(v >= 0 && v <= 50)) throw new ErrorPeritaje('El descuento tiene que estar entre 0 y 50 %.');
  const antes = await descuentoVigente();
  await Configuracion.upsert({ clave: CLAVE_DESCUENTO, valor: String(v) });
  await Auditoria.create({ usuario: actor.nombre, area: 'Peritaje', accion: 'Descuento de toma', detalle: `${antes} % → ${v} % sobre el valor de la guía` });
  return v;
}

const tomaSugerida = (valorGuia, pct) => Math.round(Number(valorGuia) * (1 - Number(pct) / 100));

function validar(r) {
  const e = [];
  const patente = normalizarPatente(r.patente);
  if (!patente) e.push('Patente inválida (AB 123 CD o ABC 123)');
  const modelo = texto(r.modelo, 120);
  if (modelo.length < 2) e.push('Falta el modelo');
  const anio = Number(r.anio);
  if (!(anio >= 1980 && anio <= new Date().getFullYear() + 1)) e.push('Año inválido');
  const km = Number(r.km);
  if (r.km === '' || r.km == null || !(km >= 0 && km < 2000000)) e.push('Faltan los km');
  if (!VTV.includes(r.vtv)) e.push('Indicá la VTV (vigente, vencida o no tiene)');
  const vtvVence = r.vtv === 'Vigente' && /^\d{4}-\d{2}-\d{2}$/.test(r.vtvVence || '') ? r.vtvVence : null;
  if (typeof r.grabadoAutopartes !== 'boolean') e.push('Indicá si tiene grabado de autopartes');
  if (!CUBIERTAS.includes(r.cubiertas)) e.push('Indicá el estado de las cubiertas');
  const llaves = r.llaves == null || r.llaves === '' ? 1 : Number(r.llaves);
  if (!(Number.isInteger(llaves) && llaves >= 0 && llaves <= 5)) e.push('Cantidad de llaves inválida');
  const serviceAlDia = typeof r.serviceAlDia === 'boolean' ? r.serviceAlDia : null;
  const lista = Array.isArray(r.arreglos) ? r.arreglos : [];
  if (lista.length > 30) e.push('Máximo 30 arreglos');
  const arreglos = [];
  for (const a of lista.slice(0, 30)) {
    const detalle = texto(a?.detalle, 200);
    if (!detalle) continue;
    const costo = a?.costo === '' || a?.costo == null ? null : num(a.costo);
    if (costo !== null && !(costo >= 0)) { e.push(`Costo inválido en "${detalle}"`); continue; }
    arreglos.push({ detalle, costo });
  }
  return {
    errores: e,
    datos: {
      patente, modelo, version: texto(r.version, 120) || null, anio, km, color: texto(r.color, 40) || null,
      vtv: r.vtv, vtvVence, grabadoAutopartes: r.grabadoAutopartes, cubiertas: r.cubiertas, llaves, serviceAlDia,
      arreglos, observaciones: texto(r.observaciones, 2000) || null,
    },
  };
}

async function crear(r, actor) {
  exigir(esJefe(actor) || actor.rol === 'usados', 'El peritaje lo hace el sector Usados.');
  const { errores, datos } = validar(r || {});
  if (errores.length) throw new ErrorPeritaje(errores[0]);
  return sequelize.transaction(async (transaction) => {
    let cliente = null;
    if (r.clienteId) {
      cliente = await Cliente.findByPk(r.clienteId, { transaction });
      if (!cliente) throw new ErrorPeritaje('Cliente inexistente.', 404);
    }
    const p = await Peritaje.create({ ...datos, clienteId: cliente?.id || null, peritadoPor: actor.nombre }, { transaction });
    if (cliente) {
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Se peritó su usado ${describir(p)}. Falta la cotización de Gerencia.` }, { transaction });
      await notificar(cliente.vendedorId, 'Peritaje', `${actor.nombre} peritó el usado de ${cliente.nombre}: ${describir(p)}. Falta la cotización de Gerencia.`, cliente.id, { transaction });
    }
    await Auditoria.create({ usuario: actor.nombre, area: 'Peritaje', accion: 'Peritaje cargado', detalle: `${describir(p)} · ${p.km.toLocaleString('es-AR')} km${cliente ? ` · cliente ${cliente.nombre}` : ''} · ${p.arreglos.length} arreglo(s)` }, { transaction });
    return p;
  });
}

async function buscar(id, actor, opciones = {}) {
  const p = await Peritaje.findByPk(id, { include: [{ model: Cliente, attributes: ['id', 'nombre', 'vendedorId'] }], ...opciones });
  if (!p) throw new ErrorPeritaje('Peritaje inexistente.', 404);
  if (actor.rol === 'vendedor' && p.Cliente?.vendedorId !== actor.id) throw new ErrorPeritaje('Peritaje inexistente.', 404);
  if (!esJefe(actor) && !['usados', 'vendedor'].includes(actor.rol)) throw new ErrorPeritaje('Tu rol no tiene acceso a los peritajes.', 403);
  return p;
}

/** Lo que ve cada rol: Gerencia todo; el vendedor, solo la toma final ya cotizada; el perito, nada de precios. */
function vista(p, actor) {
  const j = {
    id: p.id, patente: p.patente, modelo: p.modelo, version: p.version, anio: p.anio, km: p.km, color: p.color,
    vtv: p.vtv, vtvVence: p.vtvVence, grabadoAutopartes: p.grabadoAutopartes, cubiertas: p.cubiertas, llaves: p.llaves,
    serviceAlDia: p.serviceAlDia, arreglos: p.arreglos || [], observaciones: p.observaciones, fotos: p.fotos,
    estado: p.estado, peritadoPor: p.peritadoPor, fecha: p.createdAt, motivoNoTomado: p.motivoNoTomado,
    cliente: p.Cliente ? { id: p.Cliente.id, nombre: p.Cliente.nombre } : null, usadoId: p.usadoId,
    cotizadoPor: p.cotizadoPor, cotizadoEn: p.cotizadoEn,
  };
  // El perito solo perita: no ve la toma. El vendedor la ve para pasársela al cliente.
  if (actor.rol !== 'usados') j.toma = p.toma == null ? null : Number(p.toma);
  if (esJefe(actor)) {
    Object.assign(j, {
      valorGuia: p.valorGuia == null ? null : Number(p.valorGuia), fuenteGuia: p.fuenteGuia,
      descuentoPct: p.descuentoPct == null ? null : Number(p.descuentoPct), tomaSugerida: p.tomaSugerida == null ? null : Number(p.tomaSugerida),
    });
  }
  return j;
}

async function listar(actor, filtros = {}) {
  exigir(esJefe(actor) || ['usados', 'vendedor'].includes(actor.rol), 'Tu rol no tiene acceso a los peritajes.');
  const where = {};
  if (filtros.estado) where.estado = String(filtros.estado).split(',');
  if (filtros.clienteId) where.clienteId = Number(filtros.clienteId);
  const q = String(filtros.q || '').trim().replace(/[%_\\]/g, '');
  if (q) {
    const op = sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like;
    where[Op.or] = [{ modelo: { [op]: `%${q}%` } }, { patente: { [op]: `%${q.toUpperCase()}%` } }];
  }
  const include = [{ model: Cliente, attributes: ['id', 'nombre', 'vendedorId'], ...(actor.rol === 'vendedor' ? { where: { vendedorId: actor.id }, required: true } : {}) }];
  const filas = await Peritaje.findAll({ where, include, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 300 });
  return filas.map((p) => vista(p, actor));
}

async function listarFotos(peritajeId) {
  const lista = await Foto.findAll({ where: { peritajeId }, order: [['id', 'ASC']] });
  return lista.map((f) => ({ id: f.id, url: fotos.linkFirmado(f.id), tipo: f.tipoMime, subidaPor: f.subidaPor, fecha: f.createdAt }));
}

async function ficha(id, actor) {
  const p = await buscar(id, actor);
  const j = vista(p, actor);
  j.galeria = await listarFotos(p.id);
  if (esJefe(actor)) j.descuentoVigente = await descuentoVigente();
  return j;
}

async function subirFotos(id, archivos, actor) {
  exigir(esJefe(actor) || actor.rol === 'usados', 'Las fotos del peritaje las suben Usados o Gerencia.');
  const p = await buscar(id, actor);
  if (['Tomado', 'No tomado'].includes(p.estado)) throw new ErrorPeritaje(`El peritaje está "${p.estado}".`);
  if (!archivos?.length) throw new ErrorPeritaje('Elegí al menos una foto.');
  if (p.fotos + archivos.length > MAX_FOTOS) throw new ErrorPeritaje(`Máximo ${MAX_FOTOS} fotos por peritaje.`);
  const revisados = archivos.map((f) => ({ f, tipo: fotos.tipoImagen(f.buffer) }));
  const malos = revisados.filter((x) => !x.tipo).map((x) => x.f.originalname);
  if (malos.length) throw new ErrorPeritaje(`Solo se aceptan fotos JPG, PNG o WEBP: ${malos.join(', ')}`);
  const guardadas = [];
  for (const { f, tipo } of revisados) guardadas.push({ rel: await fotos.guardar(p.id, f.buffer, tipo.ext, 'peritajes'), f, tipo });
  await sequelize.transaction(async (transaction) => {
    for (const g of guardadas) {
      await Foto.create({ peritajeId: p.id, archivo: g.rel, tipoMime: g.tipo.mime, bytes: g.f.size, nombreOriginal: String(g.f.originalname || '').slice(0, 200), subidaPor: actor.nombre }, { transaction });
    }
    await p.update({ fotos: p.fotos + guardadas.length }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Peritaje', accion: 'Fotos del peritaje', detalle: `${describir(p)} · ${guardadas.length} foto(s)` }, { transaction });
    if (p.clienteId) await Evento.create({ clienteId: p.clienteId, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Subió ${guardadas.length} foto(s) al peritaje de su usado ${describir(p)}.` }, { transaction });
  });
  return ficha(p.id, actor);
}

/** Gerencia cotiza: valor de la guía → toma sugerida (−% vigente) → toma final que decide. */
async function cotizar(id, r, actor) {
  exigir(esJefe(actor), 'La toma la cotiza Gerencia.');
  const p = await buscar(id, actor);
  if (!['Pendiente de cotización', 'Cotizado'].includes(p.estado)) throw new ErrorPeritaje(`El peritaje está "${p.estado}".`);
  const valorGuia = num(r.valorGuia);
  if (!(valorGuia > 0)) throw new ErrorPeritaje('Cargá el valor de la guía (ACARA).');
  const fuenteGuia = FUENTES.includes(r.fuenteGuia) ? r.fuenteGuia : 'ACARA';
  const pct = await descuentoVigente();
  const sugerida = tomaSugerida(valorGuia, pct);
  const toma = r.toma === undefined || r.toma === '' || r.toma === null ? sugerida : num(r.toma);
  if (!(toma > 0)) throw new ErrorPeritaje('La toma tiene que ser mayor a cero.');
  const antes = p.toma == null ? null : Number(p.toma);

  await sequelize.transaction(async (transaction) => {
    await p.update({
      valorGuia, fuenteGuia, descuentoPct: pct, tomaSugerida: sugerida, toma, cotizadoPor: actor.nombre, cotizadoEn: new Date(), estado: 'Cotizado',
    }, { transaction });
    const dif = toma === sugerida ? 'igual a la sugerida' : `${toma > sugerida ? 'por encima' : 'por debajo'} de la sugerida (${pesos(sugerida)})`;
    await Auditoria.create({
      usuario: actor.nombre, area: 'Peritaje', accion: antes == null ? 'Toma cotizada' : 'Toma recotizada',
      detalle: `${describir(p)} · guía ${fuenteGuia} ${pesos(valorGuia)} −${pct} % · toma ${antes == null ? '' : `${pesos(antes)} → `}${pesos(toma)}, ${dif}`,
    }, { transaction });
    if (p.clienteId) {
      await Evento.create({ clienteId: p.clienteId, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Gerencia ${antes == null ? 'cotizó' : 'recotizó'} la toma de su ${describir(p)}: ${pesos(toma)}.` }, { transaction });
      await notificar(p.Cliente?.vendedorId, 'Peritaje', `Gerencia ${antes == null ? 'cotizó' : 'recotizó'} la toma del usado de ${p.Cliente?.nombre || 'tu cliente'} (${describir(p)}): ${pesos(toma)}.`, p.clienteId, { transaction });
    }
  });
  return ficha(p.id, actor);
}

async function noTomado(id, r, actor) {
  const p = await buscar(id, actor);
  exigir(esJefe(actor) || (actor.rol === 'vendedor' && p.Cliente?.vendedorId === actor.id), 'Lo marca Gerencia o el vendedor del cliente.');
  if (!['Pendiente de cotización', 'Cotizado'].includes(p.estado)) throw new ErrorPeritaje(`El peritaje está "${p.estado}".`);
  const motivo = texto(r?.motivo, 200);
  if (motivo.length < 3) throw new ErrorPeritaje('Indicá el motivo (por ejemplo, el cliente no aceptó la toma).');
  await sequelize.transaction(async (transaction) => {
    await p.update({ estado: 'No tomado', motivoNoTomado: motivo }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Peritaje', accion: 'Usado no tomado', detalle: `${describir(p)} · ${motivo}` }, { transaction });
    if (p.clienteId) await Evento.create({ clienteId: p.clienteId, tipo: 'SISTEMA', autor: actor.nombre, detalle: `No se toma su ${describir(p)}: ${motivo}.` }, { transaction });
    if (p.Cliente && p.Cliente.vendedorId !== actor.id) await notificar(p.Cliente.vendedorId, 'Peritaje', `${actor.nombre} marcó que no se toma el usado de ${p.Cliente.nombre} (${describir(p)}): ${motivo}.`, p.clienteId, { transaction });
  });
  return ficha(p.id, actor);
}

module.exports = {
  ErrorPeritaje, FUENTES, DESCUENTO_DEFECTO, descuentoVigente, guardarDescuento, tomaSugerida,
  crear, listar, ficha, subirFotos, cotizar, noTomado, describir,
};
