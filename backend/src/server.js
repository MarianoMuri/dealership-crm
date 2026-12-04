const config = require('./config');
const { sequelize } = require('./db');
const { crearApp } = require('./app');
const { iniciarProcesador } = require('./whatsapp/servicio');

if (!config.auth.jwtSecret || config.auth.jwtSecret.length < 32) {
  console.error('Falta JWT_SECRET (mínimo 32 caracteres). Generalo con: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
  process.exit(1);
}

(async () => {
  // En producción usar migraciones; sync solo para desarrollo.
  await sequelize.sync();
  iniciarProcesador(); // cada minuto reintenta los WhatsApp pendientes
  crearApp().listen(config.port, () => {
    console.log(`CRM escuchando en http://localhost:${config.port}`);
    if (config.whatsapp.simular) console.log('WhatsApp en modo SIMULADO: no se envía nada a Meta.');
  });
})();
