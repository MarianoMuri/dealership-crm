const { Op } = require('sequelize');
const { sequelize, Usuario, Cliente, Evento, Alerta, Auditoria, Derivacion, ORIGENES, MOTIVOS_NO_COMPRA } = require('../db');
const { normalizarCelularAR, errorCelular } = require('../whatsapp/telefono');
const { notificar } = require('../notificaciones');
const { diaLocal } = require('../util/fechas');

class ErrorCliente extends Error {
  constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}

/** Cómo se nombra cada rol en el historial (quién cargó el dato). */
// Quiénes pueden tener clientes propios: los vendedores, y también el gerente y el dueño (atienden los suyos).
const ATIENDEN_CLIENTES = ['vendedor', 'gerente', 'duenio'];
const ROL_NOMBRE = { duenio: 'el Dueño', gerente: 'Gerencia', admin: 'Administración', recepcion: 'Recepción', caja: 'Caja', usados: 'Usados', vendedor: 'el vendedor' };

const VER_TODOS = ['duenio', 'gerente', 'recepcion', 'admin', 'caja', 'usados'];
const ABIERTOS = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada'];
// Con estos estados el cliente sigue siendo de su vendedor: si vuelve a consultar no se crea otro.
const VIGENTES = [...ABIERTOS, 'Reservado'];

const { normalizarPatente } = require('../util/patente');

/** Qué clientes puede ver el usuario: el vendedor, solo los suyos. */
function alcance(usuario) {
  if (usuario.rol === 'vendedor') return { vendedorId: usuario.id };
  if (VER_TODOS.includes(usuario.rol)) return {};
  return { id: -1 };
}

/** Clientes que el vendedor tuvo y pasaron a otro ("dato derivado"): solo para mirar. */
async function derivadosDe(vendedorId) {
  const filas = await Derivacion.findAll({ where: { deVendedorId: vendedorId }, attributes: ['clienteId'], raw: true });
  return [...new Set(filas.map((f) => f.clienteId))];
}
function registrarDerivacion(c, deVendedorId, aVendedorId, actor, motivo, transaction) {
  if (!deVendedorId || deVendedorId === aVendedorId) return null;
  return Derivacion.create({ clienteId: c.id, deVendedorId, aVendedorId, autor: actor.nombre, motivo }, { transaction });
}

async function buscarVisible(usuario, id, opciones = {}) {
  const c = await Cliente.findOne({ where: { id, ...alcance(usuario) }, ...opciones });
  if (!c) throw new ErrorCliente('Cliente inexistente.', 404);
  return c;
}

/**
 * Asignación por turnos: le toca al vendedor activo que hace más tiempo no recibe un cliente.
 * Queda persistido en la base (no se reinicia si se cae el servidor) y es parejo para todos.
 */
async function proximoVendedor(transaction) {
  const vendedores = await Usuario.findAll({ where: { rol: 'vendedor', activo: true }, order: [['id', 'ASC']], transaction });
  if (!vendedores.length) throw new ErrorCliente('No hay vendedores activos para asignar el cliente.', 409);
  const ultimos = await Cliente.findAll({
    attributes: ['vendedorId', [sequelize.fn('MAX', sequelize.col('asignadoEn')), 'ultimo']],
    where: { vendedorId: vendedores.map((v) => v.id) }, group: ['vendedorId'], raw: true, transaction,
  });
  const ultimo = new Map(ultimos.map((u) => [u.vendedorId, new Date(u.ultimo).getTime()]));
  return vendedores.slice().sort((a, b) => (ultimo.get(a.id) || 0) - (ultimo.get(b.id) || 0) || a.id - b.id)[0];
}

async function crear(datos, actor) {
  const nombre = String(datos.nombre || '').trim();
  if (nombre.length < 3) throw new ErrorCliente('Cargá nombre y apellido.');
  // Cargado a mano: 10 números, sin 0, sin 15 y sin espacios ni guiones (ej.: 2915145142).
  const malCel = errorCelular(datos.telefono);
  if (malCel) throw new ErrorCliente(malCel);
  const telefonoNormalizado = normalizarCelularAR(datos.telefono);
  const origen = datos.origen || 'Salón';
  if (!ORIGENES.includes(origen)) throw new ErrorCliente('Origen inválido.');

  // La pregunta del usado es obligatoria: sí o no, nunca "sin responder".
  if (typeof datos.tieneUsado !== 'boolean') throw new ErrorCliente('Falta responder si entrega un usado.');
  let usadoPatente = null;
  if (datos.tieneUsado) {
    usadoPatente = normalizarPatente(datos.usadoPatente);
    if (!usadoPatente) throw new ErrorCliente('Si entrega usado, la patente es obligatoria (AB 123 CD o ABC 123).');
    if (!String(datos.usadoModelo || '').trim()) throw new ErrorCliente('Si entrega usado, cargá modelo y año.');
  }

  // Cliente repetido: no se crea otro. Recepción ve quién lo tiene y lo pasa con "volvió a consultar" (reconsulta).
  const repetido = await Cliente.findOne({ where: { telefonoNormalizado, estado: VIGENTES }, include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }] });
  if (repetido) {
    // El vendedor no puede quedarse con un cliente que ya tiene otro: se lo pasa Recepción ("volvió a consultar").
    if (actor.rol === 'vendedor') {
      const propio = repetido.vendedorId === actor.id;
      throw new ErrorCliente(propio
        ? `${repetido.nombre} ya es tu cliente (${repetido.estado}): trabajalo desde su ficha.`
        : `Ese celular ya es cliente de ${repetido.vendedor?.nombre || 'otro vendedor'}. Pedile a Recepción que lo pase como "volvió a consultar".`, 409, propio ? { clienteId: repetido.id } : {});
    }
    throw new ErrorCliente(`${repetido.nombre} ya es cliente de ${repetido.vendedor?.nombre || 'otro vendedor'}.`, 409, { clienteId: repetido.id, coincidencia: await vistaCoincidencia(repetido) });
  }

  return sequelize.transaction(async (transaction) => {
    // Por si dos personas lo cargan al mismo tiempo.
    const existente = await Cliente.findOne({
      where: { telefonoNormalizado, estado: VIGENTES }, include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }], transaction,
    });
    if (existente) {
      throw new ErrorCliente(`Ese cliente ya existe y lo atiende ${existente.vendedor?.nombre || 'otro vendedor'}.`, 409, { clienteId: existente.id });
    }

    let vendedor;
    if (actor.rol === 'vendedor') {
      vendedor = actor; // lo que carga el vendedor le queda a él
    } else if (datos.vendedorId && ['duenio', 'gerente'].includes(actor.rol)) {
      vendedor = await Usuario.findOne({ where: { id: datos.vendedorId, rol: ATIENDEN_CLIENTES, activo: true }, transaction });
      if (!vendedor) throw new ErrorCliente('El vendedor elegido no existe o está inactivo.');
    } else {
      vendedor = await proximoVendedor(transaction);
    }

    const c = await Cliente.create({
      nombre, telefono: String(datos.telefono).trim(), telefonoNormalizado,
      email: datos.email ? String(datos.email).trim().toLowerCase() : null,
      origen, interes: datos.interes ? String(datos.interes).trim() : null,
      tieneUsado: datos.tieneUsado, usadoPatente, usadoModelo: datos.tieneUsado ? String(datos.usadoModelo).trim() : null,
      estado: 'Lead nuevo', vendedorId: vendedor.id, asignadoEn: new Date(), cargadoPor: actor.nombre,
    }, { transaction });

    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Alta (${origen}). ${actor.rol === 'vendedor' ? `Lo cargó el vendedor ${actor.nombre} y le quedó asignado` : `Lo cargó ${ROL_NOMBRE[actor.rol] || actor.rol} (${actor.nombre}) y se asignó a ${vendedor.nombre}`}.${c.tieneUsado ? ` Declara usado: ${c.usadoModelo} (${c.usadoPatente}).` : ' Sin usado.'}` }, { transaction });
    if (vendedor.id !== actor.id) {
      await notificar(vendedor.id, 'Dato asignado', `${actor.nombre} te asignó 1 oportunidad: ${nombre} (${origen}).`, c.id, { transaction });
    }
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Alta de cliente', detalle: `${nombre} · ${origen} · asignado a ${vendedor.nombre}${c.tieneUsado ? ` · usado ${c.usadoPatente}` : ''}` }, { transaction });
    c.vendedor = vendedor;
    return c;
  });
}

/** Edición de datos. El teléfono y el usado declarado no los toca el vendedor. */
/** A quién se le puede dar un cliente: los vendedores y, después, el gerente y el dueño (con el cargo al lado). */
async function vendedoresActivos() {
  const us = await Usuario.findAll({ where: { rol: ATIENDEN_CLIENTES, activo: true }, attributes: ['id', 'nombre', 'rol'], order: [['nombre', 'ASC']] });
  const cargo = { gerente: 'Gerente', duenio: 'Dueño' };
  return [...us.filter((u) => u.rol === 'vendedor'), ...us.filter((u) => u.rol !== 'vendedor')]
    .map((u) => ({ id: u.id, nombre: cargo[u.rol] ? `${u.nombre} (${cargo[u.rol]})` : u.nombre, rol: u.rol }));
}
async function vistaCoincidencia(c) {
  return {
    cliente: { id: c.id, nombre: c.nombre, telefono: c.telefono, estado: c.estado, interes: c.interes },
    vendedor: c.vendedor ? { id: c.vendedor.id, nombre: c.vendedor.nombre } : null,
    vendedores: await vendedoresActivos(),
  };
}

/**
 * El cliente que vuelve a consultar recibe el mismo tratamiento que un lead nuevo:
 * vuelve a "Lead nuevo", sin próxima acción, y la demora de la atención se cuenta de nuevo.
 * Si ya está reservado o con la venta informada no se toca el estado (hay plata o una unidad de por medio).
 */
const A_LEAD = ['Lead nuevo', 'En seguimiento', 'Próximo a vender'];
function cambiosDeLeadNuevo(c) {
  const ahora = new Date();
  const base = { reconsultaEn: ahora, asignadoEn: ahora, primerContactoEn: null };
  return A_LEAD.includes(c.estado) ? { ...base, estado: 'Lead nuevo', proximoContacto: null, proximaAccion: null } : base;
}

const RECIBEN = ['recepcion', 'gerente', 'duenio'];
/** Al cargar un celular, Recepción ve si ya es cliente de alguien. */
async function coincidencia(telefono, actor) {
  if (!RECIBEN.includes(actor.rol)) throw new ErrorCliente('Tu rol no carga clientes.', 403);
  const tel = normalizarCelularAR(telefono);
  if (!tel) return { coincidencia: null };
  const c = await Cliente.findOne({ where: { telefonoNormalizado: tel, estado: VIGENTES }, include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }], order: [['createdAt', 'DESC']] });
  return { coincidencia: c ? await vistaCoincidencia(c) : null };
}

/**
 * Volvió a consultar un cliente que ya tiene vendedor: no se duplica.
 * Recepción se lo da al mismo vendedor o elige otro, y el cliente entra otra vez en "Leads nuevos".
 * Si cambia de vendedor, queda en el historial y Gerencia recibe un aviso.
 */
async function reconsulta(id, datos, actor) {
  if (!RECIBEN.includes(actor.rol)) throw new ErrorCliente('Tu rol no carga clientes.', 403);
  const c = await Cliente.findByPk(id, { include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }] });
  if (!c || !VIGENTES.includes(c.estado)) throw new ErrorCliente('Cliente inexistente o cerrado: cargalo como cliente nuevo.', 404);
  const origen = datos.origen || 'Salón';
  if (!ORIGENES.includes(origen)) throw new ErrorCliente('Origen inválido.');
  const nuevo = await Usuario.findOne({ where: { id: datos.vendedorId || c.vendedorId, rol: ATIENDEN_CLIENTES, activo: true } });
  if (!nuevo) throw new ErrorCliente('Elegí un vendedor activo.');
  const anterior = c.vendedor;
  const cambia = nuevo.id !== c.vendedorId;
  const interes = String(datos.interes || '').trim().slice(0, 160);
  const comentario = String(datos.comentario || '').trim().replace(/\.+$/, '').slice(0, 500);
  return sequelize.transaction(async (transaction) => {
    const estadoAntes = c.estado;
    if (cambia) await registrarDerivacion(c, c.vendedorId, nuevo.id, actor, 'Volvió a consultar', transaction);
    await c.update({ ...cambiosDeLeadNuevo(c), vendedorId: nuevo.id, ...(interes ? { interes } : {}) }, { transaction });
    const quien = cambia ? `se lo dio a ${nuevo.nombre} (antes lo tenía ${anterior?.nombre || 'nadie'})` : `se lo dio de nuevo a ${nuevo.nombre}`;
    await Evento.create({
      clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre,
      detalle: `Volvió a consultar (${origen}). Lo recibió ${ROL_NOMBRE[actor.rol] || actor.rol} (${actor.nombre}) y ${quien}.${interes ? ` Pregunta por ${interes}.` : ''}${comentario ? ` ${comentario}.` : ''} ${c.estado === 'Lead nuevo' && estadoAntes !== 'Lead nuevo' ? `Vuelve a Lead nuevo (estaba ${estadoAntes}).` : 'Vuelve a Leads nuevos.'}`,
    }, { transaction });
    await notificar(nuevo.id, 'Dato asignado', cambia
      ? `${actor.nombre} te asignó 1 oportunidad: ${c.nombre} volvió a consultar (${origen}).`
      : `${c.nombre} volvió a consultar (${origen}): está otra vez en tus leads nuevos.`, c.id, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Volvió a consultar', detalle: `${c.nombre} · ${origen} · ${cambia ? `${anterior?.nombre || '—'} → ${nuevo.nombre}` : `sigue con ${nuevo.nombre}`}` }, { transaction });
    if (cambia) {
      await Alerta.create({ tipo: 'Cliente pasado a otro vendedor', detalle: `${c.nombre} volvió a consultar y ${actor.nombre} se lo dio a ${nuevo.nombre}. Lo tenía ${anterior?.nombre || 'nadie'} (${c.estado}).` }, { transaction });
    }
    return { cliente: c, vendedor: { id: nuevo.id, nombre: nuevo.nombre }, cambio: cambia };
  });
}

/**
 * Reabrir un caso cerrado ("No compró" o "Dormido"), como en Tecnom.
 * Desde ahí se opera igual que un cliente que entró nuevo: vuelve a "Lead nuevo", la demora se cuenta
 * de nuevo y queda agendada la próxima acción. Recepción, Gerencia y el Dueño eligen el vendedor;
 * el vendedor solo reabre sus propios casos y le quedan a él. Todo queda en el historial.
 */
const REABRIBLES = ['No compró', 'Dormido'];
const REABREN = ['vendedor', 'recepcion', 'gerente', 'duenio'];
async function reabrir(id, datos, actor) {
  if (!REABREN.includes(actor.rol)) throw new ErrorCliente('Tu rol no puede reabrir casos.', 403);
  const c = await buscarVisible(actor, id, { include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }] });
  if (!REABRIBLES.includes(c.estado)) throw new ErrorCliente(`El cliente está "${c.estado}": solo se reabren casos cerrados como "No compró" o "Dormido".`);
  const detalle = String(datos.detalle || '').trim().replace(/\.+$/, '');
  if (detalle.length < 10) throw new ErrorCliente('Indicá la causa o los detalles de la reapertura (mínimo 10 caracteres).');
  const prox = new Date(datos.proximoContacto);
  if (Number.isNaN(prox.getTime()) || prox <= new Date()) throw new ErrorCliente('La próxima acción tiene que tener fecha y hora futuras.');
  const proximaAccion = String(datos.proximaAccion || '').trim().slice(0, 120) || 'Realizar seguimiento';
  const vendedorId = actor.rol === 'vendedor' ? actor.id : Number(datos.vendedorId);
  const nuevo = await Usuario.findOne({ where: { id: vendedorId || -1, rol: ATIENDEN_CLIENTES, activo: true } });
  if (!nuevo) throw new ErrorCliente('Seleccioná el vendedor al que le asignás el caso.');
  // No se duplican datos: si el mismo celular ya tiene un caso abierto, se trabaja ese.
  const otro = c.telefonoNormalizado && await Cliente.findOne({ where: { telefonoNormalizado: c.telefonoNormalizado, estado: VIGENTES, id: { [Op.ne]: c.id } }, include: [{ model: Usuario, as: 'vendedor', attributes: ['nombre'] }] });
  if (otro) throw new ErrorCliente(`Este cliente ya tiene un caso abierto con ${otro.vendedor?.nombre || 'otro vendedor'} (${otro.estado}). Trabajá ese caso.`, 409);

  const anterior = c.vendedor;
  const cambia = nuevo.id !== c.vendedorId;
  const estadoAntes = c.estado;
  const motivoAntes = c.motivoNoCompra;
  const f = (d) => new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' }).format(d);
  return sequelize.transaction(async (transaction) => {
    if (cambia) await registrarDerivacion(c, c.vendedorId, nuevo.id, actor, 'Caso reabierto', transaction);
    const ahora = new Date();
    await c.update({
      estado: 'Lead nuevo', vendedorId: nuevo.id, asignadoEn: ahora, primerContactoEn: null, reconsultaEn: null,
      cerradoEn: null, motivoNoCompra: null, proximoContacto: prox, proximaAccion,
    }, { transaction });
    const asignado = cambia ? `Se asignó a ${nuevo.nombre} (antes lo tenía ${anterior?.nombre || 'nadie'})` : `Sigue con ${nuevo.nombre}`;
    await Evento.create({
      clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre,
      detalle: `Caso reabierto por ${actor.nombre} (estaba ${estadoAntes}${motivoAntes ? ` · ${motivoAntes}` : ''}). Causa: ${detalle}. ${asignado}. Vuelve a Lead nuevo.\nPlanificación: ${f(prox)} · ${proximaAccion}`,
    }, { transaction });
    if (nuevo.id !== actor.id) {
      await notificar(nuevo.id, 'Dato asignado', `${actor.nombre} reabrió el caso de ${c.nombre} y te lo asignó.`, c.id, { transaction });
    }
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Caso reabierto', detalle: `${c.nombre} · estaba ${estadoAntes} · ${cambia ? `${anterior?.nombre || '—'} → ${nuevo.nombre}` : `sigue con ${nuevo.nombre}`}` }, { transaction });
    if (cambia) {
      await Alerta.create({ tipo: 'Cliente pasado a otro vendedor', detalle: `${actor.nombre} reabrió el caso de ${c.nombre} y se lo dio a ${nuevo.nombre}. Lo tenía ${anterior?.nombre || 'nadie'} (${estadoAntes}).` }, { transaction });
    }
    return { cliente: c, vendedor: { id: nuevo.id, nombre: nuevo.nombre }, cambio: cambia };
  });
}

async function editar(id, datos, actor) {
  const c = await buscarVisible(actor, id);
  const esJefe = ['duenio', 'gerente'].includes(actor.rol);
  const puedeDatos = esJefe || actor.rol === 'recepcion';
  const cambios = {};
  const detalle = [];

  if (datos.telefono !== undefined) {
    if (!puedeDatos) throw new ErrorCliente('El teléfono solo lo cambia Recepción o Gerencia.', 403);
    const malCel = errorCelular(datos.telefono);
    if (malCel) throw new ErrorCliente(malCel);
    const n = normalizarCelularAR(datos.telefono);
    if (n !== c.telefonoNormalizado) { cambios.telefono = String(datos.telefono).trim(); cambios.telefonoNormalizado = n; detalle.push(`teléfono ${c.telefono} → ${cambios.telefono}`); }
  }
  if (datos.email !== undefined && puedeDatos) cambios.email = datos.email ? String(datos.email).trim().toLowerCase() : null;
  if (datos.interes !== undefined) cambios.interes = datos.interes ? String(datos.interes).trim() : null;

  if (datos.tieneUsado !== undefined || datos.usadoPatente !== undefined) {
    const quiere = datos.tieneUsado ?? c.tieneUsado;
    if (c.tieneUsado && quiere === false) {
      if (!esJefe) throw new ErrorCliente('El usado declarado no se puede quitar. Pedíselo a Gerencia.', 403);
      Object.assign(cambios, { tieneUsado: false, usadoPatente: null, usadoModelo: null });
      detalle.push(`quitó el usado declarado ${c.usadoPatente}`);
    } else if (quiere) {
      if (c.tieneUsado && !esJefe && !puedeDatos) throw new ErrorCliente('El usado declarado solo lo corrige Recepción o Gerencia.', 403);
      const p = normalizarPatente(datos.usadoPatente ?? c.usadoPatente);
      if (!p) throw new ErrorCliente('Patente inválida (AB 123 CD o ABC 123).');
      const m = String(datos.usadoModelo ?? c.usadoModelo ?? '').trim();
      if (!m) throw new ErrorCliente('Cargá modelo y año del usado.');
      if (p !== c.usadoPatente || m !== c.usadoModelo || !c.tieneUsado) {
        Object.assign(cambios, { tieneUsado: true, usadoPatente: p, usadoModelo: m });
        detalle.push(c.tieneUsado ? `usado ${c.usadoPatente} → ${p}` : `declara usado ${m} (${p})`);
      }
    }
  }

  if (datos.vendedorId !== undefined && Number(datos.vendedorId) !== c.vendedorId) {
    if (!esJefe) throw new ErrorCliente('Solo Gerencia reasigna clientes.', 403);
    const v = await Usuario.findOne({ where: { id: datos.vendedorId, rol: ATIENDEN_CLIENTES, activo: true } });
    if (!v) throw new ErrorCliente('El vendedor elegido no existe o está inactivo.');
    cambios.vendedorId = v.id; cambios.asignadoEn = new Date();
    detalle.push(`reasignado a ${v.nombre}`);
    cambios.deVendedorId = c.vendedorId;
  }

  if (!Object.keys(cambios).length) return c;
  const { deVendedorId } = cambios; delete cambios.deVendedorId;
  await sequelize.transaction(async (transaction) => {
    await c.update(cambios, { transaction });
    if (deVendedorId) await registrarDerivacion(c, deVendedorId, cambios.vendedorId, actor, 'Reasignado por Gerencia', transaction);
    if (detalle.length) {
      await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Datos: ${detalle.join(' · ')}` }, { transaction });
      await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Cliente editado', detalle: `${c.nombre}: ${detalle.join(' · ')}` }, { transaction });
    }
  });
  return c;
}

const TIPOS = ['LLAMADO', 'WHATSAPP', 'MAIL', 'VISITA', 'GENERAL'];
const INTERES_TIPOS = ['0km', 'Usado', 'Sin definir'];
const soloSuVendedor = (actor, c) => {
  if (actor.rol === 'vendedor' && c.vendedorId !== actor.id) throw new ErrorCliente('Cliente inexistente.', 404);
  if (!['vendedor', 'gerente', 'duenio'].includes(actor.rol)) throw new ErrorCliente('Tu rol no puede registrar seguimientos.', 403);
};

/** Necesidades del cliente: texto libre del vendedor (como en Tecnom). Queda en el historial cada cambio. */
const NECESIDADES_MAX = 2000;
async function necesidades(id, texto, actor) {
  const c = await buscarVisible(actor, id);
  soloSuVendedor(actor, c);
  const nuevo = String(texto || '').trim().slice(0, NECESIDADES_MAX) || null;
  if (nuevo === (c.necesidades || null)) return c;
  await sequelize.transaction(async (transaction) => {
    await c.update({ necesidades: nuevo }, { transaction });
    await Evento.create({ clienteId: c.id, tipo: 'GENERAL', autor: actor.nombre, detalle: nuevo ? `Necesidades del cliente: ${nuevo}` : 'Borró las necesidades del cliente.' }, { transaction });
  });
  return c;
}

/** El vendedor registra qué hizo y agenda la próxima acción (obligatoria). */
async function seguimiento(id, datos, actor) {
  const c = await buscarVisible(actor, id);
  soloSuVendedor(actor, c);
  if (!ABIERTOS.includes(c.estado) && !(c.estado === 'Reservado' && c.reconsultaEn)) throw new ErrorCliente(`El cliente está "${c.estado}": no admite seguimientos.`);
  const tipo = datos.tipo || 'GENERAL';
  if (!TIPOS.includes(tipo)) throw new ErrorCliente('Tipo de contacto inválido.');
  const detalle = String(datos.detalle || '').trim();
  if (detalle.length < 10) throw new ErrorCliente('Detallá lo que hablaste con el cliente (mínimo 10 caracteres).');
  const prox = new Date(datos.proximoContacto);
  if (Number.isNaN(prox.getTime()) || prox <= new Date()) throw new ErrorCliente('La próxima acción tiene que tener fecha y hora futuras.');

  const cambios = {
    proximoContacto: prox,
    proximaAccion: String(datos.proximaAccion || 'Realizar seguimiento').trim().slice(0, 120),
    primerContactoEn: c.primerContactoEn || new Date(),
    reconsultaEn: null, // ya lo atendió
  };
  // Qué le interesa: una unidad del stock vigente o "Otro" (lo escribe el vendedor).
  let interesTexto = '';
  if (datos.interesTipo !== undefined && datos.interesTipo !== null && datos.interesTipo !== '') {
    if (!INTERES_TIPOS.includes(datos.interesTipo)) throw new ErrorCliente('Elegí si le interesa un 0km, un usado o sin definir.');
    const interes = String(datos.interes || '').trim().slice(0, 160);
    if (datos.interesTipo !== 'Sin definir' && !interes) throw new ErrorCliente(`Elegí la unidad ${datos.interesTipo === '0km' ? '0km' : 'usada'} que le interesa, o "Otro" y escribila.`);
    cambios.interesTipo = datos.interesTipo;
    cambios.interes = datos.interesTipo === 'Sin definir' ? (interes || c.interes) : interes;
    if (cambios.interes !== c.interes || cambios.interesTipo !== c.interesTipo) interesTexto = ` · Interesado en: ${datos.interesTipo}${cambios.interes ? ` · ${cambios.interes}` : ''}`;
  }
  let necesidadesTexto = '';
  if (typeof datos.necesidades === 'string') {
    const n = datos.necesidades.trim().slice(0, NECESIDADES_MAX) || null;
    if (n !== (c.necesidades || null)) { cambios.necesidades = n; if (n) necesidadesTexto = `\nNecesidades del cliente: ${n}`; }
  }
  if (c.estado === 'Lead nuevo') cambios.estado = 'En seguimiento';
  if (datos.proximoAVender === true && ['Lead nuevo', 'En seguimiento'].includes(c.estado)) cambios.estado = 'Próximo a vender';

  const anterior = c.proximoContacto ? new Date(c.proximoContacto) : null;
  await sequelize.transaction(async (transaction) => {
    await c.update(cambios, { transaction });
    // Queda registrada cada replanificación de la próxima acción, en la misma entrada del historial (como en Tecnom).
    const f = (d) => new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' }).format(d);
    const agenda = anterior
      ? `Replanificación: del ${f(anterior)} al ${f(prox)} · ${cambios.proximaAccion}`
      : `Planificación: ${f(prox)} · ${cambios.proximaAccion}`;
    await Evento.create({ clienteId: c.id, tipo, autor: actor.nombre, detalle: `${detalle}${interesTexto}${necesidadesTexto}\n${agenda}` }, { transaction });
  });
  return c;
}

/** "No compró" exige motivo. Si el cliente tenía usado, la empresa lo llama: ahí puede estar el desvío. */
async function noCompro(id, datos, actor) {
  const c = await buscarVisible(actor, id);
  soloSuVendedor(actor, c);
  if (!ABIERTOS.includes(c.estado)) throw new ErrorCliente(`El cliente está "${c.estado}".`);
  if (!MOTIVOS_NO_COMPRA.includes(datos.motivo)) throw new ErrorCliente('Elegí el motivo de no compra.');
  const comentario = String(datos.comentario || '').trim();
  if (datos.motivo === 'Otro' && comentario.length < 10) throw new ErrorCliente('Si el motivo es "Otro", explicá qué pasó.');

  await sequelize.transaction(async (transaction) => {
    await c.update({ estado: 'No compró', motivoNoCompra: datos.motivo, proximoContacto: null, reconsultaEn: null, cerradoEn: new Date() }, { transaction });
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `No compró · ${datos.motivo}${comentario ? ` · ${comentario}` : ''}` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Marcado como no compró', detalle: `${c.nombre} · ${datos.motivo}` }, { transaction });
    const sospechoso = c.tieneUsado || datos.motivo === 'Vendió su usado por su cuenta';
    if (sospechoso) {
      await Alerta.create({
        tipo: 'No vendido con usado declarado',
        detalle: `${c.nombre} (${c.telefono}) ${c.tieneUsado ? `tenía ${c.usadoModelo} (${c.usadoPatente})` : 'dijo que vendió su usado por su cuenta'} y no compró. Motivo cargado por ${actor.nombre}: ${datos.motivo}. Llamar desde la empresa para confirmar qué hizo con el usado.`,
      }, { transaction });
    }
  });
  return c;
}

/** El vendedor informa la venta. No la cierra: queda pendiente hasta que Caja registre la seña. */
/**
 * "Vendido": el vendedor informa la venta con la unidad (del stock vigente u "Otro"), la fecha de venta
 * (por defecto, el momento) y observaciones opcionales. Queda pendiente hasta que Caja registre la seña.
 */
async function informarVenta(id, datos, actor) {
  const c = await buscarVisible(actor, id);
  soloSuVendedor(actor, c);
  if (!['Lead nuevo', 'En seguimiento', 'Próximo a vender'].includes(c.estado)) throw new ErrorCliente(`El cliente está "${c.estado}".`);
  const unidad = String(datos.unidad || '').trim().slice(0, 160);
  if (!unidad) throw new ErrorCliente('Elegí la unidad vendida, o "Otro" y escribila.');
  const tipo = ['0km', 'Usado'].includes(datos.tipo) ? datos.tipo : null;
  let fecha = new Date();
  if (datos.fecha) {
    fecha = new Date(datos.fecha);
    if (Number.isNaN(fecha.getTime())) throw new ErrorCliente('Fecha de venta inválida.');
    if (fecha.getTime() > Date.now() + 5 * 60 * 1000) throw new ErrorCliente('La fecha de venta no puede ser futura.');
    // El formulario manda la fecha sin segundos: se compara por minuto.
    if (fecha.getTime() < new Date(c.createdAt).getTime() - 60 * 1000) throw new ErrorCliente('La fecha de venta no puede ser anterior al alta del cliente.');
  }
  const observaciones = String(datos.observaciones || '').trim().slice(0, 1990).replace(/[.\s]+$/, '');
  // eslint-disable-next-line global-require
  const titulares = require('../titulares/servicio');
  const cuando = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' }).format(fecha);
  await sequelize.transaction(async (transaction) => {
    // Los datos del titular (y condóminos) quedan cargados para que Administración patente o transfiera.
    await titulares.definirTitulares(c, datos.titulares, actor, transaction);
    // La hoja de preventa (unidad, forma de pago, usado, vendedores, gastos, financiación).
    // eslint-disable-next-line global-require
    await require('../preventas/servicio').guardar(c, datos.preventa, actor, transaction);
    await c.update({ estado: 'Venta informada', proximoContacto: null, reconsultaEn: null, interes: unidad, ...(tipo ? { interesTipo: tipo } : {}) }, { transaction });
    await Evento.create({
      clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre,
      detalle: `Vendido${tipo ? ` (${tipo})` : ''} · ${unidad} · fecha de venta ${cuando}${observaciones ? ` · ${observaciones}` : ''}. Pendiente de seña en Caja.`,
    }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Venta informada', detalle: `${c.nombre} · ${unidad} · pendiente de seña en Caja` }, { transaction });
  });
  return c;
}

/** Tablero del vendedor: los mismos grupos que el prototipo. */
/**
 * No vendidos agrupados por mes (como en Tecnom): cada cliente con sus datos, el motivo y el último evento.
 * Sin vendedor (null): los de todos. Sin fechas: el mes actual y el anterior.
 */
/**
 * Buscador del tablero: por nombre (todas las palabras, en cualquier orden y sin acentos),
 * patente o modelo del usado, o celular (con 3 números o más). Devuelve el filtro, o null si no hay búsqueda.
 */
const esPgB = () => sequelize.getDialect() === 'postgres';
const sinAcentosB = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
const colB = (campo) => (esPgB()
  ? sequelize.fn('translate', sequelize.fn('lower', sequelize.fn('coalesce', sequelize.col(`Cliente.${campo}`), '')), 'áéíóúüñàèìòù', 'aeiouunaeiou')
  : sequelize.fn('lower', sequelize.fn('coalesce', sequelize.col(`Cliente.${campo}`), '')));
function filtroBusqueda(q) {
  const texto = String(q || '').trim().slice(0, 60);
  if (texto.length < 2) return null;
  const digitos = texto.replace(/\D/g, '');
  const palabras = sinAcentosB(texto.toLowerCase()).replace(/[%_\\,.;]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 5);
  const enTexto = palabras.length ? { [Op.and]: palabras.map((w) => ({ [Op.or]: ['nombre', 'usadoPatente', 'usadoModelo'].map((c) => sequelize.where(colB(c), { [Op.like]: `%${w}%` })) })) } : null;
  const enCelular = digitos.length >= 3 && digitos.length === texto.replace(/[\s\-.()+]/g, '').length
    ? { telefonoNormalizado: { [Op.like]: `%${digitos.replace(/^0+/, '')}%` } } : null;
  const partes = [enTexto, enCelular].filter(Boolean);
  return partes.length === 1 ? partes[0] : { [Op.or]: partes };
}

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const CIERRES = {
  no: { estados: ['No compró'], campo: 'cerradoEn' },
  si: { estados: ['Vendido', 'Entregado'], campo: 'vendidoEn' },
};
/** Vendidos ("si") o no vendidos ("no") del período, agrupados por mes. */
async function cerradosPorMes(tipo, vendedorId, { desde, hasta, q } = {}) {
  const { estados, campo } = CIERRES[tipo];
  const ahora = new Date();
  const ini = desde ? new Date(`${desde}T00:00:00-03:00`) : new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth() - 1, 1, 3));
  const fin = hasta ? new Date(new Date(`${hasta}T00:00:00-03:00`).getTime() + 86400000) : new Date(ahora.getTime() + 60000);
  if (Number.isNaN(ini.getTime()) || Number.isNaN(fin.getTime()) || fin <= ini) throw new ErrorCliente('Elegí un rango de fechas válido.');
  const busqueda = filtroBusqueda(q);
  // Con búsqueda se mira toda la historia, no solo los últimos meses.
  const where = { estado: estados, ...(busqueda && !desde ? { [campo]: { [Op.ne]: null } } : { [campo]: { [Op.gte]: ini, [Op.lt]: fin } }) };
  if (vendedorId != null) where.vendedorId = vendedorId; else where.vendedorId = { [Op.ne]: null };
  if (busqueda) where[Op.and] = [busqueda];
  const filas = await Cliente.findAll({
    where, order: [[campo, 'DESC']], limit: 1000,
    attributes: ['id', 'nombre', 'telefono', 'email', 'origen', 'estado', 'motivoNoCompra', 'interes', 'interesTipo', campo],
    include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }],
  });
  const ult = filas.length ? await Evento.findAll({ where: { clienteId: filas.map((c) => c.id) }, order: [['createdAt', 'DESC'], ['id', 'DESC']], attributes: ['clienteId', 'detalle', 'createdAt'] }) : [];
  const meses = new Map();
  for (const c of filas) {
    const d = new Date(new Date(c[campo]).getTime() - 3 * 3600000); // hora de Argentina
    const clave = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!meses.has(clave)) meses.set(clave, { mes: clave, nombre: `${MESES[d.getUTCMonth()]}${d.getUTCFullYear() !== ahora.getUTCFullYear() ? ` ${d.getUTCFullYear()}` : ''}`, clientes: [] });
    const e = ult.find((x) => x.clienteId === c.id);
    meses.get(clave).clientes.push({
      id: c.id, nombre: c.nombre, telefono: c.telefono, email: c.email, origen: c.origen, interes: c.interes, interesTipo: c.interesTipo, estado: c.estado,
      motivo: c.motivoNoCompra, fecha: c[campo], cerradoEn: c[campo], vendedor: c.vendedor ? { id: c.vendedor.id, nombre: c.vendedor.nombre } : null,
      ultimoEvento: e ? { fecha: e.createdAt, detalle: e.detalle } : null,
    });
  }
  const lista = [...meses.values()].map((m) => ({ ...m, cantidad: m.clientes.length }));
  return { desde: busqueda && !desde ? null : ini, hasta: fin, cantidad: filas.length, meses: lista };
}
const noVendidos = (vendedorId, rango) => cerradosPorMes('no', vendedorId, rango);
const vendidosPorMes = (vendedorId, rango) => cerradosPorMes('si', vendedorId, rango);

/** Tablero de un vendedor. Sin vendedor (null): la suma de todos, para Recepción y Gerencia. */
async function tablero(vendedorId, { q } = {}) {
  const todos = vendedorId == null;
  const busqueda = filtroBusqueda(q);
  const clientes = await Cliente.findAll({
    where: { ...(todos ? { vendedorId: { [Op.ne]: null } } : { vendedorId }), ...(busqueda ? { [Op.and]: [busqueda] } : {}) },
    order: [['proximoContacto', 'ASC'], ['asignadoEn', 'ASC']],
    // En el tablero de todos no entran los clientes de quien dejó de trabajar: esos están en "Para reasignar".
    // Con el buscador sí aparecen, para encontrarlos igual.
    include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'], ...(todos && !busqueda ? { where: { activo: true }, required: true } : {}) }],
    attributes: ['id', 'nombre', 'telefono', 'telefonoNormalizado', 'email', 'origen', 'estado', 'tieneUsado', 'usadoPatente', 'usadoModelo', 'asignadoEn', 'reconsultaEn', 'proximoContacto', 'proximaAccion', 'interes', 'interesTipo'],
  });
  const ahora = Date.now();
  const hoy = diaLocal();
  // Los leads que ya tuvieron gestiones cerradas con el mismo celular se marcan (las ve con "Ver coincidencia").
  // También vuelven acá los que volvieron a consultar, hasta que el vendedor los atienda (no se duplican).
  const leadsBase = clientes.filter((c) => c.estado === 'Lead nuevo' || (c.reconsultaEn && VIGENTES.includes(c.estado)));
  const tels = leadsBase.map((c) => c.telefonoNormalizado).filter(Boolean);
  const previos = tels.length ? await Cliente.findAll({
    where: { telefonoNormalizado: tels, estado: { [Op.notIn]: ABIERTOS } },
    attributes: ['id', 'telefonoNormalizado'], raw: true,
  }) : [];
  const leads = leadsBase.map((c) => {
    const j = c.toJSON();
    delete j.telefonoNormalizado;
    j.vendedor = c.vendedor ? { id: c.vendedor.id, nombre: c.vendedor.nombre } : null;
    j.gestionesAnteriores = previos.filter((x) => x.telefonoNormalizado === c.telefonoNormalizado && x.id !== c.id).length;
    j.reconsulta = Boolean(c.reconsultaEn);
    j.desde = c.reconsultaEn || c.asignadoEn; // la demora se cuenta desde que volvió a consultar
    return j;
  });
  // "Oportunidades en seguimiento" y "Próximos a ser vendidos" van separados, con los mismos grupos (como en Tecnom).
  const PROXIMOS = ['Próximo a vender', 'Venta informada', 'Reservado'];
  const seg = clientes.filter((c) => c.estado === 'En seguimiento' && !c.reconsultaEn).map((c) => {
    const j = c.toJSON(); delete j.telefonoNormalizado;
    j.vendedor = c.vendedor ? { id: c.vendedor.id, nombre: c.vendedor.nombre } : null;
    return j;
  });
  const grupo = (lista) => ({ cantidad: lista.length, clientes: lista });
  const porFecha = (lista) => ({
    cantidad: lista.length,
    atrasados: grupo(lista.filter((c) => c.proximoContacto && new Date(c.proximoContacto) < new Date())),
    paraHoy: grupo(lista.filter((c) => c.proximoContacto && diaLocal(c.proximoContacto) === hoy && new Date(c.proximoContacto) >= new Date())),
    proximosDias: grupo(lista.filter((c) => c.proximoContacto && diaLocal(c.proximoContacto) > hoy)),
    sinFecha: grupo(lista.filter((c) => !c.proximoContacto)),
  });
  const proximos = porFecha(clientes.filter((c) => PROXIMOS.includes(c.estado) && !c.reconsultaEn).map((c) => {
    const j = c.toJSON(); delete j.telefonoNormalizado;
    j.vendedor = c.vendedor ? { id: c.vendedor.id, nombre: c.vendedor.nombre } : null;
    return j;
  }));

  const ventas = await Cliente.findAll({
    attributes: ['vendedorId', [sequelize.fn('COUNT', sequelize.col('id')), 'ventas']],
    where: { estado: ['Reservado', 'Vendido', 'Entregado'] }, group: ['vendedorId'], raw: true,
  });
  const activos = await Usuario.findAll({ where: { rol: 'vendedor', activo: true }, attributes: ['id', 'nombre'] });
  const porId = new Map(ventas.map((v) => [v.vendedorId, Number(v.ventas)]));
  const ranking = activos.map((v) => ({ vendedorId: v.id, nombre: v.nombre, ventas: porId.get(v.id) || 0 }))
    .sort((a, b) => b.ventas - a.ventas || a.nombre.localeCompare(b.nombre));

  // Datos derivados: clientes que tenía y pasaron a otro vendedor (últimos 30 días). Los puede mirar, no trabajar.
  const derivs = todos ? [] : await Derivacion.findAll({
    where: { deVendedorId: vendedorId, createdAt: { [Op.gt]: new Date(ahora - 30 * 86400000) } },
    include: [{ model: Cliente, attributes: ['id', 'nombre', 'vendedorId'], include: [{ model: Usuario, as: 'vendedor', attributes: ['nombre'] }] }],
    order: [['createdAt', 'DESC']],
  });
  const vistos = new Set();
  const datosDerivados = derivs.filter((d) => d.Cliente && d.Cliente.vendedorId !== vendedorId && !vistos.has(d.clienteId) && vistos.add(d.clienteId))
    .map((d) => ({ id: d.Cliente.id, nombre: d.Cliente.nombre, a: d.Cliente.vendedor?.nombre || null, en: d.createdAt, motivo: d.motivo }));

  return {
    todos,
    busqueda: busqueda ? String(q).trim() : null,
    noVendidos: await noVendidos(todos ? null : vendedorId, { q }),
    vendidosPorMes: await vendidosPorMes(todos ? null : vendedorId, { q }),
    proximos,
    datosDerivados,
    leadsNuevos: {
      cantidad: leads.length,
      demorados: grupo(leads.filter((c) => ahora - new Date(c.desde) > 3600 * 1000)),
      derivadosRecientemente: grupo(leads.filter((c) => ahora - new Date(c.desde) <= 3600 * 1000)),
    },
    enSeguimiento: {
      cantidad: seg.length,
      atrasados: grupo(seg.filter((c) => c.proximoContacto && new Date(c.proximoContacto) < new Date())),
      paraHoy: grupo(seg.filter((c) => c.proximoContacto && diaLocal(c.proximoContacto) === hoy && new Date(c.proximoContacto) >= new Date())),
      proximosDias: grupo(seg.filter((c) => c.proximoContacto && diaLocal(c.proximoContacto) > hoy)),
    },
    proximosAVender: clientes.filter((c) => ['Próximo a vender', 'Venta informada', 'Reservado'].includes(c.estado)).length,
    vendidos: clientes.filter((c) => ['Vendido', 'Entregado'].includes(c.estado)).length,
    noCompraron: clientes.filter((c) => c.estado === 'No compró').length,
    ranking,
    posicion: todos ? 0 : ranking.findIndex((r) => r.vendedorId === vendedorId) + 1,
  };
}

/**
 * Calendario: la próxima acción que agendó cada vendedor sobre sus clientes abiertos.
 * El vendedor ve solo los suyos; Gerencia y el Dueño ven todos (o los de un vendedor).
 */
const VEN_AGENDA = ['vendedor', 'gerente', 'duenio'];
async function agenda(actor, filtros = {}) {
  if (!VEN_AGENDA.includes(actor.rol)) throw new ErrorCliente('Tu rol no tiene calendario.', 403);
  const desde = new Date(filtros.desde);
  const hasta = new Date(filtros.hasta);
  if (Number.isNaN(desde.getTime()) || Number.isNaN(hasta.getTime()) || hasta <= desde) throw new ErrorCliente('Rango de fechas inválido.');
  if (hasta - desde > 62 * 86400000) throw new ErrorCliente('El rango máximo es de dos meses.');
  const base = { ...alcance(actor), estado: ABIERTOS };
  if (filtros.vendedorId && actor.rol !== 'vendedor') base.vendedorId = Number(filtros.vendedorId);
  const ahora = new Date();
  const filas = await Cliente.findAll({
    where: { ...base, proximoContacto: { [Op.gte]: desde, [Op.lt]: hasta } },
    include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }],
    order: [['proximoContacto', 'ASC']], limit: 1000,
  });
  const atrasados = await Cliente.count({ where: { ...base, proximoContacto: { [Op.lt]: ahora } } });
  // Pruebas de manejo agendadas también van al calendario.
  const { PruebaManejo } = require('../db'); // eslint-disable-line global-require
  const pruebas = await PruebaManejo.findAll({
    where: { estado: 'Agendada', fecha: { [Op.gte]: desde, [Op.lt]: hasta } },
    include: [{ model: Cliente, required: true, where: base, include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }] }],
    order: [['fecha', 'ASC']], limit: 500,
  });
  const vend = (c) => (c.vendedor ? { id: c.vendedor.id, nombre: c.vendedor.nombre } : null);
  return {
    atrasados,
    eventos: [
      ...filas.map((c) => ({
        clienteId: c.id, nombre: c.nombre, estado: c.estado, fecha: c.proximoContacto, accion: c.proximaAccion || 'Realizar seguimiento',
        atrasado: c.proximoContacto < ahora, vendedor: vend(c),
      })),
      ...pruebas.map((p) => ({
        clienteId: p.Cliente.id, nombre: p.Cliente.nombre, estado: p.Cliente.estado, fecha: p.fecha, accion: `Prueba de manejo: ${p.unidad}`,
        atrasado: p.fecha < ahora, vendedor: vend(p.Cliente), prueba: true,
      })),
    ].sort((a, b) => new Date(a.fecha) - new Date(b.fecha)),
  };
}

/**
 * Procesos anteriores del mismo cliente (mismo celular): si antes lo atendió otro vendedor y se cerró,
 * quien lo tiene ahora ve todo lo que pasó. Al vendedor solo se le muestran procesos ya cerrados.
 */
async function procesosAnteriores(c, actor) {
  if (!c.telefonoNormalizado) return [];
  const where = { telefonoNormalizado: c.telefonoNormalizado, id: { [Op.ne]: c.id } };
  if (actor.rol === 'vendedor') where.estado = { [Op.notIn]: ABIERTOS };
  const filas = await Cliente.findAll({
    where,
    include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }, { model: Evento }],
    order: [['createdAt', 'DESC'], [Evento, 'createdAt', 'DESC']],
  });
  return filas.map((p) => ({
    id: p.id, estado: p.estado, motivoNoCompra: p.motivoNoCompra, interes: p.interes, desde: p.createdAt,
    cierre: p.Eventos[0]?.createdAt || p.updatedAt, vendedor: p.vendedor?.nombre || null,
    eventos: p.Eventos.map((e) => ({ id: e.id, tipo: e.tipo, detalle: e.detalle, autor: e.autor, createdAt: e.createdAt })),
  }));
}

/**
 * "Ver cliente": todo el historial, solo lectura. El proceso actual y los anteriores del mismo celular
 * (al vendedor, solo los ya cerrados), cada uno con sus datos y su historial de eventos.
 */
async function perfil(id, actor) {
  const opc = { include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }, { model: Evento }], order: [[Evento, 'createdAt', 'DESC'], [Evento, 'id', 'DESC']] };
  let c; let derivado = null;
  try {
    c = await buscarVisible(actor, id, opc);
  } catch (err) {
    // Dato derivado: el vendedor que lo tenía lo puede mirar, sin cargar nada.
    const d = actor.rol === 'vendedor' ? await Derivacion.findOne({ where: { clienteId: id, deVendedorId: actor.id }, order: [['createdAt', 'DESC']] }) : null;
    if (!d) throw err;
    c = await Cliente.findByPk(id, opc);
    derivado = { a: c.vendedor?.nombre || null, en: d.createdAt, motivo: d.motivo };
  }
  const where = { id: { [Op.ne]: c.id } };
  if (c.telefonoNormalizado) where.telefonoNormalizado = c.telefonoNormalizado; else where.id = -1;
  if (actor.rol === 'vendedor') where.estado = { [Op.notIn]: ABIERTOS };
  const otros = await Cliente.findAll({
    where, include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }, { model: Evento }],
    order: [['createdAt', 'DESC'], [Evento, 'createdAt', 'DESC'], [Evento, 'id', 'DESC']],
  });
  const proceso = (p, actual) => {
    const cerrado = !ABIERTOS.includes(p.estado);
    return {
      id: p.id, actual, estado: p.estado, cerrado, vendedor: p.vendedor?.nombre || null, origen: p.origen,
      desde: p.createdAt, cierre: cerrado ? (p.Eventos[0]?.createdAt || p.updatedAt) : null, motivoNoCompra: p.motivoNoCompra,
      interes: p.interes, interesTipo: p.interesTipo, necesidades: p.necesidades || null, usado: p.tieneUsado ? { modelo: p.usadoModelo, patente: p.usadoPatente } : null,
      proximoContacto: cerrado ? null : p.proximoContacto, proximaAccion: cerrado ? null : p.proximaAccion,
      demoraMin: p.primerContactoEn && p.asignadoEn ? Math.max(0, Math.round((new Date(p.primerContactoEn) - new Date(p.asignadoEn)) / 60000)) : null,
      consulta: p.consulta || null,
      eventos: p.Eventos.map((e) => ({ id: e.id, tipo: e.tipo, detalle: e.detalle, autor: e.autor, createdAt: e.createdAt })),
    };
  };
  const procesos = [proceso(c, true), ...otros.map((p) => proceso(p, false))];
  // eslint-disable-next-line global-require
  const g = await require('../gestiones/servicio').deCliente(procesos.map((p) => p.id));
  for (const p of procesos) Object.assign(p, { presupuestos: g.presupuestos[p.id], pruebas: g.pruebas[p.id], adjuntos: g.adjuntos[p.id] });
  return {
    derivado, soloLectura: Boolean(derivado),
    cliente: { id: c.id, nombre: c.nombre, telefono: c.telefono, email: c.email },
    resumen: {
      procesos: procesos.length,
      comprados: procesos.filter((p) => ['Reservado', 'Vendido', 'Entregado'].includes(p.estado)).length,
      presupuestos: procesos.reduce((n, p) => n + p.presupuestos.length, 0),
      pruebas: procesos.reduce((n, p) => n + p.pruebas.filter((x) => x.estado === 'Realizada').length, 0),
      adjuntos: procesos.reduce((n, p) => n + p.adjuntos.length, 0),
    },
    procesos,
  };
}

// ---------- Cuando un usuario deja de trabajar ----------
// Sus clientes abiertos quedan para Recepción, que los reparte. Cada uno sigue en el mismo lugar con el
// trabajador nuevo: un lead nuevo sigue en "Leads nuevos" y una oportunidad en seguimiento sigue en seguimiento,
// con la misma próxima acción.
const PUEDEN_RECIBIR = ['vendedor', 'gerente', 'duenio'];
const fechaCorta = (d) => new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);

/** Se llama al desactivar un usuario (dentro de la misma transacción). Devuelve cuántos clientes quedan para reasignar. */
async function alDejarDeTrabajar(usuario, actor, transaction) {
  const clientes = await Cliente.findAll({ where: { vendedorId: usuario.id, estado: VIGENTES }, attributes: ['id', 'nombre', 'estado'], transaction });
  if (!clientes.length) return 0;
  for (const c of clientes) {
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `${usuario.nombre} dejó de trabajar: el cliente queda en Recepción para pasárselo a otro (estaba "${c.estado}").` }, { transaction });
  }
  await Alerta.create({ tipo: 'Clientes para reasignar', detalle: `${usuario.nombre} dejó de trabajar y tenía ${clientes.length} cliente(s) abiertos. Recepción los tiene que pasar a otros vendedores.` }, { transaction });
  const recepcion = await Usuario.findAll({ where: { rol: 'recepcion', activo: true }, attributes: ['id'], transaction });
  for (const r of recepcion) {
    await notificar(r.id, 'Para reasignar', `${usuario.nombre} dejó de trabajar: tenés ${clientes.length} cliente(s) para pasar a otros vendedores.`, null, { transaction });
  }
  return clientes.length;
}

/** Clientes abiertos de usuarios que ya no trabajan: los ve Recepción (y Gerencia) para repartirlos. */
async function paraReasignar(actor) {
  if (!RECIBEN.includes(actor.rol)) throw new ErrorCliente('Tu rol no reasigna clientes.', 403);
  const cs = await Cliente.findAll({
    where: { estado: VIGENTES },
    include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'], where: { activo: false }, required: true }],
    attributes: ['id', 'nombre', 'telefono', 'estado', 'interes', 'proximoContacto', 'proximaAccion', 'asignadoEn'],
    order: [['nombre', 'ASC']],
  });
  // Primero los leads nuevos, después los que estaban en seguimiento y así (el mismo orden del embudo).
  cs.sort((a, b) => VIGENTES.indexOf(a.estado) - VIGENTES.indexOf(b.estado));
  return cs.map((c) => ({
    id: c.id, nombre: c.nombre, telefono: c.telefono, estado: c.estado, interes: c.interes,
    proximoContacto: c.proximoContacto, proximaAccion: c.proximaAccion, loTenia: { id: c.vendedor.id, nombre: c.vendedor.nombre },
  }));
}

/** Recepción (o Gerencia) se los pasa a otro: siguen en el mismo estado y con la misma próxima acción. */
async function reasignar(ids, vendedorId, actor) {
  if (!RECIBEN.includes(actor.rol)) throw new ErrorCliente('Tu rol no reasigna clientes.', 403);
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Boolean))].slice(0, 500);
  if (!lista.length) throw new ErrorCliente('Elegí al menos un cliente.');
  const nuevo = await Usuario.findOne({ where: { id: Number(vendedorId) || -1, rol: PUEDEN_RECIBIR, activo: true } });
  if (!nuevo) throw new ErrorCliente('Elegí a quién se los pasás (un vendedor activo).');
  return sequelize.transaction(async (transaction) => {
    const cs = await Cliente.findAll({
      where: { id: lista, estado: VIGENTES },
      include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre', 'activo'] }], transaction,
    });
    if (cs.length !== lista.length || cs.some((c) => c.vendedor?.activo)) {
      throw new ErrorCliente('Alguno de los clientes ya no está para reasignar (lo tiene un vendedor activo o se cerró). Actualizá la lista.', 409);
    }
    const porEstado = {};
    for (const c of cs) {
      const anterior = c.vendedor;
      // Un lead nuevo empieza a contar la demora desde que lo recibe el nuevo; lo demás queda igual.
      await c.update({ vendedorId: nuevo.id, ...(c.estado === 'Lead nuevo' ? { asignadoEn: new Date() } : {}) }, { transaction });
      await registrarDerivacion(c, anterior.id, nuevo.id, actor, 'Dejó de trabajar', transaction);
      const sigue = c.estado === 'Lead nuevo' ? 'Sigue en Leads nuevos'
        : `Sigue "${c.estado}"${c.proximoContacto ? ` con la próxima acción del ${fechaCorta(c.proximoContacto)}${c.proximaAccion ? ` (${c.proximaAccion})` : ''}` : ''}`;
      await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `${ROL_NOMBRE[actor.rol] || actor.rol} (${actor.nombre}) se lo pasó a ${nuevo.nombre}: lo tenía ${anterior.nombre}, que dejó de trabajar. ${sigue}.` }, { transaction });
      porEstado[c.estado] = (porEstado[c.estado] || 0) + 1;
    }
    const resumen = Object.entries(porEstado).map(([e, n]) => `${n} ${e === 'Lead nuevo' ? 'en Leads nuevos' : `en "${e}"`}`).join(', ');
    await notificar(nuevo.id, 'Dato asignado', `${actor.nombre} te pasó ${cs.length} cliente(s) de ${[...new Set(cs.map((c) => c.vendedor.nombre))].join(' y ')}: ${resumen}.`, cs.length === 1 ? cs[0].id : null, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Reasignación por baja', detalle: `${cs.length} cliente(s) → ${nuevo.nombre} (${resumen})` }, { transaction });
    return { reasignados: cs.length, vendedor: { id: nuevo.id, nombre: nuevo.nombre }, resumen };
  });
}

module.exports = { necesidades, filtroBusqueda, alDejarDeTrabajar, paraReasignar, reasignar, ATIENDEN_CLIENTES, reabrir, REABRIBLES, vendedoresActivos, noVendidos, vendidosPorMes, derivadosDe, proximoVendedor, coincidencia, reconsulta, cambiosDeLeadNuevo, VIGENTES, perfil, agenda, procesosAnteriores, ErrorCliente, alcance, buscarVisible, crear, editar, seguimiento, noCompro, informarVenta, tablero, normalizarPatente };
