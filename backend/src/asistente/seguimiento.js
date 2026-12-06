const { Op } = require('sequelize');
const config = require('../config');
const {
  Cliente, Evento, Unidad, Usado,
} = require('../db');
const { ajustes, ventanaAbierta } = require('./agente');
const { buscarStock } = require('./herramientas');
const { encolarPlantilla } = require('../whatsapp/servicio');
const { seguimientoLead, pesos } = require('../whatsapp/plantillas');

const DIA = 24 * 60 * 60 * 1000;
const TRABAJABLES = ['Lead nuevo', 'En seguimiento', 'Próximo a vender'];

/** La novedad del seguimiento sale de datos reales (nunca la inventa la IA): lo que entró o lo que hay en stock. */
async function novedadPara(cliente) {
  const cal = cliente.calificacion || {};
  if (cal.novedad) return cal.novedad;
  const busca = cal.sinStock || cal.busca || cliente.interes;
  if (!busca) return 'Seguimos con opciones de 0km y usados, y planes de financiación.';
  const { unidades } = await buscarStock({ texto: busca });
  if (unidades.length) {
    const desde = Math.min(...unidades.map((u) => u.precio));
    return `Tenemos ${unidades.length === 1 ? 'una opción' : `${unidades.length} opciones`} de ${busca} disponibles, desde ${pesos(desde)}.`;
  }
  return `Seguimos atentos a lo que buscás (${busca}).`;
}

/** Próxima fecha de seguimiento según cuántos se mandaron (contados desde el último mensaje del cliente). */
function proximaFecha(cliente, enviados) {
  const base = new Date(cliente.ultimoMensajeEn || cliente.createdAt).getTime();
  const dias = config.ia.seguimientos[enviados] ?? config.ia.dormidoDias;
  return new Date(Math.max(base + dias * DIA, Date.now() + 60 * 60 * 1000));
}

/**
 * Recorre los clientes que trabaja el asistente y no respondieron:
 * manda el seguimiento que toca (plantilla aprobada, porque la ventana de 24 h ya cerró)
 * o, si ya pasaron todos los intentos o los días configurados, los pasa a "Dormido".
 */
async function procesarSeguimientos() {
  if (!(await ajustes()).activa) return { enviados: 0, dormidos: 0 };
  const vencidos = await Cliente.findAll({
    where: { asistente: 'ia', estado: TRABAJABLES, noContactar: false, proximoSeguimientoIA: { [Op.lte]: new Date() } },
    order: [['proximoSeguimientoIA', 'ASC']], limit: 100,
  });
  let enviados = 0; let dormidos = 0;
  for (const c of vencidos) {
    if (ventanaAbierta(c)) { await c.update({ proximoSeguimientoIA: proximaFecha(c, c.seguimientosIA) }); continue; }
    const diasSinRespuesta = (Date.now() - new Date(c.ultimoMensajeEn || c.createdAt).getTime()) / DIA;
    if (c.seguimientosIA >= config.ia.seguimientos.length || diasSinRespuesta >= config.ia.dormidoDias) {
      await c.update({ estado: 'Dormido', proximoSeguimientoIA: null });
      await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: 'Asistente', detalle: `Pasa a "Dormido": no respondió ${c.seguimientosIA} seguimiento(s) en ${Math.floor(diasSinRespuesta)} días. Se reactiva si vuelve a escribir o si entra lo que busca.` });
      dormidos += 1;
      continue;
    }
    const novedad = await novedadPara(c);
    await encolarPlantilla({ plantilla: seguimientoLead({ cliente: c, novedad }), cliente: c });
    const cal = { ...(c.calificacion || {}) };
    delete cal.novedad;
    await c.update({ seguimientosIA: c.seguimientosIA + 1, proximoSeguimientoIA: proximaFecha(c, c.seguimientosIA + 1), calificacion: cal });
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: 'Asistente', detalle: `Seguimiento ${c.seguimientosIA}/${config.ia.seguimientos.length} por WhatsApp: "${novedad}"` });
    enviados += 1;
  }
  return { enviados, dormidos };
}

const palabraClave = (modelo) => String(modelo || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-z0-9]+/).find((p) => p.length >= 3 && !['nuevo', 'usado', 'auto'].includes(p));
const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Entró una unidad al stock: a los clientes que buscaban algo así (incluidos los "Dormidos")
 * se les adelanta el seguimiento con esa novedad, y queda en su ficha para el vendedor.
 */
async function avisarIngresoStock(tipo, id) {
  if (!(await ajustes()).activa) return 0;
  const u = await (tipo === '0km' ? Unidad : Usado).findByPk(id);
  const clave = palabraClave(u?.modelo);
  if (!clave) return 0;
  const candidatos = await Cliente.findAll({ where: { asistente: 'ia', estado: [...TRABAJABLES, 'Dormido'], noContactar: false }, limit: 500 });
  const marca = `${tipo}-${id}`;
  let avisados = 0;
  for (const c of candidatos) {
    const cal = { ...(c.calificacion || {}) };
    const busca = normal([cal.busca, cal.sinStock, c.interes].filter(Boolean).join(' '));
    if (!busca.includes(clave) || (cal.avisados || []).includes(marca)) continue;
    cal.avisados = [...(cal.avisados || []), marca].slice(-20);
    cal.novedad = `Entró ${tipo === '0km' ? 'un 0km' : 'un usado'} ${u.modelo}${u.anio ? ` ${u.anio}` : ''} que puede interesarte, a ${pesos(u.precio)}.`;
    await c.update({
      calificacion: cal, estado: c.estado === 'Dormido' ? 'En seguimiento' : c.estado, proximoSeguimientoIA: new Date(),
      seguimientosIA: Math.min(c.seguimientosIA, Math.max(config.ia.seguimientos.length - 1, 0)),
    });
    await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: 'Asistente', detalle: `Entró ${u.modelo}${u.anio ? ` ${u.anio}` : ''} (${tipo}), que coincide con lo que buscaba. Se le avisa por WhatsApp.` });
    avisados += 1;
  }
  return avisados;
}

function iniciarSeguimientos(intervaloMs = 15 * 60 * 1000) {
  const t = setInterval(() => procesarSeguimientos().catch((e) => console.error('[asistente] seguimientos:', e)), intervaloMs);
  t.unref();
  return t;
}

module.exports = {
  procesarSeguimientos, avisarIngresoStock, iniciarSeguimientos, novedadPara, proximaFecha,
};
