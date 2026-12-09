/**
 * En PostgreSQL, recrear todas las tablas antes de cada test (sync force) tarda varios segundos y en los
 * servidores de GitHub a veces pasaba los 5 s que Jest le da a un beforeEach: el test fallaba sin motivo
 * y arrastraba a los siguientes. Acá la primera vez de cada archivo se crean las tablas de verdad y las
 * siguientes se vacían con TRUNCATE, que deja la base igual de limpia y tarda milisegundos.
 * En SQLite (memoria) no hace falta: queda como estaba.
 */
const { sequelize } = require('../src/db');

if (sequelize.getDialect() === 'postgres') {
  const syncOriginal = sequelize.sync.bind(sequelize);
  let creadas = false;
  sequelize.sync = async (opciones = {}) => {
    if (!opciones.force || !creadas) {
      const r = await syncOriginal(opciones);
      creadas = true;
      return r;
    }
    const tablas = [...new Set(Object.values(sequelize.models).map((m) => m.getTableName()))]
      .map((t) => `"${typeof t === 'string' ? t : t.tableName}"`);
    await sequelize.query(`TRUNCATE ${tablas.join(', ')} RESTART IDENTITY CASCADE`);
    return sequelize;
  };
}
