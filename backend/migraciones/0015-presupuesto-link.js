const crypto = require('crypto');
const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/**
 * Presupuesto por link (como en Tecnom): cada presupuesto tiene un link propio y se cuenta cuándo lo abre el cliente.
 * Datos de la concesionaria para el presupuesto, celular del vendedor, fotos de los 0km y avisos (campanita).
 */
module.exports = {
  async up({ context: qi, sequelize }) {
    await agregarColumna(qi, 'usuarios', 'telefono', { type: DataTypes.STRING(30) });
    // Fotos de los 0km (la del frente sale en el presupuesto).
    await agregarColumna(qi, 'fotos', 'unidadId', { type: DataTypes.INTEGER, references: { model: 'unidades', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL' });
    await agregarColumna(qi, 'presupuestos', 'token', { type: DataTypes.STRING(40), unique: true });
    await agregarColumna(qi, 'presupuestos', 'vistas', { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 });
    await agregarColumna(qi, 'presupuestos', 'ultimaVistaEn', { type: DataTypes.DATE });
    const [sinToken] = await sequelize.query('SELECT id FROM presupuestos WHERE token IS NULL');
    for (const { id } of sinToken) {
      await sequelize.query('UPDATE presupuestos SET token = :t WHERE id = :id', { replacements: { t: crypto.randomBytes(18).toString('base64url'), id } });
    }
    const tablas = await qi.showAllTables();
    if (!tablas.includes('concesionaria')) {
      await qi.createTable('concesionaria', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        nombre: { type: DataTypes.STRING },
        direccion: { type: DataTypes.STRING },
        telefono: { type: DataTypes.STRING(40) },
        whatsapp: { type: DataTypes.STRING(40) },
        email: { type: DataTypes.STRING },
        web: { type: DataTypes.STRING },
        logo: { type: DataTypes.TEXT },
        condicionesGenerales: { type: DataTypes.TEXT },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
      });
    }
    if (!tablas.includes('notificaciones')) {
      await qi.createTable('notificaciones', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        tipo: { type: DataTypes.STRING(40), allowNull: false },
        texto: { type: DataTypes.STRING(300), allowNull: false },
        clienteId: { type: DataTypes.INTEGER },
        leida: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        usuarioId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'usuarios', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
      });
      await qi.addIndex('notificaciones', ['usuarioId', 'leida']);
    }
  },
};
