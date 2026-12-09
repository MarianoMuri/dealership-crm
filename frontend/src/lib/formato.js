export const ROLES = {
  duenio: 'Dueño', gerente: 'Gerente', admin: 'Administración', recepcion: 'Recepción',
  vendedor: 'Vendedor', caja: 'Caja', usados: 'Usados / Tasación',
};

export const esJefe = (u) => ['duenio', 'gerente'].includes(u?.rol);

const fmtPesos = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
export const pesos = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : fmtPesos.format(Number(n)));

const TZ = 'America/Argentina/Buenos_Aires';
const fmtFecha = new Intl.DateTimeFormat('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const fmtFechaHora = new Intl.DateTimeFormat('es-AR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const fecha = (d) => (d ? fmtFecha.format(new Date(d)) : '—');
export const fechaHora = (d) => (d ? fmtFechaHora.format(new Date(d)) : '—');

/** Valor para un <input type="datetime-local"> en hora argentina. */
export function paraInputFecha(d = new Date()) {
  const p = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);
  return p.replace(' ', 'T');
}
/** "2026-12-05T10:30" (hora argentina) → ISO con zona. */
export const desdeInputFecha = (v) => (v ? new Date(`${v}:00-03:00`).toISOString() : null);

/** Mañana a las 11 (o la hora indicada), en hora argentina, para un <input type="datetime-local">. */
export function mananaALas(hora = 11, desde = new Date()) {
  const dia = paraInputFecha(new Date(desde.getTime() + 86400000)).slice(0, 10);
  return `${dia}T${String(hora).padStart(2, '0')}:00`;
}

export const mesActual = () => paraInputFecha().slice(0, 7);

const CLASE_ESTADO = {
  'Lead nuevo': 'p-info', 'En seguimiento': 'p-mute', 'Próximo a vender': 'p-warn', 'Venta informada': 'p-warn',
  Reservado: 'p-ok', Reservada: 'p-ok', Vendido: 'p-ok', Vendida: 'p-ok', Entregado: 'p-ok', Entregada: 'p-ok',
  'No compró': 'p-bad', Dormido: 'p-mute', Disponible: 'p-info', 'En stock': 'p-info', Bloqueada: 'p-bad', Bloqueado: 'p-bad',
  'Pendiente de recepción': 'p-mute', 'Pendiente de ingreso': 'p-mute',
  'Pendiente de cotización': 'p-warn', Cotizado: 'p-info', Tomado: 'p-ok', 'No tomado': 'p-bad',
  pendiente: 'p-warn', aprobado: 'p-ok', aplicado: 'p-ok', rechazado: 'p-bad',
  enviado: 'p-ok', entregado: 'p-ok', leido: 'p-ok', fallido: 'p-bad', enviando: 'p-mute',
};
export const claseEstado = (e) => CLASE_ESTADO[e] || 'p-mute';

export const describirUnidad = (u) => (u.tipo === '0km'
  ? `${u.modelo}${u.version ? ` ${u.version}` : ''} · ${u.color || ''} · VIN …${String(u.vin || '').slice(-6)}`
  : `${u.modelo} ${u.anio || ''} · ${u.patente}`);

export const clasePuntaje = (p) => (p == null ? 'bajo' : p >= 70 ? 'alto' : p >= 40 ? 'medio' : 'bajo');
export const ATIENDE = { ia: 'Asistente IA', vendedor: 'Vendedor', apagado: 'Asistente apagado' };

/**
 * Regla para cargar un celular a mano (la misma que valida el sistema): 10 números, característica sin 0 y
 * número sin 15, sin espacios, guiones ni puntos. Ej.: 2915145142. Devuelve el motivo si está mal, o null.
 */
export function errorCelular(entrada, etiqueta = 'El celular') {
  const v = String(entrada ?? '').trim();
  const ej = 'Ej.: 2915145142';
  if (!v) return null; // si es obligatorio, lo dice el formulario
  if (/\D/.test(v)) return `${etiqueta} va solo con números, sin espacios, guiones, puntos ni +. ${ej}.`;
  if (v.startsWith('0')) return `${etiqueta} va sin el 0 adelante: característica sin 0 + número. ${ej}.`;
  if (v.length === 12 && [2, 3, 4].some((a) => v.slice(a, a + 2) === '15')) return `${etiqueta} va sin el 15. ${ej}.`;
  if (v.startsWith('54')) return `${etiqueta} va sin el 54 ni el 9 del código de país. ${ej}.`;
  if (v.length !== 10) return `${etiqueta} tiene que tener 10 números (característica sin 0 + número sin 15); tiene ${v.length}. ${ej}.`;
  if (v.startsWith('15')) return `${etiqueta} va con la característica (sin el 15). ${ej}.`;
  return null;
}
