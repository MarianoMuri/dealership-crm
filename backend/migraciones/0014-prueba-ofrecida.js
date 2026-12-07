/** Pruebas de manejo ofrecidas que no se hicieron: el cliente no la quiso o la unidad no estaba disponible. */
module.exports = {
  async up({ sequelize }) {
    for (const e of ['No aceptada', 'No disponible']) await sequelize.query(`ALTER TYPE "enum_pruebas_manejo_estado" ADD VALUE IF NOT EXISTS '${e}'`);
  },
};
