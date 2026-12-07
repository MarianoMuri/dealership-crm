const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Fecha de cierre del "No compró", para el panel de No vendidos por mes. */
module.exports = {
  async up({ context: qi, sequelize }) {
    await agregarColumna(qi, 'clientes', 'cerradoEn', { type: DataTypes.DATE });
    await sequelize.query(`UPDATE clientes SET "cerradoEn" = "updatedAt" WHERE estado = 'No compró' AND "cerradoEn" IS NULL`);
  },
};
