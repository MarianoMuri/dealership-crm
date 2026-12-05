import { readSheet } from 'read-excel-file/browser';

/** Encabezados aceptados de las plantillas (sin tildes, minúsculas) → campo de la API. */
const COLUMNAS = {
  '0km': {
    vin: ['vin', 'vin / chasis', 'chasis'], motor: ['motor'], modelo: ['modelo'], version: ['version'],
    categoria: ['categoria'], color: ['color'], anio: ['ano', 'anio', 'modelo ano'], costo: ['costo'],
    precio: ['precio', 'precio de lista'],
  },
  usado: {
    patente: ['patente', 'dominio'], modelo: ['modelo'], anio: ['ano', 'anio'], km: ['km', 'kilometros'], color: ['color'],
    costo: ['valor de toma', 'toma', 'costo'], mercado: ['precio de mercado', 'mercado'],
    titular08: ['08 a nombre de', 'estado del 08', '08'], titularNombre: ['nombre del titular', 'titular', 'a nombre de'],
    origen: ['origen'],
  },
};

export const normalizarEncabezado = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Convierte las filas leídas (la primera es el encabezado) en objetos con los campos de la API. */
export function filasAObjetos(tipo, filas) {
  const [enc, ...resto] = filas;
  if (!enc) return { filas: [], faltan: [] };
  const mapa = COLUMNAS[tipo];
  const indice = {};
  enc.forEach((t, i) => {
    const n = normalizarEncabezado(t);
    const campo = Object.keys(mapa).find((k) => mapa[k].includes(n));
    if (campo && indice[campo] === undefined) indice[campo] = i;
  });
  const obligatorias = tipo === '0km' ? ['vin', 'modelo', 'precio'] : ['patente', 'modelo', 'anio'];
  const faltan = obligatorias.filter((k) => indice[k] === undefined);
  const objetos = resto
    .filter((f) => f.some((v) => v !== null && v !== ''))
    .map((f) => Object.fromEntries(Object.entries(indice).map(([k, i]) => [k, f[i] instanceof Date ? f[i].getFullYear() : (f[i] ?? '')])));
  return { filas: objetos, faltan };
}

export async function leerExcel(tipo, archivo) {
  const filas = await readSheet(archivo);
  return filasAObjetos(tipo, filas);
}
