/** Valida un CUIT/CUIL argentino con su dígito verificador (módulo 11). Devuelve los 11 dígitos o null. */
function normalizarCuit(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length !== 11 || !/^(20|23|24|27|30|33|34)/.test(d)) return null;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) return null;
  return dv === Number(d[10]) ? d : null;
}

const normalizarDni = (v) => {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 7 && d.length <= 8 ? d : null;
};

module.exports = { normalizarCuit, normalizarDni };
