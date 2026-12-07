const { agregarColumna } = require('../src/migraciones');

/** Qué le interesa al cliente: 0km, usado o sin definir (lo marca el vendedor al atenderlo). */
module.exports = {
  async up({ context: qi, sequelize }) {
    const [t] = await sequelize.query("SELECT 1 FROM pg_type WHERE typname = 'enum_clientes_interesTipo'");
    if (!t.length) await sequelize.query(`CREATE TYPE "enum_clientes_interesTipo" AS ENUM ('0km', 'Usado', 'Sin definir')`);
    await agregarColumna(qi, 'clientes', 'interesTipo', { type: '"enum_clientes_interesTipo"' });
  },
};
