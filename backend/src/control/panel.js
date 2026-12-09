const { Op } = require('sequelize');
const {
  sequelize, Usuario, Cliente, Usado, Pago, Descuento, Alerta, Auditoria, Factura, Configuracion,
} = require('../db');
const { ErrorCaja } = require('../caja/servicio');
const { pesos } = require('../whatsapp/plantillas');

const esJefe = (a) => ['duenio', 'gerente'].includes(a.rol);
const exigirJefe = (a) => { if (!esJefe(a)) throw new ErrorCaja('Solo Gerencia y el Dueño.', 403); };
const CONCRETADOS = ['Reservado', 'Vendido', 'Entregado'];

/** Panel del dueño: alertas abiertas e indicadores por vendedor (si uno se despega del resto, hay que mirarlo). */
async function panel(actor) {
  exigirJefe(actor);
  const alertas = await Alerta.findAll({ where: { resuelta: false }, order: [['createdAt', 'DESC']], limit: 300 });
  const porTipo = {};
  for (const a of alertas) porTipo[a.tipo] = (porTipo[a.tipo] || 0) + 1;

  const vendedores = await Usuario.findAll({ where: { rol: 'vendedor' }, attributes: ['id', 'nombre', 'activo'], order: [['nombre', 'ASC']] });
  const clientes = await Cliente.findAll({ attributes: ['id', 'vendedorId', 'estado', 'tieneUsado', 'motivoNoCompra'] });
  const usadosEntregados = new Set((await Usado.findAll({ where: { origen: 'Parte de pago' }, attributes: ['clienteId'] })).map((u) => u.clienteId));
  const terceros = await Pago.findAll({ where: { pagaTercero: true }, attributes: ['clienteId', 'monto'] });
  const descuentos = await Descuento.findAll({ where: { estado: 'aprobado' }, attributes: ['clienteId', 'monto'] });
  const vendedorDe = new Map(clientes.map((c) => [c.id, c.vendedorId]));

  const indicadores = vendedores.map((v) => {
    const mios = clientes.filter((c) => c.vendedorId === v.id);
    const ventas = mios.filter((c) => CONCRETADOS.includes(c.estado));
    const conUsado = ventas.filter((c) => c.tieneUsado);
    const sinEntrar = conUsado.filter((c) => !usadosEntregados.has(c.id));
    const noCompraConUsado = mios.filter((c) => c.estado === 'No compró' && c.tieneUsado).length;
    const pt = terceros.filter((p) => vendedorDe.get(p.clienteId) === v.id);
    const desc = descuentos.filter((d) => vendedorDe.get(d.clienteId) === v.id).reduce((a, d) => a + Number(d.monto), 0);
    const banderas = sinEntrar.length + pt.length + noCompraConUsado;
    return {
      vendedorId: v.id, nombre: v.nombre, activo: v.activo,
      clientes: mios.length, ventas: ventas.length,
      conversion: mios.length ? Math.round((ventas.length / mios.length) * 100) : 0,
      ventasConUsadoDeclarado: conUsado.length, usadoDeclaradoQueNoEntro: sinEntrar.length,
      noComproConUsado: noCompraConUsado, pagosDeTerceros: pt.length, descuentosAprobados: desc,
      banderas, revisar: banderas >= 3,
    };
  });

  return {
    alertas: alertas.map((a) => ({ id: a.id, tipo: a.tipo, detalle: a.detalle, fecha: a.createdAt })),
    alertasPorTipo: porTipo,
    indicadores,
  };
}

/** Cerrar una alerta exige decir qué se verificó. Queda en el historial. */
async function resolverAlerta(id, { resolucion }, actor) {
  exigirJefe(actor);
  const r = String(resolucion || '').trim();
  if (r.length < 10) throw new ErrorCaja('Contá qué se verificó o qué se hizo (mínimo 10 caracteres).');
  return sequelize.transaction(async (transaction) => {
    const a = await Alerta.findByPk(id, { transaction });
    if (!a) throw new ErrorCaja('Alerta inexistente.', 404);
    if (a.resuelta) throw new ErrorCaja('La alerta ya está resuelta.', 409);
    await a.update({ resuelta: true, resueltaPor: actor.nombre, resolucion: r, resueltaEn: new Date() }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Alerta', accion: 'Alerta resuelta', detalle: `${a.tipo}: ${r}` }, { transaction });
    return a;
  });
}

/** Historial completo con filtros. Nadie lo puede editar ni borrar (ver db.js). */
async function auditoria(actor, f = {}) {
  exigirJefe(actor);
  const where = {};
  const op = sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like;
  if (f.area) where.area = f.area;
  if (f.usuario) where.usuario = { [op]: `%${String(f.usuario).replace(/[%_\\]/g, '')}%` };
  if (f.q) {
    const like = `%${String(f.q).replace(/[%_\\]/g, '')}%`;
    where[Op.or] = [{ accion: { [op]: like } }, { detalle: { [op]: like } }];
  }
  const rango = {};
  if (f.desde) rango[Op.gte] = new Date(`${f.desde}T00:00:00-03:00`);
  if (f.hasta) rango[Op.lt] = new Date(new Date(`${f.hasta}T00:00:00-03:00`).getTime() + 86400000);
  if (Object.getOwnPropertySymbols(rango).length) where.createdAt = rango;
  const limite = Math.min(Number(f.limite) || 100, 500);
  const pagina = Math.max(Number(f.pagina) || 1, 1);
  const { rows, count } = await Auditoria.findAndCountAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: limite, offset: (pagina - 1) * limite });
  const areas = (await Auditoria.findAll({ attributes: [[sequelize.fn('DISTINCT', sequelize.col('area')), 'area']], raw: true })).map((x) => x.area).sort();
  return { total: count, pagina, areas, registros: rows };
}

// ---------- Comisiones ----------

async function porcentajeComision(transaction) {
  const c = await Configuracion.findByPk('comisionPct', { transaction });
  return c ? Number(c.valor) : Number(process.env.COMISION_PCT || 1);
}

async function cambiarPorcentaje(valor, actor) {
  if (!['duenio', 'gerente'].includes(actor.rol)) throw new ErrorCaja('El porcentaje de comisión lo definen el Dueño o el Gerente.', 403);
  const v = Number(valor);
  if (!(v > 0 && v <= 10)) throw new ErrorCaja('Porcentaje inválido (entre 0,01 y 10).');
  return sequelize.transaction(async (transaction) => {
    const antes = await porcentajeComision(transaction);
    await Configuracion.upsert({ clave: 'comisionPct', valor: String(v) }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Comisiones', accion: 'Porcentaje de comisión cambiado', detalle: `${antes}% → ${v}% (rige para las facturas que se emitan desde ahora)` }, { transaction });
    return { porcentaje: v };
  });
}

const rangoMes = (mes) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes || ''))) return null;
  const desde = new Date(`${mes}-01T00:00:00-03:00`);
  const [a, m] = mes.split('-').map(Number);
  const hasta = new Date(`${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01T00:00:00-03:00`);
  return { desde, hasta };
};

/**
 * Comisión = % sobre el neto sin IVA de cada factura (precio − descuentos aprobados, sin IVA).
 * El vendedor y el % quedan fijos al facturar. El vendedor ve su total; el detalle, Gerencia y el Dueño.
 */
async function comisiones(actor, mes) {
  if (!['vendedor', 'gerente', 'duenio'].includes(actor.rol)) throw new ErrorCaja('Tu rol no ve comisiones.', 403);
  const r = rangoMes(mes);
  if (!r) throw new ErrorCaja('Indicá el mes como AAAA-MM.');
  const where = { createdAt: { [Op.gte]: r.desde, [Op.lt]: r.hasta } };
  if (actor.rol === 'vendedor') where.vendedorId = actor.id;
  const facturas = await Factura.findAll({ where, include: [{ model: Cliente, attributes: ['nombre'] }, { model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] }], order: [['createdAt', 'ASC']] });
  const filas = facturas.map((f) => {
    const neto = Number(f.neto); const pct = Number(f.comisionPct ?? 1);
    return { factura: `${f.tipo} ${String(f.puntoVenta).padStart(4, '0')}-${String(f.numero).padStart(8, '0')}`, fecha: f.createdAt, cliente: f.Cliente?.nombre, unidad: f.detalle.split(' · ')[0], vendedorId: f.vendedorId, vendedor: f.vendedor?.nombre || '—', total: Number(f.total), alicuota: Number(f.alicuota), neto, porcentaje: pct, comision: Math.round(neto * pct) / 100 };
  });
  const total = filas.reduce((a, x) => a + x.comision, 0);
  if (actor.rol === 'vendedor') {
    return { mes, total, ventas: filas.map(({ factura, fecha, cliente, unidad, comision }) => ({ factura, fecha, cliente, unidad, comision })) };
  }
  const porVendedor = {};
  for (const x of filas) {
    const k = x.vendedor;
    porVendedor[k] = porVendedor[k] || { vendedor: k, ventas: 0, neto: 0, comision: 0 };
    porVendedor[k].ventas += 1; porVendedor[k].neto += x.neto; porVendedor[k].comision += x.comision;
  }
  return { mes, porcentajeActual: await porcentajeComision(), total, porVendedor: Object.values(porVendedor), detalle: filas };
}

module.exports = {
  panel, resolverAlerta, auditoria, porcentajeComision, cambiarPorcentaje, comisiones, pesos, rangoMes,
};
