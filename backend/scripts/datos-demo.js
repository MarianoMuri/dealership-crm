/**
 * Carga datos de prueba: un usuario por rol, stock de 0km y usados, y clientes en distintas etapas.
 * Sirve para probar el sistema o mostrarlo. NO corre en producción ni sobre una base con usuarios.
 *
 * Uso: npm run datos-demo
 * Todos los usuarios entran con la contraseña de DEMO_CLAVE (por defecto "Demo-Concesionaria-2026").
 */
const config = require('../src/config');
const { sequelize, Usuario } = require('../src/db');
const { hashear } = require('../src/auth/claves');
const clientes = require('../src/clientes/servicio');
const stock = require('../src/stock/servicio');
const caja = require('../src/caja/servicio');
const { prepararBase } = require('../src/migraciones');

const CLAVE = process.env.DEMO_CLAVE || 'Demo-Concesionaria-2026';
const USUARIOS = [
  ['duenio', 'Dueña Demo', 'duenio@demo.local'],
  ['gerente', 'Gerente Demo', 'gerente@demo.local'],
  ['admin', 'Administración Demo', 'admin@demo.local'],
  ['recepcion', 'Recepción Demo', 'recepcion@demo.local'],
  ['caja', 'Caja Demo', 'caja@demo.local'],
  ['usados', 'Usados Demo', 'usados@demo.local'],
  ['vendedor', 'Lucía Vendedora', 'lucia@demo.local'],
  ['vendedor', 'Martín Vendedor', 'martin@demo.local'],
];

(async () => {
  if (config.produccion) { console.error('datos-demo no corre en producción.'); process.exit(1); }
  await prepararBase();
  if (await Usuario.count()) { console.error('La base ya tiene usuarios: datos-demo solo corre sobre una base vacía.'); process.exit(1); }

  const hash = await hashear(CLAVE);
  const u = {};
  for (const [rol, nombre, email] of USUARIOS) {
    const x = await Usuario.create({ nombre, email, rol, claveHash: hash });
    u[email.split('@')[0]] = { id: x.id, nombre, rol };
  }

  // Stock 0km: Administración da de alta y recibe en playa.
  const modelos = [
    ['Sedán 1.6', 'LT', 'Auto', 'Blanco', 32500000], ['Sedán 1.6', 'LTZ', 'Auto', 'Gris', 36800000],
    ['SUV 1.2 Turbo', 'Premier', 'Auto', 'Negro', 45900000], ['Pick-up 2.8', 'Cabina doble 4x4', 'Utilitario', 'Plata', 52400000],
    ['Hatch 1.0', 'Base', 'Auto', 'Rojo', 27200000], ['Furgón 1.6', 'Carga', 'Utilitario', 'Blanco', 34100000],
  ];
  const ceroKm = [];
  for (const [i, [modelo, version, categoria, color, precio]] of modelos.entries()) {
    const vin = `8AGDEMX0${String(i + 1).padStart(2, '0')}R${String(100000 + i)}`;
    const x = await stock.alta0km({ vin, motor: `MT${900100 + i}`, modelo, version, categoria, color, anio: 2026, costo: Math.round(precio * 0.82), precio }, u.admin);
    if (i < 5) await stock.recibir0km(x.id, { km: 8 + i, llaves: true, kit: true }, u.admin);
    ceroKm.push(x);
  }

  // Usados: Usados da de alta (con titular) y el que tiene fotos pasa al stock.
  const usadosDemo = [
    ['AC123BD', 'Hatch 1.4', 2018, 82000, 8200000, 10400000, 'Concesionaria', null],
    ['AD456FG', 'Sedán 1.8', 2020, 61000, 11900000, 14700000, 'Otro (tercero)', 'Carlos Rivas'],
    ['AE789HJ', 'SUV 1.6', 2021, 45000, 15800000, 19200000, 'Sin 08 todavía', 'Norma Benítez'],
  ];
  for (const [patente, modelo, anio, km, costo, mercado, titular08, titularNombre] of usadosDemo) {
    await stock.altaUsado({ patente, modelo, anio, km, costo, mercado, titular08, titularNombre, origen: 'Compra directa' }, u.usados);
  }

  // Clientes: Recepción carga; se asignan por turno entre los vendedores.
  const alta = (d) => clientes.crear({ origen: 'Salón', ...d }, u.recepcion);
  const c1 = await alta({ nombre: 'Ana Gómez', telefono: '291 412 3456', interes: 'SUV 1.2 Turbo', tieneUsado: true, usadoPatente: 'AA 111 BB', usadoModelo: 'Hatch 1.2 2016' });
  const c2 = await alta({ nombre: 'Jorge Pereyra', telefono: '291 455 7788', interes: 'Pick-up 2.8', tieneUsado: false, origen: 'WhatsApp' });
  const c3 = await alta({ nombre: 'Sofía Herrera', telefono: '291 466 9900', interes: 'Sedán 1.6 LT', tieneUsado: false, origen: 'Web' });
  await alta({ nombre: 'Ramiro Díaz', telefono: '291 477 1122', interes: 'Hatch 1.0', tieneUsado: true, usadoPatente: 'AB 222 CC', usadoModelo: 'Sedán 1.4 2014', origen: 'Teléfono' });

  const vend = async (c) => ({ id: c.vendedorId, rol: 'vendedor', nombre: (await Usuario.findByPk(c.vendedorId)).nombre });
  const manana = new Date(Date.now() + 26 * 3600 * 1000).toISOString();
  await clientes.seguimiento(c1.id, { tipo: 'VISITA', detalle: 'Vino al salón, probó la SUV. Quiere cotización con su usado.', proximaAccion: 'Pasar cotización', proximoContacto: manana, proximoAVender: true }, await vend(c1));
  await clientes.seguimiento(c3.id, { tipo: 'LLAMADO', detalle: 'Confirmó que compra el sedán LT, viene a señar.', proximaAccion: 'Señar en Caja', proximoContacto: manana }, await vend(c3));
  await clientes.informarVenta(c3.id, { unidad: 'Sedán 1.6 LT blanco' }, await vend(c3));
  // Seña en Caja: reserva el 0km y le avisa al cliente por WhatsApp (simulado sin credenciales de Meta).
  await caja.registrarPago({ clienteId: c3.id, concepto: 'Seña', monto: 2000000, medio: 'Transferencia', unidadTipo: '0km', unidadId: ceroKm[0].id }, u.caja);
  await clientes.seguimiento(c2.id, { tipo: 'WHATSAPP', detalle: 'Pidió financiación para la pick-up, le paso opciones.', proximaAccion: 'Enviar simulación de crédito', proximoContacto: manana }, await vend(c2));

  console.log(`\nDatos de prueba cargados. Contraseña de todos: ${CLAVE}`);
  for (const [rol, , email] of USUARIOS) console.log(`  ${rol.padEnd(10)} ${email}`);
  console.log('');
  await sequelize.close();
})().catch((e) => { console.error(e); process.exit(1); });
