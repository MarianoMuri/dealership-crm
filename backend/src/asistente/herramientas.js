const { Op } = require('sequelize');
const { notificar } = require('../notificaciones');
const config = require('../config');
const {
  sequelize, Cliente, Unidad, Usado, Foto, Evento, Auditoria, Usuario, MOTIVOS_NO_COMPRA,
} = require('../db');
const { simular } = require('./financiacion');
const fotos = require('../stock/fotos');
const { normalizarPatente } = require('../util/patente');

/** Definiciones para la API de Claude. */
const DEFINICIONES = [
  {
    name: 'buscar_stock',
    description: 'Busca unidades disponibles para la venta (0km y usados). Devuelve modelo, versión, año, km, color y precio. Usala antes de nombrar cualquier unidad o precio.',
    input_schema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Modelo, marca o tipo (ej. "Cronos", "SUV", "pick-up"). Vacío = todo.' },
        alternativas: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'Modelos del mismo segmento para ofrecer si no está el exacto (ej. para Hilux: ["Amarok", "S10", "Ranger"]).' },
        tipo: { type: 'string', enum: ['0km', 'usado', 'cualquiera'] },
        precio_max: { type: 'number', description: 'Precio máximo en pesos, si el cliente lo dijo.' },
      },
    },
  },
  {
    name: 'enviar_fotos',
    description: 'Le manda al cliente por WhatsApp las fotos de un usado del stock (hasta 4).',
    input_schema: { type: 'object', properties: { id_usado: { type: 'integer' }, cantidad: { type: 'integer', minimum: 1, maximum: 4 } }, required: ['id_usado'] },
  },
  {
    name: 'simular_financiacion',
    description: 'Simula cuotas con las líneas de financiación vigentes de la concesionaria. Resultado orientativo, sujeto a aprobación.',
    input_schema: {
      type: 'object',
      properties: {
        precio: { type: 'number' }, anticipo: { type: 'number', description: 'Lo que pone el cliente (efectivo y/o usado).' },
        cuotas: { type: 'integer' }, tipo_unidad: { type: 'string', enum: ['0km', 'usado'] },
      },
      required: ['precio', 'tipo_unidad'],
    },
  },
  {
    name: 'registrar_calificacion',
    description: 'Guarda lo que se sabe del cliente y su puntaje de 0 a 100 (qué tan listo está para comprar). Llamala cada vez que aprendas algo nuevo.',
    input_schema: {
      type: 'object',
      properties: {
        busca: { type: 'string' }, forma_pago: { type: 'string' }, plazo: { type: 'string' },
        usado: {
          type: 'object',
          properties: { modelo: { type: 'string' }, anio: { type: 'integer' }, km: { type: 'integer' }, patente: { type: 'string', description: 'Solo si la leíste del título o la cédula, o la dio el cliente.' } },
        },
        notas: { type: 'string' },
        puntaje: { type: 'integer', minimum: 0, maximum: 100 },
        motivo_puntaje: { type: 'string' },
      },
      required: ['puntaje', 'motivo_puntaje'],
    },
  },
  {
    name: 'avisar_busqueda_sin_stock',
    description: 'Avisa al equipo de ventas que el cliente busca un vehículo (auto, SUV, camioneta, pick-up o utilitario) que hoy no está en stock ni tiene alternativas. No usar para cosas que la concesionaria no vende.',
    input_schema: { type: 'object', properties: { busca: { type: 'string' } }, required: ['busca'] },
  },
  {
    name: 'derivar_a_vendedor',
    description: 'Pasa el cliente a un vendedor (está listo para comprar, pide una persona o hay algo que no podés resolver). Después de esto dejás de responder.',
    input_schema: {
      type: 'object',
      properties: { resumen: { type: 'string', description: 'Lo importante para el vendedor, en 3 líneas.' }, motivo: { type: 'string' } },
      required: ['resumen', 'motivo'],
    },
  },
  {
    name: 'cerrar_lead',
    description: 'Cierra el contacto: no quiere comprar, ya compró, o pide que no le escriban más.',
    input_schema: {
      type: 'object',
      properties: { motivo: { type: 'string', enum: MOTIVOS_NO_COMPRA }, detalle: { type: 'string' }, no_contactar: { type: 'boolean' } },
      required: ['motivo'],
    },
  },
];

const ABIERTOS = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Dormido'];
const evento = (cliente, detalle, transaction) => Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: 'Asistente', detalle }, { transaction });

/** Vendedor activo al que le toca el próximo cliente (el que hace más que no recibe uno). */
async function proximoVendedor(transaction) {
  const vendedores = await Usuario.findAll({ where: { rol: 'vendedor', activo: true }, order: [['id', 'ASC']], transaction });
  if (!vendedores.length) return null;
  const ultimos = await Cliente.findAll({
    attributes: ['vendedorId', [sequelize.fn('MAX', sequelize.col('asignadoEn')), 'ultimo']],
    where: { vendedorId: vendedores.map((v) => v.id) }, group: ['vendedorId'], raw: true, transaction,
  });
  const ultimo = new Map(ultimos.map((u) => [u.vendedorId, new Date(u.ultimo).getTime()]));
  return vendedores.slice().sort((a, b) => (ultimo.get(a.id) || 0) - (ultimo.get(b.id) || 0) || a.id - b.id)[0];
}

async function asignarVendedor(cliente, transaction) {
  if (cliente.vendedorId) return Usuario.findByPk(cliente.vendedorId, { transaction });
  const v = await proximoVendedor(transaction);
  if (v) await cliente.update({ vendedorId: v.id, asignadoEn: new Date() }, { transaction });
  return v;
}

/** El cliente pasa a un vendedor: el asistente deja de hablar y el vendedor lo ve en su tablero. */
async function derivar(cliente, { resumen, motivo }) {
  return sequelize.transaction(async (transaction) => {
    const v = await asignarVendedor(cliente, transaction);
    await cliente.update({
      asistente: 'vendedor', derivadoEn: new Date(), resumenIA: String(resumen || '').slice(0, 2000),
      estado: (cliente.puntaje ?? 0) >= 70 ? 'Próximo a vender' : 'En seguimiento',
      proximoContacto: new Date(Date.now() + 60 * 60 * 1000), proximaAccion: 'Contactar: lo derivó el asistente',
      proximoSeguimientoIA: null,
    }, { transaction });
    await evento(cliente, `Derivado a ${v?.nombre || 'Gerencia (no hay vendedores activos)'} por el asistente (${motivo}). Resumen: ${resumen}`, transaction);
    if (v) await notificar(v.id, 'Dato asignado', `El asistente te derivó a ${cliente.nombre}: hay que contactarlo.`, cliente.id, { transaction });
    await Auditoria.create({ usuario: 'Asistente', area: 'Asistente', accion: 'Cliente derivado', detalle: `${cliente.nombre} → ${v?.nombre || 'sin vendedor'} · puntaje ${cliente.puntaje ?? '—'}` }, { transaction });
    return v;
  });
}

function aVista(tipo, u) {
  return {
    tipo, id: u.id, modelo: u.modelo, version: u.version || undefined, anio: u.anio || undefined,
    km: tipo === 'usado' ? u.km : 0, color: u.color || undefined, precio: Number(u.precio),
    fotos: tipo === 'usado' ? u.fotos || 0 : undefined,
  };
}

async function buscarStock({ texto, alternativas, tipo = 'cualquiera', precio_max: precioMax }) {
  if (Array.isArray(alternativas) && alternativas.length) {
    const exacto = await buscarStock({ texto, tipo, precio_max: precioMax });
    if (exacto.unidades.length) return exacto;
    const similares = [];
    for (const alt of alternativas.slice(0, 8)) {
      for (const u of (await buscarStock({ texto: alt, tipo, precio_max: precioMax })).unidades) {
        if (!similares.some((x) => x.tipo === u.tipo && x.id === u.id)) similares.push(u);
      }
    }
    return similares.length
      ? { unidades: similares.slice(0, 8), nota: `No hay ${texto || 'el modelo pedido'}; estas son alternativas similares.` }
      : { unidades: [], nota: 'No hay el modelo pedido ni alternativas similares.' };
  }
  const op = sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like;
  const palabras = String(texto || '').replace(/[%_\\]/g, '').split(/\s+/).filter((p) => p.length >= 2).slice(0, 4);
  const consulta = async (tp, todas) => {
    const M = tp === '0km' ? Unidad : Usado;
    const where = { estado: tp === '0km' ? 'Disponible' : 'En stock' };
    if (precioMax) where.precio = { [Op.lte]: precioMax };
    if (palabras.length) {
      const conds = palabras.map((p) => ({ [Op.or]: [{ modelo: { [op]: `%${p}%` } }, ...(tp === '0km' ? [{ version: { [op]: `%${p}%` } }] : [])] }));
      where[todas ? Op.and : Op.or] = conds;
    }
    return (await M.findAll({ where, order: [['precio', 'ASC']], limit: 8 })).map((u) => aVista(tp, u));
  };
  const tipos = tipo === 'cualquiera' ? ['0km', 'usado'] : [tipo];
  let unidades = (await Promise.all(tipos.map((t) => consulta(t, true)))).flat();
  if (!unidades.length && palabras.length > 1) unidades = (await Promise.all(tipos.map((t) => consulta(t, false)))).flat();
  return unidades.length ? { unidades: unidades.slice(0, 8) } : { unidades: [], nota: 'No hay unidades disponibles que coincidan.' };
}

/** Herramientas que ejecuta el servidor. ctx = { cliente, enviarImagen } */
const EJECUTAR = {
  buscar_stock: (args) => buscarStock(args),

  async enviar_fotos({ id_usado: id, cantidad = 3 }, ctx) {
    const u = await Usado.findByPk(id);
    if (!u || u.estado !== 'En stock') return { error: 'Ese usado no está disponible.' };
    const lista = await Foto.findAll({ where: { usadoId: u.id }, order: [['id', 'ASC']], limit: Math.min(cantidad, 4) });
    if (!lista.length) return { error: 'Ese usado todavía no tiene fotos.' };
    const base = config.appUrl.replace(/\/$/, '');
    for (const [i, f] of lista.entries()) {
      await ctx.enviarImagen(`${base}${fotos.linkFirmado(f.id)}`, i === 0 ? `${u.modelo} ${u.anio || ''}`.trim() : undefined);
    }
    return { enviadas: lista.length };
  },

  simular_financiacion: ({ precio, anticipo, cuotas, tipo_unidad: tipoUnidad }) => simular({ precio, anticipo, cuotas, tipoUnidad }),

  async registrar_calificacion(args, { cliente }) {
    const cal = { ...(cliente.calificacion || {}) };
    for (const k of ['busca', 'forma_pago', 'plazo', 'notas']) if (args[k]) cal[k === 'forma_pago' ? 'formaPago' : k] = String(args[k]).slice(0, 300);
    const cambios = { puntaje: Math.max(0, Math.min(100, Math.round(args.puntaje))), puntajeMotivo: String(args.motivo_puntaje || '').slice(0, 500) };
    if (args.usado && (args.usado.modelo || args.usado.patente)) {
      cal.usado = { ...(cal.usado || {}), ...args.usado };
      const patente = args.usado.patente ? normalizarPatente(args.usado.patente) : null;
      if (args.usado.patente && patente) cal.usado.patente = patente;
      // El usado declarado alimenta el control de "usado que no entró", igual que cuando lo carga Recepción.
      if (!cliente.tieneUsado) await evento(cliente, `Declara usado por WhatsApp: ${[cal.usado.modelo, cal.usado.anio].filter(Boolean).join(' ')}${cal.usado.km ? ` · ${cal.usado.km} km` : ''}.`);
      cambios.tieneUsado = true;
      cambios.usadoModelo = [cal.usado.modelo, cal.usado.anio].filter(Boolean).join(' ').slice(0, 250) || cliente.usadoModelo;
      if (patente && patente !== cliente.usadoPatente) {
        cambios.usadoPatente = patente;
        await evento(cliente, `Patente del usado (leída de la documentación que mandó): ${patente}.`);
      }
    }
    cambios.calificacion = cal;
    if (cal.busca) cambios.interes = cal.busca.slice(0, 250);
    if (cambios.puntaje !== cliente.puntaje) {
      await evento(cliente, `Calificación del asistente: ${cambios.puntaje}/100${cambios.puntajeMotivo ? ` · ${cambios.puntajeMotivo}` : ''}${cal.busca ? ` · busca ${cal.busca}` : ''}.`);
    }
    await cliente.update(cambios);
    return { ok: true, puntaje: cambios.puntaje };
  },

  async avisar_busqueda_sin_stock({ busca }, { cliente }) {
    const v = await sequelize.transaction(async (transaction) => {
      const vend = await asignarVendedor(cliente, transaction);
      const cal = { ...(cliente.calificacion || {}), sinStock: String(busca).slice(0, 200) };
      await cliente.update({ calificacion: cal, proximaAccion: `Busca ${busca}: no hay en stock. Avisarle si entra algo.` }, { transaction });
      await evento(cliente, `Busca ${busca} y no hay en stock. Responsable: ${vend?.nombre || 'Gerencia'}. El asistente sigue la conversación.`, transaction);
      return vend;
    });
    return { ok: true, vendedor: v?.nombre?.split(' ')[0] || null };
  },

  async derivar_a_vendedor(args, { cliente }) {
    const v = await derivar(cliente, args);
    return { ok: true, vendedor: v?.nombre?.split(' ')[0] || 'un asesor' };
  },

  async cerrar_lead({ motivo, detalle, no_contactar: noContactar }, { cliente }) {
    await sequelize.transaction(async (transaction) => {
      await cliente.update({
        estado: 'No compró', motivoNoCompra: MOTIVOS_NO_COMPRA.includes(motivo) ? motivo : 'Otro', cerradoEn: new Date(),
        noContactar: !!noContactar, proximoSeguimientoIA: null,
      }, { transaction });
      await evento(cliente, `Cerrado por el asistente: ${motivo}${detalle ? ` (${detalle})` : ''}.${noContactar ? ' Pidió que no le escriban más.' : ''}`, transaction);
    });
    return { ok: true };
  },
};

module.exports = {
  DEFINICIONES, EJECUTAR, ABIERTOS, derivar, buscarStock, proximoVendedor,
};
