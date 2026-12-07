import { describe, expect, test } from 'vitest';
import { filasAObjetos, normalizarEncabezado } from '../lib/excel';
import { inicioDe, puedeVer, seccionesDe } from '../lib/menu';
import { desdeInputFecha, paraInputFecha, pesos } from '../lib/formato';

describe('importación de Excel', () => {
  test('reconoce los encabezados de la plantilla con o sin tildes', () => {
    expect(normalizarEncabezado('  Año ')).toBe('ano');
    const { filas, faltan } = filasAObjetos('usado', [
      ['Patente', 'Modelo', 'Año', 'Km', 'Valor de toma', 'Precio de mercado', '08 a nombre de', 'Nombre del titular', 'Origen'],
      ['AB123CD', 'Sedán', 2019, 78000, 9000000, 11500000, 'Otro (tercero)', 'Juan Pérez', 'Compra directa'],
      [null, null, null, null, null, null, null, null, null],
    ]);
    expect(faltan).toEqual([]);
    expect(filas).toEqual([{ patente: 'AB123CD', modelo: 'Sedán', anio: 2019, km: 78000, costo: 9000000, mercado: 11500000, titular08: 'Otro (tercero)', titularNombre: 'Juan Pérez', origen: 'Compra directa' }]);
  });

  test('avisa qué columnas obligatorias faltan', () => {
    expect(filasAObjetos('0km', [['Modelo', 'Color'], ['A', 'Rojo']]).faltan).toEqual(['vin', 'precio']);
  });
});

describe('menú por rol', () => {
  test('cada rol ve solo sus secciones', () => {
    expect(seccionesDe('vendedor').map((s) => s.ruta)).toEqual(['/tablero', '/calendario', '/clientes', '/stock', '/peritajes', '/pagos', '/comisiones']);
    expect(seccionesDe('usados').map((s) => s.ruta)).toEqual(['/clientes', '/stock', '/peritajes']);
    expect(seccionesDe('caja').map((s) => s.ruta)).toEqual(['/clientes', '/stock', '/caja', '/pagos']);
    expect(puedeVer('vendedor', '/auditoria')).toBe(false);
    expect(puedeVer('duenio', '/usuarios')).toBe(true);
    expect(inicioDe('duenio')).toBe('/panel');
    expect(inicioDe('caja')).toBe('/clientes');
  });
});

describe('formato', () => {
  test('pesos y fechas en hora argentina', () => {
    expect(pesos(1500000).replace(/\s/g, ' ')).toMatch(/\$ ?1\.500\.000/);
    expect(pesos(null)).toBe('—');
    expect(desdeInputFecha('2026-12-05T10:30')).toBe('2026-12-05T13:30:00.000Z');
    expect(paraInputFecha(new Date('2026-12-05T13:30:00Z'))).toBe('2026-12-05T10:30');
  });
});
