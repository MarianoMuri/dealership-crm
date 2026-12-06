const { Op } = require('sequelize');
const {
  Usuario, Cliente, Pago, Factura, Alerta, Evento, Usado, Descuento, MensajeWA, ResumenDiario, Auditoria,
} = require('../db');
const { iaDisponible, pedirJSON, REGLA_DATOS } = require('./base');
const { pesos } = require('../whatsapp/plantillas');
const { enviarMail } = require('../mail');

const TZ = 'America/Argentina/Buenos_Aires';
const diaAR = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const inicioDia = (dia) => new Date(`${dia}T00:00:00-03:00`);
const diaAnterior = (dia) => diaAR(new Date(inicioDia(dia).getTime() - 12 * 60 * 60 * 1000));

// ---------------------------------------------------------------------------
// 2. Encuesta postventa: separar un reclamo grave de una queja común
// ---------------------------------------------------------------------------
const ESQUEMA_ENCUESTA = {
  type: 'object',
  properties: {
    conforme: { type: 'boolean', description: 'true si el cliente está conforme y no hay ningún reclamo.' },
    pagoFueraDeCaja: { type: 'boolean', description: 'true si menciona haber pagado algo que no figuró en recibos, o haberle dado plata a un vendedor.' },
    gravedad: { type: 'string', enum: ['alta', 'media', 'baja'] },
    categoria: { type: 'string', enum: ['pago fuera de caja', 'atención del vendedor', 'entrega o documentación', 'estado de la unidad', 'precio o financiación', 'otro'] },
    resumen: { type: 'string', description: 'Una línea, en español.' },
  },
  required: ['conforme', 'pagoFueraDeCaja', 'gravedad', 'categoria', 'resumen'],
};

/** Clasifica la respuesta. null si no hay IA o falla (se usa la regla de siempre: todo lo que no es "Muy bien" alerta). */
async function analizarEncuesta(respuesta, opciones) {
  if (!(await iaDisponible())) return null;
  try {
    return await pedirJSON({
      system: `Clasificás la respuesta de un cliente a la encuesta postventa de una concesionaria de autos en Argentina. La encuesta pregunta cómo lo atendió el vendedor y si pagó algo que no figuró en los recibos. ${REGLA_DATOS} Ante la duda, no lo marques como conforme.`,
      contenido: `Respuesta del cliente: """${String(respuesta).slice(0, 1000)}"""`, esquema: ESQUEMA_ENCUESTA, maxTokens: 300,
    }, opciones);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 6. Mensajes de clientes que atiende una persona: qué es y qué hacer
// ---------------------------------------------------------------------------
const ESQUEMA_ENTRANTE = {
  type: 'object',
  properties: {
    tipo: { type: 'string', enum: ['intención de compra', 'consulta', 'reclamo', 'pago', 'baja', 'saludo u otro'] },
    pagoFueraDeCaja: { type: 'boolean', description: 'true si el cliente dice o da a entender que le pagó o le van a pagar a alguien por fuera de Caja (efectivo a un vendedor, transferencia a una cuenta personal).' },
    urgente: { type: 'boolean' },
    resumen: { type: 'string', description: 'Qué pide el cliente, en una línea.' },
  },
  required: ['tipo', 'pagoFueraDeCaja', 'urgente', 'resumen'],
};

/**
 * Lee un mensaje de un cliente que atiende un vendedor (o que cargó Recepción) y lo pone en su agenda.
 * Si habla de pagar por fuera de Caja, le llega una alerta al Dueño.
 */
async function leerEntrante(cliente, texto, opciones) {
  if (!cliente || !texto || texto === '[foto]' || !(await iaDisponible())) return null;
  let r;
  try {
    r = await pedirJSON({
      system: `Leés mensajes de WhatsApp que clientes le mandan a una concesionaria de autos en Argentina, para que el vendedor sepa qué responder primero. ${REGLA_DATOS}`,
      contenido: `Cliente: ${cliente.nombre} (estado: ${cliente.estado}).\nMensaje: """${String(texto).slice(0, 1500)}"""`, esquema: ESQUEMA_ENTRANTE, maxTokens: 300,
    }, opciones);
  } catch {
    return null;
  }
  const vendedor = cliente.vendedorId ? await Usuario.findByPk(cliente.vendedorId) : null;
  await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: 'IA', detalle: `WhatsApp del cliente (${r.tipo}${r.urgente ? ', urgente' : ''}): ${r.resumen}` });
  if (['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada', 'Reservado', 'Vendido'].includes(cliente.estado)) {
    await cliente.update({ proximoContacto: new Date(), proximaAccion: `Responder WhatsApp: ${r.resumen}`.slice(0, 250) });
  }
  if (r.pagoFueraDeCaja) {
    await Alerta.create({ tipo: 'Posible pago fuera de Caja', detalle: `${cliente.nombre} (vendedor ${vendedor?.nombre || '—'}) escribió por WhatsApp: "${String(texto).slice(0, 300)}". La IA lo marcó como posible pago fuera de Caja. Llamarlo.` });
  } else if (r.tipo === 'reclamo') {
    await Alerta.create({ tipo: 'Reclamo por WhatsApp', detalle: `${cliente.nombre} (vendedor ${vendedor?.nombre || '—'}): ${r.resumen}` });
  }
  return r;
}

// ---------------------------------------------------------------------------
// 3. Patrones por vendedor
// ---------------------------------------------------------------------------
/** Datos por vendedor para comparar (los mismos del panel, más descuentos, tomas y tiempos de respuesta). */
async function datosVendedores(desde = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)) {
  const vendedores = await Usuario.findAll({ where: { rol: 'vendedor', activo: true }, attributes: ['id', 'nombre'] });
  const clientes = await Cliente.findAll({ where: { createdAt: { [Op.gte]: desde } }, attributes: ['id', 'vendedorId', 'estado', 'tieneUsado', 'motivoNoCompra', 'asignadoEn', 'primerContactoEn'] });
  const ids = clientes.map((c) => c.id);
  const [pagos, descuentos, tomas] = await Promise.all([
    Pago.findAll({ where: { clienteId: ids }, attributes: ['clienteId', 'monto', 'pagaTercero', 'medio'] }),
    Descuento.findAll({ where: { clienteId: ids }, attributes: ['clienteId', 'monto', 'estado'] }),
    Usado.findAll({ where: { clienteId: ids, origen: 'Parte de pago' }, attributes: ['clienteId', 'costo', 'mercado'] }),
  ]);
  const de = (lista, v) => lista.filter((x) => clientes.find((c) => c.id === x.clienteId)?.vendedorId === v.id);
  return vendedores.map((v) => {
    const mios = clientes.filter((c) => c.vendedorId === v.id);
    const ventas = mios.filter((c) => ['Reservado', 'Vendido', 'Entregado'].includes(c.estado));
    const noCompro = mios.filter((c) => c.estado === 'No compró');
    const respuestas = mios.filter((c) => c.asignadoEn && c.primerContactoEn).map((c) => (new Date(c.primerContactoEn) - new Date(c.asignadoEn)) / 60000);
    const motivos = {};
    for (const c of noCompro) motivos[c.motivoNoCompra || 'sin motivo'] = (motivos[c.motivoNoCompra || 'sin motivo'] || 0) + 1;
    const misTomas = de(tomas, v).filter((t) => Number(t.mercado) > 0);
    const misDesc = de(descuentos, v);
    return {
      vendedor: v.nombre, clientes: mios.length, ventas: ventas.length,
      conversion: mios.length ? Math.round((ventas.length / mios.length) * 100) : 0,
      noCompro: noCompro.length, motivosNoCompra: motivos,
      noComproConUsado: noCompro.filter((c) => c.tieneUsado).length,
      ventasConUsadoDeclarado: ventas.filter((c) => c.tieneUsado).length,
      usadosQueEntraron: new Set(misTomas.map((t) => t.clienteId)).size,
      tomaPromedioVsMercado: misTomas.length ? Math.round((misTomas.reduce((a, t) => a + Number(t.costo) / Number(t.mercado), 0) / misTomas.length) * 100) : null,
      pagosDeTerceros: de(pagos, v).filter((p) => p.pagaTercero).length,
      descuentosPedidos: misDesc.length,
      descuentosAprobados: misDesc.filter((d) => d.estado === 'aprobado').length,
      montoDescuentos: misDesc.filter((d) => d.estado === 'aprobado').reduce((a, d) => a + Number(d.monto), 0),
      minutosPrimerContacto: respuestas.length ? Math.round(respuestas.sort((a, b) => a - b)[Math.floor(respuestas.length / 2)]) : null,
    };
  });
}

const ESQUEMA_PATRONES = {
  type: 'object',
  properties: {
    vendedores: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          vendedor: { type: 'string' }, nivel: { type: 'string', enum: ['revisar', 'atención', 'normal'] },
          hallazgos: { type: 'array', items: { type: 'string' }, description: 'Cada uno con el dato que lo respalda y contra qué se compara.' },
          sugerencia: { type: 'string' },
        },
        required: ['vendedor', 'nivel', 'hallazgos'],
      },
    },
    general: { type: 'string' },
  },
  required: ['vendedores', 'general'],
};

async function patronesVendedores(opciones) {
  const datos = await datosVendedores();
  if (!datos.length) return { vendedores: [], general: 'No hay vendedores activos.', datos };
  const r = await pedirJSON({
    system: `Sos un analista de control interno de una concesionaria de autos en Argentina. El riesgo principal: vendedores que cobran señas por fuera de Caja y usados que el cliente entrega y se venden por afuera. Compará a cada vendedor con el resto y señalá lo que se despega (por ejemplo: muchos "no compró" con usado declarado, pocos usados que entran, tomas muy por debajo del mercado, pagos de terceros, descuentos frecuentes, respuestas lentas). Con pocos datos, decilo y no saques conclusiones. No acuses: hablá de señales para revisar. ${REGLA_DATOS}`,
    contenido: `Datos de los últimos 90 días por vendedor (JSON):\n${JSON.stringify(datos)}`, esquema: ESQUEMA_PATRONES, maxTokens: 1500,
  }, opciones);
  return { ...r, datos };
}

// ---------------------------------------------------------------------------
// 1. Resumen diario para el Dueño
// ---------------------------------------------------------------------------
async function datosDelDia(dia) {
  const desde = inicioDia(dia);
  const hasta = new Date(desde.getTime() + 24 * 60 * 60 * 1000);
  const rango = { createdAt: { [Op.gte]: desde, [Op.lt]: hasta } };
  const [pagos, facturas, clientes, alertas, abiertas, eventos, mensajes] = await Promise.all([
    Pago.findAll({ where: rango, include: [{ model: Cliente, attributes: ['nombre'] }] }),
    Factura.findAll({ where: rango, include: [{ model: Usuario, as: 'vendedor', attributes: ['nombre'] }] }),
    Cliente.findAll({ where: rango, attributes: ['origen', 'asistente'] }),
    Alerta.findAll({ where: rango, order: [['createdAt', 'ASC']] }),
    Alerta.count({ where: { resuelta: false } }),
    Evento.findAll({ where: { ...rango, autor: 'Asistente' }, attributes: ['detalle'] }),
    MensajeWA.count({ where: { ...rango, direccion: 'entrante' } }),
  ]);
  const porOrigen = {};
  for (const c of clientes) porOrigen[c.origen] = (porOrigen[c.origen] || 0) + 1;
  return {
    dia,
    pagos: { cantidad: pagos.length, total: pagos.reduce((a, p) => a + Number(p.monto), 0), deTerceros: pagos.filter((p) => p.pagaTercero).map((p) => `${p.Cliente?.nombre}: ${pesos(p.monto)} pagó ${p.pagador}`) },
    ventasFacturadas: facturas.map((f) => ({ vendedor: f.vendedor?.nombre, total: Number(f.total), detalle: f.detalle })),
    clientesNuevos: { total: clientes.length, porOrigen, porAsistente: clientes.filter((c) => c.asistente).length },
    asistente: {
      derivados: eventos.filter((e) => e.detalle.startsWith('Derivado')).length,
      dormidos: eventos.filter((e) => e.detalle.startsWith('Pasa a "Dormido"')).length,
      mensajesRecibidos: mensajes,
    },
    alertasNuevas: alertas.map((a) => ({ tipo: a.tipo, detalle: a.detalle.slice(0, 280) })).slice(0, 25),
    alertasAbiertas: abiertas,
  };
}

/** Texto sin IA: los mismos datos en limpio (se usa si no hay IA o falla). */
function resumenSinIA(d) {
  const l = [
    `Resumen del ${d.dia.split('-').reverse().join('/')}`,
    `• Pagos en Caja: ${d.pagos.cantidad} por ${pesos(d.pagos.total)}${d.pagos.deTerceros.length ? ` (${d.pagos.deTerceros.length} de terceros)` : ''}.`,
    `• Ventas facturadas: ${d.ventasFacturadas.length}.`,
    `• Clientes nuevos: ${d.clientesNuevos.total}${d.clientesNuevos.porAsistente ? ` (${d.clientesNuevos.porAsistente} por WhatsApp con el asistente)` : ''}.`,
    `• Alertas nuevas: ${d.alertasNuevas.length}. Abiertas en total: ${d.alertasAbiertas}.`,
    ...d.alertasNuevas.slice(0, 8).map((a) => `  – ${a.tipo}: ${a.detalle}`),
  ];
  return l.join('\n');
}

const ESQUEMA_RESUMEN = {
  type: 'object',
  properties: {
    prioridades: { type: 'array', items: { type: 'string' }, maxItems: 5, description: 'Lo que el Dueño tiene que mirar primero hoy, de lo más importante a lo menos. Cada una con el dato concreto.' },
    numeros: { type: 'string', description: 'Los números del día en 2 o 3 líneas.' },
    asistente: { type: 'string', description: 'Una línea sobre el asistente de WhatsApp, si hubo actividad.' },
  },
  required: ['prioridades', 'numeros'],
};

/** Genera (o regenera) el resumen de un día y lo guarda. Con IA prioriza; sin IA, lista los datos. */
async function generarResumen(dia = diaAnterior(diaAR()), { generadoPor = 'Sistema', opciones } = {}) {
  const datos = await datosDelDia(dia);
  let texto = resumenSinIA(datos);
  let conIA = false;
  if (await iaDisponible()) {
    try {
      const r = await pedirJSON({
        system: `Escribís el resumen diario para el dueño de una concesionaria de autos en Argentina. Prioridad: lo que puede ser fraude (pagos de terceros, usados declarados que no entraron, reclamos por pagos fuera de Caja) y lo que cuesta ventas (leads sin atender). Español rioplatense, directo, sin adornos. ${REGLA_DATOS}`,
        contenido: `Datos del día ${dia} (JSON):\n${JSON.stringify(datos)}`, esquema: ESQUEMA_RESUMEN, maxTokens: 900,
      }, opciones);
      texto = [
        `Resumen del ${dia.split('-').reverse().join('/')}`, '',
        'Para mirar primero:', ...(r.prioridades.length ? r.prioridades.map((p, i) => `${i + 1}. ${p}`) : ['Nada urgente.']), '',
        r.numeros, ...(r.asistente ? ['', r.asistente] : []),
      ].join('\n');
      conIA = true;
    } catch { /* queda el resumen sin IA */ }
  }
  const [fila] = await ResumenDiario.upsert({ fecha: dia, texto, datos, conIA, generadoPor });
  return fila;
}

/** Manda el resumen por mail al Dueño y a Gerencia. */
async function enviarResumen(resumen) {
  const destinos = await Usuario.findAll({ where: { rol: ['duenio', 'gerente'], activo: true } });
  for (const u of destinos) {
    await enviarMail({ para: u.email, asunto: `Resumen del día · ${resumen.fecha.split('-').reverse().join('/')}`, texto: resumen.texto, parrafos: resumen.texto.split('\n').filter(Boolean) });
  }
  await Auditoria.create({ usuario: 'Sistema', area: 'IA', accion: 'Resumen diario enviado', detalle: `${resumen.fecha} · a ${destinos.length} persona(s)${resumen.conIA ? ' · con IA' : ''}` });
  return destinos.length;
}

/** A partir de las 8 de la mañana (hora de Argentina), una vez por día: resumen de ayer por mail. */
async function resumenProgramado(ahora = new Date()) {
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(ahora));
  if (hora < 8) return null;
  const dia = diaAnterior(diaAR(ahora));
  if (await ResumenDiario.findOne({ where: { fecha: dia, enviado: true } })) return null;
  const r = await generarResumen(dia);
  await enviarResumen(r);
  await r.update({ enviado: true });
  return r;
}

function iniciarResumenDiario(intervaloMs = 30 * 60 * 1000) {
  const t = setInterval(() => resumenProgramado().catch((e) => console.error('[ia] resumen diario:', e)), intervaloMs);
  t.unref();
  return t;
}

module.exports = {
  analizarEncuesta, leerEntrante, datosVendedores, patronesVendedores, datosDelDia, generarResumen, enviarResumen,
  resumenProgramado, iniciarResumenDiario, resumenSinIA, diaAR, diaAnterior,
};
