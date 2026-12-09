/**
 * Carga datos de prueba: un usuario por rol, stock de 0km y usados, y clientes en distintas etapas.
 * Sirve para probar el sistema o mostrarlo. NO corre en producción ni sobre una base con usuarios.
 *
 * Uso: npm run datos-demo
 * Todos los usuarios entran con la contraseña de DEMO_CLAVE (por defecto "Demo-Concesionaria-2026").
 */
const config = require('../src/config');
const {
  sequelize, Usuario, Cliente, MensajeWA, Evento, LineaFinanciacion,
} = require('../src/db');
const { hashear } = require('../src/auth/claves');
const clientes = require('../src/clientes/servicio');
const stock = require('../src/stock/servicio');
const peritajes = require('../src/peritajes/servicio');
const caja = require('../src/caja/servicio');
const gestiones = require('../src/gestiones/servicio');
const leads = require('../src/leads/servicio');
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

  // Usados: Usados perita, Gerencia cotiza la toma y Usados da de alta desde el peritaje (con titular).
  const usadosDemo = [
    ['AC123BD', 'Hatch 1.4', 2018, 82000, 8200000, 10400000, 'Concesionaria', null],
    ['AD456FG', 'Sedán 1.8', 2020, 61000, 11900000, 14700000, 'Otro (tercero)', 'Carlos Rivas'],
    ['AE789HJ', 'SUV 1.6', 2021, 45000, 15800000, 19200000, 'Sin 08 todavía', 'Norma Benítez'],
  ];
  const creados = [];
  for (const [patente, modelo, anio, km, costo, mercado, titular08, titularNombre] of usadosDemo) {
    const p = await peritajes.crear({ patente, modelo, anio, km, vtv: 'Vigente', grabadoAutopartes: true, cubiertas: 'Buenas', llaves: 2, serviceAlDia: true }, u.usados);
    await peritajes.cotizar(p.id, { valorGuia: mercado, fuenteGuia: 'ACARA', toma: costo }, u.gerente);
    const usado = await stock.altaUsado({ peritajeId: p.id, titular08, titularNombre, origen: 'Compra directa' }, u.usados);
    creados.push(usado);
  }
  // Los dos primeros ya tienen foto: pasan a "En stock" (el tercero queda pendiente de ingreso).
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  for (const usado of creados.slice(0, 2)) {
    await stock.subirFotos(usado.id, [{ buffer: png, size: png.length, originalname: 'frente.png' }], u.usados);
  }

  // Clientes: Recepción carga; se asignan por turno entre los vendedores.
  const alta = (d) => clientes.crear({ origen: 'Salón', ...d }, u.recepcion);
  const c1 = await alta({ nombre: 'Ana Gómez', telefono: '2914123456', interes: 'SUV 1.2 Turbo', tieneUsado: true, usadoPatente: 'AA 111 BB', usadoModelo: 'Hatch 1.2 2016' });
  const c2 = await alta({ nombre: 'Jorge Pereyra', telefono: '2914557788', interes: 'Pick-up 2.8', tieneUsado: false, origen: 'WhatsApp' });
  const c3 = await alta({ nombre: 'Sofía Herrera', telefono: '2914669900', interes: 'Sedán 1.6 LT', tieneUsado: false, origen: 'Web' });
  await alta({ nombre: 'Ramiro Díaz', telefono: '2914771122', interes: 'Hatch 1.0', tieneUsado: true, usadoPatente: 'AB 222 CC', usadoModelo: 'Sedán 1.4 2014', origen: 'Teléfono' });

  // Peritaje del usado de Ana, esperando que Gerencia cotice la toma.
  await peritajes.crear({
    patente: 'AA111BB', modelo: 'Hatch 1.2', anio: 2016, km: 112000, color: 'Rojo', vtv: 'Vencida', grabadoAutopartes: false, cubiertas: 'Para cambiar', llaves: 1, serviceAlDia: false,
    arreglos: [{ detalle: 'Cuatro cubiertas', costo: 640000 }, { detalle: 'Puerta trasera izquierda abollada', costo: 250000 }],
    observaciones: 'Motor sano. Tapizado gastado en el asiento del conductor.', clienteId: c1.id,
  }, u.usados);

  const vend = async (c) => ({ id: c.vendedorId, rol: 'vendedor', nombre: (await Usuario.findByPk(c.vendedorId)).nombre });
  const manana = new Date(Date.now() + 26 * 3600 * 1000).toISOString();
  await clientes.seguimiento(c1.id, { tipo: 'VISITA', detalle: 'Vino al salón, probó la SUV. Quiere cotización con su usado.', proximaAccion: 'Pasar cotización', proximoContacto: manana, proximoAVender: true }, await vend(c1));
  await clientes.seguimiento(c3.id, { tipo: 'LLAMADO', detalle: 'Confirmó que compra el sedán LT, viene a señar.', proximaAccion: 'Señar en Caja', proximoContacto: manana }, await vend(c3));
  // El titular se carga una vez (queda en la Base de clientes) y se usa en la venta.
  // eslint-disable-next-line global-require
  const titulares = require('../src/titulares/servicio');
  const vc3 = await vend(c3);
  const tit = await titulares.crear({
    nombre: 'Herrera, Sofía', dni: '30123456', cuit: '27301234568', fechaNacimiento: '1985-06-20', condicionIva: 'Consumidor final', estadoCivil: 'Soltero/a',
    profesion: 'Docente', calle: 'Zelarrayán', numero: '1450', codigoPostal: '8000', localidad: 'Bahía Blanca', provincia: 'Buenos Aires',
    celular: '2914669900', consentimientoEmail: true, consentimientoTelefono: true,
  }, vc3);
  await clientes.informarVenta(c3.id, {
    unidad: 'Sedán 1.6 LT blanco', titulares: [{ titularId: tit.id, rol: 'Comprador', porcentaje: 100, acceso: tit.acceso }],
    // Hoja de preventa: la unidad sale del stock (con su precio de lista); lo que paga da precio de venta + gastos.
    preventa: {
      unidad: { stockTipo: '0km', stockId: ceroKm[0].id, marca: 'Demo' }, precioVenta: Number(ceroKm[0].precio) - 500000,
      gastos: { flete: 300000, formularios: 100000, patentamiento: 600000 },
      pagos: { contadoInmediato: 2000000, financiacion: Number(ceroKm[0].precio) - 500000 + 1000000 - 2000000, financiacionTipo: 'Prendario' },
      financiacion: { entidad: 'Banco de ejemplo', cuotas: 24 }, patenta: 'Concesionaria',
    },
  }, vc3);
  // Seña en Caja: reserva el 0km y le avisa al cliente por WhatsApp (simulado sin credenciales de Meta).
  await caja.registrarPago({ clienteId: c3.id, concepto: 'Seña', monto: 2000000, medio: 'Transferencia', unidadTipo: '0km', unidadId: ceroKm[0].id, observaciones: 'Transfirió desde su cuenta del Banco Nación. Saldo con crédito prendario.' }, u.caja);
  await clientes.seguimiento(c2.id, { tipo: 'WHATSAPP', detalle: 'Pidió financiación para la pick-up, le paso opciones.', proximaAccion: 'Enviar simulación de crédito', proximoContacto: manana }, await vend(c2));

  // Cliente que vuelve: el primer vendedor lo cerró como "no compró"; ahora lo atiende otro, que ve todo el historial.
  const d1 = await alta({ nombre: 'Diego Joaquín Oliver', telefono: '2914554833', interes: 'Hatch 1.0', tieneUsado: false, origen: 'Teléfono' });
  await clientes.seguimiento(d1.id, { tipo: 'LLAMADO', detalle: 'Solo averigua precios, todavía no decide. Le paso lista de precios.', proximaAccion: 'Volver a llamar', proximoContacto: manana }, await vend(d1));
  await clientes.noCompro(d1.id, { motivo: 'Postergó la compra', comentario: 'Solo averigua, vuelve el año que viene.' }, await vend(d1));
  const otroVendedor = (await Usuario.findAll({ where: { rol: 'vendedor' } })).find((x) => x.id !== d1.vendedorId);
  const d2 = await clientes.crear({ nombre: 'Diego Joaquín Oliver', telefono: '2914554833', interes: 'SUV 1.2 Turbo', tieneUsado: false, origen: 'Web', vendedorId: otroVendedor.id }, u.gerente);
  await clientes.seguimiento(d2.id, { tipo: 'WHATSAPP', detalle: 'Volvió a consultar, ahora por la SUV. Le mando fotos y precio.', proximaAccion: 'Realizar seguimiento', proximoContacto: manana }, await vend(d2));
  // Un seguimiento que quedó vencido, para ver los atrasados en el calendario.
  await Cliente.update({ proximoContacto: new Date(Date.now() - 3 * 24 * 3600 * 1000) }, { where: { id: d2.id } });
  // Lead nuevo que ya había consultado antes con otro vendedor: "Ver coincidencia" muestra esa gestión.
  const v1 = await alta({ nombre: 'Víctor Guardiola', telefono: '2916423853', interes: 'Pick-up 4x4', tieneUsado: false, origen: 'Salón' });
  await clientes.seguimiento(v1.id, { tipo: 'VISITA', detalle: 'Vino al salón, le coticé la pick-up. Lo piensa con la familia.', proximaAccion: 'Llamar', proximoContacto: manana }, await vend(v1));
  await clientes.noCompro(v1.id, { motivo: 'Compró en otra agencia', comentario: 'Consiguió mejor precio en otra agencia.' }, await vend(v1));
  const otroV = (await Usuario.findAll({ where: { rol: 'vendedor' } })).find((x) => x.id !== v1.vendedorId);
  await clientes.crear({ nombre: 'Víctor Guardiola', telefono: '2916423853', interes: 'Pick-up 4x4', tieneUsado: false, origen: 'Salón', vendedorId: otroV.id }, u.gerente);

  // Lead que entró solo por un formulario de Instagram (Meta Lead Ads), con campaña y anuncio.
  await leads.ingresarLead({
    nombre: 'Rocío Paz', telefono: '2914112233', email: 'rocio.paz@mail.com', origen: 'Instagram',
    consulta: { plataforma: 'Instagram', campana: 'SUV 0km diciembre', conjunto: 'Bahía 25-45', anuncio: 'Video SUV Premier', producto: 'SUV 1.2 Turbo', mensaje: '¿Tienen financiación en cuotas fijas?' },
  }, 'Meta Lead Ads');
  // Presupuesto, prueba de manejo agendada y un archivo adjunto del cliente que vuelve.
  await gestiones.crearPresupuesto(d2.id, {
    unidadTipo: '0km', items: ceroKm.slice(0, 2).map((x) => ({ unidadId: x.id })), anticipo: 15000000, tipoOperacion: 'Contado y financiado',
    condiciones: 'Saldo con crédito prendario a 24 meses. Entrega estimada en 15 días.', usadoCliente: null,
  }, await vend(d2));
  const pasado = new Date(Date.now() + 2 * 24 * 3600 * 1000); pasado.setHours(11, 0, 0, 0);
  await gestiones.agendarPrueba(d2.id, { unidad: 'SUV 1.2 Turbo Premier', fecha: pasado.toISOString(), observaciones: 'Viene con la esposa' }, await vend(d2));
  await gestiones.subirAdjuntos(d2.id, [{ buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'), size: 44, originalname: 'dni.pdf' }], ['DNI (frente y dorso)'], await vend(d2));

  // Un lead que lleva más de una hora sin atender: aparece en "Demorados en la atención".
  await Cliente.update({ asignadoEn: new Date(Date.now() - 2 * 3600 * 1000) }, { where: { nombre: 'Ramiro Díaz' } });

  // Financiación (la actualiza Gerencia) y dos conversaciones de ejemplo del asistente de WhatsApp.
  await LineaFinanciacion.bulkCreate([
    { nombre: 'Prendario 24 meses', tipo: 'Crédito prendario', entidad: 'Banco Demo', tna: 52, cuotasMax: 24, porcentajeMax: 60, aplicaA: 'ambos', actualizadaPor: 'Gerente Demo' },
    { nombre: 'Prendario 0km tasa fija', tipo: 'Crédito prendario', entidad: 'Financiera Demo', tna: 39.9, cuotasMax: 48, porcentajeMax: 70, aplicaA: '0km', actualizadaPor: 'Gerente Demo' },
  ]);
  const hace = (min) => new Date(Date.now() - min * 60 * 1000);
  const conversacion = async (cliente, mensajes) => {
    for (const [i, [quien, texto]] of mensajes.entries()) {
      await MensajeWA.create({
        direccion: quien === 'c' ? 'entrante' : 'saliente', telefono: cliente.telefonoNormalizado, clienteId: cliente.id, texto,
        estado: quien === 'c' ? 'recibido' : 'leido', autor: quien === 'c' ? null : 'Asistente', waId: `wamid.demo.${cliente.id}.${i}`,
        createdAt: hace((mensajes.length - i) * 3),
      });
    }
  };
  const ia1 = await Cliente.create({
    nombre: 'Romina Sosa', telefono: '+5492914556677', telefonoNormalizado: '5492914556677', origen: 'WhatsApp', estado: 'Lead nuevo', tieneUsado: true,
    usadoModelo: 'Gol Trend 2017', asistente: 'ia', puntaje: 55, puntajeMotivo: 'Busca SUV, entrega usado; todavía no definió plazo.', interes: 'SUV',
    calificacion: { busca: 'SUV', formaPago: 'Usado + financiación', usado: { modelo: 'Gol Trend', anio: 2017, km: 98000 } },
    ultimoMensajeEn: hace(6), cargadoPor: 'Asistente', seguimientosIA: 0, proximoSeguimientoIA: new Date(Date.now() + 2 * 24 * 3600 * 1000),
  });
  await conversacion(ia1, [
    ['c', 'Hola! Vi la publicación, quería saber qué SUV tienen'],
    ['a', '¡Hola Romina! Tenemos una SUV 1.2 Turbo Premier 0km a $45.900.000 y una SUV 1.6 2021 usada. ¿Buscás 0km o usada?'],
    ['c', 'Puede ser usada. Tengo un Gol Trend 2017 para entregar'],
    ['a', 'Buenísimo. ¿Cuántos kilómetros tiene el Gol? ¿Y pensás financiar una parte?'],
    ['c', '98 mil km. Sí, financiaría el resto'],
    ['a', 'Perfecto. Con el Gol como parte de pago, el resto se puede financiar hasta en 24 cuotas (sujeto a aprobación). ¿Para cuándo lo necesitarías?'],
  ]);
  const ia2 = await Cliente.create({
    nombre: 'Diego Ferreyra', telefono: '+5492914778899', telefonoNormalizado: '5492914778899', origen: 'WhatsApp', estado: 'Próximo a vender', tieneUsado: false,
    asistente: 'vendedor', puntaje: 85, puntajeMotivo: 'Quiere la pick-up, paga contado, compra este mes.', interes: 'Pick-up 2.8',
    calificacion: { busca: 'Pick-up 2.8 4x4', formaPago: 'Contado', plazo: 'Este mes' }, vendedorId: Object.values(u).find((x) => x.rol === 'vendedor').id,
    asignadoEn: hace(20), derivadoEn: hace(20), resumenIA: 'Quiere la pick-up 2.8 4x4, paga contado y compra este mes. Pidió venir el sábado a verla.',
    proximoContacto: hace(-60), proximaAccion: 'Contactar: lo derivó el asistente', ultimoMensajeEn: hace(25), cargadoPor: 'Asistente',
  });
  await conversacion(ia2, [
    ['c', 'Buenas, ¿la pick-up 2.8 4x4 está disponible?'],
    ['a', '¡Hola Diego! Sí, la tenemos disponible a $52.400.000. ¿Cómo pensás pagarla?'],
    ['c', 'Contado. ¿Puedo ir el sábado a verla?'],
    ['a', '¡Claro! Te paso con un asesor del equipo para coordinar la visita. Te escribe en un rato.'],
  ]);
  await Evento.create({ clienteId: ia2.id, tipo: 'SISTEMA', autor: 'Asistente', detalle: `Derivado por el asistente: ${ia2.resumenIA}` });

  console.log(`\nDatos de prueba cargados. Contraseña de todos: ${CLAVE}`);
  for (const [rol, , email] of USUARIOS) console.log(`  ${rol.padEnd(10)} ${email}`);
  console.log('');
  await sequelize.close();
})().catch((e) => { console.error(e); process.exit(1); });
