const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Respuesta del cliente a la encuesta postventa por WhatsApp. */
module.exports = {
  async up({ context: queryInterface }) {
    await agregarColumna(queryInterface, 'clientes', 'encuestaRespuesta', { type: DataTypes.TEXT });
    await agregarColumna(queryInterface, 'clientes', 'encuestaRespondidaEn', { type: DataTypes.DATE });
  },
};
