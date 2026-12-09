const { Op } = require('sequelize');
const { notificar } = require('../notificaciones');
const config = require('../config');
const { sequelize, Cliente, Evento, Auditoria, Usuario } = require('../db');
const { normalizarCelularAR } = require('../whatsapp/telefono');
const { proximoVendedor, cambiosDeLeadNuevo } = require('../clientes/servicio');

const ABIERTOS = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada', 'Reservado']; // = VIGENTES
const CAMPOS = ['plataforma', 'campana', 'conjunto', 'anuncio', 'formulario', 'producto', 'mensaje', 'pagina', 'leadId', 'organico'];
const limpio = (v, max = 300) => (v == null || v === '' ? null : String(v).trim().slice(0, max) || null);

/** Texto de la consulta para el historial: "Campaña X · Anuncio Y · Producto Z · «mensaje»". */
function describirConsulta(k) {
  const p = [];
  if (k.campana) p.push(`campaña ${k.campana}`);
  if (k.conjunto) p.push(`conjunto ${k.conjunto}`);
  if (k.anuncio) p.push(`anuncio ${k.anuncio}`);
  if (k.formulario) p.push(`formulario ${k.formulario}`);
  if (k.pagina) p.push(`página ${k.pagina}`);
  if (k.producto) p.push(`producto ${k.producto}`);
  if (k.mensaje) p.push(`«${k.mensaje}»`);
  return p.join(' · ');
}

/**
 * Entra un lead de un formulario (web, Instagram o Facebook).
 * - Si el celular ya tiene un proceso abierto, la consulta se suma a ese cliente (no se reasigna: así nadie "roba" clientes).
 * - Si no, se crea el cliente y se asigna por turnos como cualquier otro.
 */
async function ingresarLead({ nombre, telefono, email, origen, consulta = {} }, autor) {
  const telefonoNormalizado = normalizarCelularAR(telefono);
  if (!telefonoNormalizado) return { error: 'El celular no es válido.' };
  const k = {};
  for (const c of CAMPOS) if (consulta[c] != null && consulta[c] !== '') k[c] = typeof consulta[c] === 'boolean' ? consulta[c] : limpio(consulta[c], c === 'mensaje' ? 1000 : 200);
  k.recibidoEn = new Date().toISOString();
  const resumen = describirConsulta(k);

  return sequelize.transaction(async (transaction) => {
    const existente = await Cliente.findOne({
      where: { telefonoNormalizado, estado: ABIERTOS }, include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre', 'activo'] }], order: [['createdAt', 'DESC']], transaction,
    });
    if (existente) {
      await Evento.create({ clienteId: existente.id, tipo: 'SISTEMA', autor, detalle: `Nueva consulta (${origen})${resumen ? `: ${resumen}` : ''}.` }, { transaction });
      await existente.update({ consulta: { ...(existente.consulta || {}), ...k }, ...cambiosDeLeadNuevo(existente) }, { transaction }); // mismo tratamiento que un lead nuevo
      if (existente.vendedor && !existente.vendedor.activo) {
        // Lo tenía alguien que dejó de trabajar: le avisa a Recepción para que se lo pase a otro.
        const recepcion = await Usuario.findAll({ where: { rol: 'recepcion', activo: true }, attributes: ['id'], transaction });
        for (const r of recepcion) await notificar(r.id, 'Para reasignar', `${existente.nombre} volvió a consultar (${origen}) y lo tenía ${existente.vendedor.nombre}, que ya no trabaja: pasáselo a otro.`, existente.id, { transaction });
      } else {
        await notificar(existente.vendedorId, 'Dato asignado', `${existente.nombre} volvió a consultar (${origen}): está otra vez en tus leads nuevos.`, existente.id, { transaction });
      }
      await Auditoria.create({ usuario: autor, area: 'Lead', accion: 'Consulta repetida', detalle: `${existente.nombre} · ${origen}${k.leadId ? ` · lead ${k.leadId}` : ''} · sigue con ${existente.vendedor?.nombre || '—'}` }, { transaction });
      return { cliente: existente, nuevo: false };
    }
    const vendedor = await proximoVendedor(transaction);
    const c = await Cliente.create({
      nombre: limpio(nombre, 80) || 'Sin nombre', telefono: String(telefono).trim(), telefonoNormalizado,
      email: email ? String(email).trim().toLowerCase().slice(0, 120) : null, origen,
      interes: k.producto || null, tieneUsado: false, estado: 'Lead nuevo', vendedorId: vendedor.id, asignadoEn: new Date(),
      cargadoPor: autor, consulta: k,
    }, { transaction });
    await Evento.create({
      clienteId: c.id, tipo: 'SISTEMA', autor,
      detalle: `Alta (${origen}). Llegó solo por ${autor === 'Meta Lead Ads' ? `un formulario de ${origen}` : 'el formulario de la web'} y se asignó a ${vendedor.nombre}. Usado: preguntarlo al atender.${resumen ? `\nConsulta: ${resumen}` : ''}`,
    }, { transaction });
    await notificar(vendedor.id, 'Dato asignado', `Te entró 1 oportunidad nueva de ${origen}: ${c.nombre}${k.producto ? ` (${k.producto})` : ''}.`, c.id, { transaction });
    await Auditoria.create({ usuario: autor, area: 'Lead', accion: 'Alta de cliente', detalle: `${c.nombre} · ${origen}${k.leadId ? ` · lead ${k.leadId}` : ''} · asignado a ${vendedor.nombre}` }, { transaction });
    c.vendedor = vendedor;
    return { cliente: c, nuevo: true };
  });
}

/** Formulario de la web de la concesionaria (o cualquier landing). */
async function leadWeb(body) {
  const b = body || {};
  const origen = ['Instagram', 'Facebook'].includes(b.origen) ? b.origen : 'Web';
  return ingresarLead({
    nombre: b.nombre, telefono: b.telefono, email: b.email, origen,
    consulta: {
      plataforma: 'web', campana: b.campana || b.utm_campaign, conjunto: b.utm_content, anuncio: b.anuncio || b.utm_term,
      formulario: b.formulario || b.utm_source, pagina: b.pagina, producto: b.producto, mensaje: b.mensaje,
    },
  }, 'Formulario web');
}

// ---------- Meta Lead Ads (formularios de Instagram y Facebook) ----------
const campo = (fd, ...nombres) => {
  const f = (fd || []).find((x) => nombres.includes(String(x.name).toLowerCase()));
  return f?.values?.[0] ?? null;
};

/** Pide a Meta los datos del lead (el webhook solo trae el id). */
async function leerLeadMeta(leadgenId) {
  const { apiVersion, pageToken } = config.leads.meta;
  const campos = 'field_data,created_time,ad_name,adset_name,campaign_name,form_id,platform,is_organic';
  const r = await fetch(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(leadgenId)}?fields=${campos}`, {
    headers: { Authorization: `Bearer ${pageToken}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Meta respondió ${r.status}: ${j.error?.message || 'sin detalle'}`);
  return j;
}

async function yaProcesado(leadId) {
  return Boolean(await Auditoria.findOne({ where: { area: 'Lead', detalle: { [Op.like]: `% lead ${String(leadId).replace(/[%_\\]/g, '')} %` } } }));
}

async function leadMeta(valor) {
  const leadId = String(valor.leadgen_id || '');
  if (!leadId || await yaProcesado(leadId)) return null; // Meta puede reenviar el mismo aviso
  const l = await leerLeadMeta(leadId);
  const fd = l.field_data;
  const conocidos = ['full_name', 'first_name', 'last_name', 'nombre', 'phone_number', 'telefono', 'email', 'vehiculo', 'modelo', 'producto', 'mensaje', 'comentarios'];
  const extra = (fd || []).filter((f) => !conocidos.includes(String(f.name).toLowerCase())).map((f) => `${f.name.replace(/_/g, ' ')}: ${(f.values || []).join(', ')}`);
  const nombre = campo(fd, 'full_name', 'nombre') || [campo(fd, 'first_name'), campo(fd, 'last_name')].filter(Boolean).join(' ');
  const mensaje = [campo(fd, 'mensaje', 'comentarios'), ...extra].filter(Boolean).join(' · ');
  return ingresarLead({
    nombre, telefono: campo(fd, 'phone_number', 'telefono'), email: campo(fd, 'email'),
    origen: l.platform === 'ig' ? 'Instagram' : 'Facebook',
    consulta: {
      plataforma: l.platform === 'ig' ? 'Instagram' : 'Facebook', campana: l.campaign_name, conjunto: l.adset_name, anuncio: l.ad_name,
      formulario: l.form_id, producto: campo(fd, 'vehiculo', 'modelo', 'producto'), mensaje: mensaje || null, leadId, organico: l.is_organic === true,
    },
  }, 'Meta Lead Ads');
}

module.exports = { ingresarLead, leadWeb, leadMeta, describirConsulta };
