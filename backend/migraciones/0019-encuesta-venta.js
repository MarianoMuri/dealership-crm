const { DataTypes } = require('sequelize');

/** Encuesta de venta con link propio (reemplaza a la encuesta por botones de WhatsApp). */
module.exports = {
  async up({ context: qi }) {
    const tablas = await qi.showAllTables();
    if (tablas.includes('encuestas_venta')) return;
    await qi.createTable('encuestas_venta', {
      id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
      clienteId: { type: DataTypes.INTEGER, allowNull: false, unique: true, references: { model: 'clientes', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' },
      token: { type: DataTypes.STRING(64), allowNull: false, unique: true },
      unidad: { type: DataTypes.STRING },
      vendedor: { type: DataTypes.STRING },
      enviarDesde: { type: DataTypes.DATE, allowNull: false },
      venceEn: { type: DataTypes.DATE, allowNull: false },
      mailEnviadoEn: { type: DataTypes.DATE },
      respondidaEn: { type: DataTypes.DATE },
      experiencia: { type: DataTypes.INTEGER },
      atencion: { type: DataTypes.INTEGER },
      entregaOk: { type: DataTypes.BOOLEAN },
      pagosOk: { type: DataTypes.BOOLEAN },
      comentario: { type: DataTypes.TEXT },
      ip: { type: DataTypes.STRING(64) },
      dispositivo: { type: DataTypes.STRING(300) },
      createdAt: { type: DataTypes.DATE, allowNull: false },
      updatedAt: { type: DataTypes.DATE, allowNull: false },
    });
  },
};
