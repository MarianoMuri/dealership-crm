const { Op } = require('sequelize');
const {
  Usuario, Cliente, Evento, MensajeWA, Usado, Unidad, Pago, Factura, Descuento, Alerta, Auditoria,
} = require('../db');
const { pedirJSON, exigirIA, modeloActual, REGLA_DATOS, ErrorIAFuncion } = require('./base');
const { llamarClaude, textoDe } = require('../asistente/claude');
const { buscarStock } = require('../asistente/herramientas');
const { ventanaAbierta } = require('../asistente/agente');
const { normalizarPatente } = require('../util/patente');
const { comisiones } = require('../control/panel');
const { datosVendedores } = require('./antifraude');

const TZ = 'America/Argentina/Buenos_Aires';
const hoyAR = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

// ---------------------------------------------------------------------------
// 4 y 5. Para el vendedor: resumen de la ficha, próximo paso y mensaje sugerido
// ---------------------------------------------------------------------------
const ESQUEMA_VENDEDOR = {
  type: 'object',
  properties: {
    resumen: { type: 'string', description: 'Qué quiere el cliente, qué se le ofreció y en qué quedó. Máximo 3 líneas.' },
    proximoPaso: { type: 'string', description: 'La acción concreta que conviene hacer ahora.' },
    cuando: { type: 'string', description: 'Cuándo hacerla (hoy, mañana a la mañana, etc.).' },
    mensaje: { type: 'string', description: 'Mensaje de WhatsApp listo para mandar, cordial, en voseo, de 1 a 4 líneas. Sin prometer precios finales, descuentos ni reservas.' },
  },
  required: ['resumen', 'proximoPaso', 'cuando', 'mensaje'],
};

async function ayudaVendedor(cliente, actor, opciones) {
  await exigirIA();
  const [eventos, mensajes, vendedor] = await Promise.all([
    Evento.findAll({ where: { clienteId: cliente.id }, order: [['createdAt', 'DESC']], limit: 30 }),
    MensajeWA.findAll({ where: { clienteId: cliente.id }, order: [['createdAt', 'DESC']], limit: 20 }),
    cliente.vendedorId ? Usuario.findByPk(cliente.vendedorId) : null,
  ]);
  const busca = cliente.calificacion?.busca || cliente.interes;
  const stock = busca ? (await buscarStock({ texto: busca })).unidades.slice(0, 5) : [];
  const datos = {
    hoy: hoyAR(), cliente: cliente.nombre.split(' ')[0], estado: cliente.estado, origen: cliente.origen, interes: cliente.interes,
    calificacion: cliente.calificacion, puntaje: cliente.puntaje, resumenAsistente: cliente.resumenIA,
    usado: cliente.tieneUsado ? cliente.usadoModelo : 'no entrega', proximaAccion: cliente.proximaAccion, proximoContacto: cliente.proximoContacto,
    vendedor: vendedor?.nombre?.split(' ')[0],
    historial: eventos.reverse().map((e) => `${e.createdAt.toISOString().slice(0, 10)} · ${e.autor}: ${e.detalle}`),
    whatsapp: mensajes.reverse().map((m) => `${m.direccion === 'entrante' ? 'Cliente' : m.autor || 'Automático'}: ${m.texto || `[${m.plantilla}]`}`),
    stockQueCoincide: stock,
    ventanaWhatsAppAbierta: ventanaAbierta(cliente),
  };
  const r = await pedirJSON({
    system: `Ayudás a un vendedor de una concesionaria de autos en Argentina a avanzar con un cliente. Español rioplatense. Si el cliente ya compró o está cerrado, decilo en el próximo paso. Si la ventana de WhatsApp está cerrada, el próximo paso es llamarlo, y el mensaje sirve como guion. ${REGLA_DATOS}`,
    contenido: `Datos del cliente (JSON):\n${JSON.stringify(datos)}`, esquema: ESQUEMA_VENDEDOR, maxTokens: 700,
  }, opciones);
  await Auditoria.create({ usuario: actor.nombre, area: 'IA', accion: 'Ayuda para el vendedor', detalle: cliente.nombre });
  return { ...r, ventanaAbierta: datos.ventanaWhatsAppAbierta };
}

// ---------------------------------------------------------------------------
// 7. Documentos con foto: título, cédula, 08 o DNI → datos para el formulario
// ---------------------------------------------------------------------------
const ESQUEMA_DOCUMENTO = {
  type: 'object',
  properties: {
    tipoDocumento: { type: 'string', enum: ['título del automotor', 'cédula de identificación', 'formulario 08', 'DNI', 'otro', 'no se lee'] },
    patente: { type: 'string' }, marca: { type: 'string' }, modelo: { type: 'string' }, anio: { type: 'integer' },
    motor: { type: 'string' }, chasis: { type: 'string' }, titular: { type: 'string' }, dni: { type: 'string' },
    observaciones: { type: 'string', description: 'Qué no se pudo leer o qué conviene verificar.' },
  },
  required: ['tipoDocumento'],
};
const TIPOS_IMAGEN = { 'image/jpeg': true, 'image/png': true, 'image/webp': true };

/** Lee los datos de una foto. La imagen no se guarda: solo viaja a la IA y se descarta. */
async function leerDocumento({ buffer, tipo }, actor, opciones) {
  await exigirIA();
  if (!TIPOS_IMAGEN[tipo]) throw new ErrorIAFuncion('Mandá una foto JPG, PNG o WebP.');
  const r = await pedirJSON({
    system: `Leés documentación de autos y personas de Argentina (título del automotor, cédula verde o azul, formulario 08, DNI) para cargar datos en un sistema. Copiá exactamente lo que se ve. Si un dato no se lee con seguridad, dejalo vacío y explicalo en observaciones. Nunca completes con suposiciones.`,
    contenido: [
      { type: 'image', source: { type: 'base64', media_type: tipo, data: buffer.toString('base64') } },
      { type: 'text', text: 'Extraé los datos del documento.' },
    ],
    esquema: ESQUEMA_DOCUMENTO, maxTokens: 500,
  }, opciones);
  if (r.patente) r.patente = normalizarPatente(r.patente) || r.patente;
  if (r.motor) r.motor = String(r.motor).toUpperCase();
  if (r.chasis) r.chasis = String(r.chasis).toUpperCase();
  await Auditoria.create({ usuario: actor.nombre, area: 'IA', accion: 'Documento leído con IA', detalle: `${r.tipoDocumento}${r.patente ? ` · ${r.patente}` : ''}` });
  return r;
}

// ---------------------------------------------------------------------------
// 8. Precio de toma sugerido, con las operaciones de la propia concesionaria
// ---------------------------------------------------------------------------
const ESQUEMA_TOMA = {
  type: 'object',
  properties: {
    tomaMinima: { type: 'integer' }, tomaMaxima: { type: 'integer' }, ventaSugerida: { type: 'integer' },
    confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
    razones: { type: 'array', items: { type: 'string' }, maxItems: 5 },
  },
  required: ['confianza', 'razones'],
};

const palabra = (m) => String(m || '').trim().split(/\s+/)[0];

async function comparables({ modelo, anio }) {
  const usados = await Usado.findAll({
    where: { modelo: { [Usado.sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like]: `%${palabra(modelo).replace(/[%_\\]/g, '')}%` }, ...(anio ? { anio: { [Op.between]: [anio - 3, anio + 3] } } : {}) },
    order: [['createdAt', 'DESC']], limit: 20,
  });
  return usados.map((u) => ({
    modelo: u.modelo, anio: u.anio, km: u.km, toma: Number(u.costo), mercadoAlIngresar: u.mercado == null ? null : Number(u.mercado),
    precioPublicado: u.precio == null ? null : Number(u.precio), estado: u.estado, precioVenta: u.precioVenta == null ? null : Number(u.precioVenta),
    diasHastaVender: u.vendidoEn && u.ingresoEn ? Math.round((new Date(u.vendidoEn) - new Date(u.ingresoEn)) / 86400000) : null,
  }));
}

async function precioToma({ modelo, anio, km, mercado }, actor, opciones) {
  await exigirIA();
  if (!modelo || String(modelo).trim().length < 2) throw new ErrorIAFuncion('Indicá el modelo.');
  const comp = await comparables({ modelo, anio: Number(anio) || null });
  const conMercado = comp.filter((c) => c.mercadoAlIngresar > 0);
  const relacion = conMercado.length ? Math.round((conMercado.reduce((a, c) => a + c.toma / c.mercadoAlIngresar, 0) / conMercado.length) * 100) : null;
  const datos = { usado: { modelo, anio: Number(anio) || null, km: Number(km) || null, precioDeMercadoInformado: Number(mercado) || null }, comparablesPropios: comp, tomaPromedioComoPorcentajeDelMercado: relacion };
  const r = await pedirJSON({
    system: `Ayudás a la persona de tasación de una concesionaria de autos en Argentina a definir un rango de toma para un usado. Basate en el precio de mercado informado y en las operaciones propias de la concesionaria (cuánto se tomó, a cuánto se publicó, a cuánto se vendió y en cuántos días). Si no hay precio de mercado ni comparables suficientes, no des números: poné confianza baja y explicá qué falta. Es una sugerencia: la decisión es de la persona. ${REGLA_DATOS}`,
    contenido: `Datos (JSON):\n${JSON.stringify(datos)}`, esquema: ESQUEMA_TOMA, maxTokens: 600,
  }, opciones);
  await Auditoria.create({ usuario: actor.nombre, area: 'IA', accion: 'Toma sugerida por IA', detalle: `${modelo} ${anio || ''} · ${r.tomaMinima ? `${r.tomaMinima}–${r.tomaMaxima}` : 'sin rango'} · confianza ${r.confianza}` });
  return { ...r, comparables: comp.length, tomaPromedioComoPorcentajeDelMercado: relacion };
}

// ---------------------------------------------------------------------------
// 9. Preguntas en lenguaje común (Dueño y Gerencia), con consultas de solo lectura
// ---------------------------------------------------------------------------
const rango = (desde, hasta) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(desde || '') ? desde : hoyAR();
  const h = /^\d{4}-\d{2}-\d{2}$/.test(hasta || '') ? hasta : d;
  return { [Op.gte]: new Date(`${d}T00:00:00-03:00`), [Op.lt]: new Date(new Date(`${h}T00:00:00-03:00`).getTime() + 86400000) };
};
const periodo = { desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD (incluido)' } };

const CONSULTAS = [
  {
    name: 'ventas', description: 'Ventas facturadas en un período: cantidad, total, neto y por vendedor.', input_schema: { type: 'object', properties: periodo, required: ['desde', 'hasta'] },
    async run({ desde, hasta }) {
      const f = await Factura.findAll({ where: { createdAt: rango(desde, hasta) }, include: [{ model: Usuario, as: 'vendedor', attributes: ['nombre'] }] });
      const por = {};
      for (const x of f) { const k = x.vendedor?.nombre || 'sin vendedor'; por[k] = por[k] || { ventas: 0, total: 0 }; por[k].ventas += 1; por[k].total += Number(x.total); }
      return { cantidad: f.length, total: f.reduce((a, x) => a + Number(x.total), 0), neto: f.reduce((a, x) => a + Number(x.neto), 0), porVendedor: por };
    },
  },
  {
    name: 'pagos', description: 'Pagos registrados en Caja en un período: total, por medio, por concepto y de terceros.', input_schema: { type: 'object', properties: periodo, required: ['desde', 'hasta'] },
    async run({ desde, hasta }) {
      const p = await Pago.findAll({ where: { createdAt: rango(desde, hasta) } });
      const suma = (k) => { const o = {}; for (const x of p) o[x[k]] = (o[x[k]] || 0) + Number(x.monto); return o; };
      return { cantidad: p.length, total: p.reduce((a, x) => a + Number(x.monto), 0), porMedio: suma('medio'), porConcepto: suma('concepto'), deTerceros: p.filter((x) => x.pagaTercero).length };
    },
  },
  {
    name: 'clientes', description: 'Clientes cargados en un período: por estado, origen y vendedor.', input_schema: { type: 'object', properties: periodo, required: ['desde', 'hasta'] },
    async run({ desde, hasta }) {
      const c = await Cliente.findAll({ where: { createdAt: rango(desde, hasta) }, include: [{ model: Usuario, as: 'vendedor', attributes: ['nombre'] }] });
      const contar = (fn) => { const o = {}; for (const x of c) { const k = fn(x) || '—'; o[k] = (o[k] || 0) + 1; } return o; };
      return { total: c.length, porEstado: contar((x) => x.estado), porOrigen: contar((x) => x.origen), porVendedor: contar((x) => x.vendedor?.nombre), motivosNoCompra: contar((x) => x.motivoNoCompra) };
    },
  },
  {
    name: 'stock', description: 'Stock actual: 0km y usados por estado, valor a la venta y usados con más días en stock.', input_schema: { type: 'object', properties: {} },
    async run() {
      const [ok, us] = await Promise.all([Unidad.findAll(), Usado.findAll()]);
      const por = (l) => { const o = {}; for (const x of l) o[x.estado] = (o[x.estado] || 0) + 1; return o; };
      const enStock = us.filter((u) => u.estado === 'En stock' && u.ingresoEn).map((u) => ({ modelo: u.modelo, anio: u.anio, dias: Math.floor((Date.now() - new Date(u.ingresoEn)) / 86400000), precio: Number(u.precio) }));
      return { ceroKm: por(ok), usados: por(us), valorALaVenta: [...ok.filter((u) => u.estado === 'Disponible'), ...us.filter((u) => u.estado === 'En stock')].reduce((a, u) => a + Number(u.precio || 0), 0), usadosMasViejos: enStock.sort((a, b) => b.dias - a.dias).slice(0, 5) };
    },
  },
  {
    name: 'descuentos', description: 'Descuentos pedidos y aprobados en un período, por vendedor.', input_schema: { type: 'object', properties: periodo, required: ['desde', 'hasta'] },
    async run({ desde, hasta }) {
      const d = await Descuento.findAll({ where: { createdAt: rango(desde, hasta) } });
      return { pedidos: d.length, aprobados: d.filter((x) => x.estado === 'aprobado').length, montoAprobado: d.filter((x) => x.estado === 'aprobado').reduce((a, x) => a + Number(x.monto), 0), porPedido: d.reduce((o, x) => ({ ...o, [x.pedidoPor]: (o[x.pedidoPor] || 0) + 1 }), {}) };
    },
  },
  {
    name: 'alertas', description: 'Alertas por tipo: las abiertas, o las creadas en un período.', input_schema: { type: 'object', properties: { ...periodo, soloAbiertas: { type: 'boolean' } } },
    async run({ desde, hasta, soloAbiertas }) {
      const where = soloAbiertas || !desde ? { resuelta: false } : { createdAt: rango(desde, hasta) };
      const a = await Alerta.findAll({ where, order: [['createdAt', 'DESC']], limit: 200 });
      const porTipo = {};
      for (const x of a) porTipo[x.tipo] = (porTipo[x.tipo] || 0) + 1;
      return { total: a.length, porTipo, ultimas: a.slice(0, 10).map((x) => ({ tipo: x.tipo, detalle: x.detalle.slice(0, 200) })) };
    },
  },
  {
    name: 'comisiones', description: 'Comisiones de un mes (AAAA-MM) por vendedor.', input_schema: { type: 'object', properties: { mes: { type: 'string' } }, required: ['mes'] },
    async run({ mes }, actor) { const c = await comisiones(actor, mes); return { mes, total: c.total, porVendedor: c.porVendedor }; },
  },
  {
    name: 'vendedores', description: 'Indicadores por vendedor de los últimos 90 días (conversión, descuentos, usados, pagos de terceros, tiempo de primer contacto).', input_schema: { type: 'object', properties: {} },
    run: () => datosVendedores(),
  },
];

async function preguntar(pregunta, actor, opciones) {
  await exigirIA();
  const p = String(pregunta || '').trim();
  if (p.length < 5) throw new ErrorIAFuncion('Escribí la pregunta.');
  const messages = [{ role: 'user', content: [{ type: 'text', text: p.slice(0, 800) }] }];
  const tools = CONSULTAS.map(({ name, description, input_schema: s }) => ({ name, description, input_schema: s }));
  const system = `Respondés preguntas del dueño o el gerente de una concesionaria de autos en Argentina sobre su propio negocio. Hoy es ${hoyAR()} (hora de Argentina). Usá las consultas para obtener los datos; podés hacer varias. Respondé en español rioplatense, corto y concreto, con los números en pesos con puntos de miles. ${REGLA_DATOS} Si la pregunta no se puede responder con las consultas disponibles, decilo.`;
  let respuesta;
  const usadas = [];
  for (let vuelta = 0; vuelta < 6; vuelta += 1) {
    respuesta = await llamarClaude({ system, messages, tools, maxTokens: 900, modelo: await modeloActual() }, opciones);
    const usos = (respuesta.content || []).filter((b) => b.type === 'tool_use');
    if (respuesta.stop_reason !== 'tool_use' || !usos.length) break;
    messages.push({ role: 'assistant', content: respuesta.content });
    const resultados = [];
    for (const u of usos) {
      const c = CONSULTAS.find((x) => x.name === u.name);
      let salida;
      try { salida = c ? await c.run(u.input || {}, actor) : { error: 'Consulta desconocida.' }; } catch (e) { salida = { error: e.message }; }
      usadas.push(u.name);
      resultados.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(salida) });
    }
    messages.push({ role: 'user', content: resultados });
  }
  const texto = textoDe(respuesta) || 'No pude armar una respuesta con los datos disponibles.';
  await Auditoria.create({ usuario: actor.nombre, area: 'IA', accion: 'Pregunta al sistema', detalle: p.slice(0, 250) });
  return { respuesta: texto, consultas: usadas };
}

module.exports = {
  ayudaVendedor, leerDocumento, precioToma, preguntar, comparables, CONSULTAS,
};
