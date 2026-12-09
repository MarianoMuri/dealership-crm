const { DataTypes } = require('sequelize');

/**
 * Titulares: datos permanentes del comprador (para patentar o transferir), reusables en cada venta.
 * Cada cambio queda en cambios_titular, que no se puede modificar ni borrar (igual que el historial).
 */
module.exports = {
  async up({ context: qi, sequelize }) {
    const tablas = await qi.showAllTables();
    if (!tablas.includes('titulares')) {
      await qi.createTable('titulares', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        tipo: { type: DataTypes.ENUM('Persona', 'Empresa'), allowNull: false, defaultValue: 'Persona' },
        nombre: { type: DataTypes.STRING, allowNull: false },
        dni: { type: DataTypes.STRING(8), unique: true },
        cuit: { type: DataTypes.STRING(11), unique: true },
        fechaNacimiento: { type: DataTypes.DATEONLY },
        condicionIva: { type: DataTypes.ENUM('Consumidor final', 'Responsable inscripto', 'Monotributo', 'Exento') },
        estadoCivil: { type: DataTypes.ENUM('Soltero/a', 'Casado/a', 'Divorciado/a', 'Viudo/a', 'Unión convivencial') },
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
        consentimientoEmail: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        consentimientoTelefono: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        empresaNombre: { type: DataTypes.STRING },
        empresaCuit: { type: DataTypes.STRING(11) },
        empresaDomicilio: { type: DataTypes.STRING },
        empresaTelefono: { type: DataTypes.STRING(30) },
        conyuge: { type: DataTypes.JSON },
        representante: { type: DataTypes.JSON },
        creadoPor: { type: DataTypes.STRING, allowNull: false },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        updatedAt: { type: DataTypes.DATE, allowNull: false },
      });
      await qi.addIndex('titulares', ['nombre']);
    }
    if (!tablas.includes('cambios_titular')) {
      await qi.createTable('cambios_titular', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        campo: { type: DataTypes.STRING(40), allowNull: false },
        antes: { type: DataTypes.TEXT },
        despues: { type: DataTypes.TEXT },
        autor: { type: DataTypes.STRING, allowNull: false },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        titularId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'titulares', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
      });
    }
    if (!tablas.includes('titulares_venta')) {
      await qi.createTable('titulares_venta', {
        id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
        rol: { type: DataTypes.ENUM('Comprador', 'Condómino'), allowNull: false },
        porcentaje: { type: DataTypes.DECIMAL(5, 2), allowNull: false },
        createdAt: { type: DataTypes.DATE, allowNull: false },
        clienteId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'clientes', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
        titularId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'titulares', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' },
      });
      await qi.addIndex('titulares_venta', ['clienteId', 'titularId'], { unique: true });
      await qi.addIndex('titulares_venta', ['titularId']);
    }
    // Los cambios de los titulares no se pueden modificar ni borrar, ni entrando directo a la base.
    await sequelize.query(`DROP TRIGGER IF EXISTS cambios_titular_inalterable ON cambios_titular;
      CREATE TRIGGER cambios_titular_inalterable BEFORE UPDATE OR DELETE ON cambios_titular FOR EACH ROW EXECUTE FUNCTION historial_inalterable();`);
  },
};
