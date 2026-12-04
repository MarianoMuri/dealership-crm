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

module.exports = { normalizarCelularAR };
