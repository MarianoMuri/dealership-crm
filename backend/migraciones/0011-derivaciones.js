const { DataTypes } = require('sequelize');

/** "Dato derivado": el vendedor que tenía al cliente lo sigue viendo, sin poder cargar nada. */
module.exports = {
  async up({ context: qi }) {
    if ((await qi.showAllTables()).includes('derivaciones')) return;
    await qi.createTable('derivaciones', {
      id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
      deVendedorId: { type: DataTypes.INTEGER, allowNull: false },
      aVendedorId: { type: DataTypes.INTEGER, allowNull: false },
      autor: { type: DataTypes.STRING, allowNull: false },
      motivo: { type: DataTypes.STRING },
      createdAt: { type: DataTypes.DATE, allowNull: false },
      clienteId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'clientes', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
    });
    await qi.addIndex('derivaciones', ['deVendedorId']);
  },
};
