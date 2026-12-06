const fs = require('fs');
const path = require('path');
const { Umzug, SequelizeStorage } = require('umzug');
const { sequelize } = require('./db');

const CARPETA = path.join(__dirname, '..', 'migraciones');

/**
 * Migraciones de PostgreSQL con Umzug. Quedan registradas en la tabla "SequelizeMeta".
 * - 0001 es la línea base (SQL del esquema al cierre del Sprint 6). No se edita.
 * - Las siguientes son .js con up({ context: queryInterface, sequelize }) y deben ser idempotentes:
 *   una base creada con sync() ya puede tener la columna que la migración agrega.
 */
function crearMigrador(db = sequelize) {
  return new Umzug({
    migrations: {
      glob: ['*.{sql,js}', { cwd: CARPETA }],
      resolve: ({ name, path: archivo, context }) => {
        if (archivo.endsWith('.sql')) {
          return { name, up: () => db.query(fs.readFileSync(archivo, 'utf8')) };
        }
        // eslint-disable-next-line global-require, import/no-dynamic-require
        const m = require(archivo);
        return { name, up: () => m.up({ context, sequelize: db }) };
      },
    },
    context: db.getQueryInterface(),
    storage: new SequelizeStorage({ sequelize: db }),
    logger: process.env.NODE_ENV === 'test' ? undefined : console,
  });
}

/**
 * Aplica las migraciones pendientes. Si la base se creó antes con sync() (sin registro de migraciones),
 * se toma la línea base como ya aplicada y se corren solo las posteriores.
 */
async function migrar(db = sequelize) {
  const migrador = crearMigrador(db);
  const ejecutadas = await migrador.executed();
  if (!ejecutadas.length) {
    const tablas = await db.getQueryInterface().showAllTables();
    if (tablas.includes('usuarios')) {
      const base = (await migrador.pending()).find((m) => m.name.startsWith('0001'));
      await new SequelizeStorage({ sequelize: db }).logMigration({ name: base.name });
    }
  }
  return migrador.up();
}

/** PostgreSQL usa migraciones; SQLite (desarrollo rápido y tests) se arma con sync(). */
async function prepararBase(db = sequelize) {
  if (db.getDialect() === 'postgres') return migrar(db);
  return db.sync();
}

/** Agrega una columna solo si no existe (para migraciones idempotentes). */
async function agregarColumna(queryInterface, tabla, columna, definicion) {
  const actual = await queryInterface.describeTable(tabla);
  if (!actual[columna]) await queryInterface.addColumn(tabla, columna, definicion);
}

module.exports = { crearMigrador, migrar, prepararBase, agregarColumna, CARPETA };
