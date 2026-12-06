const { Sequelize } = require('sequelize');
const { sequelize } = require('../src/db');
const { migrar } = require('../src/migraciones');

/**
 * Las migraciones tienen que dejar la base igual que los modelos. Si alguien cambia un modelo
 * y se olvida la migración, este test falla. Corre solo con PostgreSQL (las migraciones son de producción).
 */
const pg = process.env.DATABASE_URL ? describe : describe.skip;

const columnas = async (db) => {
  const [filas] = await db.query(`
    SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> 'SequelizeMeta'
    ORDER BY table_name, column_name`);
  // Los defaults de secuencias dependen del nombre de la secuencia, igual en las dos; se comparan tal cual.
  return filas.map((f) => `${f.table_name}.${f.column_name}:${f.udt_name}:${f.is_nullable}:${f.column_default ?? ''}`);
};
const indices = async (db) => {
  const [filas] = await db.query("SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename <> 'SequelizeMeta' ORDER BY 1, 2");
  return filas.map((f) => f.indexdef);
};
const triggers = async (db) => {
  const [filas] = await db.query("SELECT event_object_table, trigger_name, event_manipulation FROM information_schema.triggers ORDER BY 1, 2, 3");
  return filas.map((f) => `${f.event_object_table}.${f.trigger_name}.${f.event_manipulation}`);
};

pg('Migraciones (PostgreSQL)', () => {
  let nombre;
  let admin;
  let nueva;

  beforeAll(async () => {
    nombre = `${new URL(process.env.DATABASE_URL).pathname.slice(1)}_migr_${process.pid}`;
    admin = new Sequelize(process.env.DATABASE_URL, { logging: false });
    await admin.query(`DROP DATABASE IF EXISTS "${nombre}"`);
    await admin.query(`CREATE DATABASE "${nombre}"`);
    const url = new URL(process.env.DATABASE_URL);
    url.pathname = `/${nombre}`;
    nueva = new Sequelize(url.toString(), { logging: false });
    await sequelize.sync({ force: true });
  });

  afterAll(async () => {
    await nueva.close();
    await admin.query(`DROP DATABASE IF EXISTS "${nombre}"`);
    await admin.close();
    await sequelize.close();
  });

  test('una base vacía migrada queda idéntica a la que arman los modelos', async () => {
    const aplicadas = await migrar(nueva);
    expect(aplicadas.map((m) => m.name)[0]).toMatch(/^0001-/);
    expect(await columnas(nueva)).toEqual(await columnas(sequelize));
    expect(await indices(nueva)).toEqual(await indices(sequelize));
    expect(await triggers(nueva)).toEqual(await triggers(sequelize));
    // correrlas de nuevo no hace nada
    expect(await migrar(nueva)).toEqual([]);
  });

  test('el historial sigue inalterable en una base migrada', async () => {
    await nueva.query("INSERT INTO auditoria (usuario, area, accion, \"createdAt\") VALUES ('x', 'y', 'z', now())");
    await expect(nueva.query('DELETE FROM auditoria')).rejects.toThrow(/no se puede modificar/);
  });

  test('una base creada antes con sync toma la línea base como aplicada y corre solo lo nuevo', async () => {
    await sequelize.getQueryInterface().dropTable('SequelizeMeta').catch(() => {});
    const aplicadas = (await migrar(sequelize)).map((m) => m.name);
    expect(aplicadas.some((n) => n.startsWith('0001-'))).toBe(false);
    expect(aplicadas.length).toBeGreaterThan(0);
    const [meta] = await sequelize.query('SELECT name FROM "SequelizeMeta" ORDER BY name');
    expect(meta[0].name).toMatch(/^0001-/);
  });
});
