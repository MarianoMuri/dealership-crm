const { DataTypes } = require('sequelize');
const { agregarColumna } = require('../src/migraciones');

/** Peritaje de usados (sin precios) y cotización de la toma por Gerencia. Las fotos sirven para usados y peritajes. */
module.exports = {
  async up({ context: qi, sequelize }) {
    if (!(await qi.showAllTables()).includes('peritajes')) {
      await qi.createTable('peritajes', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        patente: { type: DataTypes.STRING(12), allowNull: false },
        modelo: { type: DataTypes.STRING, allowNull: false },
        version: { type: DataTypes.STRING },
        anio: { type: DataTypes.INTEGER, allowNull: false },
        km: { type: DataTypes.INTEGER, allowNull: false },
        color: { type: DataTypes.STRING },
        vtv: { type: DataTypes.ENUM('Vigente', 'Vencida', 'No tiene'), allowNull: false },
        vtvVence: { type: DataTypes.DATEONLY },
        grabadoAutopartes: { type: DataTypes.BOOLEAN, allowNull: false },
        cubiertas: { type: DataTypes.ENUM('Buenas', 'Regulares', 'Para cambiar'), allowNull: false },
        llaves: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
        serviceAlDia: { type: DataTypes.BOOLEAN },
        arreglos: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
        observaciones: { type: DataTypes.TEXT },
        fotos: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        estado: { type: DataTypes.ENUM('Pendiente de cotización', 'Cotizado', 'Tomado', 'No tomado'), allowNull: false, defaultValue: 'Pendiente de cotización' },
        peritadoPor: { type: DataTypes.STRING, allowNull: false },
        valorGuia: { type: DataTypes.DECIMAL(15, 2) },
        fuenteGuia: { type: DataTypes.STRING(40) },
        descuentoPct: { type: DataTypes.DECIMAL(5, 2) },
        tomaSugerida: { type: DataTypes.DECIMAL(15, 2) },
        toma: { type: DataTypes.DECIMAL(15, 2) },
        cotizadoPor: { type: DataTypes.STRING },
        cotizadoEn: { type: DataTypes.DATE },
        motivoNoTomado: { type: DataTypes.STRING },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
        clienteId: { type: DataTypes.INTEGER, references: { model: 'clientes', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL' },
        usadoId: { type: DataTypes.INTEGER, references: { model: 'usados', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL' },
      });
      await qi.addIndex('peritajes', ['patente']);
    }
    // Una foto ahora es de un usado o de un peritaje.
    await sequelize.query('ALTER TABLE fotos ALTER COLUMN "usadoId" DROP NOT NULL');
    await agregarColumna(qi, 'fotos', 'peritajeId', { type: DataTypes.INTEGER, references: { model: 'peritajes', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL' });
  },
};
