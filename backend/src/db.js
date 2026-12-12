const { Sequelize, DataTypes } = require('sequelize');
const config = require('./config');

const sequelize = config.databaseUrl
  ? new Sequelize(config.databaseUrl, { dialect: 'postgres', logging: false })
  : new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });

const ORIGENES = ['Salón', 'WhatsApp', 'Web', 'Teléfono', 'Referido', 'Instagram', 'Facebook'];
// 'Dormido': el asistente lo trabajó y dejó de responder. No se borra: se reactiva si vuelve a escribir.
const ESTADOS_CLIENTE = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada', 'Reservado', 'Vendido', 'Entregado', 'No compró', 'Dormido'];
const MOTIVOS_NO_COMPRA = ['Precio', 'Compró en otra agencia', 'No le aprobaron la financiación', 'Vendió su usado por su cuenta', 'Ya no responde', 'Postergó la compra', 'Otro'];

const Cliente = sequelize.define('Cliente', {
  nombre: { type: DataTypes.STRING, allowNull: false },
  // Lo carga Recepción. El vendedor no lo puede editar: si pudiera, pondría su propio número.
  telefono: { type: DataTypes.STRING, allowNull: false },
  telefonoNormalizado: { type: DataTypes.STRING(20) }, // 549..., para detectar clientes repetidos
  email: { type: DataTypes.STRING },
  origen: { type: DataTypes.ENUM(...ORIGENES), allowNull: false, defaultValue: 'Salón' },
  interes: { type: DataTypes.STRING }, // modelo que busca (una unidad del stock o lo que escriba el vendedor)
  interesTipo: { type: DataTypes.ENUM('0km', 'Usado', 'Sin definir') },
  necesidades: { type: DataTypes.TEXT }, // lo que busca el cliente, en texto libre (como en Tecnom)
  // La pregunta del usado es obligatoria al cargar el cliente. Una vez declarado, el vendedor no lo puede quitar.
  tieneUsado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  usadoPatente: { type: DataTypes.STRING(12) },
  usadoModelo: { type: DataTypes.STRING },
  estado: { type: DataTypes.ENUM(...ESTADOS_CLIENTE), allowNull: false, defaultValue: 'Lead nuevo' },
  motivoNoCompra: { type: DataTypes.STRING },
  encuestaRespuesta: { type: DataTypes.TEXT }, // primera respuesta a la encuesta postventa
  encuestaRespondidaEn: { type: DataTypes.DATE },
  // Asistente de ventas por WhatsApp. null = el cliente lo cargó Recepción (el asistente no interviene).
  asistente: { type: DataTypes.ENUM('ia', 'vendedor', 'apagado') },
  puntaje: { type: DataTypes.INTEGER }, // 0 a 100: qué tan listo está para comprar
  puntajeMotivo: { type: DataTypes.TEXT },
  calificacion: { type: DataTypes.JSON }, // { busca, formaPago, usado: { modelo, anio, km }, plazo, notas }
  resumenIA: { type: DataTypes.TEXT }, // lo que recibe el vendedor al derivarlo
  ultimoMensajeEn: { type: DataTypes.DATE }, // último mensaje del cliente: abre la ventana de 24 h de WhatsApp
  seguimientosIA: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  proximoSeguimientoIA: { type: DataTypes.DATE },
  derivadoEn: { type: DataTypes.DATE },
  noContactar: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // pidió que no le escriban más
  asignadoEn: { type: DataTypes.DATE },
  primerContactoEn: { type: DataTypes.DATE },
  reconsultaEn: { type: DataTypes.DATE },
  cerradoEn: { type: DataTypes.DATE }, // cuándo se cerró como "No compró"
  vendidoEn: { type: DataTypes.DATE }, // cuándo se facturó (pasó a Vendido) // volvió a consultar: vuelve a "Leads nuevos" de su vendedor hasta que lo atienda
  proximoContacto: { type: DataTypes.DATE },
  proximaAccion: { type: DataTypes.STRING },
  cargadoPor: { type: DataTypes.STRING },
  // Datos de la consulta que llegó por un formulario (web, Instagram o Facebook): campaña, anuncio, producto, mensaje…
  consulta: { type: DataTypes.JSON },
}, { tableName: 'clientes', indexes: [{ fields: ['telefonoNormalizado'] }, { fields: ['vendedorId', 'estado'] }] });

// Cada contacto del vendedor con el cliente y cada cambio de estado. No se edita ni se borra.
const Evento = sequelize.define('Evento', {
  tipo: { type: DataTypes.ENUM('LLAMADO', 'WHATSAPP', 'MAIL', 'VISITA', 'GENERAL', 'SISTEMA'), allowNull: false },
  detalle: { type: DataTypes.TEXT, allowNull: false },
  autor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'eventos', updatedAt: false });

const Pago = sequelize.define('Pago', {
  recibo: { type: DataTypes.STRING, allowNull: false, unique: true },
  concepto: { type: DataTypes.ENUM('Seña', 'Saldo', 'Liquidación de crédito'), allowNull: false },
  monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  medio: { type: DataTypes.STRING, allowNull: false },
  unidad: { type: DataTypes.STRING, allowNull: false }, // descripción, ej: "Strada Volcano Negro"
  unidadTipo: { type: DataTypes.ENUM('0km', 'usado') },
  unidadId: { type: DataTypes.INTEGER },
  pagador: { type: DataTypes.STRING },
  pagaTercero: { type: DataTypes.BOOLEAN, defaultValue: false },
  registradoPor: { type: DataTypes.STRING, allowNull: false },
  observaciones: { type: DataTypes.TEXT },
}, { tableName: 'pagos' });

// Cada WhatsApp que sale o entra. Funciona como cola: se crea "pendiente" en la misma
// transacción que el pago, así nunca hay un pago sin su aviso al cliente.
const MensajeWA = sequelize.define('MensajeWA', {
  direccion: { type: DataTypes.ENUM('saliente', 'entrante'), allowNull: false, defaultValue: 'saliente' },
  plantilla: { type: DataTypes.STRING },
  telefono: { type: DataTypes.STRING, allowNull: false },
  parametros: { type: DataTypes.JSON },
  texto: { type: DataTypes.TEXT },
  estado: {
    type: DataTypes.ENUM('pendiente', 'enviando', 'enviado', 'entregado', 'leido', 'fallido', 'recibido'),
    allowNull: false, defaultValue: 'pendiente',
  },
  waId: { type: DataTypes.STRING, unique: true }, // id que devuelve Meta (wamid...)
  intentos: { type: DataTypes.INTEGER, defaultValue: 0 },
  proximoIntento: { type: DataTypes.DATE },
  error: { type: DataTypes.TEXT },
  autor: { type: DataTypes.STRING }, // 'Asistente' o el nombre de quien escribió (mensajes libres)
  mediaId: { type: DataTypes.STRING }, // imagen que mandó el cliente
  enviadoEn: { type: DataTypes.DATE },
  entregadoEn: { type: DataTypes.DATE },
  leidoEn: { type: DataTypes.DATE },
}, {
  tableName: 'mensajes_wa',
  indexes: [{ unique: true, fields: ['pagoId', 'plantilla'] }], // un aviso por pago, nunca dos
});

const Alerta = sequelize.define('Alerta', {
  tipo: { type: DataTypes.STRING, allowNull: false },
  detalle: { type: DataTypes.TEXT },
  resuelta: { type: DataTypes.BOOLEAN, defaultValue: false },
  resueltaPor: { type: DataTypes.STRING },
  resolucion: { type: DataTypes.TEXT }, // qué se verificó o qué se hizo
  resueltaEn: { type: DataTypes.DATE },
}, { tableName: 'alertas' });

// Historial inalterable: solo se inserta. Ver el trigger sugerido en el README.
const Auditoria = sequelize.define('Auditoria', {
  usuario: { type: DataTypes.STRING, allowNull: false },
  area: { type: DataTypes.STRING, allowNull: false },
  accion: { type: DataTypes.STRING, allowNull: false },
  detalle: { type: DataTypes.TEXT },
}, { tableName: 'auditoria', updatedAt: false });

const ROLES = ['duenio', 'gerente', 'admin', 'recepcion', 'vendedor', 'caja', 'usados'];

// Los usuarios no se borran: se desactivan, así su historial queda.
const Usuario = sequelize.define('Usuario', {
  nombre: { type: DataTypes.STRING, allowNull: false },
  email: { type: DataTypes.STRING, allowNull: false, unique: true, set(v) { this.setDataValue('email', String(v).trim().toLowerCase()); } },
  rol: { type: DataTypes.ENUM(...ROLES), allowNull: false },
  activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  claveHash: { type: DataTypes.STRING }, // null hasta que el usuario elige su contraseña con la invitación
  intentosFallidos: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  bloqueadoHasta: { type: DataTypes.DATE },
  ultimoIngreso: { type: DataTypes.DATE },
  telefono: { type: DataTypes.STRING(30) }, // celular del vendedor: el cliente le escribe desde el presupuesto
}, {
  tableName: 'usuarios',
  defaultScope: { attributes: { exclude: ['claveHash'] } },
  scopes: { conClave: {} },
});

// Refresh tokens. Se guarda solo el hash. "familia" agrupa las rotaciones de un mismo login:
// si alguien reusa un token ya rotado (robado), se revoca toda la familia.
const Sesion = sequelize.define('Sesion', {
  tokenHash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  familia: { type: DataTypes.STRING(36), allowNull: false },
  expira: { type: DataTypes.DATE, allowNull: false },
  revocada: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  ip: { type: DataTypes.STRING },
  userAgent: { type: DataTypes.STRING(300) },
}, { tableName: 'sesiones', indexes: [{ fields: ['familia'] }] });

// Link de un solo uso para elegir la contraseña (alta de usuario o "olvidé mi contraseña").
const Invitacion = sequelize.define('Invitacion', {
  tokenHash: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  expira: { type: DataTypes.DATE, allowNull: false },
  usada: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, { tableName: 'invitaciones' });

Usuario.hasMany(Sesion, { foreignKey: { name: 'usuarioId', allowNull: false } });
Sesion.belongsTo(Usuario, { foreignKey: 'usuarioId' });
Usuario.hasMany(Invitacion, { foreignKey: { name: 'usuarioId', allowNull: false } });
Invitacion.belongsTo(Usuario, { foreignKey: 'usuarioId' });

Usuario.hasMany(Cliente, { foreignKey: 'vendedorId', as: 'clientes' });
Cliente.belongsTo(Usuario, { foreignKey: 'vendedorId', as: 'vendedor' });
Cliente.hasMany(Evento, { foreignKey: { name: 'clienteId', allowNull: false } });
Evento.belongsTo(Cliente, { foreignKey: 'clienteId' });

// Documentación de cada venta (checklist). Cada ítem guarda quién lo marcó.
const Documento = sequelize.define('Documento', {
  clave: { type: DataTypes.STRING(30), allowNull: false },
  completo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  valor: { type: DataTypes.STRING }, // por ejemplo, la patente asignada
  actualizadoPor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'documentos', indexes: [{ unique: true, fields: ['clienteId', 'clave'] }] });

// Parámetros que define el Dueño (por ahora, el % de comisión). Cada cambio queda en la auditoría.
const Configuracion = sequelize.define('Configuracion', {
  clave: { type: DataTypes.STRING(40), primaryKey: true },
  valor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'configuracion' });

// ---------- Caja ----------
const ETAPAS_FINANCIACION = ['Carpeta en armado', 'Enviada a la entidad', 'Aprobada', 'Prenda firmada', 'Liquidada'];
const TIPOS_FINANCIACION = ['Crédito prendario', 'Crédito personal', 'Plan de ahorro', 'Leasing'];
// Entidades para elegir al pedir una financiación (más las de las líneas cargadas en el asistente). "Otro" pide detalle.
const ENTIDADES_FINANCIACION = ['Banco Nación', 'Banco Provincia', 'Banco Galicia', 'Banco Santander', 'Banco Macro', 'BBVA', 'Financiera de la marca', 'Plan de ahorro de la marca'];

// Líneas de financiación que ofrece la concesionaria. Las carga y actualiza Gerencia (las tasas cambian seguido).
// El asistente simula cuotas con estas líneas, siempre "sujeto a aprobación".
const LineaFinanciacion = sequelize.define('LineaFinanciacion', {
  nombre: { type: DataTypes.STRING, allowNull: false }, // ej. "Prendario Banco X 24 meses"
  tipo: { type: DataTypes.ENUM(...TIPOS_FINANCIACION), allowNull: false },
  entidad: { type: DataTypes.STRING, allowNull: false },
  tna: { type: DataTypes.DECIMAL(6, 2), allowNull: false }, // tasa nominal anual en %
  cuotasMax: { type: DataTypes.INTEGER, allowNull: false },
  porcentajeMax: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 70 }, // % máximo del valor que financia
  aplicaA: { type: DataTypes.ENUM('0km', 'usado', 'ambos'), allowNull: false, defaultValue: 'ambos' },
  activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  notas: { type: DataTypes.STRING },
  actualizadaPor: { type: DataTypes.STRING },
}, { tableName: 'lineas_financiacion' });

// Resumen diario para el Dueño (con o sin IA). Uno por día; se manda por mail a la mañana.
const ResumenDiario = sequelize.define('ResumenDiario', {
  fecha: { type: DataTypes.DATEONLY, primaryKey: true },
  texto: { type: DataTypes.TEXT, allowNull: false },
  datos: { type: DataTypes.JSON },
  conIA: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  enviado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  generadoPor: { type: DataTypes.STRING },
}, { tableName: 'resumenes_diarios' });

// El vendedor pide; Gerencia o el Dueño aprueban. Solo los aprobados se descuentan del precio.
const Descuento = sequelize.define('Descuento', {
  monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  motivo: { type: DataTypes.STRING, allowNull: false },
  estado: { type: DataTypes.ENUM('pendiente', 'aprobado', 'rechazado'), allowNull: false, defaultValue: 'pendiente' },
  pedidoPor: { type: DataTypes.STRING, allowNull: false },
  resueltoPor: { type: DataTypes.STRING },
}, { tableName: 'descuentos' });

const Factura = sequelize.define('Factura', {
  tipo: { type: DataTypes.ENUM('A', 'B'), allowNull: false },
  puntoVenta: { type: DataTypes.INTEGER, allowNull: false },
  numero: { type: DataTypes.INTEGER, allowNull: false },
  condicionIva: { type: DataTypes.STRING, allowNull: false },
  docTipo: { type: DataTypes.ENUM('CUIT', 'DNI'), allowNull: false },
  docNro: { type: DataTypes.STRING(11), allowNull: false },
  unidadTipo: { type: DataTypes.ENUM('0km', 'usado'), allowNull: false },
  unidadId: { type: DataTypes.INTEGER, allowNull: false },
  detalle: { type: DataTypes.STRING, allowNull: false },
  neto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  alicuota: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
  iva: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  total: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  cae: { type: DataTypes.STRING(14), allowNull: false },
  caeVencimiento: { type: DataTypes.DATEONLY, allowNull: false },
  proveedor: { type: DataTypes.STRING(20), allowNull: false }, // 'simulado' o 'arca'
  vendedorId: { type: DataTypes.INTEGER }, // queda fijo al facturar: la comisión no cambia si después se reasigna el cliente
  comisionPct: { type: DataTypes.DECIMAL(5, 2) }, // % vigente al facturar: un cambio posterior no altera lo ya facturado
  emitidaPor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'facturas', updatedAt: false, indexes: [{ unique: true, fields: ['tipo', 'puntoVenta', 'numero'] }, { unique: true, fields: ['unidadTipo', 'unidadId'] }] });

const Financiacion = sequelize.define('Financiacion', {
  tipo: { type: DataTypes.ENUM(...TIPOS_FINANCIACION), allowNull: false },
  entidad: { type: DataTypes.STRING, allowNull: false },
  monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  cuotas: { type: DataTypes.INTEGER, allowNull: false },
  gastos: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 }, // gastos del crédito
  observaciones: { type: DataTypes.TEXT }, // detalle (obligatorio si la entidad es "Otro")
  estado: { type: DataTypes.ENUM(...ETAPAS_FINANCIACION, 'Rechazada'), allowNull: false, defaultValue: 'Carpeta en armado' },
  pedidoPor: { type: DataTypes.STRING, allowNull: false },
  pagoId: { type: DataTypes.INTEGER }, // pago generado al liquidarse
}, { tableName: 'financiaciones' });

// Encuesta de venta: le llega al cliente a los días de la entrega (WhatsApp y mail) con un link propio.
const EncuestaVenta = sequelize.define('EncuestaVenta', {
  token: { type: DataTypes.STRING(64), allowNull: false, unique: true },
  unidad: { type: DataTypes.STRING },
  vendedor: { type: DataTypes.STRING },
  enviarDesde: { type: DataTypes.DATE, allowNull: false },
  venceEn: { type: DataTypes.DATE, allowNull: false },
  mailEnviadoEn: { type: DataTypes.DATE },
  respondidaEn: { type: DataTypes.DATE },
  experiencia: { type: DataTypes.INTEGER }, // 0 a 10
  atencion: { type: DataTypes.INTEGER }, // 1 a 5
  entregaOk: { type: DataTypes.BOOLEAN },
  pagosOk: { type: DataTypes.BOOLEAN },
  comentario: { type: DataTypes.TEXT },
  ip: { type: DataTypes.STRING(64) },
  dispositivo: { type: DataTypes.STRING(300) },
}, { tableName: 'encuestas_venta' });
Cliente.hasOne(EncuestaVenta, { foreignKey: { name: 'clienteId', allowNull: false, unique: true } });
EncuestaVenta.belongsTo(Cliente, { foreignKey: { name: 'clienteId', allowNull: false } });

// ---------- Stock ----------
const ESTADOS_0KM = ['Pendiente de recepción', 'Disponible', 'Bloqueada', 'Reservada', 'Vendida', 'Entregada'];
const ESTADOS_USADO = ['Pendiente de ingreso', 'En stock', 'Bloqueado', 'Reservado', 'Vendido'];
const TITULAR_08 = ['Concesionaria', 'Otro (tercero)', 'Sin 08 todavía'];
const ORIGEN_USADO = ['Compra directa', 'Parte de pago', 'Consignación'];

// Las unidades no se borran: solo cambian de estado.
const Unidad = sequelize.define('Unidad', {
  vin: { type: DataTypes.STRING(17), allowNull: false, unique: true },
  motor: { type: DataTypes.STRING, allowNull: false },
  modelo: { type: DataTypes.STRING, allowNull: false },
  version: { type: DataTypes.STRING },
  categoria: { type: DataTypes.ENUM('Auto', 'Utilitario'), allowNull: false, defaultValue: 'Auto' },
  color: { type: DataTypes.STRING, allowNull: false },
  anio: { type: DataTypes.INTEGER },
  costo: { type: DataTypes.DECIMAL(15, 2) },
  precio: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  estado: { type: DataTypes.ENUM(...ESTADOS_0KM), allowNull: false, defaultValue: 'Pendiente de recepción' },
  estadoPrevio: { type: DataTypes.STRING },
  motivoBloqueo: { type: DataTypes.STRING },
  recibidaEn: { type: DataTypes.DATE },
  recepcion: { type: DataTypes.JSON }, // km, llaves, kit, daños al llegar a playa
  reservadaEn: { type: DataTypes.DATE },
  cargadaPor: { type: DataTypes.STRING },
}, { tableName: 'unidades' });

const Usado = sequelize.define('Usado', {
  patente: { type: DataTypes.STRING(12), allowNull: false },
  modelo: { type: DataTypes.STRING, allowNull: false },
  anio: { type: DataTypes.INTEGER, allowNull: false },
  km: { type: DataTypes.INTEGER },
  color: { type: DataTypes.STRING },
  costo: { type: DataTypes.DECIMAL(15, 2), allowNull: false }, // valor de toma
  mercado: { type: DataTypes.DECIMAL(15, 2), allowNull: false }, // referencia (InfoAuto, publicaciones)
  precio: { type: DataTypes.DECIMAL(15, 2) }, // precio publicado
  titular08: { type: DataTypes.ENUM(...TITULAR_08), allowNull: false, defaultValue: 'Sin 08 todavía' },
  // A nombre de quién está el auto (titular del título / 08). Obligatorio si no es de la concesionaria.
  titularNombre: { type: DataTypes.STRING },
  origen: { type: DataTypes.ENUM(...ORIGEN_USADO), allowNull: false, defaultValue: 'Compra directa' },
  fotos: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  estado: { type: DataTypes.ENUM(...ESTADOS_USADO), allowNull: false, defaultValue: 'Pendiente de ingreso' },
  estadoPrevio: { type: DataTypes.STRING },
  motivoBloqueo: { type: DataTypes.STRING },
  ingresoEn: { type: DataTypes.DATE },
  comprador: { type: DataTypes.STRING }, // venta a un comerciante desde Usados
  reservadoEn: { type: DataTypes.DATE },
  precioVenta: { type: DataTypes.DECIMAL(15, 2) },
  vendidoEn: { type: DataTypes.DATE },
  cargadoPor: { type: DataTypes.STRING },
}, { tableName: 'usados', indexes: [{ fields: ['patente'] }] });

// Historial de precios: ninguno se pisa. Las bajas de un usado pedidas por Usados quedan "pendiente" hasta que Gerencia decide.
const CambioPrecio = sequelize.define('CambioPrecio', {
  tipo: { type: DataTypes.ENUM('0km', 'usado'), allowNull: false },
  unidadId: { type: DataTypes.INTEGER, allowNull: false },
  de: { type: DataTypes.DECIMAL(15, 2) },
  a: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  motivo: { type: DataTypes.STRING, allowNull: false },
  estado: { type: DataTypes.ENUM('aplicado', 'pendiente', 'rechazado'), allowNull: false },
  pedidoPor: { type: DataTypes.STRING, allowNull: false },
  resueltoPor: { type: DataTypes.STRING },
}, { tableName: 'cambios_precio', indexes: [{ fields: ['tipo', 'unidadId'] }] });

const Gasto = sequelize.define('Gasto', {
  concepto: { type: DataTypes.STRING, allowNull: false },
  monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  proveedor: { type: DataTypes.STRING, allowNull: false },
  cargadoPor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'gastos', updatedAt: false });

// Fotos de los usados: el archivo va al almacenamiento; en la base, la referencia. No se borran.
// Peritaje de un usado: lo hace el perito (sector Usados) y no lleva precios.
// La toma la cotiza Gerencia con el valor de la guía (ACARA) menos el % que define; el vendedor ve solo la toma final.
const ESTADOS_PERITAJE = ['Pendiente de cotización', 'Cotizado', 'Tomado', 'No tomado'];
const VTV = ['Vigente', 'Vencida', 'No tiene'];
const CUBIERTAS = ['Buenas', 'Regulares', 'Para cambiar'];
const Peritaje = sequelize.define('Peritaje', {
  patente: { type: DataTypes.STRING(12), allowNull: false },
  modelo: { type: DataTypes.STRING, allowNull: false },
  version: { type: DataTypes.STRING },
  anio: { type: DataTypes.INTEGER, allowNull: false },
  km: { type: DataTypes.INTEGER, allowNull: false },
  color: { type: DataTypes.STRING },
  vtv: { type: DataTypes.ENUM(...VTV), allowNull: false },
  vtvVence: { type: DataTypes.DATEONLY },
  grabadoAutopartes: { type: DataTypes.BOOLEAN, allowNull: false },
  cubiertas: { type: DataTypes.ENUM(...CUBIERTAS), allowNull: false },
  llaves: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  serviceAlDia: { type: DataTypes.BOOLEAN },
  arreglos: { type: DataTypes.JSON, allowNull: false, defaultValue: [] }, // [{ detalle, costo }]
  observaciones: { type: DataTypes.TEXT },
  fotos: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  estado: { type: DataTypes.ENUM(...ESTADOS_PERITAJE), allowNull: false, defaultValue: 'Pendiente de cotización' },
  peritadoPor: { type: DataTypes.STRING, allowNull: false },
  valorGuia: { type: DataTypes.DECIMAL(15, 2) }, // valor de la guía (ACARA u otra) que carga Gerencia
  fuenteGuia: { type: DataTypes.STRING(40) },
  descuentoPct: { type: DataTypes.DECIMAL(5, 2) }, // % vigente al cotizar
  tomaSugerida: { type: DataTypes.DECIMAL(15, 2) },
  toma: { type: DataTypes.DECIMAL(15, 2) }, // la que define Gerencia
  cotizadoPor: { type: DataTypes.STRING },
  cotizadoEn: { type: DataTypes.DATE },
  motivoNoTomado: { type: DataTypes.STRING },
}, { tableName: 'peritajes', indexes: [{ fields: ['patente'] }] });

// Fotos de usados en stock y de peritajes (una de las dos referencias).
const Foto = sequelize.define('Foto', {
  archivo: { type: DataTypes.STRING, allowNull: false }, // ruta relativa dentro del almacenamiento
  tipoMime: { type: DataTypes.STRING(20), allowNull: false },
  bytes: { type: DataTypes.INTEGER, allowNull: false },
  nombreOriginal: { type: DataTypes.STRING },
  subidaPor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'fotos', updatedAt: false });

Usado.hasMany(Foto, { foreignKey: 'usadoId' });
Unidad.hasMany(Foto, { foreignKey: 'unidadId' }); // fotos de los 0km (las sube cualquier rol)
Foto.belongsTo(Unidad, { foreignKey: 'unidadId' });
Foto.belongsTo(Usado, { foreignKey: 'usadoId' });
Usado.hasMany(Gasto, { foreignKey: { name: 'usadoId', allowNull: false } });
Peritaje.hasMany(Foto, { foreignKey: 'peritajeId' });
Foto.belongsTo(Peritaje, { foreignKey: 'peritajeId' });
Cliente.hasMany(Peritaje, { foreignKey: 'clienteId' });
Peritaje.belongsTo(Cliente, { foreignKey: 'clienteId' });
Usado.hasOne(Peritaje, { foreignKey: 'usadoId' });
Peritaje.belongsTo(Usado, { foreignKey: 'usadoId' });
Gasto.belongsTo(Usado, { foreignKey: 'usadoId' });
Cliente.hasMany(Usado, { foreignKey: 'clienteId' }); // usado entregado en parte de pago
Usado.belongsTo(Cliente, { foreignKey: 'clienteId' });
// Cliente que compra la unidad (se completa con la seña en Caja).
Cliente.hasMany(Unidad, { foreignKey: 'compradorId', as: 'unidadesCompradas' });
Unidad.belongsTo(Cliente, { foreignKey: 'compradorId', as: 'compradorCliente' });
Cliente.hasMany(Usado, { foreignKey: 'compradorId', as: 'usadosComprados' });
Usado.belongsTo(Cliente, { foreignKey: 'compradorId', as: 'compradorCliente' });

Cliente.hasMany(Descuento, { foreignKey: { name: 'clienteId', allowNull: false } });
Descuento.belongsTo(Cliente, { foreignKey: 'clienteId' });
Cliente.hasMany(Factura, { foreignKey: { name: 'clienteId', allowNull: false } });
Factura.belongsTo(Cliente, { foreignKey: 'clienteId' });
Cliente.hasMany(Documento, { foreignKey: { name: 'clienteId', allowNull: false } });
Documento.belongsTo(Cliente, { foreignKey: 'clienteId' });
Factura.belongsTo(Usuario, { foreignKey: 'vendedorId', as: 'vendedor', constraints: false });
Cliente.hasMany(Financiacion, { foreignKey: { name: 'clienteId', allowNull: false } });
Financiacion.belongsTo(Cliente, { foreignKey: 'clienteId' });

Cliente.hasMany(Pago, { foreignKey: { name: 'clienteId', allowNull: false } });
Pago.belongsTo(Cliente, { foreignKey: 'clienteId' });
Cliente.hasMany(MensajeWA, { foreignKey: 'clienteId' });
MensajeWA.belongsTo(Cliente, { foreignKey: 'clienteId' });
Pago.hasMany(MensajeWA, { foreignKey: 'pagoId' });
MensajeWA.belongsTo(Pago, { foreignKey: 'pagoId' });

// ---------- Gestión comercial del cliente ----------
// Presupuesto que el vendedor le pasa al cliente: una o varias unidades del mismo tipo para que compare.
// No se edita: si cambia algo, se hace otro. Un cliente abierto puede tener todos los que hagan falta.
const TIPOS_PRESUPUESTO = ['0km', 'Usado', 'Plan de Ahorro'];
const TIPOS_OPERACION = ['Contado', 'Financiado', 'Contado y financiado', 'Leasing'];
const Presupuesto = sequelize.define('Presupuesto', {
  numero: { type: DataTypes.STRING(20), allowNull: false, unique: true },
  unidad: { type: DataTypes.STRING, allowNull: false }, // resumen de las unidades presupuestadas
  unidadTipo: { type: DataTypes.ENUM(...TIPOS_PRESUPUESTO), allowNull: false },
  items: { type: DataTypes.JSON, allowNull: false, defaultValue: [] }, // [{ unidadId, unidad, precio, bonificacion }]
  precio: { type: DataTypes.DECIMAL(15, 2) }, // (versión anterior, una sola unidad)
  bonificacion: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 }, // la mayor de las unidades
  // Unidad actual del cliente: { marca, modelo, anio, km, dominio, permuta, otros }. null = no tiene.
  usadoCliente: { type: DataTypes.JSON },
  tomaUsado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
  anticipo: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
  formaPago: { type: DataTypes.STRING }, // tipo de operación
  validoHasta: { type: DataTypes.DATEONLY, allowNull: false },
  observaciones: { type: DataTypes.TEXT }, // condiciones comerciales
  autor: { type: DataTypes.STRING, allowNull: false },
  // Link para el cliente (/p/:token): no se puede adivinar. Cada vez que lo abre se le avisa al vendedor.
  token: { type: DataTypes.STRING(40), unique: true },
  vistas: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  ultimaVistaEn: { type: DataTypes.DATE },
}, { tableName: 'presupuestos', updatedAt: false });
Presupuesto.addHook('beforeValidate', (p) => { if (!p.token) p.token = require('crypto').randomBytes(18).toString('base64url'); });

// Datos de la concesionaria que salen en el presupuesto (los carga el Dueño o Gerencia). Una sola fila.
const Concesionaria = sequelize.define('Concesionaria', {
  nombre: { type: DataTypes.STRING },
  direccion: { type: DataTypes.STRING },
  telefono: { type: DataTypes.STRING(40) },
  whatsapp: { type: DataTypes.STRING(40) },
  email: { type: DataTypes.STRING },
  web: { type: DataTypes.STRING },
  logo: { type: DataTypes.TEXT }, // imagen como data URL (PNG/JPG, chica)
  condicionesGenerales: { type: DataTypes.TEXT },
  sucursales: { type: DataTypes.JSON }, // ["Casa central", "Sucursal Ruta 3"…]: se elige en la preventa
}, { tableName: 'concesionaria' });
// Los mensajes automáticos usan siempre el nombre de esta pantalla (ver src/empresa.js).
Concesionaria.afterSave((c) => require('./empresa').recordar(c.nombre));
Concesionaria.afterDestroy(() => require('./empresa').recordar(null));
Concesionaria.afterBulkDestroy(() => require('./empresa').refrescar());
Concesionaria.afterBulkUpdate(() => require('./empresa').refrescar());

// No aceptada / No disponible: se ofreció la prueba y el cliente no la quiso, o no había unidad para hacerla.
const ESTADOS_PRUEBA = ['Agendada', 'Realizada', 'Cancelada', 'No aceptada', 'No disponible'];
const PruebaManejo = sequelize.define('PruebaManejo', {
  unidad: { type: DataTypes.STRING, allowNull: false },
  fecha: { type: DataTypes.DATE, allowNull: false },
  estado: { type: DataTypes.ENUM(...ESTADOS_PRUEBA), allowNull: false, defaultValue: 'Agendada' },
  registroVerificado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // vio el registro de conducir vigente
  observaciones: { type: DataTypes.TEXT },
  resultado: { type: DataTypes.TEXT },
  autor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'pruebas_manejo' });

// Archivos del cliente (DNI, recibo de sueldo, presupuesto firmado…). Solo PDF e imágenes.
const Adjunto = sequelize.define('Adjunto', {
  nombre: { type: DataTypes.STRING, allowNull: false },
  archivo: { type: DataTypes.STRING, allowNull: false },
  tipoMime: { type: DataTypes.STRING(40), allowNull: false },
  bytes: { type: DataTypes.INTEGER, allowNull: false },
  subidoPor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'adjuntos', updatedAt: false });

// Cliente que pasó de un vendedor a otro ("dato derivado"): el anterior lo puede seguir viendo, sin cargar nada.
const Derivacion = sequelize.define('Derivacion', {
  deVendedorId: { type: DataTypes.INTEGER, allowNull: false },
  aVendedorId: { type: DataTypes.INTEGER, allowNull: false },
  autor: { type: DataTypes.STRING, allowNull: false },
  motivo: { type: DataTypes.STRING },
}, { tableName: 'derivaciones', updatedAt: false, indexes: [{ fields: ['deVendedorId'] }] });

// ---------- Titulares (datos permanentes del comprador, para patentar o transferir) ----------
// Se cargan una vez y se reusan en cada venta. Cada cambio queda en cambios_titular (inalterable).
const CONDICIONES_IVA = ['Consumidor final', 'Responsable inscripto', 'Monotributo', 'Exento'];
const ESTADOS_CIVILES = ['Soltero/a', 'Casado/a', 'Divorciado/a', 'Viudo/a', 'Unión convivencial'];
const Titular = sequelize.define('Titular', {
  tipo: { type: DataTypes.ENUM('Persona', 'Empresa'), allowNull: false, defaultValue: 'Persona' },
  nombre: { type: DataTypes.STRING, allowNull: false }, // apellido y nombre, o razón social
  dni: { type: DataTypes.STRING(8), unique: true },
  cuit: { type: DataTypes.STRING(11), unique: true }, // CUIT o CUIL
  fechaNacimiento: { type: DataTypes.DATEONLY },
  condicionIva: { type: DataTypes.ENUM(...CONDICIONES_IVA) },
  estadoCivil: { type: DataTypes.ENUM(...ESTADOS_CIVILES) },
  profesion: { type: DataTypes.STRING },
  calle: { type: DataTypes.STRING },
  numero: { type: DataTypes.STRING(10) },
  piso: { type: DataTypes.STRING(10) },
  codigoPostal: { type: DataTypes.STRING(10) },
  localidad: { type: DataTypes.STRING },
  provincia: { type: DataTypes.STRING },
  email: { type: DataTypes.STRING },
  telefonoFijo: { type: DataTypes.STRING(30) },
  celular: { type: DataTypes.STRING(30) },
  // Consentimiento de contacto (por separado): si aceptó que lo contacten por mail y por teléfono.
  consentimientoEmail: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  consentimientoTelefono: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  empresaNombre: { type: DataTypes.STRING }, // dónde trabaja
  empresaCuit: { type: DataTypes.STRING(11) },
  empresaDomicilio: { type: DataTypes.STRING },
  empresaTelefono: { type: DataTypes.STRING(30) },
  conyuge: { type: DataTypes.JSON }, // { nombre, dni, cuit, fechaNacimiento, condicionIva, profesion, empresa... }
  representante: { type: DataTypes.JSON }, // empresas: quien firma { nombre, dni, cuit, cargo }
  creadoPor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'titulares', indexes: [{ fields: ['nombre'] }] });

const CambioTitular = sequelize.define('CambioTitular', {
  campo: { type: DataTypes.STRING(40), allowNull: false },
  antes: { type: DataTypes.TEXT },
  despues: { type: DataTypes.TEXT },
  autor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'cambios_titular', updatedAt: false });
Titular.hasMany(CambioTitular, { foreignKey: { name: 'titularId', allowNull: false } });
CambioTitular.belongsTo(Titular, { foreignKey: 'titularId' });

// Titulares de una venta (cliente/oportunidad): comprador y condóminos, con el porcentaje de cada uno (suman 100).
const TitularVenta = sequelize.define('TitularVenta', {
  rol: { type: DataTypes.ENUM('Comprador', 'Condómino'), allowNull: false },
  porcentaje: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
}, { tableName: 'titulares_venta', updatedAt: false, indexes: [{ unique: true, fields: ['clienteId', 'titularId'] }, { fields: ['titularId'] }] });
Cliente.hasMany(TitularVenta, { foreignKey: { name: 'clienteId', allowNull: false } });
TitularVenta.belongsTo(Cliente, { foreignKey: 'clienteId' });
Titular.hasMany(TitularVenta, { foreignKey: { name: 'titularId', allowNull: false } });
TitularVenta.belongsTo(Titular, { foreignKey: 'titularId' });

// ---------- Preventa (la hoja de preventa: unidad, forma de pago, usado, vendedores, gastos, financiación) ----------
// La preventa la firma solo el gerente (o el dueño).
const SECTORES_PREVENTA = ['Gerente'];
const Preventa = sequelize.define('Preventa', {
  numero: { type: DataTypes.INTEGER, allowNull: false, unique: true }, // consecutivo: PV-000001, PV-000002…
  fecha: { type: DataTypes.DATEONLY, allowNull: false },
  sucursal: { type: DataTypes.STRING(80) },
  unidad: { type: DataTypes.JSON, allowNull: false }, // {stockTipo,stockId,interno,marca,modelo,version,anio,color1,color2,color3,dominio,vin,nroPosicion}
  precioLista: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  descuento: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  precioVenta: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  pagos: { type: DataTypes.JSON, allowNull: false }, // {contadoInmediato,contadoAlRetirar,usado,financiacion,financiacionTipo}
  usadoEntregado: { type: DataTypes.JSON }, // {marca,modelo,anio,color,dominio,copiaTitulo}
  vendedores: { type: DataTypes.JSON, allowNull: false }, // [{usuarioId,nombre,comision}]
  gastos: { type: DataTypes.JSON, allowNull: false }, // montos de cada gasto + cedulaAzulCantidad + observacion
  patenta: { type: DataTypes.ENUM('Concesionaria', 'Cliente'), allowNull: false },
  hojaDeRuta: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  financiacion: { type: DataTypes.JSON }, // {entidad,capital,plazo,cuotas,tasa,interes,prenda,valorPrimeraCuota,primerVencimiento}
  observaciones: { type: DataTypes.TEXT },
  notas: { type: DataTypes.JSON }, // observaciones que va escribiendo cada uno: [{autor, rol, fecha, texto}] (no se borran)
  autor: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'preventas' });
Cliente.hasOne(Preventa, { foreignKey: { name: 'clienteId', allowNull: false, unique: true } });
Preventa.belongsTo(Cliente, { foreignKey: 'clienteId' });

// Firma (visto bueno) de cada sector, como los recuadros de la hoja. Si la preventa cambia, se borran y se vuelve a firmar.
const PreventaFirma = sequelize.define('PreventaFirma', {
  sector: { type: DataTypes.STRING(40), allowNull: false },
  usuario: { type: DataTypes.STRING, allowNull: false },
}, { tableName: 'preventa_firmas', updatedAt: false, indexes: [{ unique: true, fields: ['preventaId', 'sector'] }] });
Preventa.hasMany(PreventaFirma, { foreignKey: { name: 'preventaId', allowNull: false } });
PreventaFirma.belongsTo(Preventa, { foreignKey: 'preventaId' });

// Avisos para un usuario (la campanita): por ejemplo, "el cliente vio el presupuesto".
const Notificacion = sequelize.define('Notificacion', {
  tipo: { type: DataTypes.STRING(40), allowNull: false },
  texto: { type: DataTypes.STRING(300), allowNull: false },
  clienteId: { type: DataTypes.INTEGER },
  leida: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, { tableName: 'notificaciones', updatedAt: false, indexes: [{ fields: ['usuarioId', 'leida'] }] });
Usuario.hasMany(Notificacion, { foreignKey: { name: 'usuarioId', allowNull: false } });
Notificacion.belongsTo(Usuario, { foreignKey: 'usuarioId' });

for (const M of [Presupuesto, PruebaManejo, Adjunto, Derivacion]) {
  Cliente.hasMany(M, { foreignKey: { name: 'clienteId', allowNull: false } });
  M.belongsTo(Cliente, { foreignKey: 'clienteId' });
}

// ---------- Historial inalterable ----------
// 1) Desde la aplicación: Auditoría y Eventos no se editan ni se borran.
for (const M of [Auditoria, Evento, CambioTitular]) {
  const bloquear = () => { throw new Error(`${M.name}: el historial no se puede modificar ni borrar.`); };
  M.addHook('beforeUpdate', bloquear);
  M.addHook('beforeDestroy', bloquear);
  M.addHook('beforeBulkUpdate', bloquear);
  M.addHook('beforeBulkDestroy', bloquear);
}
// 2) En la base: aunque alguien entre directo a PostgreSQL, un trigger rechaza UPDATE y DELETE.
sequelize.addHook('afterBulkSync', async () => {
  if (sequelize.getDialect() !== 'postgres') return;
  await sequelize.query(`
    CREATE OR REPLACE FUNCTION historial_inalterable() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'El historial no se puede modificar ni borrar'; END; $$ LANGUAGE plpgsql;`);
  for (const tabla of ['auditoria', 'eventos', 'cambios_titular']) {
    await sequelize.query(`DROP TRIGGER IF EXISTS ${tabla}_inalterable ON ${tabla};
      CREATE TRIGGER ${tabla}_inalterable BEFORE UPDATE OR DELETE ON ${tabla} FOR EACH ROW EXECUTE FUNCTION historial_inalterable();`);
  }
});

module.exports = {
  sequelize, ROLES, ORIGENES, ESTADOS_CLIENTE, MOTIVOS_NO_COMPRA,
  ESTADOS_0KM, ESTADOS_USADO, TITULAR_08, ORIGEN_USADO,
  Usuario, Sesion, Invitacion, Cliente, Evento, Pago, MensajeWA, Alerta, Auditoria,
  Unidad, Usado, CambioPrecio, Gasto, Foto, Peritaje, ESTADOS_PERITAJE, VTV, CUBIERTAS,
  Derivacion, Presupuesto, TIPOS_PRESUPUESTO, TIPOS_OPERACION, PruebaManejo, ESTADOS_PRUEBA, Adjunto,
  Descuento, Factura, Financiacion, EncuestaVenta, ETAPAS_FINANCIACION, TIPOS_FINANCIACION, ENTIDADES_FINANCIACION, LineaFinanciacion, ResumenDiario,
  Documento, Configuracion, Concesionaria, Notificacion,
  Titular, CambioTitular, TitularVenta, CONDICIONES_IVA, ESTADOS_CIVILES,
  Preventa, PreventaFirma, SECTORES_PREVENTA,
};
