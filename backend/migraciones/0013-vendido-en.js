const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Fecha de la venta (factura), para el panel de Vendidos por mes. */
module.exports = {
  async up({ context: qi, sequelize }) {
    await agregarColumna(qi, 'clientes', 'vendidoEn', { type: DataTypes.DATE });
    await sequelize.query(`UPDATE clientes SET "vendidoEn" = "updatedAt" WHERE estado IN ('Vendido', 'Entregado') AND "vendidoEn" IS NULL`);
  },
};
