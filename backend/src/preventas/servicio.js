const { Op } = require('sequelize');
const {
  sequelize, Preventa, PreventaFirma, Usuario, Evento, Auditoria, Unidad, Usado, SECTORES_PREVENTA,
} = require('../db');
const { datosConcesionaria } = require('../presupuestos/publico');

/**
 * Preventa: la hoja de preventa con todo lo de la operación. Va numerada en forma consecutiva (PV-000001,
 * PV-000002…), dice de qué sucursal se vendió, la unidad sale del stock (o se carga a mano si no está),
 * con el precio de lista, el descuento y el precio de venta. Lo que paga el cliente tiene que dar
 * exactamente el precio de venta más los gastos. La carga el vendedor al marcar "Vendido" y la firma
 * el gerente (o el dueño) en el sistema. Si cambia después de firmada, la firma se borra y hay que volver a firmar.
 */
class ErrorPreventa extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

/** Quién firma: solo el gerente (o el dueño). */
const FIRMAN = { Gerente: ['gerente', 'duenio'] };
const EDITAN = ['vendedor', 'admin', 'gerente', 'duenio'];

/** Los gastos de la hoja, en orden. */
const GASTOS = [
  ['flete', 'Flete'], ['formularios', 'Formularios'], ['patentamiento', 'Gastos de patentamiento'], ['cedulaAzul', 'Cédula azul'],
  ['otorgamientoCredito', 'Otorgamiento de crédito'], ['sellado', 'Sellado'], ['prenda', 'Confección de prenda'], ['envio', 'Gastos de envío'],
  ['grabado', 'Grabado de autopartes (GP02)'], ['selladoPrenda', 'Sellado de prenda'], ['impuestoProvincial', 'Impuesto provincial'],
  ['proporcionalPatente', 'Proporcional de patente'], ['otros', 'Otros'],
];
const PAGOS = ['contadoInmediato', 'contadoAlRetirar', 'usado', 'financiacion', 'tarjeta', 'cheques', 'otros'];

const txt = (v, max = 80) => (String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max) || null);
const r2 = (n) => Math.round(n * 100) / 100;
const $ = (n) => `$${Number(n).toLocaleString('es-AR')}`;
function monto(v, etiqueta) {
  if (v === null || v === undefined || v === '') return 0;
  const n = r2(Number(v));
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new ErrorPreventa(`${etiqueta}: monto inválido.`);
  return n;
}
function entero(v, etiqueta, max = 1000) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new ErrorPreventa(`${etiqueta}: número inválido.`);
  return n;
}
function fechaOk(v, etiqueta) {
  if (!v) return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T12:00:00Z`).getTime())) throw new ErrorPreventa(`${etiqueta}: fecha inválida.`);
  return s;
}
const hoyAR = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
const totalGastos = (g) => r2(GASTOS.reduce((a, [k]) => a + Number(g?.[k] || 0), 0));
const totalPagos = (p) => r2(PAGOS.reduce((a, k) => a + Number(p?.[k] || 0), 0));
const numeroPV = (n) => `PV-${String(n).padStart(6, '0')}`;
const como = (v) => ({ [sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like]: `%${v}%` });

/** Unidades del stock que se pueden vender (0km o usados), con su precio de lista. */
async function stockParaVender(tipo, q = '') {
  const buscar = String(q || '').trim().slice(0, 40);
  if (tipo === 'Usado') {
    const where = { estado: { [Op.notIn]: ['Vendido'] } };
    if (buscar) where[Op.or] = [{ modelo: como(buscar) }, { patente: como(buscar.toUpperCase()) }];
    const us = await Usado.findAll({ where, order: [['modelo', 'ASC']], limit: 50 });
    return us.map((u) => ({
      stockTipo: 'Usado', stockId: u.id, descripcion: `${u.modelo} ${u.anio}${u.color ? ` · ${u.color}` : ''} · ${u.patente}`, estado: u.estado,
      modelo: u.modelo, anio: u.anio, color1: u.color || null, dominio: u.patente, precioLista: Number(u.precio || u.mercado || 0),
    }));
  }
  const where = { estado: { [Op.notIn]: ['Vendida', 'Entregada'] } };
  if (buscar) where[Op.or] = [{ modelo: como(buscar) }, { version: como(buscar) }, { vin: como(buscar.toUpperCase()) }];
  const us = await Unidad.findAll({ where, order: [['modelo', 'ASC'], ['id', 'ASC']], limit: 50 });
  return us.map((u) => ({
    stockTipo: '0km', stockId: u.id, descripcion: `${u.modelo}${u.version ? ` ${u.version}` : ''} · ${u.color} · interno ${u.id} · VIN …${u.vin.slice(-6)}`, estado: u.estado,
    interno: String(u.id), modelo: u.modelo, version: u.version || null, anio: u.anio || null, color1: u.color, vin: u.vin, precioLista: Number(u.precio),
  }));
}

/** Si se eligió una unidad del stock, los datos y el precio de lista salen del stock (no se pueden inventar). */
async function unidadDelStock(u) {
  if (!u.stockTipo || !u.stockId) return null;
  if (u.stockTipo === 'Usado') {
    const x = await Usado.findByPk(Number(u.stockId));
    if (!x) throw new ErrorPreventa('La unidad usada elegida no está en el stock.');
    if (x.estado === 'Vendido') throw new ErrorPreventa(`El usado ${x.patente} ya está vendido.`);
    return { datos: { stockTipo: 'Usado', stockId: x.id, modelo: x.modelo, anio: x.anio, color1: x.color || null, dominio: x.patente }, precioLista: Number(x.precio || x.mercado || 0) };
  }
  if (u.stockTipo !== '0km') throw new ErrorPreventa('Tipo de unidad inválido.');
  const x = await Unidad.findByPk(Number(u.stockId));
  if (!x) throw new ErrorPreventa('El 0km elegido no está en el stock.');
  if (['Vendida', 'Entregada'].includes(x.estado)) throw new ErrorPreventa(`El 0km interno ${x.id} ya está ${x.estado.toLowerCase()}.`);
  return { datos: { stockTipo: '0km', stockId: x.id, interno: String(x.id), modelo: x.modelo, version: x.version || null, anio: x.anio || null, color1: x.color, vin: x.vin }, precioLista: Number(x.precio) };
}

/** Lee y valida la hoja. Devuelve los datos listos para guardar. */
async function leer(d, cliente) {
  const conc = await datosConcesionaria();
  let sucursal = null;
  if (conc.sucursales.length) {
    sucursal = txt(d.sucursal, 80);
    if (!sucursal) throw new ErrorPreventa('Indicá de qué sucursal se vendió.');
    if (!conc.sucursales.includes(sucursal)) throw new ErrorPreventa('Sucursal inexistente.');
  }
  const u = d.unidad || {};
  const stock = await unidadDelStock(u);
  const unidad = {
    stockTipo: null, stockId: null, interno: txt(u.interno, 20), marca: txt(u.marca, 40), modelo: txt(u.modelo, 120), version: txt(u.version, 80),
    anio: entero(u.anio, 'Año de la unidad', 2100), color1: txt(u.color1, 40), color2: txt(u.color2, 40), color3: txt(u.color3, 40),
    dominio: txt(u.dominio, 12), vin: txt(u.vin, 17), nroPosicion: txt(u.nroPosicion, 20),
    ...(stock ? Object.fromEntries(Object.entries(stock.datos).filter(([, v]) => v !== null && v !== undefined)) : {}),
  };
  if (!unidad.modelo) throw new ErrorPreventa('Unidad: elegila del stock o cargá al menos el modelo.');
  // Precios: el de lista sale del stock (o se carga si la unidad no está); el descuento es la diferencia.
  const precioLista = stock ? stock.precioLista : monto(d.precioLista, 'Precio de lista');
  if (!(precioLista > 0)) throw new ErrorPreventa(stock ? 'La unidad del stock no tiene precio de lista: pedile a Gerencia que lo cargue.' : 'Cargá el precio de lista.');
  const precioVenta = monto(d.precioVenta, 'Precio de venta');
  if (!(precioVenta > 0)) throw new ErrorPreventa('Cargá el precio de venta de la unidad.');
  const descuento = r2(precioLista - precioVenta);
  if (descuento < 0) throw new ErrorPreventa(`El precio de venta (${$(precioVenta)}) no puede ser mayor que el de lista (${$(precioLista)}).`);

  const g = d.gastos || {};
  const gastos = {
    ...Object.fromEntries(GASTOS.map(([k, label]) => [k, monto(g[k], label)])),
    cedulaAzulCantidad: entero(g.cedulaAzulCantidad, 'Cantidad de cédulas azules', 10) || 0,
    observacion: txt(g.observacion, 1000),
  };
  const p = d.pagos || {};
  const pagos = {
    contadoInmediato: monto(p.contadoInmediato, 'Contado inmediato'), contadoAlRetirar: monto(p.contadoAlRetirar, 'Contado al retirar'),
    usado: monto(p.usado, 'Usado'), financiacion: monto(p.financiacion, 'Financiación'), financiacionTipo: txt(p.financiacionTipo, 60),
    tarjeta: monto(p.tarjeta, 'Tarjetas de crédito'), cheques: monto(p.cheques, 'Cheques'), otros: monto(p.otros, 'Otros (forma de pago)'),
    observacion: txt(p.observacion, 1000),
  };
  // Lo que paga el cliente tiene que dar exactamente el precio de venta más los gastos.
  const aPagar = r2(precioVenta + totalGastos(gastos));
  const paga = totalPagos(pagos);
  if (Math.abs(paga - aPagar) > 1) {
    throw new ErrorPreventa(`La forma de pago suma ${$(paga)} y tiene que dar ${$(aPagar)} (precio de venta ${$(precioVenta)} + gastos ${$(totalGastos(gastos))}).`);
  }
  let usadoEntregado = null;
  if (pagos.usado > 0) {
    const x = d.usadoEntregado || {};
    usadoEntregado = {
      marca: txt(x.marca, 40), modelo: txt(x.modelo, 120), anio: entero(x.anio, 'Año del usado', 2100), color: txt(x.color, 40),
      dominio: txt(x.dominio, 12), copiaTitulo: x.copiaTitulo === true,
    };
    if (!usadoEntregado.marca || !usadoEntregado.modelo || !usadoEntregado.dominio) throw new ErrorPreventa('Unidad usada: completá marca, modelo y dominio.');
  }
  let financiacion = null;
  if (pagos.financiacion > 0) {
    const f = d.financiacion || {};
    financiacion = {
      entidad: txt(f.entidad, 80), capital: monto(f.capital, 'Capital'), plazo: txt(f.plazo, 30), cuotas: entero(f.cuotas, 'Cuotas', 240),
      tasa: txt(f.tasa, 20), interes: monto(f.interes, 'Interés'), prenda: f.prenda === true,
      valorPrimeraCuota: monto(f.valorPrimeraCuota, 'Valor de la 1ª cuota'), primerVencimiento: fechaOk(f.primerVencimiento, '1º vencimiento'),
    };
    if (!pagos.financiacionTipo) throw new ErrorPreventa('Financiación: indicá el tipo.');
    if (!financiacion.entidad) throw new ErrorPreventa('Financiación: indicá la entidad (banco, financiera o propia).');
  }
  // Vendedores: el 1 es el que tiene el cliente (por defecto); el 2 es opcional.
  const vs = Array.isArray(d.vendedores) && d.vendedores.length ? d.vendedores.slice(0, 2) : [{ usuarioId: cliente.vendedorId }];
  const vendedores = [];
  for (const [i, v] of vs.entries()) {
    if (!v || !v.usuarioId) continue;
    const usu = await Usuario.findOne({ where: { id: Number(v.usuarioId), rol: ['vendedor', 'gerente', 'duenio'] } });
    if (!usu) throw new ErrorPreventa(`Vendedor ${i + 1}: inexistente.`);
    vendedores.push({ usuarioId: usu.id, nombre: usu.nombre, comision: monto(v.comision, `Comisión del vendedor ${i + 1}`) });
  }
  if (!vendedores.length) throw new ErrorPreventa('Indicá el vendedor.');
  if (vendedores.length === 2 && vendedores[0].usuarioId === vendedores[1].usuarioId) throw new ErrorPreventa('El vendedor 2 tiene que ser otro.');
  if (!['Concesionaria', 'Cliente'].includes(d.patenta)) throw new ErrorPreventa('Indicá quién patenta: la concesionaria o el cliente.');
  return {
    fecha: fechaOk(d.fecha, 'Fecha') || hoyAR(), sucursal, unidad, precioLista, descuento, precioVenta, pagos, usadoEntregado, vendedores, gastos,
    patenta: d.patenta, hojaDeRuta: d.hojaDeRuta === true, financiacion, observaciones: txt(d.observaciones, 2000),
  };
}

function vista(p, firmas, actor) {
  const j = p.toJSON();
  const precioVenta = Number(j.precioVenta);
  const tg = totalGastos(j.gastos);
  return {
    ...j,
    numero: numeroPV(j.numero),
    precioLista: Number(j.precioLista),
    descuento: Number(j.descuento),
    precioVenta,
    totalPagos: totalPagos(j.pagos),
    totalGastos: tg,
    totalAPagar: r2(precioVenta + tg),
    firmas: SECTORES_PREVENTA.map((sector) => {
      const f = firmas.find((x) => x.sector === sector);
      return { sector, usuario: f?.usuario || null, fecha: f?.createdAt || null, puedeFirmar: !f && (FIRMAN[sector] || []).includes(actor.rol) };
    }),
  };
}

/** Próximo número consecutivo. En PostgreSQL se toma un candado para que dos preventas a la vez no repitan número. */
async function proximoNumero(transaction) {
  if (sequelize.getDialect() === 'postgres') await sequelize.query('SELECT pg_advisory_xact_lock(4217001)', { transaction });
  const max = await Preventa.max('numero', { transaction });
  return (Number(max) || 0) + 1;
}

/** Las observaciones de gastos y de forma de pago quedan siempre en el historial, con quién las escribió. */
function registrarObservacion(cliente, numero, texto, actor, transaction, de = 'gastos') {
  return Evento.create({
    clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre,
    detalle: texto ? `Preventa ${numeroPV(numero)} · observación de ${de} de ${actor.nombre}: ${texto}` : `Preventa ${numeroPV(numero)} · ${actor.nombre} borró la observación de ${de}.`,
  }, { transaction });
}

/** Guarda la hoja (alta o corrección). Si ya tenía firma, se borra: hay que volver a firmar. */
async function guardar(cliente, datos, actor, transaction) {
  if (!EDITAN.includes(actor.rol)) throw new ErrorPreventa('Tu rol no puede cargar la preventa.', 403);
  if (actor.rol === 'vendedor' && cliente.vendedorId !== actor.id) throw new ErrorPreventa('Cliente inexistente.', 404);
  if (['Facturado', 'Entregado'].includes(cliente.estado) && !['gerente', 'duenio', 'admin'].includes(actor.rol)) {
    throw new ErrorPreventa('La operación ya está facturada: la preventa la corrige Administración o Gerencia.', 403);
  }
  const d = await leer(datos || {}, cliente);
  const actual = await Preventa.findOne({ where: { clienteId: cliente.id }, transaction });
  const unidadTxt = [d.unidad.marca, d.unidad.modelo, d.unidad.version].filter(Boolean).join(' ');
  let p;
  if (actual) {
    const firmas = await PreventaFirma.count({ where: { preventaId: actual.id }, transaction });
    const obsAntes = actual.gastos?.observacion || null;
    const obsPagoAntes = actual.pagos?.observacion || null;
    const observacionesAntes = actual.observaciones || null;
    await actual.update({ ...d, autor: actor.nombre }, { transaction });
    if (firmas) await PreventaFirma.destroy({ where: { preventaId: actual.id }, transaction });
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa ${numeroPV(actual.numero)} corregida${firmas ? ': se borró la firma del gerente, hay que volver a firmar' : ''}.` }, { transaction });
    if (d.gastos.observacion !== obsAntes) await registrarObservacion(cliente, actual.numero, d.gastos.observacion, actor, transaction);
    if (d.pagos.observacion !== obsPagoAntes) await registrarObservacion(cliente, actual.numero, d.pagos.observacion, actor, transaction, 'forma de pago');
    if (d.observaciones && d.observaciones !== observacionesAntes) {
      await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa ${numeroPV(actual.numero)} · observaciones de ${actor.nombre}: ${d.observaciones}` }, { transaction });
    }
    p = actual;
  } else {
    const numero = await proximoNumero(transaction);
    p = await Preventa.create({ ...d, numero, clienteId: cliente.id, autor: actor.nombre }, { transaction });
    await Evento.create({
      clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre,
      detalle: `Preventa ${numeroPV(numero)} cargada${d.sucursal ? ` (${d.sucursal})` : ''}: ${unidadTxt}${d.unidad.stockId ? ` (${d.unidad.stockTipo === '0km' ? `0km interno ${d.unidad.stockId}` : `usado ${d.unidad.dominio}`})` : ''} · lista ${$(d.precioLista)} · descuento ${$(d.descuento)} · venta ${$(d.precioVenta)} · gastos ${$(totalGastos(d.gastos))}.`,
    }, { transaction });
    if (d.gastos.observacion) await registrarObservacion(cliente, numero, d.gastos.observacion, actor, transaction);
    if (d.pagos.observacion) await registrarObservacion(cliente, numero, d.pagos.observacion, actor, transaction, 'forma de pago');
    if (d.observaciones) await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa ${numeroPV(numero)} · observaciones de ${actor.nombre}: ${d.observaciones}` }, { transaction });
  }
  await Auditoria.create({ usuario: actor.nombre, area: 'Preventa', accion: actual ? 'Preventa corregida' : 'Preventa cargada', detalle: `${numeroPV(p.numero)} · ${cliente.nombre} · ${unidadTxt} · venta ${$(d.precioVenta)}` }, { transaction });
  return p;
}

const ROL = { duenio: 'Dueño', gerente: 'Gerente', admin: 'Administración', recepcion: 'Recepción', caja: 'Caja', usados: 'Usados', vendedor: 'Vendedor' };
/**
 * Observaciones de la preventa: cualquiera que ve al cliente puede escribir una. Se agregan (no se editan ni se
 * borran), quedan con nombre, rol y hora, y también en el historial. No tocan la firma: no cambian la operación.
 */
async function observar(cliente, texto, actor) {
  const t = String(texto || '').trim().replace(/\s+\n/g, '\n').slice(0, 1000);
  if (t.length < 2) throw new ErrorPreventa('Escribí la observación.');
  const p = await Preventa.findOne({ where: { clienteId: cliente.id } });
  if (!p) throw new ErrorPreventa('Todavía no hay preventa cargada.', 404);
  await sequelize.transaction(async (transaction) => {
    const notas = [...(p.notas || []), { autor: actor.nombre, rol: ROL[actor.rol] || actor.rol, fecha: new Date().toISOString(), texto: t }];
    await p.update({ notas }, { transaction });
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa ${numeroPV(p.numero)} · observación de ${actor.nombre} (${ROL[actor.rol] || actor.rol}): ${t}` }, { transaction });
  });
  return ver(cliente, actor);
}

async function ver(cliente, actor) {
  const p = await Preventa.findOne({ where: { clienteId: cliente.id } });
  if (!p) return null;
  const firmas = await PreventaFirma.findAll({ where: { preventaId: p.id } });
  return vista(p, firmas, actor);
}

async function firmar(cliente, sector, actor) {
  sector = sector || 'Gerente'; // eslint-disable-line no-param-reassign
  if (!SECTORES_PREVENTA.includes(sector)) throw new ErrorPreventa('Sector inválido.');
  if (!(FIRMAN[sector] || []).includes(actor.rol)) throw new ErrorPreventa('La preventa la firma solo el gerente o el dueño.', 403);
  const p = await Preventa.findOne({ where: { clienteId: cliente.id } });
  if (!p) throw new ErrorPreventa('Todavía no hay preventa cargada.', 404);
  await sequelize.transaction(async (transaction) => {
    if (await PreventaFirma.findOne({ where: { preventaId: p.id, sector }, transaction })) throw new ErrorPreventa('La preventa ya está firmada.', 409);
    await PreventaFirma.create({ preventaId: p.id, sector, usuario: actor.nombre }, { transaction });
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa ${numeroPV(p.numero)} firmada por ${actor.nombre} (${actor.rol === 'duenio' ? 'dueño' : 'gerente'}).` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Preventa', accion: 'Firma', detalle: `${numeroPV(p.numero)} · ${cliente.nombre}` }, { transaction });
  });
  return ver(cliente, actor);
}

module.exports = { ErrorPreventa, guardar, ver, firmar, observar, stockParaVender, FIRMAN, GASTOS };
