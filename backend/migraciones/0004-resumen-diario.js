const { DataTypes } = require('sequelize');

/** Resumen diario para el Dueño. */
module.exports = {
  async up({ context: qi }) {
    if ((await qi.showAllTables()).includes('resumenes_diarios')) return;
    await qi.createTable('resumenes_diarios', {
      fecha: { type: DataTypes.DATEONLY, primaryKey: true },
      texto: { type: DataTypes.TEXT, allowNull: false },
      datos: { type: DataTypes.JSON },
      conIA: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      enviado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      generadoPor: { type: DataTypes.STRING },
      createdAt: { type: DataTypes.DATE, allowNull: false },
      updatedAt: { type: DataTypes.DATE, allowNull: false },
    });
  },
};
