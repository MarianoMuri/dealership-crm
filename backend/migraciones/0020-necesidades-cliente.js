const { DataTypes } = require('sequelize');

/** Necesidades del cliente: texto libre que escribe el vendedor (qué busca, cómo paga, etc.), como en Tecnom. */
module.exports = {
  async up({ context: qi }) {
    const t = await qi.describeTable('clientes');
    if (!t.necesidades) await qi.addColumn('clientes', 'necesidades', { type: DataTypes.TEXT });
  },
};
