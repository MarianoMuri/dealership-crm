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
const MAX_ITEMS = 10;
const limpioTxt = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);

/** Unidad actual del cliente (la que entrega). null = no tiene. */
function leerUsadoCliente(d) {
  if (!d || d.noTiene) return null;
  const u = {
    marca: limpioTxt(d.marca, 40), modelo: limpioTxt(d.modelo, 80), anio: d.anio ? Number(d.anio) : null,
    km: d.km !== undefined && d.km !== '' && d.km !== null ? Number(d.km) : null, dominio: limpioTxt(d.dominio, 12)?.toUpperCase() || null,
    permuta: d.permuta === true, otros: limpioTxt(d.otros, 300),
  };
  if (!u.modelo && !u.dominio) throw new ErrorCliente('Unidad actual del cliente: cargá al menos modelo o dominio, o marcá que no tiene.');
  if (u.anio !== null && (!Number.isInteger(u.anio) || u.anio < 1950 || u.anio > new Date().getFullYear() + 1)) throw new ErrorCliente('Año de la unidad actual inválido.');
  if (u.km !== null && (!Number.isFinite(u.km) || u.km < 0)) throw new ErrorCliente('Kilómetros inválidos.');
  return u;
}

/**
 * Presupuesto con una o varias unidades del mismo tipo (0km, usados o plan de ahorro) para que el cliente compare.
 * - El precio de las unidades del stock sale del stock: el vendedor no lo puede cambiar.
 * - La toma del usado del cliente (si es permuta) no puede superar la que cotizó Gerencia en el peritaje.
 * - Sin bonificaciones: se presupuesta a precio de lista; el precio final lo ponen Gerencia o el Dueño al cerrar el negocio.
 */
async function crearPresupuesto(clienteId, datos, actor) {
  const c = await clienteQueAtiende(clienteId, actor);
  if (!ABIERTOS.includes(c.estado)) throw new ErrorCliente('El cliente está cerrado: no se le pueden hacer presupuestos.', 409);
  const tipo = ['0km', 'Usado', 'Plan de Ahorro'].includes(datos.unidadTipo) ? datos.unidadTipo : null;
  if (!tipo) throw new ErrorCliente('Seleccioná un tipo de unidad: 0km, usado o plan de ahorro.');
  const entrada = Array.isArray(datos.items) ? datos.items : [];
  if (!entrada.length) throw new ErrorCliente('Seleccioná al menos una unidad para presupuestar.');
  if (entrada.length > MAX_ITEMS) throw new ErrorCliente(`Hasta ${MAX_ITEMS} unidades por presupuesto.`);

  const items = [];
  const vistos = new Set();
  for (const it of entrada) {
    let unidad; let precio; let unidadId = null;
    if (it.unidadId && tipo !== 'Plan de Ahorro') {
      const u = await (tipo === '0km' ? Unidad : Usado).findByPk(it.unidadId);
      if (!u || u.precio == null) throw new ErrorCliente('Una de las unidades no existe o no tiene precio publicado.');
      if (vistos.has(u.id)) throw new ErrorCliente('Hay una unidad repetida.');
      vistos.add(u.id);
      unidad = tipo === '0km' ? `${u.modelo}${u.version ? ` ${u.version}` : ''} ${u.color}` : `${u.modelo}${u.anio ? ` ${u.anio}` : ''} (${u.patente})`;
      precio = Number(u.precio); unidadId = u.id;
    } else {
      unidad = texto(it.unidad, 200);
      if (!unidad) throw new ErrorCliente('Escribí cuál es la unidad que no está en stock.');
      precio = monto(it.precio, `Precio de ${unidad}`);
    }
    if (!(precio > 0)) throw new ErrorCliente(`Falta el precio de ${unidad}.`);
    if (monto(it.bonificacion, 'Bonificación') > 0) throw new ErrorCliente('El presupuesto va a precio de lista: el precio final lo ponen Gerencia o el Dueño al cerrar el negocio.');
    const bonificacion = 0;
    items.push({ unidadId, unidad, precio, bonificacion, deStock: Boolean(unidadId) });
  }

  const usadoCliente = leerUsadoCliente(datos.usadoCliente);
  const tomaUsado = usadoCliente?.permuta ? monto(datos.tomaUsado, 'Valor de toma') : 0;
  if (tomaUsado > 0) {
    const p = await Peritaje.findOne({ where: { clienteId: c.id, estado: ['Cotizado', 'Tomado'] }, order: [['cotizadoEn', 'DESC']] });
    if (!p || p.toma == null) throw new ErrorCliente('Para poner el valor de toma, el usado tiene que estar peritado y cotizado por Gerencia.', 409);
    if (tomaUsado > Number(p.toma)) throw new ErrorCliente(`El valor de toma no puede superar el que cotizó Gerencia (${pesos(p.toma)}).`, 409);
  }
  const anticipo = monto(datos.anticipo, 'Anticipo');
  const menor = Math.min(...items.map((i) => i.precio - i.bonificacion - tomaUsado));
  if (menor < 0) throw new ErrorCliente('El valor de toma supera el precio de una de las unidades.');
  if (anticipo > menor) throw new ErrorCliente('El anticipo no puede superar lo que queda a pagar.');
  const tipoOperacion = datos.tipoOperacion ? String(datos.tipoOperacion) : null;
  if (tipoOperacion && !['Contado', 'Financiado', 'Contado y financiado', 'Leasing'].includes(tipoOperacion)) throw new ErrorCliente('Tipo de operación inválido.');

  const hoy = new Date().toISOString().slice(0, 10);
  const validoHasta = datos.validoHasta || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validoHasta) || validoHasta < hoy) throw new ErrorCliente('La validez tiene que ser hoy o una fecha futura.');
  const condiciones = datos.condiciones == null ? null : String(datos.condiciones).trim().slice(0, 4000) || null;

  return sequelize.transaction(async (transaction) => {
    const resumen = items.map((i) => i.unidad).join(' / ').slice(0, 250);
    const bonifMax = Math.max(...items.map((i) => i.bonificacion));
    const p = await Presupuesto.create({
      numero: `tmp-${crypto.randomUUID().slice(0, 12)}`, clienteId: c.id, unidad: resumen, unidadTipo: tipo, items, precio: items.length === 1 ? items[0].precio : null,
      bonificacion: bonifMax, usadoCliente, tomaUsado, anticipo, formaPago: tipoOperacion, validoHasta, observaciones: condiciones, autor: actor.nombre,
    }, { transaction });
    await p.update({ numero: `P-${String(p.id).padStart(6, '0')}` }, { transaction });
    const lineas = items.map((i) => `${i.unidad}${i.deStock ? '' : ' (no está en stock)'}: ${pesos(i.precio)}${i.bonificacion ? ` − bonif. ${pesos(i.bonificacion)}` : ''}${tomaUsado ? ` − toma ${pesos(tomaUsado)}` : ''} = ${pesos(i.precio - i.bonificacion - tomaUsado)}`);
    const extra = [];
    if (tipoOperacion) extra.push(tipoOperacion);
    if (anticipo) extra.push(`anticipo ${pesos(anticipo)}`);
    if (usadoCliente) extra.push(`unidad actual: ${[usadoCliente.marca, usadoCliente.modelo, usadoCliente.anio].filter(Boolean).join(' ')}${usadoCliente.dominio ? ` (${usadoCliente.dominio})` : ''} · ${usadoCliente.permuta ? 'permuta' : 'no permuta'}`);
    else extra.push('sin unidad actual');
    extra.push(`válido hasta ${fechaAR(`${validoHasta}T12:00:00Z`, false)}`);
    await Evento.create({
      clienteId: c.id, tipo: 'GENERAL', autor: actor.nombre,
      detalle: `Presupuesto ${p.numero} (${tipo}, ${items.length} unidad${items.length === 1 ? '' : 'es'}) · ${extra.join(' · ')}\n${lineas.join('\n')}${condiciones ? `\nCondiciones: ${condiciones.replace(/\s*\n\s*/g, ' ')}` : ''}`,
    }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Cliente', accion: 'Presupuesto', detalle: `${p.numero} · ${c.nombre} · ${resumen}` }, { transaction });
    return vistaPresupuesto(p);
  });
}

/**
 * Mensaje para el cliente: va el link al presupuesto (como en Tecnom), no el texto largo.
 * Cada vez que lo abre, le llega el aviso al vendedor.
 */
function mensajePresupuesto(p, cliente, empresa) {
  const v = vistaPresupuesto(p);
  const unidades = v.items.length === 1 ? v.items[0].unidad : `${v.items.length} unidades`;
  return [
    `Hola ${cliente.nombre.split(' ')[0]}, te paso el presupuesto ${v.numero} de ${empresa} (${unidades}).`,
    `Lo podés ver acá: ${v.link}`,
    `Válido hasta el ${fechaAR(`${v.validoHasta}T12:00:00Z`, false)}. Cualquier consulta, respondeme por acá.`,
    v.autor,
  ].join('\n\n');
}

/** Enviar el presupuesto: por mail lo manda el sistema; por WhatsApp devuelve el mensaje para que el vendedor lo mande desde su teléfono. */
async function enviarPresupuesto(clienteId, presupuestoId, canal, actor) {
  const c = await clienteQueAtiende(clienteId, actor);
  const p = await Presupuesto.findOne({ where: { id: presupuestoId, clienteId: c.id } });
  if (!p) throw new ErrorCliente('Presupuesto inexistente.', 404);
  if (!['email', 'whatsapp', 'imprimir'].includes(canal)) throw new ErrorCliente('Canal inválido.');
  // eslint-disable-next-line global-require
  const k = await require('../presupuestos/publico').datosConcesionaria();
  const textoMsj = mensajePresupuesto(p, c, k.nombre);
  let resultado = {};
  if (canal === 'email') {
    if (!c.email) throw new ErrorCliente('El cliente no tiene mail cargado.');
    const link = linkPresupuesto(p.token);
    // eslint-disable-next-line global-require
    const r = await require('../mail').enviarMail({
      para: c.email, asunto: `Presupuesto ${p.numero} · ${k.nombre}`, texto: textoMsj,
      parrafos: textoMsj.split('\n\n').filter((l) => !l.startsWith('Lo podés ver acá')), boton: { texto: 'Ver el presupuesto', url: link },
    });
    if (!r.enviado) throw new ErrorCliente('No se pudo mandar el mail. Probá de nuevo más tarde.', 502);
  } else if (canal === 'whatsapp') {
    const tel = String(c.telefonoNormalizado || '').replace(/\D/g, '');
    resultado = { link: `https://wa.me/${tel}?text=${encodeURIComponent(textoMsj)}` };
  }
  const como = { email: `por mail a ${c.email}`, whatsapp: 'por WhatsApp', imprimir: 'impreso' }[canal];
  await Evento.create({ clienteId: c.id, tipo: canal === 'email' ? 'MAIL' : canal === 'whatsapp' ? 'WHATSAPP' : 'GENERAL', autor: actor.nombre, detalle: `Presupuesto ${p.numero} enviado ${como}.` });
  return { ...resultado, texto: textoMsj };
}

// ---------- Pruebas de manejo ----------
/**
 * Prueba de manejo de una de las unidades ofrecidas (o del stock, o "Otro").
 * También se registra cuando se ofreció y el cliente no la quiso, o la unidad no estaba disponible.
 * Todo queda en el historial que ven todos en "Ver cliente".
 */
const OFRECIDA = { 'No aceptada': 'el cliente no la quiso', 'No disponible': 'la unidad no estaba disponible' };
async function agendarPrueba(clienteId, datos, actor) {
  const c = await clienteQueAtiende(clienteId, actor);
  if (!ABIERTOS.includes(c.estado)) throw new ErrorCliente('El cliente está cerrado.', 409);
  let unidad = texto(datos.unidad, 200);
  if (datos.unidadId && ['0km', 'Usado'].includes(datos.unidadTipo)) {
    const u = await (datos.unidadTipo === '0km' ? Unidad : Usado).findByPk(datos.unidadId);
    if (!u) throw new ErrorCliente('La unidad no existe.');
    unidad = datos.unidadTipo === '0km' ? `${u.modelo}${u.version ? ` ${u.version}` : ''} ${u.color}` : `${u.modelo}${u.anio ? ` ${u.anio}` : ''} (${u.patente})`;
  }
  const obs = texto(datos.observaciones);
  if (OFRECIDA[datos.resultado]) {
    return sequelize.transaction(async (transaction) => {
      const p = await PruebaManejo.create({ clienteId: c.id, unidad: unidad || 'Sin especificar', fecha: new Date(), estado: datos.resultado, observaciones: obs, resultado: OFRECIDA[datos.resultado], autor: actor.nombre }, { transaction });
      await Evento.create({ clienteId: c.id, tipo: 'GENERAL', autor: actor.nombre, detalle: `Prueba de manejo ofrecida${unidad ? ` (${unidad})` : ''}: ${OFRECIDA[datos.resultado]}${obs ? ` · ${obs}` : ''}.` }, { transaction });
      return p;
    });
  }
  if (!unidad) throw new ErrorCliente('Elegí la unidad de la prueba.');
  const fecha = new Date(datos.fecha);
  if (Number.isNaN(fecha.getTime())) throw new ErrorCliente('Fecha inválida.');
  if (fecha < Date.now() - 12 * 3600000) throw new ErrorCliente('La fecha no puede ser anterior a hoy.');
  return sequelize.transaction(async (transaction) => {
    const p = await PruebaManejo.create({ clienteId: c.id, unidad, fecha, observaciones: obs, autor: actor.nombre }, { transaction });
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

const linkPresupuesto = (token) => `${config.appUrl.replace(/\/$/, '')}/p/${token}`;

function vistaPresupuesto(p) {
  const j = p.toJSON ? p.toJSON() : { ...p };
  if (j.token) j.link = linkPresupuesto(j.token);
  for (const k of ['bonificacion', 'tomaUsado', 'anticipo']) j[k] = Number(j[k]);
  // Los de la primera versión tenían una sola unidad.
  const items = (j.items && j.items.length) ? j.items : [{ unidadId: null, unidad: j.unidad, precio: Number(j.precio), bonificacion: j.bonificacion }];
  j.items = items.map((i) => {
    const aPagar = Number(i.precio) - Number(i.bonificacion || 0) - j.tomaUsado;
    return { ...i, precio: Number(i.precio), bonificacion: Number(i.bonificacion || 0), aPagar, saldo: aPagar - j.anticipo };
  });
  return j;
}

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
  vistaPresupuesto, linkPresupuesto,
  crearPresupuesto, enviarPresupuesto, agendarPrueba, cerrarPrueba, subirAdjuntos, gestiones, deCliente, firmaAdjuntoValida, MAX_MB, tipoArchivo,
};
