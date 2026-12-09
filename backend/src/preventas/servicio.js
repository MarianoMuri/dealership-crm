const {
  sequelize, Preventa, PreventaFirma, Usuario, Evento, Auditoria, SECTORES_PREVENTA,
} = require('../db');

/**
 * Preventa: la hoja de preventa con todo lo de la operación (unidad, precio y forma de pago, usado que entrega,
 * vendedores y comisión, gastos, financiación). La carga el vendedor al marcar "Vendido" y cada sector la firma
 * en el sistema. Si cambia después de firmada, las firmas se borran y hay que volver a firmar.
 */
class ErrorPreventa extends Error {
  constructor(mensaje, status = 400) { super(mensaje); this.status = status; }
}

/** Quién firma cada recuadro de la hoja. */
const FIRMAN = {
  'Sec. Comercial': ['recepcion', 'admin'],
  Gestoría: ['admin'],
  Tesorería: ['caja'],
  Repuestos: ['admin', 'gerente'],
  'Gte. Ventas': ['gerente'],
  'Gte. Administrativo': ['admin'],
  'Gte. General': ['duenio'],
};
const EDITAN = ['vendedor', 'admin', 'gerente', 'duenio'];

const txt = (v, max = 80) => (String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max) || null);
function monto(v, etiqueta) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Math.round(Number(v) * 100) / 100;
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

/** Lee y valida la hoja. Devuelve los datos listos para guardar. */
async function leer(d, cliente) {
  const u = d.unidad || {};
  const unidad = {
    interno: txt(u.interno, 20), marca: txt(u.marca, 40), modelo: txt(u.modelo, 120), anio: entero(u.anio, 'Año de la unidad', 2100),
    color1: txt(u.color1, 40), color2: txt(u.color2, 40), color3: txt(u.color3, 40), dominio: txt(u.dominio, 12), nroPosicion: txt(u.nroPosicion, 20),
  };
  if (!unidad.marca || !unidad.modelo) throw new ErrorPreventa('Unidad: completá marca y modelo.');
  const precioVenta = monto(d.precioVenta, 'Precio de venta');
  if (!(precioVenta > 0)) throw new ErrorPreventa('Cargá el precio de venta de la unidad.');
  const p = d.pagos || {};
  const pagos = {
    contadoInmediato: monto(p.contadoInmediato, 'Contado inmediato'), contadoAlRetirar: monto(p.contadoAlRetirar, 'Contado al retirar'),
    usado: monto(p.usado, 'Usado'), financiacion: monto(p.financiacion, 'Financiación'), financiacionTipo: txt(p.financiacionTipo, 60),
  };
  const total = Math.round((pagos.contadoInmediato + pagos.contadoAlRetirar + pagos.usado + pagos.financiacion) * 100) / 100;
  if (Math.abs(total - precioVenta) > 1) {
    throw new ErrorPreventa(`La forma de pago suma $${total.toLocaleString('es-AR')} y el precio de venta es $${precioVenta.toLocaleString('es-AR')}: tienen que dar lo mismo.`);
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
    const usu = await Usuario.findOne({ where: { id: Number(v.usuarioId), rol: 'vendedor' } });
    if (!usu) throw new ErrorPreventa(`Vendedor ${i + 1}: inexistente.`);
    vendedores.push({ usuarioId: usu.id, nombre: usu.nombre, comision: monto(v.comision, `Comisión del vendedor ${i + 1}`) });
  }
  if (!vendedores.length) throw new ErrorPreventa('Indicá el vendedor.');
  if (vendedores.length === 2 && vendedores[0].usuarioId === vendedores[1].usuarioId) throw new ErrorPreventa('El vendedor 2 tiene que ser otro.');
  const g = d.gastos || {};
  const gastos = {
    flete: monto(g.flete, 'Flete'), formularios: monto(g.formularios, 'Formularios'), patentamiento: monto(g.patentamiento, 'Gastos de patentamiento'),
    cedulaAzul: monto(g.cedulaAzul, 'Cédula azul'), cedulaAzulCantidad: entero(g.cedulaAzulCantidad, 'Cantidad de cédulas azules', 10) || 0,
    otorgamientoCredito: monto(g.otorgamientoCredito, 'Gastos de otorgamiento de crédito'), sellado: monto(g.sellado, 'Sellado'),
    prenda: monto(g.prenda, 'Confección de prenda'), envio: monto(g.envio, 'Gastos de envío'),
  };
  if (!['Concesionaria', 'Cliente'].includes(d.patenta)) throw new ErrorPreventa('Indicá quién patenta: la concesionaria o el cliente.');
  return {
    fecha: fechaOk(d.fecha, 'Fecha') || hoyAR(), unidad, precioVenta, pagos, usadoEntregado, vendedores, gastos,
    patenta: d.patenta, hojaDeRuta: d.hojaDeRuta === true, financiacion, observaciones: txt(d.observaciones, 2000),
  };
}

const totalGastos = (g) => ['flete', 'formularios', 'patentamiento', 'cedulaAzul', 'otorgamientoCredito', 'sellado', 'prenda', 'envio'].reduce((a, k) => a + Number(g?.[k] || 0), 0);

function vista(p, firmas, actor) {
  const j = p.toJSON();
  return {
    ...j,
    numero: `PV-${String(p.id).padStart(6, '0')}`,
    precioVenta: Number(j.precioVenta),
    totalPagos: ['contadoInmediato', 'contadoAlRetirar', 'usado', 'financiacion'].reduce((a, k) => a + Number(j.pagos?.[k] || 0), 0),
    totalGastos: totalGastos(j.gastos),
    firmas: SECTORES_PREVENTA.map((sector) => {
      const f = firmas.find((x) => x.sector === sector);
      return { sector, usuario: f?.usuario || null, fecha: f?.createdAt || null, puedeFirmar: !f && (FIRMAN[sector] || []).includes(actor.rol) };
    }),
  };
}

/** Guarda la hoja (alta o corrección). Si ya tenía firmas, se borran: hay que volver a firmar. */
async function guardar(cliente, datos, actor, transaction) {
  if (!EDITAN.includes(actor.rol)) throw new ErrorPreventa('Tu rol no puede cargar la preventa.', 403);
  if (actor.rol === 'vendedor' && cliente.vendedorId !== actor.id) throw new ErrorPreventa('Cliente inexistente.', 404);
  if (['Facturado', 'Entregado'].includes(cliente.estado) && !['gerente', 'duenio', 'admin'].includes(actor.rol)) {
    throw new ErrorPreventa('La operación ya está facturada: la preventa la corrige Administración o Gerencia.', 403);
  }
  const d = await leer(datos || {}, cliente);
  const actual = await Preventa.findOne({ where: { clienteId: cliente.id }, transaction });
  let p;
  if (actual) {
    const firmas = await PreventaFirma.count({ where: { preventaId: actual.id }, transaction });
    await actual.update({ ...d, autor: actor.nombre }, { transaction });
    if (firmas) await PreventaFirma.destroy({ where: { preventaId: actual.id }, transaction });
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa PV-${String(actual.id).padStart(6, '0')} corregida${firmas ? `: se borraron ${firmas} firma(s), hay que volver a firmar` : ''}.` }, { transaction });
    p = actual;
  } else {
    p = await Preventa.create({ ...d, clienteId: cliente.id, autor: actor.nombre }, { transaction });
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa PV-${String(p.id).padStart(6, '0')} cargada: ${d.unidad.marca} ${d.unidad.modelo} · precio $${d.precioVenta.toLocaleString('es-AR')}.` }, { transaction });
  }
  await Auditoria.create({ usuario: actor.nombre, area: 'Preventa', accion: actual ? 'Preventa corregida' : 'Preventa cargada', detalle: `${cliente.nombre} · ${d.unidad.marca} ${d.unidad.modelo} · $${d.precioVenta}` }, { transaction });
  return p;
}

async function ver(cliente, actor) {
  const p = await Preventa.findOne({ where: { clienteId: cliente.id } });
  if (!p) return null;
  const firmas = await PreventaFirma.findAll({ where: { preventaId: p.id } });
  return vista(p, firmas, actor);
}

async function firmar(cliente, sector, actor) {
  if (!SECTORES_PREVENTA.includes(sector)) throw new ErrorPreventa('Sector inválido.');
  if (!(FIRMAN[sector] || []).includes(actor.rol)) throw new ErrorPreventa(`Tu rol no firma "${sector}".`, 403);
  const p = await Preventa.findOne({ where: { clienteId: cliente.id } });
  if (!p) throw new ErrorPreventa('Todavía no hay preventa cargada.', 404);
  await sequelize.transaction(async (transaction) => {
    if (await PreventaFirma.findOne({ where: { preventaId: p.id, sector }, transaction })) throw new ErrorPreventa(`"${sector}" ya está firmado.`, 409);
    await PreventaFirma.create({ preventaId: p.id, sector, usuario: actor.nombre }, { transaction });
    await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Preventa PV-${String(p.id).padStart(6, '0')}: firmó ${sector}.` }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Preventa', accion: 'Firma', detalle: `${cliente.nombre} · ${sector}` }, { transaction });
  });
  return ver(cliente, actor);
}

module.exports = { ErrorPreventa, guardar, ver, firmar, FIRMAN };
