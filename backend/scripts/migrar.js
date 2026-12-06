/** Aplica las migraciones pendientes (el servidor también lo hace al arrancar). Uso: npm run migrar */
const { sequelize } = require('../src/db');
const { migrar } = require('../src/migraciones');

migrar()
  .then((aplicadas) => {
    console.log(aplicadas.length ? `Migraciones aplicadas: ${aplicadas.map((m) => m.name).join(', ')}` : 'La base ya estaba al día.');
    return sequelize.close();
  })
  .catch((e) => { console.error(e); process.exit(1); });
