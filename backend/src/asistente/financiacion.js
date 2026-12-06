const { LineaFinanciacion } = require('../db');

/** Cuota fija (sistema francés). tna en %, monto en pesos. Sin IVA de intereses ni gastos: es orientativa. */
function cuotaFija(monto, tna, cuotas) {
  const i = Number(tna) / 100 / 12;
  if (!i) return monto / cuotas;
  return (monto * i) / (1 - (1 + i) ** -cuotas);
}

/**
 * Simula las cuotas con las líneas activas que cargó Gerencia.
 * Devuelve una opción por línea (con las cuotas pedidas o el máximo de la línea) y el aviso de que está sujeta a aprobación.
 */
async function simular({ precio, anticipo = 0, cuotas, tipoUnidad = '0km' }) {
  precio = Number(precio); anticipo = Math.max(0, Number(anticipo) || 0);
  if (!(precio > 0)) return { error: 'Falta el precio de la unidad.' };
  const lineas = await LineaFinanciacion.findAll({ where: { activa: true }, order: [['tna', 'ASC']] });
  const aplican = lineas.filter((l) => l.aplicaA === 'ambos' || l.aplicaA === tipoUnidad);
  if (!aplican.length) return { opciones: [], aviso: 'No hay líneas de financiación cargadas para este tipo de unidad: lo consulta un asesor.' };
  const opciones = aplican.map((l) => {
    const maximo = Math.round(precio * (l.porcentajeMax / 100));
    const aFinanciar = Math.min(Math.max(precio - anticipo, 0), maximo);
    const n = Math.min(Number(cuotas) || l.cuotasMax, l.cuotasMax);
    return {
      linea: l.nombre, tipo: l.tipo, entidad: l.entidad, tna: Number(l.tna), cuotas: n,
      montoFinanciado: aFinanciar, cuota: Math.round(cuotaFija(aFinanciar, l.tna, n)),
      anticipoMinimo: Math.max(precio - maximo, 0), notas: l.notas || undefined,
    };
  });
  return { opciones, aviso: 'Valores orientativos, sujetos a aprobación crediticia y a gastos de otorgamiento.' };
}

module.exports = { cuotaFija, simular };
