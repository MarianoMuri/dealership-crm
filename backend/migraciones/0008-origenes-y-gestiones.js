const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/**
 * - Orígenes Instagram y Facebook, y los datos de la consulta que llega por formulario.
 * - Presupuestos, pruebas de manejo y archivos adjuntos de cada cliente.
 */
module.exports = {
  async up({ context: qi, sequelize }) {
    for (const o of ['Instagram', 'Facebook']) await sequelize.query(`ALTER TYPE "enum_clientes_origen" ADD VALUE IF NOT EXISTS '${o}'`);
    await agregarColumna(qi, 'clientes', 'consulta', { type: DataTypes.JSON });

    const tablas = await qi.showAllTables();
    const base = {
      id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
      clienteId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'clientes', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
      createdAt: { type: DataTypes.DATE, allowNull: false },
    };
    if (!tablas.includes('presupuestos')) {
      await qi.createTable('presupuestos', {
        id: base.id,
        numero: { type: DataTypes.STRING(20), allowNull: false, unique: true },
        unidad: { type: DataTypes.STRING, allowNull: false },
        unidadTipo: { type: DataTypes.ENUM('0km', 'Usado'), allowNull: false },
        precio: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
        bonificacion: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        tomaUsado: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        anticipo: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        formaPago: { type: DataTypes.STRING },
        validoHasta: { type: DataTypes.DATEONLY, allowNull: false },
        observaciones: { type: DataTypes.TEXT },
        autor: { type: DataTypes.STRING, allowNull: false },
        createdAt: base.createdAt,
        clienteId: base.clienteId,
      });
    }
    if (!tablas.includes('pruebas_manejo')) {
      await qi.createTable('pruebas_manejo', {
        id: base.id,
        unidad: { type: DataTypes.STRING, allowNull: false },
        fecha: { type: DataTypes.DATE, allowNull: false },
        estado: { type: DataTypes.ENUM('Agendada', 'Realizada', 'Cancelada'), allowNull: false, defaultValue: 'Agendada' },
        registroVerificado: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        observaciones: { type: DataTypes.TEXT },
        resultado: { type: DataTypes.TEXT },
        autor: { type: DataTypes.STRING, allowNull: false },
        createdAt: base.createdAt,
        updatedAt: { type: DataTypes.DATE, allowNull: false },
        clienteId: base.clienteId,
      });
    }
    if (!tablas.includes('adjuntos')) {
      await qi.createTable('adjuntos', {
        id: base.id,
        nombre: { type: DataTypes.STRING, allowNull: false },
        archivo: { type: DataTypes.STRING, allowNull: false },
        tipoMime: { type: DataTypes.STRING(40), allowNull: false },
        bytes: { type: DataTypes.INTEGER, allowNull: false },
        subidoPor: { type: DataTypes.STRING, allowNull: false },
        createdAt: base.createdAt,
        clienteId: base.clienteId,
      });
    }
  },
};
