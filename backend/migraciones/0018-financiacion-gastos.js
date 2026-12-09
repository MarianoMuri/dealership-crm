const { DataTypes } = require('sequelize');

/** Financiación: tipo "Crédito personal", gastos del crédito y observaciones (para la entidad "Otro"). */
module.exports = {
  async up({ context: qi, sequelize }) {
    for (const t of ['enum_financiaciones_tipo', 'enum_lineas_financiacion_tipo']) {
      await sequelize.query(`ALTER TYPE "${t}" ADD VALUE IF NOT EXISTS 'Crédito personal' AFTER 'Crédito prendario'`);
    }
    const f = await qi.describeTable('financiaciones');
    if (!f.gastos) await qi.addColumn('financiaciones', 'gastos', { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 });
    if (!f.observaciones) await qi.addColumn('financiaciones', 'observaciones', { type: DataTypes.TEXT });
  },
};
