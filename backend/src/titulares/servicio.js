const crypto = require('crypto');
const { errorCelular } = require('../whatsapp/telefono');
const { Op } = require('sequelize');
const config = require('../config');
const {
  sequelize, Titular, CambioTitular, TitularVenta, Cliente, Evento, Auditoria, CONDICIONES_IVA, ESTADOS_CIVILES,
} = require('../db');
const { normalizarCuit, normalizarDni } = require('../facturacion/cuit');

/**
 * Titulares: los datos del comprador que pide el registro para patentar o transferir.
 * - Se cargan una vez y se reusan: si dentro de 3 años se le vuelve a vender, ya están (solo se actualiza lo que cambió).
 * - No se duplican: DNI y CUIT/CUIL son únicos.
 * - Cada cambio queda en cambios_titular con el dato anterior y el nuevo (no se puede borrar).
 * - Para que nadie se lleve la base: no hay listado ni exportación; la búsqueda trae pocos resultados,
 *   pide documento o al menos 3 letras y queda registrada.
 */
class ErrorTitular extends Error {
  constructor(mensaje, status = 400, extra = {}) { super(mensaje); this.status = status; this.extra = extra; }
}

const VEN_TODOS = ['duenio', 'gerente', 'admin', 'caja', 'recepcion'];
const MAX_RESULTADOS = 8;

const TEXTO = {
  nombre: 120, profesion: 80, calle: 120, numero: 10, piso: 10, codigoPostal: 10, localidad: 80, provincia: 60,
  email: 120, telefonoFijo: 30, celular: 30, empresaNombre: 120, empresaDomicilio: 160, empresaTelefono: 30,
};
const CAMPOS = ['tipo', 'nombre', 'dni', 'cuit', 'fechaNacimiento', 'condicionIva', 'estadoCivil', ...Object.keys(TEXTO).filter((k) => k !== 'nombre'), 'empresaCuit', 'consentimientoEmail', 'consentimientoTelefono', 'conyuge', 'representante'];
const CAMPOS_CONYUGE = ['nombre', 'dni', 'cuit', 'fechaNacimiento', 'condicionIva', 'profesion', 'empresaNombre', 'empresaCuit', 'empresaDomicilio', 'empresaTelefono'];
const CAMPOS_REPRESENTANTE = ['nombre', 'dni', 'cuit', 'cargo'];
const ETIQUETAS = {
  cargo: 'Cargo',
  tipo: 'Tipo', nombre: 'Nombre', dni: 'DNI', cuit: 'CUIT/CUIL', fechaNacimiento: 'Fecha de nacimiento', condicionIva: 'IVA',
  estadoCivil: 'Estado civil', profesion: 'Profesión', calle: 'Calle', numero: 'Número', piso: 'Piso/Depto', codigoPostal: 'Código postal',
  localidad: 'Localidad', provincia: 'Provincia', email: 'Mail', telefonoFijo: 'Teléfono fijo', celular: 'Celular',
  consentimientoEmail: 'Consentimiento de contacto por mail', consentimientoTelefono: 'Consentimiento de contacto por teléfono',
  empresaNombre: 'Empresa (trabajo)', empresaCuit: 'CUIT de la empresa', empresaDomicilio: 'Domicilio de la empresa', empresaTelefono: 'Teléfono de la empresa',
};

const limpio = (v, max) => (v === undefined ? undefined : (String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max) || null));
function fecha(v, etiqueta) {
  if (v === undefined) return undefined;
  if (!v) return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T12:00:00Z`).getTime())) throw new ErrorTitular(`${etiqueta}: fecha inválida.`);
  if (s > new Date().toISOString().slice(0, 10) || s < '1900-01-01') throw new ErrorTitular(`${etiqueta}: fecha inválida.`);
  return s;
}
function doc(v, tipo, etiqueta) {
  if (v === undefined) return undefined;
  if (v === null || String(v).trim() === '') return null;
  const n = tipo === 'dni' ? normalizarDni(v) : normalizarCuit(v);
  if (!n) throw new ErrorTitular(`${etiqueta}: número inválido.`);
  return n;
}
function opcion(v, lista, etiqueta) {
  if (v === undefined) return undefined;
  if (!v) return null;
  if (!lista.includes(v)) throw new ErrorTitular(`${etiqueta}: opción inválida.`);
  return v;
}

function leerConyuge(c) {
  if (c === undefined) return undefined;
  if (!c || !Object.values(c).some((x) => x !== null && x !== undefined && String(x).trim() !== '')) return null;
  return {
    nombre: limpio(c.nombre, 120), dni: doc(c.dni, 'dni', 'DNI del cónyuge'), cuit: doc(c.cuit, 'cuit', 'CUIT/CUIL del cónyuge'),
    fechaNacimiento: fecha(c.fechaNacimiento, 'Nacimiento del cónyuge'), condicionIva: opcion(c.condicionIva, CONDICIONES_IVA, 'IVA del cónyuge'),
    profesion: limpio(c.profesion, 80), empresaNombre: limpio(c.empresaNombre, 120), empresaCuit: doc(c.empresaCuit, 'cuit', 'CUIT de la empresa del cónyuge'),
    empresaDomicilio: limpio(c.empresaDomicilio, 160), empresaTelefono: limpio(c.empresaTelefono, 30),
  };
}

/** Empresas: el representante o apoderado que firma los formularios. */
function leerRepresentante(r) {
  if (r === undefined) return undefined;
  if (!r || !Object.values(r).some((x) => x !== null && x !== undefined && String(x).trim() !== '')) return null;
  return {
    nombre: limpio(r.nombre, 120), dni: doc(r.dni, 'dni', 'DNI del representante'),
    cuit: doc(r.cuit, 'cuit', 'CUIT/CUIL del representante'), cargo: limpio(r.cargo, 60),
  };
}

/** Lee y valida lo que mandó el formulario. Solo devuelve los campos que vinieron. */
function leer(d) {
  const r = {
    tipo: opcion(d.tipo, ['Persona', 'Empresa'], 'Tipo'),
    dni: doc(d.dni, 'dni', 'DNI'), cuit: doc(d.cuit, 'cuit', 'CUIT/CUIL'), empresaCuit: doc(d.empresaCuit, 'cuit', 'CUIT de la empresa'),
    fechaNacimiento: fecha(d.fechaNacimiento, 'Fecha de nacimiento'),
    condicionIva: opcion(d.condicionIva, CONDICIONES_IVA, 'IVA'), estadoCivil: opcion(d.estadoCivil, ESTADOS_CIVILES, 'Estado civil'),
    conyuge: leerConyuge(d.conyuge),
    representante: leerRepresentante(d.representante),
    consentimientoEmail: d.consentimientoEmail === undefined ? undefined : d.consentimientoEmail === true,
    consentimientoTelefono: d.consentimientoTelefono === undefined ? undefined : d.consentimientoTelefono === true,
  };
  for (const [k, max] of Object.entries(TEXTO)) r[k] = limpio(d[k], max);
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) throw new ErrorTitular('Mail inválido.');
  // Celular y teléfonos: 10 números, sin 0, sin 15 y sin espacios ni guiones (ej.: 2915145142).
  for (const [k, etiqueta] of [['celular', 'El celular'], ['telefonoFijo', 'El teléfono fijo'], ['empresaTelefono', 'El teléfono de la empresa']]) {
    const mal = r[k] && errorCelular(r[k], etiqueta);
    if (mal) throw new ErrorTitular(mal);
  }
  const malCony = r.conyuge?.empresaTelefono && errorCelular(r.conyuge.empresaTelefono, 'El teléfono de la empresa del cónyuge');
  if (malCony) throw new ErrorTitular(malCony);
  if (r.email) r.email = r.email.toLowerCase();
  return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined));
}

/** Lo mínimo para poder patentar o transferir. */
function exigirCompleto(t) {
  const faltan = [];
  const persona = t.tipo !== 'Empresa';
  const req = persona
    ? ['nombre', 'dni', 'cuit', 'fechaNacimiento', 'condicionIva', 'estadoCivil', 'calle', 'numero', 'codigoPostal', 'localidad', 'provincia']
    : ['nombre', 'cuit', 'condicionIva', 'calle', 'numero', 'codigoPostal', 'localidad', 'provincia'];
  for (const k of req) if (!t[k]) faltan.push(ETIQUETAS[k]);
  if (!t.celular && !t.telefonoFijo) faltan.push('Celular o teléfono');
  if (persona && t.estadoCivil === 'Casado/a' && (!t.conyuge?.nombre || !t.conyuge?.dni)) faltan.push('Nombre y DNI del cónyuge');
  if (!persona && (!t.representante?.nombre || !t.representante?.dni || !t.representante?.cargo)) faltan.push('Representante o apoderado (nombre, DNI y cargo)');
  if (faltan.length) throw new ErrorTitular(`Faltan datos de ${t.nombre || 'el titular'}: ${faltan.join(', ')}.`);
}

/**
 * Permiso que da la búsqueda (o el alta): sirve solo para ese titular, ese usuario y unas horas.
 * Así el vendedor revisa y actualiza al titular que encontró, pero no puede recorrer la base cambiando el número.
 */
const HORAS_ACCESO = 6;
const firmar = (titularId, usuarioId, exp) => crypto.createHmac('sha256', config.auth.jwtSecret).update(`titular:${titularId}:${usuarioId}:${exp}`).digest('base64url');
function acceso(titularId, actor) {
  const exp = Math.floor(Date.now() / 1000) + HORAS_ACCESO * 3600;
  return `${exp}.${firmar(Number(titularId), actor.id, exp)}`;
}
function accesoValido(titularId, actor, token) {
  const [exp, firma] = String(token || '').split('.');
  if (!/^\d+$/.test(exp || '') || Number(exp) < Date.now() / 1000 || !firma) return false;
  const a = Buffer.from(firma); const b = Buffer.from(firmar(Number(titularId), actor.id, Number(exp)));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** El vendedor ve un titular si está en una venta suya o si lo acaba de encontrar o cargar; el resto de los roles que trabajan la venta, todos. */
async function puedeVer(actor, titularId, token, transaction) {
  if (VEN_TODOS.includes(actor.rol)) return true;
  if (actor.rol !== 'vendedor') return false;
  if (accesoValido(titularId, actor, token)) return true;
  return !!(await TitularVenta.findOne({ where: { titularId }, include: [{ model: Cliente, where: { vendedorId: actor.id }, attributes: ['id'] }], transaction }));
}

/** Buscar por DNI, CUIT/CUIL o apellido. Devuelve pocos resultados y solo lo necesario para elegir. */
const sinAcentos = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const esPg = () => sequelize.getDialect() === 'postgres';
/** Columna en minúsculas y sin acentos (en PostgreSQL), para buscar "perez" y encontrar "Pérez". */
const colNormal = (campo) => (esPg()
  ? sequelize.fn('translate', sequelize.fn('lower', sequelize.col(`Titular.${campo}`)), 'áéíóúüñàèìòù', 'aeiouunaeiou')
  : sequelize.fn('lower', sequelize.col(`Titular.${campo}`)));
/** Palabras buscadas: cada una tiene que estar, en cualquier orden ("juan perez" encuentra "Pérez, Juan Carlos"). */
const palabrasDe = (texto) => (esPg() ? sinAcentos(texto.toLowerCase()) : texto.toLowerCase()).replace(/[%_\\,.;]/g, ' ').split(/\s+/).filter((x) => x.length >= 2).slice(0, 5);
/** El celular solo con números (se compara por los últimos 7: sirve con o sin 0, 15, 54 9 o característica). */
const celularDigitos = () => (esPg()
  ? sequelize.fn('regexp_replace', sequelize.col('Titular.celular'), '\\D', '', 'g')
  : ['-', ' ', '(', ')', '+', '.'].reduce((acc, ch) => sequelize.fn('replace', acc, ch, ''), sequelize.col('Titular.celular')));

async function buscar(q, actor) {
  const texto = String(q || '').trim();
  const digitos = texto.replace(/\D/g, '');
  let where;
  if (digitos.length >= 7 && digitos.length === texto.replace(/[\s.()+-]/g, '').length) {
    // Números: DNI, CUIT/CUIL (también el DNI dentro del CUIT) o celular.
    where = {
      [Op.or]: [
        { dni: digitos }, { cuit: digitos },
        ...(digitos.length <= 8 ? [{ cuit: { [Op.like]: `__${digitos.padStart(8, '0')}_` } }] : []),
        sequelize.where(celularDigitos(), { [Op.like]: `%${digitos.slice(-7)}` }),
      ],
    };
  } else if (texto.replace(/\s/g, '').length >= 3) {
    // Nombre o apellido: cada palabra, en cualquier orden y sin importar acentos ni mayúsculas.
    const palabras = palabrasDe(texto);
    if (!palabras.length) throw new ErrorTitular('Buscá por DNI, CUIT/CUIL, celular o al menos 3 letras del apellido.');
    where = { [Op.and]: palabras.map((x) => sequelize.where(colNormal('nombre'), { [Op.like]: `%${x}%` })) };
  } else {
    throw new ErrorTitular('Buscá por DNI, CUIT/CUIL, celular o al menos 3 letras del apellido.');
  }
  const filas = await Titular.findAll({ where, order: [['nombre', 'ASC']], limit: MAX_RESULTADOS + 1 });
  await Auditoria.create({ usuario: actor.nombre, area: 'Titular', accion: 'Búsqueda de titular', detalle: `"${texto.slice(0, 60)}" · ${Math.min(filas.length, MAX_RESULTADOS)} resultado(s)` });
  return {
    titulares: filas.slice(0, MAX_RESULTADOS).map((t) => ({
      id: t.id, nombre: t.nombre, tipo: t.tipo, dni: t.dni, cuit: t.cuit, localidad: t.localidad, acceso: acceso(t.id, actor),
    })),
    hayMas: filas.length > MAX_RESULTADOS,
  };
}

const vista = (t) => t.toJSON();

const POR_PAGINA = 50;
/**
 * Base de clientes: todos los titulares en orden alfabético, con buscador y de a 50 por página (sin exportación).
 * Administración, Caja, Recepción, Gerencia y el Dueño ven documento y contacto; el vendedor, solo nombre y
 * localidad (para saber si ya existe) y abre los datos completos de los que están en ventas suyas.
 */
async function listar(actor, { q, pagina } = {}) {
  const texto = String(q || '').trim();
  const digitos = texto.replace(/\D/g, '');
  let where = {};
  if (digitos.length >= 4 && digitos.length === texto.replace(/[\s.()+-]/g, '').length) {
    where = { [Op.or]: [{ dni: { [Op.like]: `%${digitos}%` } }, { cuit: { [Op.like]: `%${digitos}%` } }, sequelize.where(celularDigitos(), { [Op.like]: `%${digitos.slice(-7)}%` })] };
  } else if (texto) {
    // Cada palabra tiene que estar en el nombre o en la localidad, en cualquier orden y sin importar acentos.
    where = { [Op.and]: palabrasDe(texto).map((x) => ({ [Op.or]: [sequelize.where(colNormal('nombre'), { [Op.like]: `%${x}%` }), sequelize.where(colNormal('localidad'), { [Op.like]: `%${x}%` })] })) };
  }
  const p = Math.max(1, Number.parseInt(pagina, 10) || 1);
  const { rows, count } = await Titular.findAndCountAll({
    where, order: [['nombre', 'ASC'], ['id', 'ASC']], limit: POR_PAGINA, offset: (p - 1) * POR_PAGINA,
    include: [{ model: TitularVenta, attributes: ['clienteId', 'createdAt'], include: [{ model: Cliente, attributes: ['vendedorId'] }] }], distinct: true,
  });
  if (texto) await Auditoria.create({ usuario: actor.nombre, area: 'Titular', accion: 'Búsqueda en la base de clientes', detalle: `"${texto.slice(0, 60)}" · ${count} resultado(s)` });
  const completo = VEN_TODOS.includes(actor.rol);
  return {
    total: count, pagina: p, porPagina: POR_PAGINA, completo,
    titulares: rows.map((t) => {
      const ventas = t.TitularVenta || [];
      const ultima = ventas.reduce((m, v) => (!m || v.createdAt > m ? v.createdAt : m), null);
      const propio = ventas.some((v) => v.Cliente?.vendedorId === actor.id);
      const base = { id: t.id, nombre: t.nombre, tipo: t.tipo, localidad: t.localidad, compras: ventas.length, ultimaCompra: ultima, propio };
      return completo || propio ? { ...base, dni: t.dni, cuit: t.cuit, celular: t.celular, email: t.email } : base;
    }),
  };
}

async function ver(id, actor, token) {
  const t = await Titular.findByPk(id);
  if (!t || !(await puedeVer(actor, t.id, token))) throw new ErrorTitular('Titular inexistente.', 404);
  const cambios = await CambioTitular.findAll({ where: { titularId: t.id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 200 });
  // Sus compras (para revenderle: se ve qué compró y cuándo). El vendedor ve solo las suyas.
  const ventas = await TitularVenta.findAll({
    where: { titularId: t.id }, order: [['createdAt', 'DESC']],
    include: [{ model: Cliente, attributes: ['id', 'nombre', 'estado', 'interes', 'vendedorId', 'vendidoEn'], include: [{ association: 'vendedor', attributes: ['nombre'] }] }],
  });
  return {
    titular: vista(t),
    cambios: cambios.map((c) => ({ ...c.toJSON(), etiqueta: etiquetaCampo(c.campo) })),
    ventas: ventas.filter((v) => actor.rol !== 'vendedor' || v.Cliente.vendedorId === actor.id).map((v) => ({
      clienteId: v.Cliente.id, rol: v.rol, porcentaje: Number(v.porcentaje), estado: v.Cliente.estado, unidad: v.Cliente.interes,
      vendedor: v.Cliente.vendedor?.nombre || null, fecha: v.Cliente.vendidoEn || v.createdAt,
    })),
  };
}

function etiquetaCampo(campo) {
  if (campo.startsWith('conyuge.')) return `Cónyuge · ${ETIQUETAS[campo.slice(8)] || campo.slice(8)}`;
  if (campo.startsWith('representante.')) return `Representante · ${ETIQUETAS[campo.slice(14)] || campo.slice(14)}`;
  return ETIQUETAS[campo] || campo;
}

async function duplicado({ dni, cuit }, salvoId, transaction) {
  const o = [];
  if (dni) o.push({ dni });
  if (cuit) o.push({ cuit });
  if (!o.length) return null;
  return Titular.findOne({ where: { [Op.or]: o, ...(salvoId ? { id: { [Op.ne]: salvoId } } : {}) }, transaction });
}

async function crear(datos, actor) {
  const d = leer(datos || {});
  if (!d.nombre) throw new ErrorTitular('Cargá el nombre y apellido (o la razón social).');
  if (!d.dni && !d.cuit) throw new ErrorTitular('Cargá el DNI o el CUIT/CUIL.');
  const ya = await duplicado(d);
  if (ya) throw new ErrorTitular(`Ya existe: ${ya.nombre}${ya.dni ? ` (DNI ${ya.dni})` : ''}. Elegilo en la búsqueda y actualizá lo que haga falta.`, 409, { titularId: ya.id });
  return sequelize.transaction(async (transaction) => {
    const t = await Titular.create({ ...d, creadoPor: actor.nombre }, { transaction });
    await CambioTitular.create({ titularId: t.id, campo: 'alta', antes: null, despues: `Alta de ${t.nombre}`, autor: actor.nombre }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Titular', accion: 'Alta de titular', detalle: `${t.nombre}${t.dni ? ` · DNI ${t.dni}` : ''}${t.cuit ? ` · CUIT ${t.cuit}` : ''}` }, { transaction });
    return { ...vista(t), acceso: acceso(t.id, actor) };
  });
}

const comoTexto = (v) => (v === null || v === undefined || v === '' ? null : typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v));

/** Actualiza y deja cada cambio registrado: dato anterior, dato nuevo, quién y cuándo. */
async function actualizar(id, datos, actor, token) {
  const t = await Titular.findByPk(id);
  if (!t || !(await puedeVer(actor, t.id, token))) throw new ErrorTitular('Titular inexistente.', 404);
  const d = leer(datos || {});
  if ('nombre' in d && !d.nombre) throw new ErrorTitular('El nombre no puede quedar vacío.');
  const ya = await duplicado({ dni: d.dni, cuit: d.cuit }, t.id);
  if (ya) throw new ErrorTitular(`Ese documento ya es de ${ya.nombre}.`, 409, { titularId: ya.id });
  const cambios = [];
  for (const k of Object.keys(d)) {
    if (k === 'conyuge' || k === 'representante') {
      const antes = t[k] || {};
      const despues = d[k] || {};
      for (const c of (k === 'conyuge' ? CAMPOS_CONYUGE : CAMPOS_REPRESENTANTE)) {
        if (comoTexto(antes[c]) !== comoTexto(despues[c])) cambios.push({ campo: `${k}.${c}`, antes: comoTexto(antes[c]), despues: comoTexto(despues[c]) });
      }
    } else if (comoTexto(t[k]) !== comoTexto(d[k])) {
      cambios.push({ campo: k, antes: comoTexto(t[k]), despues: comoTexto(d[k]) });
    }
  }
  if (!cambios.length) return vista(t);
  return sequelize.transaction(async (transaction) => {
    await t.update(d, { transaction });
    for (const c of cambios) await CambioTitular.create({ titularId: t.id, ...c, autor: actor.nombre }, { transaction });
    await Auditoria.create({ usuario: actor.nombre, area: 'Titular', accion: 'Datos actualizados', detalle: `${t.nombre} · ${cambios.map((c) => etiquetaCampo(c.campo)).join(', ')}` }, { transaction });
    return vista(t);
  });
}

/** Titulares de una venta, con sus datos completos (los ve quien ve al cliente). */
async function deCliente(clienteId, transaction) {
  const filas = await TitularVenta.findAll({ where: { clienteId }, include: [Titular], order: [['rol', 'ASC'], ['porcentaje', 'DESC'], ['id', 'ASC']], transaction });
  return filas.map((f) => ({ rol: f.rol, porcentaje: Number(f.porcentaje), titular: vista(f.Titular) }));
}

/**
 * Define los titulares de la venta: un comprador y, si hay, condóminos. Los porcentajes suman 100.
 * Exige los datos completos para poder patentar o transferir.
 */
async function definirTitulares(cliente, lista, actor, transaction) {
  if (!Array.isArray(lista) || !lista.length) throw new ErrorTitular('Cargá al menos el titular (comprador).');
  if (lista.length > 6) throw new ErrorTitular('Hasta 6 titulares.');
  const ids = lista.map((x) => Number(x.titularId));
  if (ids.some((x) => !Number.isInteger(x) || x <= 0) || new Set(ids).size !== ids.length) throw new ErrorTitular('Titulares repetidos o inválidos.');
  const compradores = lista.filter((x) => x.rol === 'Comprador').length;
  if (compradores !== 1 || lista.some((x) => !['Comprador', 'Condómino'].includes(x.rol))) throw new ErrorTitular('Tiene que haber un comprador; el resto, condóminos.');
  const pcts = lista.map((x) => Math.round(Number(x.porcentaje) * 100) / 100);
  if (pcts.some((p) => !(p > 0 && p <= 100))) throw new ErrorTitular('Cada porcentaje tiene que ser mayor a 0 y hasta 100.');
  const total = Math.round(pcts.reduce((a, p) => a + p, 0) * 100) / 100;
  if (total !== 100) throw new ErrorTitular(`Los porcentajes tienen que sumar 100 % (suman ${total} %).`);
  const titulares = await Titular.findAll({ where: { id: ids }, transaction });
  if (titulares.length !== ids.length) throw new ErrorTitular('Titular inexistente.', 404);
  // El vendedor solo usa titulares que encontró en la búsqueda, que cargó o que ya estaban en esta venta.
  if (actor.rol === 'vendedor') {
    const ya = new Set((await TitularVenta.findAll({ where: { clienteId: cliente.id }, transaction })).map((x) => x.titularId));
    for (let i = 0; i < ids.length; i += 1) {
      if (!ya.has(ids[i]) && !accesoValido(ids[i], actor, lista[i].acceso)) throw new ErrorTitular('Buscá al titular de nuevo para elegirlo.', 403);
    }
  }
  const porId = new Map(titulares.map((t) => [t.id, t]));
  for (const t of titulares) exigirCompleto(t);
  await TitularVenta.destroy({ where: { clienteId: cliente.id }, transaction });
  for (let i = 0; i < lista.length; i += 1) {
    await TitularVenta.create({ clienteId: cliente.id, titularId: ids[i], rol: lista[i].rol, porcentaje: pcts[i] }, { transaction });
  }
  const texto = lista.map((x, i) => `${porId.get(ids[i]).nombre} (${x.rol === 'Comprador' ? 'comprador' : 'condómino'}, ${pcts[i]} %)`).join(' · ');
  await Evento.create({ clienteId: cliente.id, tipo: 'SISTEMA', autor: actor.nombre, detalle: `Titulares: ${texto}.` }, { transaction });
  return texto;
}

module.exports = {
  ErrorTitular, buscar, listar, ver, crear, actualizar, deCliente, definirTitulares, puedeVer, exigirCompleto, CAMPOS, ETIQUETAS,
};
