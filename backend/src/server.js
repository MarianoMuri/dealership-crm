const config = require('./config');
const { crearApp } = require('./app');
const { iniciarProcesador } = require('./whatsapp/servicio');
const { prepararBase } = require('./migraciones');
const { iniciarSeguimientos } = require('./asistente/seguimiento');
const { responderPendientes } = require('./asistente/agente');
const { iniciarResumenDiario } = require('./ia/antifraude');

if (!config.auth.jwtSecret || config.auth.jwtSecret.length < 32) {
  console.error('Falta JWT_SECRET (mínimo 32 caracteres). Generalo con: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
  process.exit(1);
}

(async () => {
  // PostgreSQL: aplica las migraciones pendientes. SQLite (desarrollo rápido): sync.
  await prepararBase();
  await require('./empresa').refrescar(); // nombre de la pantalla Concesionaria para los mensajes
  iniciarProcesador(); // cada minuto reintenta los WhatsApp pendientes
  iniciarResumenDiario(); // a partir de las 8: resumen de ayer por mail al Dueño y Gerencia
  iniciarSeguimientos(); // cada 15 minutos: seguimientos del asistente y pase a "Dormido"
  setInterval(() => responderPendientes().catch((e) => console.error('[asistente]', e)), 5 * 60 * 1000).unref();
  crearApp().listen(config.port, () => {
    console.log(`CRM escuchando en http://localhost:${config.port}`);
    if (!config.mail.proveedor) console.log('Mail en modo CONSOLA: las invitaciones se muestran acá (MAIL_PROVEEDOR=resend para enviarlas).');
    if (config.whatsapp.simular) console.log('WhatsApp en modo SIMULADO: no se envía nada a Meta.');
  });
})();
