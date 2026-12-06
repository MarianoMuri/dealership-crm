const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Asistente de ventas por WhatsApp: estado "Dormido", datos de calificación y líneas de financiación. */
module.exports = {
  async up({ context: qi, sequelize }) {
    await sequelize.query(`ALTER TYPE "enum_clientes_estado" ADD VALUE IF NOT EXISTS 'Dormido'`);
    const [tipos] = await sequelize.query("SELECT 1 FROM pg_type WHERE typname = 'enum_clientes_asistente'");
    if (!tipos.length) await sequelize.query(`CREATE TYPE "enum_clientes_asistente" AS ENUM ('ia', 'vendedor', 'apagado')`);

    const c = (n, d) => agregarColumna(qi, 'clientes', n, d);
    await c('asistente', { type: '"enum_clientes_asistente"' });
    await c('puntaje', { type: DataTypes.INTEGER });
    await c('puntajeMotivo', { type: DataTypes.TEXT });
    await c('calificacion', { type: DataTypes.JSON });
    await c('resumenIA', { type: DataTypes.TEXT });
    await c('ultimoMensajeEn', { type: DataTypes.DATE });
    await c('seguimientosIA', { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 });
    await c('proximoSeguimientoIA', { type: DataTypes.DATE });
    await c('derivadoEn', { type: DataTypes.DATE });
    await c('noContactar', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false });
    await agregarColumna(qi, 'mensajes_wa', 'autor', { type: DataTypes.STRING });
    await agregarColumna(qi, 'mensajes_wa', 'mediaId', { type: DataTypes.STRING });

    const tablas = await qi.showAllTables();
    if (!tablas.includes('lineas_financiacion')) {
      const [t] = await sequelize.query("SELECT 1 FROM pg_type WHERE typname = 'enum_lineas_financiacion_tipo'");
      if (!t.length) await sequelize.query(`CREATE TYPE "enum_lineas_financiacion_tipo" AS ENUM ('Crédito prendario', 'Plan de ahorro', 'Leasing')`);
      const [a] = await sequelize.query("SELECT 1 FROM pg_type WHERE typname = 'enum_lineas_financiacion_aplicaA'");
      if (!a.length) await sequelize.query(`CREATE TYPE "enum_lineas_financiacion_aplicaA" AS ENUM ('0km', 'usado', 'ambos')`);
      await qi.createTable('lineas_financiacion', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        nombre: { type: DataTypes.STRING, allowNull: false },
        tipo: { type: '"enum_lineas_financiacion_tipo"', allowNull: false },
        entidad: { type: DataTypes.STRING, allowNull: false },
        tna: { type: DataTypes.DECIMAL(6, 2), allowNull: false },
        cuotasMax: { type: DataTypes.INTEGER, allowNull: false },
        porcentajeMax: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 70 },
        aplicaA: { type: '"enum_lineas_financiacion_aplicaA"', allowNull: false, defaultValue: 'ambos' },
        activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        notas: { type: DataTypes.STRING },
        actualizadaPor: { type: DataTypes.STRING },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
      });
    }
  },
};
