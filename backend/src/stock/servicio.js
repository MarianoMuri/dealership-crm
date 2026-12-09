const { Op } = require('sequelize');
const {
  sequelize, Cliente, Evento, Unidad, Usado, CambioPrecio, Gasto, Foto, Alerta, Auditoria, Peritaje, TITULAR_08, ORIGEN_USADO,
} = require('../db');
const fotos = require('./fotos');
const { normalizarPatente } = require('../util/patente');

class ErrorStock extends Error {
  constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}

const JEFES = ['duenio', 'gerente'];
const esJefe = (a) => JEFES.includes(a.rol);
const exigir = (cond, mensaje = 'Tu rol no puede hacer esta acción.') => { if (!cond) throw new ErrorStock(mensaje, 403); };
const pesos = (n) => '$' + Math.round(Number(n)).toLocaleString('es-AR');
const num = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[$\s.]/g, '').replace(',', '.')));
const DIA = 86400000;
const MAX_IMPORT = 500;

/** Quién ve costos, gastos y márgenes. El vendedor, Recepción y Caja ven solo el precio. */
const veCostos = (a, tipo) => esJefe(a) || (tipo === '0km' ? a.rol === 'admin' : a.rol === 'usados');

const Modelo = (tipo) => (tipo === '0km' ? Unidad : Usado);
const describir = (tipo, u) => (tipo === '0km' ? `${u.modelo}${u.version ? ' ' + u.version : ''} ${u.color} (VIN ${u.vin})` : `${u.modelo} (${u.patente})`);

async function buscar(tipo, id, opciones = {}) {
  if (!['0km', 'usado'].includes(tipo)) throw new ErrorStock('Tipo de unidad inválido.', 404);
  const u = await Modelo(tipo).findByPk(id, opciones);
  if (!u) throw new ErrorStock('Unidad inexistente.', 404);
  return u;
}

// ---------- Validación (compartida entre alta manual e importación) ----------

function validar0km(r, seen) {
  const e = [];
  const vin = String(r.vin || '').toUpperCase().replace(/\s/g, '');
  if (!vin) e.push('Falta el VIN');
  else if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) e.push('El VIN tiene que tener 17 caracteres (sin I, O ni Q)');
  else if (seen.has(vin)) e.push('VIN repetido en el archivo');
  if (vin) seen.add(vin);
  for (const [k, l] of [['motor', 'el motor'], ['modelo', 'el modelo'], ['color', 'el color']]) if (!String(r[k] || '').trim()) e.push(`Falta ${l}`);
  const precio = num(r.precio);
  if (!(precio > 0)) e.push('El precio de lista tiene que ser mayor a cero');
  const costo = r.costo === undefined || r.costo === '' ? null : num(r.costo);
  if (costo !== null && !(costo > 0)) e.push('El costo no es un número válido');
  const anio = r.anio === undefined || r.anio === '' ? null : Number(r.anio);
  if (anio !== null && !(anio >= 2000 && anio <= new Date().getFullYear() + 1)) e.push('Año inválido');
  const cat = String(r.categoria || '').trim();
  const categoria = !cat ? 'Auto' : /util/i.test(cat) ? 'Utilitario' : /auto/i.test(cat) ? 'Auto' : null;
  if (!categoria) e.push('Categoría: "Auto" o "Utilitario"');
  return {
    errores: e,
    datos: { vin, motor: String(r.motor || '').trim(), modelo: String(r.modelo || '').trim(), version: String(r.version || '').trim() || null, categoria, color: String(r.color || '').trim(), anio, costo, precio },
  };
}

function validarUsado(r, seen) {
  const e = [];
  const patente = normalizarPatente(r.patente);
  if (!patente) e.push('Patente inválida (AB 123 CD o ABC 123)');
  else if (seen.has(patente)) e.push('Patente repetida en el archivo');
  if (patente) seen.add(patente);
  if (!String(r.modelo || '').trim()) e.push('Falta el modelo');
  const anio = Number(r.anio);
  if (!(anio >= 1980 && anio <= new Date().getFullYear() + 1)) e.push('Año inválido');
  const km = Number(r.km);
  if (!(km >= 0) || r.km === '' || r.km === undefined) e.push('Faltan los km');
  const costo = num(r.costo); const mercado = num(r.mercado);
  if (!(costo > 0)) e.push('Falta el valor de toma');
  if (!(mercado > 0)) e.push('Falta el precio de mercado');
  const origen = r.origen || 'Compra directa';
  if (!ORIGEN_USADO.includes(origen)) e.push('Origen inválido');
  const titular08 = r.titular08 || 'Sin 08 todavía';
  if (!TITULAR_08.includes(titular08)) e.push('"08 a nombre de" inválido');
  // Si no está a nombre de la concesionaria, hay que decir a nombre de quién está.
  const titularNombre = titular08 === 'Concesionaria' ? null : String(r.titularNombre || '').trim();
  if (titular08 !== 'Concesionaria' && (!titularNombre || titularNombre.length < 3)) e.push('Indicá a nombre de quién está el usado');
  return {
    errores: e,
    datos: { patente, modelo: String(r.modelo || '').trim(), anio, km, color: String(r.color || '').trim() || null, costo, mercado, origen, titular08, titularNombre },
  };
}

async function duplicados0km(vins, transaction) {
  const ya = await Unidad.findAll({ where: { vin: vins }, attributes: ['vin'], transaction });
  return new Set(ya.map((u) => u.vin));
}
async function duplicadosUsados(patentes, transaction) {
  const ya = await Usado.findAll({ where: { patente: patentes, estado: { [Op.ne]: 'Vendido' } }, attributes: ['patente'], transaction });
  return new Set(ya.map((u) => u.patente));
}

// ---------- Alta de 0km ----------

async function crear0km(datos, actor, transaction) {
  const u = await Unidad.create({ ...datos, estado: 'Pendiente de recepción', cargadaPor: actor.nombre }, { transaction });
  await CambioPrecio.create({ tipo: '0km', unidadId: u.id, de: null, a: u.precio, motivo: 'Precio de alta', estado: 'aplicado', pedidoPor: actor.nombre }, { transaction });
  return u;
}

async function alta0km(r, actor) {
  exigir(actor.rol === 'admin' || esJefe(actor), 'El alta de 0km la hace Administración.');
  const { errores, datos } = validar0km(r, new Set());
  if (errores.length) throw new ErrorStock(errores[0], 400, { errores });
  return sequelize.transaction(async (transaction) => {
    if ((await duplicados0km([datos.vin], transaction)).size) throw new ErrorStock('Ese VIN ya está cargado.', 409);
    const u = await crear0km(datos, actor, transaction);
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Alta de 0km', detalle: `${describir('0km', u)} · ${pesos(u.precio)}` }, { transaction });
    return u;
  });
}

/**
 * Importación desde Excel: el frontend lee el archivo y manda las filas.
 * Con confirmar=false solo valida (vista previa). Con confirmar=true importa las filas sin errores, todo en una transacción.
 */
async function importar(tipo, filas, confirmar, actor) {
  // La carga de usados por Excel trae valores de toma: la hace Gerencia.
  exigir(tipo === '0km' ? actor.rol === 'admin' || esJefe(actor) : esJefe(actor), tipo === '0km' ? 'El alta de 0km la hace Administración.' : 'La carga de usados por Excel (con valores de toma) la hace Gerencia.');
  if (!Array.isArray(filas) || !filas.length) throw new ErrorStock('El archivo no tiene filas.');
  if (filas.length > MAX_IMPORT) throw new ErrorStock(`Máximo ${MAX_IMPORT} filas por archivo.`);

  const seen = new Set();
  const revisadas = filas.map((r, i) => ({ fila: i + 2, ...(tipo === '0km' ? validar0km(r, seen) : validarUsado(r, seen)) }));
  const claves = revisadas.map((f) => (tipo === '0km' ? f.datos.vin : f.datos.patente)).filter(Boolean);
  const ya = tipo === '0km' ? await duplicados0km(claves) : await duplicadosUsados(claves);
  for (const f of revisadas) {
    const k = tipo === '0km' ? f.datos.vin : f.datos.patente;
    if (k && ya.has(k)) f.errores.push(tipo === '0km' ? 'Ese VIN ya está cargado' : 'Esa patente ya está en stock');
  }
  const validas = revisadas.filter((f) => !f.errores.length);
  const resumen = { total: revisadas.length, validas: validas.length, conErrores: revisadas.length - validas.length, filas: revisadas.map(({ fila, errores, datos }) => ({ fila, errores, clave: tipo === '0km' ? datos.vin : datos.patente, modelo: datos.modelo })) };
  if (!confirmar) return { ...resumen, importadas: 0 };
  if (!validas.length) throw new ErrorStock('No hay filas válidas para importar.', 400, resumen);

  await sequelize.transaction(async (transaction) => {
    for (const f of validas) {
      if (tipo === '0km') await crear0km(f.datos, actor, transaction);
      else await crearUsado(f.datos, actor, {}, transaction);
    }
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: `Importación de ${tipo === '0km' ? '0km' : 'usados'}`, detalle: `${validas.length} unidad(es) desde Excel · ${resumen.conErrores} fila(s) rechazadas` }, { transaction });
  });
  return { ...resumen, importadas: validas.length };
}

/** Recepción en playa: recién ahí el 0km queda disponible para la venta. */
async function recibir0km(id, r, actor) {
  exigir(actor.rol === 'admin' || esJefe(actor), 'La recepción de 0km la registra Administración.');
  const u = await buscar('0km', id);
  if (u.estado !== 'Pendiente de recepción') throw new ErrorStock(`La unidad está "${u.estado}".`);
  const km = Number(r.km);
  if (!(km >= 0 && km < 1000)) throw new ErrorStock('Cargá los km de llegada (un 0km llega con menos de 1.000 km).');
  if (typeof r.llaves !== 'boolean' || typeof r.kit !== 'boolean') throw new ErrorStock('Confirmá si llegaron las llaves y el kit.');
  const danios = String(r.danios || '').trim();
  await sequelize.transaction(async (transaction) => {
    await u.update({ estado: danios ? 'Bloqueada' : 'Disponible', estadoPrevio: danios ? 'Disponible' : null, motivoBloqueo: danios ? `Daños al recibir: ${danios}` : null, recibidaEn: new Date(), recepcion: { km, llaves: r.llaves, kit: r.kit, danios: danios || null, recibioPor: actor.nombre } }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Unidad recibida en playa', detalle: `${describir('0km', u)} · ${km} km${danios ? ` · DAÑOS: ${danios}` : ''}` }, { transaction });
    if (danios || !r.llaves || !r.kit) {
      await Alerta.create({ tipo: 'Recepción de 0km con observaciones', detalle: `${describir('0km', u)}: ${[danios && `daños (${danios})`, !r.llaves && 'faltan llaves', !r.kit && 'falta el kit'].filter(Boolean).join(', ')}. Recibió ${actor.nombre}.` }, { transaction });
    }
    if (!danios) avisarAlAsistente('0km', u.id, transaction);
  });
  return u;
}

// ---------- Alta e ingreso de usados ----------

const titularTexto = (u) => (u.titular08 === 'Concesionaria' ? 'la concesionaria' : `${u.titularNombre} (${u.titular08 === 'Otro (tercero)' ? '08 a nombre de un tercero' : 'sin 08 todavía'})`);

/** Todo usado nace "Pendiente de ingreso" y entra al stock cuando tiene al menos una foto subida. */
async function crearUsado(datos, actor, { clienteId = null, cotizadaPor = null } = {}, transaction) {
  const u = await Usado.create({
    ...datos, fotos: 0, clienteId, precio: datos.mercado, cargadoPor: actor.nombre, estado: 'Pendiente de ingreso', ingresoEn: null,
  }, { transaction });
  await CambioPrecio.create({ tipo: 'usado', unidadId: u.id, de: null, a: u.precio, motivo: 'Precio de alta (mercado)', estado: 'aplicado', pedidoPor: actor.nombre }, { transaction });
  // Si la toma la cotizó Gerencia en un peritaje, el descuento sobre la guía es decisión suya: no se alerta.
  if (!cotizadaPor && Number(datos.costo) < Number(datos.mercado) * 0.88) {
    await Alerta.create({ tipo: 'Toma muy por debajo del mercado', detalle: `${describir('usado', u)} tomado a ${pesos(datos.costo)} con mercado en ${pesos(datos.mercado)} (${Math.round((1 - datos.costo / datos.mercado) * 100)}% abajo). Cargó ${actor.nombre}.` }, { transaction });
  }
  if (datos.titular08 === 'Otro (tercero)') {
    // No bloquea el ingreso: queda a la vista de quién es el titular real.
    await Alerta.create({ tipo: '08 a nombre de un tercero', detalle: `${describir('usado', u)} tiene el 08 a nombre de ${datos.titularNombre}. Cargó ${actor.nombre}. Verificar la relación con el cliente que lo entregó.` }, { transaction });
  }
  return u;
}

/**
 * Alta de un usado. El valor de toma lo define Gerencia:
 * - Usados da de alta desde un peritaje ya cotizado (toma y valor de guía salen de ahí).
 * - Sin peritaje, solo Gerencia o el Dueño cargan los valores a mano.
 */
async function altaUsado(r, actor) {
  exigir(esJefe(actor) || actor.rol === 'usados', 'El alta de usados la hace el sector Usados.');
  let peritaje = null;
  if (r.peritajeId) {
    peritaje = await Peritaje.findByPk(r.peritajeId);
    if (!peritaje) throw new ErrorStock('Peritaje inexistente.', 404);
    if (peritaje.estado !== 'Cotizado') throw new ErrorStock(peritaje.estado === 'Pendiente de cotización' ? 'Falta que Gerencia cotice la toma de ese peritaje.' : `El peritaje está "${peritaje.estado}".`, 409);
    r = {
      ...r, patente: peritaje.patente, modelo: [peritaje.modelo, peritaje.version].filter(Boolean).join(' '), anio: peritaje.anio, km: peritaje.km,
      color: peritaje.color, costo: Number(peritaje.toma), mercado: Number(peritaje.valorGuia), clienteId: r.clienteId || peritaje.clienteId,
    };
  } else {
    exigir(esJefe(actor), 'El valor de toma lo define Gerencia: primero el peritaje y la cotización.');
  }
  const { errores, datos } = validarUsado(r, new Set());
  if (errores.length) throw new ErrorStock(errores[0], 400, { errores });
  return sequelize.transaction(async (transaction) => {
    if ((await duplicadosUsados([datos.patente], transaction)).size) throw new ErrorStock('Esa patente ya está en stock.', 409);
    if (peritaje) {
      // Se toma una sola vez: si otro lo dio de alta en paralelo, no se duplica.
      const [n] = await Peritaje.update({ estado: 'Tomado' }, { where: { id: peritaje.id, estado: 'Cotizado' }, transaction });
      if (!n) throw new ErrorStock('Ese peritaje ya se usó.', 409);
    }
    let clienteId = null;
    if (datos.origen === 'Parte de pago') {
      // Si viene de un cliente, se vincula: así se cierra el circuito "usado declarado → usado ingresado".
      const c = r.clienteId && await Cliente.findByPk(r.clienteId, { transaction });
      if (!c) throw new ErrorStock('Si es parte de pago, indicá el cliente que lo entrega.');
      clienteId = c.id;
      const coincide = c.usadoPatente === datos.patente;
      await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Ingresó su usado ${datos.modelo} (${datos.patente}) como parte de pago.${c.tieneUsado && !coincide ? ` ⚠ Había declarado otra patente: ${c.usadoPatente}.` : ''}` }, { transaction });
      if (c.tieneUsado && !coincide) {
        await Alerta.create({ tipo: 'Usado distinto al declarado', detalle: `${c.nombre} declaró ${c.usadoModelo} (${c.usadoPatente}) pero ingresó ${datos.modelo} (${datos.patente}).` }, { transaction });
      }
    }
    const u = await crearUsado(datos, actor, { clienteId, cotizadaPor: peritaje?.cotizadoPor }, transaction);
    if (peritaje) await Peritaje.update({ usadoId: u.id }, { where: { id: peritaje.id }, transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Alta de usado', detalle: `${describir('usado', u)} · ${datos.origen} · a nombre de ${titularTexto(u)} · toma ${pesos(datos.costo)}${peritaje ? ` (peritaje #${peritaje.id}, cotizó ${peritaje.cotizadoPor})` : ''}` }, { transaction });
    return u;
  });
}

/** Al quedar disponible una unidad, el asistente avisa a los clientes que buscaban algo así (después de confirmar). */
function avisarAlAsistente(tipo, id, transaction) {
  const avisar = () => require('../asistente/seguimiento').avisarIngresoStock(tipo, id).catch((e) => console.error('[asistente] aviso de stock:', e));
  if (transaction) transaction.afterCommit(avisar); else avisar();
}

async function pasarAStock(u, actor, transaction) {
  await u.update({ estado: 'En stock', ingresoEn: new Date() }, { transaction });
  avisarAlAsistente('usado', u.id, transaction);
  await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Ingreso de usado', detalle: `${describir('usado', u)} · a nombre de ${titularTexto(u)} · ${u.fotos} foto(s)` }, { transaction });
  if (u.clienteId) await Evento.create({ clienteId: u.clienteId, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Su usado ${describir('usado', u)} entró al stock.` }, { transaction });
}

/** Corrige a nombre de quién está y los km de un usado pendiente. Si ya tiene fotos, entra al stock. */
async function ingresarUsado(id, r, actor) {
  exigir(actor.rol === 'usados' || esJefe(actor), 'El ingreso de usados lo registra el sector Usados.');
  const u = await buscar('usado', id);
  if (u.estado !== 'Pendiente de ingreso') throw new ErrorStock(`El usado está "${u.estado}".`);
  if (!TITULAR_08.includes(r.titular08)) throw new ErrorStock('Indicá el estado del 08.');
  const titularNombre = r.titular08 === 'Concesionaria' ? null : String(r.titularNombre || '').trim();
  if (r.titular08 !== 'Concesionaria' && (!titularNombre || titularNombre.length < 3)) throw new ErrorStock('Indicá a nombre de quién está el usado.');
  if (r.km !== undefined && !(Number(r.km) >= 0)) throw new ErrorStock('Km inválidos.');

  await sequelize.transaction(async (transaction) => {
    const antes = titularTexto(u);
    await u.update({ titular08: r.titular08, titularNombre, km: r.km !== undefined ? Number(r.km) : u.km }, { transaction });
    if (antes !== titularTexto(u)) await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Titular del usado actualizado', detalle: `${describir('usado', u)}: ${antes} → ${titularTexto(u)}` }, { transaction });
    if (r.titular08 === 'Otro (tercero)') await Alerta.create({ tipo: '08 a nombre de un tercero', detalle: `${describir('usado', u)} tiene el 08 a nombre de ${titularNombre}. Cargó ${actor.nombre}.` }, { transaction });
    if (u.fotos > 0) await pasarAStock(u, actor, transaction);
  });
  return u;
}

const MAX_FOTOS = 30;

/** Sube fotos. El primer lote de fotos de un usado pendiente lo pasa al stock. */
async function subirFotos(id, archivos, actor) {
  exigir(esJefe(actor) || actor.rol === 'usados', 'Las fotos las suben Usados o Gerencia.');
  const u = await buscar('usado', id);
  if (u.estado === 'Vendido') throw new ErrorStock('El usado ya se vendió.');
  if (!archivos?.length) throw new ErrorStock('Elegí al menos una foto.');
  if (u.fotos + archivos.length > MAX_FOTOS) throw new ErrorStock(`Máximo ${MAX_FOTOS} fotos por usado.`);

  const revisados = archivos.map((f) => ({ f, tipo: fotos.tipoImagen(f.buffer) }));
  const malos = revisados.filter((x) => !x.tipo).map((x) => x.f.originalname);
  if (malos.length) throw new ErrorStock(`Solo se aceptan fotos JPG, PNG o WEBP: ${malos.join(', ')}`);

  const guardadas = [];
  for (const { f, tipo } of revisados) guardadas.push({ rel: await fotos.guardar(u.id, f.buffer, tipo.ext), f, tipo });

  return sequelize.transaction(async (transaction) => {
    for (const g of guardadas) {
      await Foto.create({ usadoId: u.id, archivo: g.rel, tipoMime: g.tipo.mime, bytes: g.f.size, nombreOriginal: String(g.f.originalname || '').slice(0, 200), subidaPor: actor.nombre }, { transaction });
    }
    await u.update({ fotos: u.fotos + guardadas.length }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Fotos subidas', detalle: `${describir('usado', u)} · ${guardadas.length} foto(s)` }, { transaction });
    if (u.estado === 'Pendiente de ingreso') await pasarAStock(u, actor, transaction);
    return u;
  });
}

/** Fotos de un 0km: las puede subir cualquier rol. La primera es la del frente (sale en el presupuesto). */
async function subirFotos0km(id, archivos, actor) {
  const u = await buscar('0km', id);
  if (!archivos?.length) throw new ErrorStock('Elegí al menos una foto.');
  const ya = await Foto.count({ where: { unidadId: u.id } });
  if (ya + archivos.length > MAX_FOTOS) throw new ErrorStock(`Máximo ${MAX_FOTOS} fotos por unidad.`);
  const revisados = archivos.map((f) => ({ f, tipo: fotos.tipoImagen(f.buffer) }));
  const malos = revisados.filter((x) => !x.tipo).map((x) => x.f.originalname);
  if (malos.length) throw new ErrorStock(`Solo se aceptan fotos JPG, PNG o WEBP: ${malos.join(', ')}`);
  const guardadas = [];
  for (const { f, tipo } of revisados) guardadas.push({ rel: await fotos.guardar(u.id, f.buffer, tipo.ext, '0km'), f, tipo });
  await sequelize.transaction(async (transaction) => {
    for (const g of guardadas) {
      await Foto.create({ unidadId: u.id, archivo: g.rel, tipoMime: g.tipo.mime, bytes: g.f.size, nombreOriginal: String(g.f.originalname || '').slice(0, 200), subidaPor: actor.nombre }, { transaction });
    }
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Fotos subidas', detalle: `${describir('0km', u)} · ${guardadas.length} foto(s)` }, { transaction });
  });
  return u;
}

async function listarFotos0km(id) {
  const u = await buscar('0km', id);
  const lista = await Foto.findAll({ where: { unidadId: u.id }, order: [['id', 'ASC']] });
  return lista.map((f) => ({ id: f.id, url: fotos.linkFirmado(f.id), tipo: f.tipoMime, subidaPor: f.subidaPor, fecha: f.createdAt }));
}

/** Fotos con links firmados (sirven para <img src> y vencen solos). Las ven todos los roles. */
async function listarFotos(id) {
  const u = await buscar('usado', id);
  const lista = await Foto.findAll({ where: { usadoId: u.id }, order: [['id', 'ASC']] });
  return lista.map((f) => ({ id: f.id, url: fotos.linkFirmado(f.id), tipo: f.tipoMime, subidaPor: f.subidaPor, fecha: f.createdAt }));
}

// ---------- Precios ----------

async function cambiarPrecio(tipo, id, r, actor) {
  const u = await buscar(tipo, id);
  const jefe = esJefe(actor);
  exigir(jefe || (tipo === 'usado' && actor.rol === 'usados'), tipo === '0km' ? 'El precio de un 0km lo cambian Gerencia o el Dueño.' : 'Tu rol no puede cambiar precios.');
  const vendida = tipo === '0km' ? ['Vendida', 'Entregada'].includes(u.estado) : u.estado === 'Vendido';
  if (vendida) throw new ErrorStock('La unidad ya se vendió.');
  const nuevo = num(r.precio);
  if (!(nuevo > 0)) throw new ErrorStock('Ingresá el nuevo precio.');
  const motivo = String(r.motivo || '').trim();
  if (motivo.length < 4) throw new ErrorStock('El motivo es obligatorio.');
  const actual = Number(u.precio);
  if (nuevo === actual) throw new ErrorStock('Es el mismo precio.');

  return sequelize.transaction(async (transaction) => {
    if (await CambioPrecio.findOne({ where: { tipo, unidadId: u.id, estado: 'pendiente' }, transaction })) {
      throw new ErrorStock('Ya hay una baja de precio pendiente de aprobación para esta unidad.', 409);
    }
    // Usados puede subir libremente; una baja la aprueba Gerencia.
    if (!jefe && nuevo < actual) {
      const c = await CambioPrecio.create({ tipo, unidadId: u.id, de: actual, a: nuevo, motivo, estado: 'pendiente', pedidoPor: actor.nombre }, { transaction });
      await Alerta.create({ tipo: 'Baja de precio pendiente', detalle: `${describir(tipo, u)}: ${pesos(actual)} → ${pesos(nuevo)} (${((nuevo / actual - 1) * 100).toFixed(1)}%). Motivo: ${motivo}. Pedida por ${actor.nombre}.` }, { transaction });
      await Auditoria.create({ usuario: actor.nombre, area: 'Precio', accion: 'Baja de precio pedida', detalle: `${describir(tipo, u)}: ${pesos(actual)} → ${pesos(nuevo)} · ${motivo}` }, { transaction });
      return { pendiente: true, cambio: c };
    }
    const c = await aplicarPrecio(tipo, u, actual, nuevo, motivo, actor.nombre, actor.nombre, transaction);
    return { pendiente: false, cambio: c };
  });
}

async function aplicarPrecio(tipo, u, de, a, motivo, pedidoPor, resueltoPor, transaction) {
  await u.update({ precio: a }, { transaction });
  const c = await CambioPrecio.create({ tipo, unidadId: u.id, de, a, motivo, estado: 'aplicado', pedidoPor, resueltoPor }, { transaction });
  const variacion = ((a / de - 1) * 100).toFixed(1);
  await Auditoria.create({ usuario: resueltoPor, area: 'Precio', accion: a < de ? 'Precio bajado' : 'Precio subido', detalle: `${describir(tipo, u)}: ${pesos(de)} → ${pesos(a)} (${variacion}%) · ${motivo}${pedidoPor !== resueltoPor ? ` · pedida por ${pedidoPor}` : ''}` }, { transaction });
  return c;
}

async function resolverPrecio(cambioId, aprobar, actor) {
  exigir(esJefe(actor), 'Las bajas de precio las aprueban Gerencia o el Dueño.');
  return sequelize.transaction(async (transaction) => {
    const c = await CambioPrecio.findOne({ where: { id: cambioId, estado: 'pendiente' }, transaction });
    if (!c) throw new ErrorStock('No hay una baja pendiente con ese número.', 404);
    const u = await Modelo(c.tipo).findByPk(c.unidadId, { transaction });
    if (!aprobar) {
      await c.update({ estado: 'rechazado', resueltoPor: actor.nombre }, { transaction });
      await Auditoria.create({ usuario: actor.nombre, area: 'Precio', accion: 'Baja de precio rechazada', detalle: `${describir(c.tipo, u)}: ${pesos(c.de)} → ${pesos(c.a)} · pedida por ${c.pedidoPor}` }, { transaction });
      return { aprobada: false };
    }
    // El mismo pedido pasa a "aplicado": en el historial se ve quién lo pidió y quién lo aprobó.
    const de = Number(u.precio);
    await u.update({ precio: c.a }, { transaction });
    await c.update({ estado: 'aplicado', de, resueltoPor: actor.nombre }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Precio', accion: 'Baja de precio aprobada', detalle: `${describir(c.tipo, u)}: ${pesos(de)} → ${pesos(c.a)} (${((Number(c.a) / de - 1) * 100).toFixed(1)}%) · ${c.motivo} · pedida por ${c.pedidoPor}` }, { transaction });
    return { aprobada: true };
  });
}

// ---------- Bloqueo ----------

const MOTIVOS_BLOQUEO = ['En reparación', 'Reservada por Gerencia', 'Siniestro o daño', 'Problema de documentación'];

async function bloquear(tipo, id, r, actor) {
  exigir(esJefe(actor), 'Bloquear unidades es de Gerencia o el Dueño.');
  const u = await buscar(tipo, id);
  const libre = tipo === '0km' ? 'Disponible' : 'En stock';
  if (u.estado !== libre) throw new ErrorStock(`Solo se bloquea una unidad "${libre}". Esta está "${u.estado}".`);
  if (!MOTIVOS_BLOQUEO.includes(r.motivo)) throw new ErrorStock('Elegí el motivo del bloqueo.');
  await sequelize.transaction(async (transaction) => {
    await u.update({ estado: tipo === '0km' ? 'Bloqueada' : 'Bloqueado', estadoPrevio: libre, motivoBloqueo: r.motivo }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Unidad bloqueada para la venta', detalle: `${describir(tipo, u)} · ${r.motivo}` }, { transaction });
  });
  return u;
}

async function desbloquear(tipo, id, actor) {
  exigir(esJefe(actor), 'Desbloquear unidades es de Gerencia o el Dueño.');
  const u = await buscar(tipo, id);
  if (!['Bloqueada', 'Bloqueado'].includes(u.estado)) throw new ErrorStock('La unidad no está bloqueada.');
  await sequelize.transaction(async (transaction) => {
    await u.update({ estado: u.estadoPrevio || (tipo === '0km' ? 'Disponible' : 'En stock'), estadoPrevio: null, motivoBloqueo: null }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Unidad desbloqueada', detalle: describir(tipo, u) }, { transaction });
  });
  return u;
}

// ---------- Gastos y venta de usados ----------

const CONCEPTOS_GASTO = ['Lavado y detailing', 'Mecánica / service', 'Chapa y pintura', 'Neumáticos', 'Gestoría / transferencia', 'Otro'];

async function agregarGasto(id, r, actor) {
  exigir(esJefe(actor) || actor.rol === 'usados', 'Los gastos los cargan Usados o Gerencia.');
  const u = await buscar('usado', id);
  if (u.estado === 'Vendido') throw new ErrorStock('El usado ya se vendió.');
  if (!CONCEPTOS_GASTO.includes(r.concepto)) throw new ErrorStock('Concepto inválido.');
  const monto = num(r.monto);
  if (!(monto > 0)) throw new ErrorStock('El monto tiene que ser mayor a cero.');
  const proveedor = String(r.proveedor || '').trim();
  if (proveedor.length < 2) throw new ErrorStock('Cargá el proveedor.');
  return sequelize.transaction(async (transaction) => {
    const g = await Gasto.create({ usadoId: u.id, concepto: r.concepto, monto, proveedor, cargadoPor: actor.nombre }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Gasto', accion: 'Gasto cargado', detalle: `${describir('usado', u)} · ${r.concepto} · ${pesos(monto)} · ${proveedor}` }, { transaction });
    if (monto > Number(u.costo) * 0.08) {
      await Alerta.create({ tipo: 'Gasto alto en usado', detalle: `${describir('usado', u)}: ${r.concepto} por ${pesos(monto)} (${Math.round(monto / Number(u.costo) * 100)}% del valor de toma) a ${proveedor}. Cargó ${actor.nombre}.` }, { transaction });
    }
    return g;
  });
}

async function venderUsado(id, r, actor) {
  exigir(actor.rol === 'usados' || esJefe(actor), 'La venta de usados la registra el sector Usados.');
  const u = await buscar('usado', id);
  if (u.estado !== 'En stock') throw new ErrorStock(`Solo se vende un usado "En stock". Este está "${u.estado}".`);
  const comprador = String(r.comprador || '').trim();
  if (comprador.length < 3) throw new ErrorStock('Cargá el comprador.');
  const precio = num(r.precio);
  if (!(precio > 0)) throw new ErrorStock('Cargá el precio de venta.');

  return sequelize.transaction(async (transaction) => {
    await u.update({ estado: 'Vendido', comprador, precioVenta: precio, vendidoEn: new Date() }, { transaction });
    const dias = Math.floor((Date.now() - new Date(u.ingresoEn).getTime()) / DIA);
    const mercado = Number(u.mercado);
    await Auditoria.create({ usuario: actor.nombre, area: 'Stock', accion: 'Venta de usado', detalle: `${describir('usado', u)} a ${comprador} por ${pesos(precio)} · mercado ${pesos(mercado)} · ${dias} día(s) en stock` }, { transaction });
    if (dias <= 3 && precio < mercado * 0.92) {
      await Alerta.create({ tipo: 'Usado vendido rápido y barato', detalle: `${describir('usado', u)} se vendió en ${dias} día(s) a ${pesos(precio)} con mercado en ${pesos(mercado)} (${Math.round((1 - precio / mercado) * 100)}% abajo). Comprador: ${comprador}.` }, { transaction });
    }
    const op = sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like;
    const otras = await Usado.count({ where: { estado: 'Vendido', id: { [Op.ne]: u.id }, comprador: { [op]: comprador.replace(/[%_\\]/g, '') }, vendidoEn: { [Op.gt]: new Date(Date.now() - 180 * DIA) } }, transaction });
    if (otras >= 1) {
      await Alerta.create({ tipo: 'Comprador de usados que se repite', detalle: `"${comprador}" ya compró ${otras} usado(s) en los últimos 6 meses. Revisar si es un intermediario.` }, { transaction });
    }
    return u;
  });
}

// ---------- Consulta ----------

function vistaUnidad(tipo, u, actor) {
  const j = u.toJSON();
  for (const k of ['costo', 'mercado', 'precio', 'precioVenta']) if (j[k] != null) j[k] = Number(j[k]);
  j.tipo = tipo;
  if (tipo === 'usado') j.fotosUrl = `/api/stock/usados/${j.id}/fotos`;
  if (tipo === 'usado' && j.ingresoEn) j.diasEnStock = Math.floor(((j.vendidoEn ? new Date(j.vendidoEn) : new Date()) - new Date(j.ingresoEn)) / DIA);
  if (!veCostos(actor, tipo)) { delete j.costo; delete j.Gastos; delete j.recepcion; }
  return j;
}

async function ficha(tipo, id, actor) {
  const u = await buscar(tipo, id, tipo === 'usado' ? { include: [Gasto] } : {});
  const j = vistaUnidad(tipo, u, actor);
  const precios = await CambioPrecio.findAll({ where: { tipo, unidadId: u.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']] });
  j.precios = precios.map((p) => ({ id: p.id, de: p.de == null ? null : Number(p.de), a: Number(p.a), motivo: p.motivo, estado: p.estado, pedidoPor: p.pedidoPor, resueltoPor: p.resueltoPor, fecha: p.createdAt }));
  j.bajaPendiente = j.precios.find((p) => p.estado === 'pendiente') || null;
  j.galeria = tipo === 'usado' ? await listarFotos(u.id) : await listarFotos0km(u.id);
  if (tipo === 'usado' && veCostos(actor, tipo)) {
    const gastos = (u.Gastos || []).reduce((a, g) => a + Number(g.monto), 0);
    const venta = u.estado === 'Vendido' ? Number(u.precioVenta) : Number(u.precio);
    j.margen = { toma: Number(u.costo), gastos, costoTotal: Number(u.costo) + gastos, precio: venta, margen: venta - Number(u.costo) - gastos, real: u.estado === 'Vendido' };
  }
  return j;
}

async function listado(actor, filtros = {}) {
  const tipos = filtros.tipo ? [filtros.tipo] : ['0km', 'usado'];
  const q = String(filtros.q || '').trim();
  const op = sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like;
  const res = [];
  for (const tipo of tipos) {
    if (!['0km', 'usado'].includes(tipo)) continue;
    const where = {};
    if (filtros.estado) where.estado = String(filtros.estado).split(',');
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, '')}%`;
      where[Op.or] = [{ modelo: { [op]: like } }, tipo === '0km' ? { vin: { [op]: like.toUpperCase() } } : { patente: { [op]: like.toUpperCase() } }];
    }
    const filas = await Modelo(tipo).findAll({ where, order: [['updatedAt', 'DESC']], limit: 500 });
    res.push(...filas.map((u) => vistaUnidad(tipo, u, actor)));
  }
  const libres = res.filter((u) => ['Disponible', 'En stock'].includes(u.estado));
  return {
    unidades: res,
    resumen: {
      disponibles0km: res.filter((u) => u.tipo === '0km' && u.estado === 'Disponible').length,
      reservados0km: res.filter((u) => u.tipo === '0km' && u.estado === 'Reservada').length,
      usadosEnStock: res.filter((u) => u.tipo === 'usado' && u.estado === 'En stock').length,
      usadosPendientes: res.filter((u) => u.tipo === 'usado' && u.estado === 'Pendiente de ingreso').length,
      valorDisponible: libres.reduce((a, u) => a + Number(u.precio || 0), 0),
    },
  };
}

module.exports = {
  subirFotos0km, listarFotos0km,
  ErrorStock, MOTIVOS_BLOQUEO, CONCEPTOS_GASTO,
  alta0km, importar, recibir0km, altaUsado, ingresarUsado, cambiarPrecio, resolverPrecio,
  bloquear, desbloquear, agregarGasto, venderUsado, ficha, listado, vistaUnidad, subirFotos, listarFotos, MAX_FOTOS,
};
