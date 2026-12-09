const config = require('../config');
const {
  Presupuesto, Cliente, Usuario, Evento, Concesionaria, Foto,
} = require('../db');
const { linkFirmado } = require('../stock/fotos');
const { notificar } = require('../notificaciones');

/** Una sola foto, la del frente (la primera que se cargó) de la primera unidad del stock (0km o usado). Si no hay, va el logo. */
async function fotoPrincipal(p) {
  const primera = (p.items || [])[0];
  if (!['Usado', '0km'].includes(p.unidadTipo) || !primera?.unidadId) return null;
  const f = await Foto.findOne({ where: { [p.unidadTipo === 'Usado' ? 'usadoId' : 'unidadId']: primera.unidadId }, order: [['createdAt', 'ASC'], ['id', 'ASC']] });
  return f ? linkFirmado(f.id) : null;
}

/** Condiciones generales por defecto (cada concesionaria las cambia en "Datos de la concesionaria"). */
const CONDICIONES_GENERALES = [
  'a) Este presupuesto es informativo y no implica aceptación contractual. Vale hasta la fecha indicada.',
  'b) Los precios son los de lista vigentes a la fecha de emisión y pueden cambiar sin previo aviso.',
  'c) El valor de toma del usado es estimado: el definitivo surge del peritaje de la unidad al momento de concretar la operación.',
  'd) La disponibilidad de unidades, colores y financiación puede variar hasta que se concrete la operación.',
  'e) Las imágenes son ilustrativas.',
].join('\n');

const CAMPOS = ['nombre', 'direccion', 'telefono', 'whatsapp', 'email', 'web', 'logo', 'condicionesGenerales'];

/** Datos de la concesionaria, con valores por defecto si todavía no se cargaron. */
async function datosConcesionaria() {
  const c = await Concesionaria.findOne({ order: [['id', 'ASC']] });
  const d = c ? c.toJSON() : {};
  return {
    ...Object.fromEntries(CAMPOS.map((k) => [k, d[k] || null])),
    nombre: d.nombre || config.whatsapp.empresa,
    condicionesGenerales: d.condicionesGenerales || CONDICIONES_GENERALES,
    sucursales: Array.isArray(d.sucursales) ? d.sucursales : [],
  };
}

const LOGO_MAX = 400 * 1024;
/** El Dueño o Gerencia cargan los datos que salen en el presupuesto. */
async function guardarConcesionaria(datos, actor) {
  const cambios = {};
  for (const k of CAMPOS) {
    if (datos[k] === undefined) continue;
    const v = datos[k] === null ? null : String(datos[k]).trim();
    if (k === 'logo' && v) {
      if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) throw Object.assign(new Error('El logo tiene que ser una imagen PNG, JPG o WEBP.'), { status: 400 });
      if (v.length > LOGO_MAX * 1.37) throw Object.assign(new Error('El logo es muy pesado (máximo 400 KB).'), { status: 400 });
    }
    cambios[k] = v ? v.slice(0, k === 'logo' ? undefined : k === 'condicionesGenerales' ? 6000 : 200) : null;
  }
  // Sucursales: una por renglón o como lista; se eligen en la preventa.
  if (datos.sucursales !== undefined) {
    const lista = (Array.isArray(datos.sucursales) ? datos.sucursales : String(datos.sucursales || '').split('\n'))
      .map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, 80)).filter(Boolean);
    cambios.sucursales = [...new Set(lista)].slice(0, 30);
  }
  const actual = await Concesionaria.findOne({ order: [['id', 'ASC']] });
  if (actual) await actual.update(cambios); else await Concesionaria.create(cambios);
  // eslint-disable-next-line global-require
  await require('../db').Auditoria.create({ usuario: actor.nombre, area: 'Configuración', accion: 'Datos de la concesionaria', detalle: Object.keys(cambios).join(', ') });
  return datosConcesionaria();
}

/** Todo lo que se muestra en el link del presupuesto. */
async function datosPublicos(token) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(String(token || ''))) return null;
  const p = await Presupuesto.findOne({
    where: { token },
    include: [{ model: Cliente, attributes: ['id', 'nombre'], include: [{ model: Usuario, as: 'vendedor', attributes: ['id', 'nombre', 'email', 'telefono'] }] }],
  });
  if (!p) return null;
  // eslint-disable-next-line global-require
  const { vistaPresupuesto } = require('../gestiones/servicio');
  const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  return {
    presupuesto: vistaPresupuesto(p),
    cliente: { nombre: p.Cliente.nombre },
    vendedor: p.Cliente.vendedor ? { nombre: p.Cliente.vendedor.nombre, email: p.Cliente.vendedor.email, telefono: p.Cliente.vendedor.telefono } : null,
    concesionaria: await datosConcesionaria(),
    foto: await fotoPrincipal(p),
    vigente: String(p.validoHasta) >= hoy,
    registro: p,
  };
}

const ESPERA_MIN = 10; // si lo abre de nuevo enseguida (recarga), no se vuelve a avisar
/**
 * El cliente abrió el link: queda en el historial y le avisa al vendedor (campanita y mail).
 * No cuenta cuando lo abre alguien del CRM ni la vista previa que arma WhatsApp (esa no corre JavaScript).
 */
async function registrarVista(token) {
  const d = await datosPublicos(token);
  if (!d) return null;
  const p = d.registro;
  const ahora = new Date();
  const reciente = p.ultimaVistaEn && (ahora - new Date(p.ultimaVistaEn)) < ESPERA_MIN * 60000;
  const vistas = p.vistas + 1;
  await p.update({ vistas, ultimaVistaEn: ahora });
  if (reciente) return { vistas, aviso: false };
  const c = await Cliente.findByPk(p.clienteId, { include: [{ model: Usuario, as: 'vendedor' }] });
  const vez = vistas === 1 ? 'por primera vez' : `(vez ${vistas})`;
  await Evento.create({ clienteId: c.id, tipo: 'SISTEMA', autor: 'Cliente', detalle: `El cliente abrió el presupuesto ${p.numero} ${vez}.` });
  if (c.vendedor) {
    const texto = `${c.nombre} vio el presupuesto ${p.numero}${vistas > 1 ? ` (vez ${vistas})` : ''}.`;
    await notificar(c.vendedor.id, 'Presupuesto visto', texto, c.id);
    if (c.vendedor.activo && c.vendedor.email) {
      // eslint-disable-next-line global-require
      require('../mail').enviarMail({
        para: c.vendedor.email,
        asunto: `${c.nombre} vio el presupuesto ${p.numero}`,
        texto: `${texto} Es un buen momento para contactarlo.\n\n${config.appUrl.replace(/\/$/, '')}/clientes/${c.id}`,
        parrafos: [texto, 'Es un buen momento para contactarlo.'],
        boton: { texto: 'Ver el cliente', url: `${config.appUrl.replace(/\/$/, '')}/clientes/${c.id}` },
      }).catch(() => {});
    }
  }
  return { vistas, aviso: true };
}

module.exports = { datosConcesionaria, guardarConcesionaria, datosPublicos, registrarVista, CONDICIONES_GENERALES };
