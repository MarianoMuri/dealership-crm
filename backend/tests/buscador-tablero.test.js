const request = require('supertest');
const { sequelize, Cliente, Usuario } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const get = (quien, url) => request(app).get(url).set('Authorization', quien.auth);
const dia = 86400000;

let recepcion; let gerente; let lucas; let sofia;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  recepcion = await crearUsuario('recepcion', 'Paula Vega');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  const c = (nombre, v, tel, extra = {}) => Cliente.create({ nombre, telefono: tel, telefonoNormalizado: `549${tel}`, vendedorId: v.u.id, origen: 'Web', ...extra });
  await c('Agustín Cepeda', lucas, '2914000001', { estado: 'Lead nuevo', asignadoEn: new Date() });
  await c('Marta Cepeda', lucas, '2914000002', { estado: 'En seguimiento', proximoContacto: new Date(Date.now() - dia) });
  // No vendido de hace un año: con el buscador aparece igual (toda la historia, no solo los últimos meses)
  await c('Carlos Cepeda', lucas, '2914000003', { estado: 'No compró', motivoNoCompra: 'Compró en otra agencia', cerradoEn: new Date(Date.now() - 365 * dia) });
  await c('Rosa Cepeda', sofia, '2914000004', { estado: 'Vendido', vendidoEn: new Date(Date.now() - 10 * dia), tieneUsado: true, usadoPatente: 'AC512KD', usadoModelo: 'Gol Trend 2017' });
  await c('Juan Pérez', sofia, '2915145142', { estado: 'En seguimiento', proximoContacto: new Date(Date.now() + dia) });
});
afterAll(() => sequelize.close());

const nombres = (d) => [
  ...d.leadsNuevos.demorados.clientes, ...d.leadsNuevos.derivadosRecientemente.clientes,
  ...d.enSeguimiento.atrasados.clientes, ...d.enSeguimiento.paraHoy.clientes, ...d.enSeguimiento.proximosDias.clientes,
  ...d.noVendidos.meses.flatMap((m) => m.clientes), ...d.vendidosPorMes.meses.flatMap((m) => m.clientes),
].map((c) => c.nombre).sort();

describe('Buscador del tablero', () => {
  test('el vendedor encuentra solo sus clientes, también los no vendidos viejos, y cuántos hay en cada sección', async () => {
    const r = await get(lucas, '/api/tablero?q=cepe');
    expect(r.status).toBe(200);
    expect(r.body.busqueda).toBe('cepe');
    expect(nombres(r.body)).toEqual(['Agustín Cepeda', 'Carlos Cepeda', 'Marta Cepeda']);
    expect(r.body.leadsNuevos.cantidad).toBe(1);
    expect(r.body.enSeguimiento.cantidad).toBe(1);
    expect(r.body.noVendidos.cantidad).toBe(1);
    expect(r.body.vendidosPorMes.cantidad).toBe(0); // el vendido de Sofía no le aparece
  });

  test('Recepción busca en todos los vendedores; Gerencia, en lo que tenga elegido (todos por defecto)', async () => {
    for (const url of ['/api/tablero?q=CEPEDA', `/api/tablero?q=CEPEDA&vendedorId=${lucas.u.id}`]) {
      const r = await get(recepcion, url);
      expect(r.status).toBe(200);
      expect(nombres(r.body)).toEqual(['Agustín Cepeda', 'Carlos Cepeda', 'Marta Cepeda', 'Rosa Cepeda']);
      expect(r.body.vendidosPorMes.meses[0].clientes[0].vendedor.nombre).toBe('Sofía Díaz');
    }
    expect(nombres((await get(gerente, '/api/tablero?q=CEPEDA')).body)).toHaveLength(4);
    expect(nombres((await get(gerente, `/api/tablero?q=CEPEDA&vendedorId=${lucas.u.id}`)).body)).toEqual(['Agustín Cepeda', 'Carlos Cepeda', 'Marta Cepeda']);
  });

  test('sin acentos, en cualquier orden, por celular o por patente y modelo del usado', async () => {
    expect(nombres((await get(gerente, '/api/tablero?q=cepeda agus')).body)).toEqual(['Agustín Cepeda']);
    if (sequelize.getDialect() === 'postgres') { // SQLite no saca los acentos
      expect(nombres((await get(gerente, '/api/tablero?q=cepeda agustin')).body)).toEqual(['Agustín Cepeda']);
      expect(nombres((await get(gerente, '/api/tablero?q=perez')).body)).toEqual(['Juan Pérez']);
    }
    expect(nombres((await get(gerente, '/api/tablero?q=2915145142')).body)).toEqual(['Juan Pérez']);
    expect(nombres((await get(gerente, '/api/tablero?q=02915145142')).body)).toEqual(['Juan Pérez']);
    expect(nombres((await get(gerente, '/api/tablero?q=ac512')).body)).toEqual(['Rosa Cepeda']);
    expect(nombres((await get(gerente, '/api/tablero?q=gol trend')).body)).toEqual(['Rosa Cepeda']);
    expect(nombres((await get(gerente, '/api/tablero?q=zzz')).body)).toEqual([]);
  });

  test('con menos de 2 letras no filtra; los clientes de quien dejó de trabajar aparecen al buscar', async () => {
    const sin = await get(lucas, '/api/tablero?q=c');
    expect(sin.body.busqueda).toBeNull();
    await Usuario.update({ activo: false }, { where: { id: sofia.u.id } });
    expect(nombres((await get(recepcion, '/api/tablero')).body)).not.toContain('Juan Pérez');
    expect(nombres((await get(recepcion, '/api/tablero?q=juan')).body)).toEqual(['Juan Pérez']);
  });
});
