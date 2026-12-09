const { DataTypes } = require('sequelize');

/** Preventa: la hoja de preventa (unidad, forma de pago, usado, vendedores, gastos, financiación) y las firmas de cada sector. */
module.exports = {
  async up({ context: qi }) {
    const tablas = await qi.showAllTables();
    if (!tablas.includes('preventas')) {
      await qi.createTable('preventas', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        fecha: { type: DataTypes.DATEONLY, allowNull: false },
        unidad: { type: DataTypes.JSON, allowNull: false },
        precioVenta: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
        pagos: { type: DataTypes.JSON, allowNull: false },
        usadoEntregado: { type: DataTypes.JSON },
        vendedores: { type: DataTypes.JSON, allowNull: false },
        gastos: { type: DataTypes.JSON, allowNull: false },
        patenta: { type: DataTypes.ENUM('Concesionaria', 'Cliente'), allowNull: false },
        hojaDeRuta: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        financiacion: { type: DataTypes.JSON },
        observaciones: { type: DataTypes.TEXT },
        autor: { type: DataTypes.STRING, allowNull: false },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
        clienteId: { type: DataTypes.INTEGER, allowNull: false, unique: true, references: { model: 'clientes', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
      });
    }
    if (!tablas.includes('preventa_firmas')) {
      await qi.createTable('preventa_firmas', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        sector: { type: DataTypes.STRING(40), allowNull: false },
        usuario: { type: DataTypes.STRING, allowNull: false },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        preventaId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'preventas', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
      });
      await qi.addIndex('preventa_firmas', ['preventaId', 'sector'], { unique: true });
    }
  },
};
