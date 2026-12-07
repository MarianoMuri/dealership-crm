const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Observaciones opcionales de cada pago (las carga Caja). */
module.exports = {
  async up({ context: qi }) {
    await agregarColumna(qi, 'pagos', 'observaciones', { type: DataTypes.TEXT });
  },
};
