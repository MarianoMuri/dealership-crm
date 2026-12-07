const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Cliente que vuelve a consultar: entra otra vez en "Leads nuevos" sin duplicarse. */
module.exports = {
  async up({ context: qi }) {
    await agregarColumna(qi, 'clientes', 'reconsultaEn', { type: DataTypes.DATE });
  },
};
