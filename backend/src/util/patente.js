/** Patente argentina normalizada: "AB 123 CD" (Mercosur) o "ABC 123" (anterior). null si no es válida. */
function normalizarPatente(p) {
  const s = String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^[A-Z]{2}\d{3}[A-Z]{2}$/.test(s)) return `${s.slice(0, 2)} ${s.slice(2, 5)} ${s.slice(5)}`;
  if (/^[A-Z]{3}\d{3}$/.test(s)) return `${s.slice(0, 3)} ${s.slice(3)}`;
  return null;
}

module.exports = { normalizarPatente };
