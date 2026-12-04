const { Sequelize, DataTypes } = require('sequelize');
const config = require('./config');

const sequelize = config.databaseUrl
  ? new Sequelize(config.databaseUrl, { dialect: 'postgres', logging: false })
  : new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false });

const Cliente = sequelize.define('Cliente', {
  nombre: { type: DataTypes.STRING, allowNull: false },
  // Lo carga Recepción. El vendedor no lo puede editar: si pudiera, pondría su propio número.
  telefono: { type: DataTypes.STRING, allowNull: false },
  email: { type: DataTypes.STRING },
  vendedor: { type: DataTypes.STRING },
}, { tableName: 'clientes' });

const Pago = sequelize.define('Pago', {
  recibo: { type: DataTypes.STRING, allowNull: false, unique: true },
  concepto: { type: DataTypes.ENUM('Seña', 'Saldo', 'Liquidación de crédito'), allowNull: false },
  monto: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  medio: { type: DataTypes.STRING, allowNull: false },
  unidad: { type: DataTypes.STRING, allowNull: false }, // ej: "Strada Volcano Negro"
  pagador: { type: DataTypes.STRING },
  pagaTercero: { type: DataTypes.BOOLEAN, defaultValue: false },
  registradoPor: { type: DataTypes.STRING, allowNull: false },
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

Cliente.hasMany(Pago,{ foreignKey: { name: 'clienteId', allowNull: false } });
Pago.belongsTo(Cliente, { foreignKey: 'clienteId' });
Cliente.hasMany(MensajeWA, { foreignKey: 'clienteId' });
MensajeWA.belongsTo(Cliente, { foreignKey: 'clienteId' });
Pago.hasMany(MensajeWA, { foreignKey: 'pagoId' });
MensajeWA.belongsTo(Pago, { foreignKey: 'pagoId' });

module.exports = {
  sequelize, ROLES, Usuario, Sesion, Invitacion, Cliente, Pago, MensajeWA, Alerta, Auditoria,
};
