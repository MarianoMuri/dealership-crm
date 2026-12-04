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

Cliente.hasMany(Pago, { foreignKey: { name: 'clienteId', allowNull: false } });
Pago.belongsTo(Cliente, { foreignKey: 'clienteId' });
Cliente.hasMany(MensajeWA, { foreignKey: 'clienteId' });
MensajeWA.belongsTo(Cliente, { foreignKey: 'clienteId' });
Pago.hasMany(MensajeWA, { foreignKey: 'pagoId' });
MensajeWA.belongsTo(Pago, { foreignKey: 'pagoId' });

module.exports = { sequelize, Cliente, Pago, MensajeWA, Alerta, Auditoria };
