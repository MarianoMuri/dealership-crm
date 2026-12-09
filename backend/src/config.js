require('dotenv').config();

const config = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || '', // vacío = SQLite en memoria (solo desarrollo y tests)
  produccion: process.env.NODE_ENV === 'production',
  // Administradores del sistema (mails separados por coma): son los únicos que crean, cambian o desactivan usuarios Dueño.
  administradores: String(process.env.ADMINISTRADORES || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
  // URL del frontend: se usa para armar los links de invitación y para CORS
  appUrl: process.env.APP_URL || 'http://localhost:5173',
  corsOrigins: (process.env.CORS_ORIGINS || process.env.APP_URL || 'http://localhost:5173')
    .split(',').map((s) => s.trim()).filter(Boolean),

  // Build del frontend (frontend/dist). Si existe, la API lo sirve: un solo servicio, mismo dominio.
  webDir: process.env.WEB_DIR || require('path').join(__dirname, '..', '..', 'frontend', 'dist'),

  // Fotos: carpeta local (en producción, un volumen persistente del hosting o un bucket compatible con S3).
  uploadsDir: process.env.UPLOADS_DIR || require('path').join(__dirname, '..', 'uploads'),
  fotosMaxMb: Number(process.env.FOTOS_MAX_MB || 8),
  fotosLinkMinutos: Number(process.env.FOTOS_LINK_MINUTOS || 60),

  facturacion: {
    proveedor: process.env.FACTURADOR || 'simulado', // 'simulado' hasta tener certificado de ARCA
    puntoVenta: Number(process.env.PUNTO_VENTA || 3),
    ivaAutos: Number(process.env.IVA_AUTOS || 21),
    ivaUtilitarios: Number(process.env.IVA_UTILITARIOS || 10.5),
    cuitEmisor: process.env.CUIT_EMISOR || '',
  },

  auth: {
    jwtSecret: process.env.JWT_SECRET || '',
    accessTtl: process.env.JWT_ACCESS_TTL || '15m',
    refreshDias: Number(process.env.REFRESH_DIAS || 30),
    invitacionHoras: Number(process.env.INVITACION_HORAS || 72),
    maxIntentos: Number(process.env.LOGIN_MAX_INTENTOS || 5),
    bloqueoMinutos: Number(process.env.LOGIN_BLOQUEO_MINUTOS || 15),
  },

  // Asistente de ventas por WhatsApp (IA). Sin ANTHROPIC_API_KEY queda apagado.
  ia: {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    modelo: process.env.IA_MODELO || 'claude-sonnet-5-5', // Gerencia lo puede cambiar desde el sistema
    // Días desde el último mensaje del cliente en que sale cada seguimiento, y a los cuántos pasa a "Dormido"
    seguimientos: (process.env.IA_SEGUIMIENTOS || '2,5,10,17,25').split(',').map(Number).filter((n) => n > 0),
    dormidoDias: Number(process.env.IA_DORMIDO_DIAS || 30),
    maxRespuestasHora: Number(process.env.IA_MAX_RESPUESTAS_HORA || 20), // por cliente: corta abusos y costos
    esperaMs: Number(process.env.IA_ESPERA_MS ?? 4000), // junta mensajes seguidos del cliente en una sola respuesta
  },

  mail: {
    proveedor: process.env.MAIL_PROVEEDOR || '', // 'resend' o vacío (consola)
    resendApiKey: process.env.RESEND_API_KEY || '',
    remitente: process.env.MAIL_REMITENTE || 'CRM <no-reply@example.com>', // dominio verificado en Resend
    responderA: process.env.MAIL_RESPONDER_A || '', // casilla real para respuestas
  },

  // Leads que llegan solos: formulario de la web y formularios de Instagram/Facebook (Meta Lead Ads).
  leads: {
    webToken: process.env.LEADS_WEB_TOKEN || '', // la web la manda en el encabezado X-Leads-Token
    meta: {
      verifyToken: process.env.META_LEADS_VERIFY_TOKEN || '', // lo elegimos nosotros y se carga igual en Meta
      appSecret: process.env.META_APP_SECRET || process.env.WA_APP_SECRET || '', // valida la firma de los avisos
      pageToken: process.env.META_PAGE_TOKEN || '', // token de la página con permiso leads_retrieval
      apiVersion: process.env.META_API_VERSION || process.env.WA_API_VERSION || 'v21.0',
    },
  },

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
    // Días después de la entrega en que sale la encuesta postventa (0 = no se manda)
    encuestaDias: Number(process.env.WA_ENCUESTA_DIAS ?? 3),
  },
};

module.exports = config;
