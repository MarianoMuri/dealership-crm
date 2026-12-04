require('dotenv').config();

const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || '', // vacío = SQLite en memoria (solo desarrollo y tests)

  whatsapp: {
    // Datos que da Meta al conectar el número (Meta Business > WhatsApp Manager > API)
    phoneNumberId: process.env.WA_PHONE_NUMBER_ID || '',
    token: process.env.WA_TOKEN || '',
    appSecret: process.env.WA_APP_SECRET || '', // para validar la firma de los webhooks
    verifyToken: process.env.WA_VERIFY_TOKEN || '', // lo elegimos nosotros y se carga igual en Meta
    apiVersion: process.env.WA_API_VERSION || 'v21.0', // confirmar la versión vigente en la doc de Meta
    templateLang: process.env.WA_TEMPLATE_LANG || 'es_AR',
    // Teléfono de Administración que figura en el mensaje al cliente
    telefonoAdministracion: process.env.TEL_ADMINISTRACION || '',
    empresa: process.env.EMPRESA_NOMBRE || 'Concesionaria Demo',
    // Si está en true no llama a Meta: registra el mensaje como enviado (para probar sin número)
    simular: process.env.WA_SIMULAR === 'true',
    maxIntentos: Number(process.env.WA_MAX_INTENTOS || 5),
  },
};

module.exports = config;
