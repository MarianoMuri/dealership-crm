const { sequelize, Concesionaria } = require('../src/db');
const empresa = require('../src/empresa');
const plantillas = require('../src/whatsapp/plantillas');


beforeAll(async () => { await sequelize.sync({ force: true }); });
afterAll(async () => { await sequelize.close(); });

describe('Nombre de la empresa en los mensajes automáticos', () => {
  test('sin la pantalla Concesionaria cargada, usa el respaldo EMPRESA_NOMBRE', async () => {
    await Concesionaria.destroy({ where: {} });
    expect(await empresa.refrescar()).toBe('Concesionaria Demo');
  });

  test('al guardar la Concesionaria, WhatsApp y mail pasan a usar ese nombre sin reiniciar', async () => {
    await Concesionaria.create({ nombre: 'Autos del Sur' });
    expect(empresa.nombre()).toBe('Autos del Sur');
    const m = plantillas.encuestaVenta({ cliente: { nombre: 'Carla Ruiz' }, unidad: 'Strada', link: 'https://x/e/abc' });
    expect(m.parametros[2]).toBe('Autos del Sur');

    const c = await Concesionaria.findOne();
    await c.update({ nombre: 'Autos del Sur Bahía' });
    expect(empresa.nombre()).toBe('Autos del Sur Bahía');
  });

  test('al arrancar el servidor lo toma de la base', async () => {
    empresa.recordar(null);
    expect(empresa.nombre()).toBe('Concesionaria Demo');
    expect(await empresa.refrescar()).toBe('Autos del Sur Bahía');
  });

  test('si se borra el nombre de la pantalla, vuelve al respaldo', async () => {
    const c = await Concesionaria.findOne();
    await c.update({ nombre: '' });
    expect(empresa.nombre()).toBe('Concesionaria Demo');
  });
});
