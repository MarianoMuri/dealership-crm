const ExcelJS = require('exceljs');
const { Op } = require('sequelize');
const {
  Usuario, Cliente, Unidad, Usado, Pago, Gasto, Auditoria,
} = require('../db');
const { ErrorCaja } = require('../caja/servicio');
const { comisiones, rangoMes } = require('../control/panel');

/**
 * Reportes en Excel para Gerencia y el Dueño. Cada exportación queda en el historial:
 * es información que sale del sistema (costos, clientes, plata).
 */
const TZ = 'America/Argentina/Buenos_Aires';
const partesAR = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** Excel no guarda zona horaria: se escribe la hora de Argentina "tal cual" (como UTC), sin depender del servidor. */
const fechaAR = (d) => {
  if (!d) return null;
  const p = Object.fromEntries(partesAR.formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second));
};
const PESOS = '"$"#,##0';
const exigirJefe = (a) => { if (!['duenio', 'gerente'].includes(a.rol)) throw new ErrorCaja('Solo Gerencia y el Dueño exportan reportes.', 403); };

/** Agrega una hoja con encabezado fijo, filtros y formato por columna. */
function hoja(libro, nombre, columnas, filas, totales) {
  const h = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
  h.columns = columnas.map((c) => ({ header: c.titulo, key: c.clave, width: c.ancho || 16, style: c.formato ? { numFmt: c.formato } : undefined }));
  h.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4FD8' } };
  filas.forEach((f) => h.addRow(f));
  if (filas.length) h.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnas.length } };
  if (totales && filas.length) {
    const fila = h.addRow({});
    fila.font = { bold: true };
    fila.getCell(1).value = 'Total';
    for (const clave of totales) {
      const col = h.getColumn(clave);
      const letra = col.letter;
      fila.getCell(clave).value = { formula: `SUM(${letra}2:${letra}${filas.length + 1})` };
    }
  }
  return h;
}

const FECHA = { formato: 'dd/mm/yyyy hh:mm', ancho: 17 };
const DIA = { formato: 'dd/mm/yyyy', ancho: 12 };

async function libroVentas(mes, actor) {
  const c = await comisiones(actor, mes);
  const libro = new ExcelJS.Workbook();
  hoja(libro, 'Ventas facturadas', [
    { titulo: 'Fecha', clave: 'fecha', ...FECHA }, { titulo: 'Factura', clave: 'factura', ancho: 18 },
    { titulo: 'Cliente', clave: 'cliente', ancho: 26 }, { titulo: 'Unidad', clave: 'unidad', ancho: 32 },
    { titulo: 'Vendedor', clave: 'vendedor', ancho: 20 }, { titulo: 'Total', clave: 'total', formato: PESOS },
    { titulo: 'IVA %', clave: 'alicuota', ancho: 8 }, { titulo: 'Neto sin IVA', clave: 'neto', formato: PESOS },
    { titulo: 'Comisión %', clave: 'porcentaje', ancho: 11 }, { titulo: 'Comisión', clave: 'comision', formato: PESOS },
  ], c.detalle.map((f) => ({ ...f, fecha: fechaAR(f.fecha) })), ['total', 'neto', 'comision']);
  hoja(libro, 'Comisiones por vendedor', [
    { titulo: 'Vendedor', clave: 'vendedor', ancho: 22 }, { titulo: 'Unidades', clave: 'ventas', ancho: 10 },
    { titulo: 'Neto sin IVA', clave: 'neto', formato: PESOS }, { titulo: 'Comisión', clave: 'comision', formato: PESOS },
  ], c.porVendedor, ['ventas', 'neto', 'comision']);
  return libro;
}

async function libroPagos(mes) {
  const r = rangoMes(mes);
  const pagos = await Pago.findAll({ where: { createdAt: { [Op.gte]: r.desde, [Op.lt]: r.hasta } }, include: [{ model: Cliente, attributes: ['nombre'] }], order: [['createdAt', 'ASC']] });
  const libro = new ExcelJS.Workbook();
  hoja(libro, 'Pagos', [
    { titulo: 'Fecha', clave: 'fecha', ...FECHA }, { titulo: 'Recibo', clave: 'recibo', ancho: 11 },
    { titulo: 'Cliente', clave: 'cliente', ancho: 26 }, { titulo: 'Concepto', clave: 'concepto', ancho: 12 },
    { titulo: 'Unidad', clave: 'unidad', ancho: 32 }, { titulo: 'Medio', clave: 'medio', ancho: 16 },
    { titulo: 'Monto', clave: 'monto', formato: PESOS }, { titulo: 'Pagó', clave: 'pagador', ancho: 22 },
    { titulo: 'Pago de un tercero', clave: 'tercero', ancho: 10 }, { titulo: 'Registró', clave: 'registradoPor', ancho: 18 },
  ], pagos.map((p) => ({
    fecha: fechaAR(p.createdAt), recibo: p.recibo, cliente: p.Cliente?.nombre, concepto: p.concepto, unidad: p.unidad, medio: p.medio,
    monto: Number(p.monto), pagador: p.pagador || p.Cliente?.nombre, tercero: p.pagaTercero ? 'Sí' : '', registradoPor: p.registradoPor,
  })), ['monto']);
  return libro;
}

async function libroStock() {
  const [ceroKm, usados] = await Promise.all([
    Unidad.findAll({ order: [['estado', 'ASC'], ['modelo', 'ASC']] }),
    Usado.findAll({ include: [Gasto], order: [['estado', 'ASC'], ['modelo', 'ASC']] }),
  ]);
  const libro = new ExcelJS.Workbook();
  hoja(libro, '0km', [
    { titulo: 'Estado', clave: 'estado', ancho: 20 }, { titulo: 'Modelo', clave: 'modelo', ancho: 22 },
    { titulo: 'Versión', clave: 'version', ancho: 16 }, { titulo: 'Categoría', clave: 'categoria', ancho: 11 },
    { titulo: 'Color', clave: 'color', ancho: 12 }, { titulo: 'Año', clave: 'anio', ancho: 7 },
    { titulo: 'VIN', clave: 'vin', ancho: 20 }, { titulo: 'Motor', clave: 'motor', ancho: 14 },
    { titulo: 'Costo', clave: 'costo', formato: PESOS }, { titulo: 'Precio', clave: 'precio', formato: PESOS },
    { titulo: 'Recibida', clave: 'recibidaEn', ...DIA },
  ], ceroKm.map((u) => ({ ...u.get(), costo: u.costo == null ? null : Number(u.costo), precio: Number(u.precio), recibidaEn: fechaAR(u.recibidaEn) })), ['costo', 'precio']);
  hoja(libro, 'Usados', [
    { titulo: 'Estado', clave: 'estado', ancho: 20 }, { titulo: 'Patente', clave: 'patente', ancho: 11 },
    { titulo: 'Modelo', clave: 'modelo', ancho: 22 }, { titulo: 'Año', clave: 'anio', ancho: 7 }, { titulo: 'Km', clave: 'km', ancho: 9, formato: '#,##0' },
    { titulo: 'Origen', clave: 'origen', ancho: 15 }, { titulo: '08 a nombre de', clave: 'titular', ancho: 24 },
    { titulo: 'Toma', clave: 'costo', formato: PESOS }, { titulo: 'Gastos', clave: 'gastos', formato: PESOS },
    { titulo: 'Mercado', clave: 'mercado', formato: PESOS }, { titulo: 'Precio', clave: 'precio', formato: PESOS },
    { titulo: 'Fotos', clave: 'fotos', ancho: 7 }, { titulo: 'En stock desde', clave: 'ingresoEn', ...DIA },
    { titulo: 'Vendido', clave: 'vendidoEn', ...DIA }, { titulo: 'Precio de venta', clave: 'precioVenta', formato: PESOS },
    { titulo: 'Comprador', clave: 'comprador', ancho: 22 },
  ], usados.map((u) => ({
    ...u.get(),
    titular: u.titular08 === 'Concesionaria' ? 'Concesionaria' : `${u.titularNombre || '—'} (${u.titular08})`,
    costo: Number(u.costo), mercado: u.mercado == null ? null : Number(u.mercado), precio: u.precio == null ? null : Number(u.precio),
    gastos: (u.Gastos || []).reduce((a, g) => a + Number(g.monto), 0),
    precioVenta: u.precioVenta == null ? null : Number(u.precioVenta),
    ingresoEn: fechaAR(u.ingresoEn), vendidoEn: fechaAR(u.vendidoEn),
  })), ['costo', 'gastos', 'precio']);
  return libro;
}

async function libroClientes(mes) {
  const r = mes ? rangoMes(mes) : null;
  const clientes = await Cliente.findAll({
    where: r ? { createdAt: { [Op.gte]: r.desde, [Op.lt]: r.hasta } } : {},
    include: [{ model: Usuario, as: 'vendedor', attributes: ['nombre'] }], order: [['createdAt', 'ASC']],
  });
  const libro = new ExcelJS.Workbook();
  hoja(libro, 'Clientes', [
    { titulo: 'Alta', clave: 'alta', ...DIA }, { titulo: 'Cliente', clave: 'nombre', ancho: 26 },
    { titulo: 'Celular', clave: 'telefono', ancho: 15 }, { titulo: 'Mail', clave: 'email', ancho: 24 },
    { titulo: 'Origen', clave: 'origen', ancho: 11 }, { titulo: 'Interés', clave: 'interes', ancho: 22 },
    { titulo: 'Vendedor', clave: 'vendedor', ancho: 20 }, { titulo: 'Estado', clave: 'estado', ancho: 16 },
    { titulo: 'Usado declarado', clave: 'usado', ancho: 26 }, { titulo: 'Motivo de no compra', clave: 'motivoNoCompra', ancho: 22 },
    { titulo: 'Encuesta postventa', clave: 'encuestaRespuesta', ancho: 30 },
  ], clientes.map((c) => ({
    ...c.get(), alta: fechaAR(c.createdAt), vendedor: c.vendedor?.nombre,
    usado: c.tieneUsado ? `${c.usadoPatente} · ${c.usadoModelo || ''}` : 'No',
  })));
  return libro;
}

const REPORTES = {
  ventas: { titulo: 'Ventas y comisiones', conMes: true, armar: libroVentas },
  pagos: { titulo: 'Pagos', conMes: true, armar: libroPagos },
  stock: { titulo: 'Stock', conMes: false, armar: libroStock },
  clientes: { titulo: 'Clientes', conMes: 'opcional', armar: libroClientes },
};

/** Devuelve { nombreArchivo, buffer } y deja la exportación en el historial. */
async function exportar(tipo, mes, actor) {
  exigirJefe(actor);
  const rep = REPORTES[tipo];
  if (!rep) throw new ErrorCaja('Reporte inexistente.', 404);
  if (rep.conMes === true && !rangoMes(mes)) throw new ErrorCaja('Indicá el mes como AAAA-MM.');
  if (rep.conMes === 'opcional' && mes && !rangoMes(mes)) throw new ErrorCaja('Indicá el mes como AAAA-MM.');
  const libro = await rep.armar(mes, actor);
  libro.creator = actor.nombre;
  libro.created = new Date();
  const buffer = await libro.xlsx.writeBuffer();
  await Auditoria.create({ usuario: actor.nombre, area: 'Reportes', accion: 'Reporte exportado', detalle: `${rep.titulo}${mes ? ` · ${mes}` : ''}` });
  return { nombreArchivo: `${tipo}${mes ? `-${mes}` : ''}.xlsx`, buffer: Buffer.from(buffer) };
}

module.exports = { exportar, REPORTES };
