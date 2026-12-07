const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Presupuesto con varias unidades (0km, usados o plan de ahorro) y la unidad actual del cliente. */
module.exports = {
  async up({ context: qi, sequelize }) {
    await sequelize.query(`ALTER TYPE "enum_presupuestos_unidadTipo" ADD VALUE IF NOT EXISTS 'Plan de Ahorro'`);
    await agregarColumna(qi, 'presupuestos', 'items', { type: DataTypes.JSON, allowNull: false, defaultValue: [] });
    await agregarColumna(qi, 'presupuestos', 'usadoCliente', { type: DataTypes.JSON });
    await sequelize.query('ALTER TABLE presupuestos ALTER COLUMN precio DROP NOT NULL');
  },
};
