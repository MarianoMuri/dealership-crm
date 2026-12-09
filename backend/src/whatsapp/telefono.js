/**
 * Convierte un celular argentino al formato que pide WhatsApp (E.164 sin "+"): 549 + área + número.
 *
 * Acepta las formas en que se suele cargar:
 *   "291 455-1201", "0291 15 455-1201", "+54 9 291 455 1201", "5492914551201"
 * Devuelve null si no se puede interpretar con seguridad (mejor alertar que mandar a otro número).
 */
function normalizarCelularAR(entrada) {
  if (entrada == null) return null;
  let d = String(entrada).replace(/\D/g, '');
  if (!d) return null;

  // Prefijo internacional
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('54')) {
    d = d.slice(2);
    if (d.startsWith('9')) d = d.slice(1);
  }
  // Prefijo de larga distancia nacional
  if (d.startsWith('0')) d = d.slice(1);

  // Sin el "15", un número argentino tiene 10 dígitos (área de 2 a 4 + abonado de 6 a 8).
  if (d.length === 12) {
    const candidatos = [2, 3, 4]
      .filter((largoArea) => d.slice(largoArea, largoArea + 2) === '15')
      .map((largoArea) => d.slice(0, largoArea) + d.slice(largoArea + 2));
    if (candidatos.length !== 1) return null; // ambiguo: no adivinamos
    d = candidatos[0];
  }

  if (d.length !== 10) return null;
  if (d.startsWith('15')) return null; // falta el código de área
  return `549${d}`;
}

/**
 * Regla para cargar un celular a mano: 10 números, con la característica sin el 0 y el número sin el 15,
 * sin espacios, guiones ni puntos. Ej.: 2915145142. Devuelve el motivo si está mal, o null si está bien.
 * (Los leads que llegan solos de la web o de Meta no pasan por acá: esos se normalizan.)
 */
const EJEMPLO_CEL = 'Ej.: 2915145142';
function errorCelular(entrada, etiqueta = 'El celular') {
  const v = String(entrada ?? '').trim();
  if (!v) return `${etiqueta} es obligatorio. ${EJEMPLO_CEL}.`;
  if (/\D/.test(v)) return `${etiqueta} va solo con números, sin espacios, guiones, puntos ni +. ${EJEMPLO_CEL}.`;
  if (v.startsWith('0')) return `${etiqueta} va sin el 0 adelante: característica sin 0 + número. ${EJEMPLO_CEL}.`;
  if (v.length === 12 && normalizarCelularAR(v)) return `${etiqueta} va sin el 15. ${EJEMPLO_CEL}.`;
  if (v.startsWith('54')) return `${etiqueta} va sin el 54 ni el 9 del código de país. ${EJEMPLO_CEL}.`;
  if (v.length !== 10) return `${etiqueta} tiene que tener 10 números (característica sin 0 + número sin 15); tiene ${v.length}. ${EJEMPLO_CEL}.`;
  if (v.startsWith('15')) return `${etiqueta} va con la característica (sin el 15). ${EJEMPLO_CEL}.`;
  return null;
}

module.exports = { normalizarCelularAR, errorCelular };
