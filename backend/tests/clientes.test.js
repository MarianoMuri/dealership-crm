const request = require('supertest');
const { sequelize, Cliente, Unidad, Evento, Alerta, Auditoria } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);

let recepcion; let gerente; let lucas; let sofia; let caja;
const enUnaHora = () => new Date(Date.now() + 3600 * 1000).toISOString();

beforeEach(async () => {
  await sequelize.sync({ force: true });
  recepcion = await crearUsuario('recepcion', 'Paula Vega');
  gerente = await crearUsuario('gerente', 'Marcelo Ríos');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  caja = await crearUsuario('caja', 'Andrea López');
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.${Math.random()}` }] }) });
});
afterAll(() => sequelize.close());

// Titular con todos los datos para patentar (lo pide "Vendido").
const titularCompleto = async (quien, extra = {}) => (await api().post('/api/titulares').set('Authorization', quien.auth).send({
  nombre: 'Martín Rodríguez', dni: '30111222', cuit: '20301112220', fechaNacimiento: '1983-05-10', condicionIva: 'Consumidor final', estadoCivil: 'Soltero/a',
  calle: 'Alsina', numero: '120', codigoPostal: '8000', localidad: 'Bahía Blanca', provincia: 'Buenos Aires', celular: '2914551201', ...extra,
})).body.titular;

// Hoja de preventa mínima (la pide "Vendido").
const PREVENTA = { unidad: { marca: 'Fiat', modelo: 'Strada Volcano' }, precioLista: 30000000, precioVenta: 30000000, pagos: { contadoInmediato: 30000000 }, patenta: 'Concesionaria' };

const alta = (datos = {}, quien = recepcion) => api().post('/api/clientes').set('Authorization', quien.auth).send({
  nombre: 'Martín Rodríguez', telefono: '2914551201', origen: 'Salón', tieneUsado: false, ...datos,
});

describe('alta de clientes', () => {
  test('Recepción carga el cliente y el sistema lo asigna; queda en el historial', async () => {
    const res = await alta({ interes: 'Cronos Drive' });
    expect(res.status).toBe(201);
    expect(res.body.cliente).toMatchObject({ nombre: 'Martín Rodríguez', estado: 'Lead nuevo', origen: 'Salón', cargadoPor: 'Paula Vega' });
    expect(['Lucas Gómez', 'Sofía Díaz']).toContain(res.body.cliente.vendedor.nombre);
    expect(res.body.cliente.telefonoNormalizado).toBeUndefined();
    expect(await Evento.count({ where: { clienteId: res.body.cliente.id } })).toBe(1);
    expect(await Auditoria.count({ where: { accion: 'Alta de cliente' } })).toBe(1);
  });

  test('la pregunta del usado es obligatoria, y si dice que sí, la patente también', async () => {
    const sinRespuesta = await api().post('/api/clientes').set('Authorization', recepcion.auth).send({ nombre: 'Ana López', telefono: '2914001111', origen: 'Web' });
    expect(sinRespuesta.status).toBe(400);
    expect(sinRespuesta.body.error).toMatch(/usado/);
    expect((await alta({ tieneUsado: true, usadoModelo: 'Gol 2018' })).body.error).toMatch(/patente/);
    expect((await alta({ tieneUsado: true, usadoPatente: 'XYZ', usadoModelo: 'Gol 2018' })).status).toBe(400);
    const ok = await alta({ tieneUsado: true, usadoPatente: 'ac512kd', usadoModelo: 'Gol Trend 2017' });
    expect(ok.body.cliente.usadoPatente).toBe('AC 512 KD');
  });

  test('el teléfono tiene que ser un celular válido', async () => {
    expect((await alta({ telefono: '455-1201' })).status).toBe(400);
  });

  test('el celular se carga con 10 números: sin 0, sin 15 y sin espacios, guiones ni puntos', async () => {
    const error = async (telefono) => (await alta({ telefono })).body.error;
    expect((await alta({ telefono: '2915145142' })).status).toBe(201);
    expect(await error('02915145142')).toBe('El celular va sin el 0 adelante: característica sin 0 + número. Ej.: 2915145142.');
    expect(await error('0291155145142')).toBe('El celular va sin el 0 adelante: característica sin 0 + número. Ej.: 2915145142.');
    expect(await error('291155145142')).toBe('El celular va sin el 15. Ej.: 2915145142.');
    expect(await error('291 5145142')).toBe('El celular va solo con números, sin espacios, guiones, puntos ni +. Ej.: 2915145142.');
    expect(await error('291514-5142')).toBe('El celular va solo con números, sin espacios, guiones, puntos ni +. Ej.: 2915145142.');
    expect(await error('291.514.5142')).toMatch(/solo con números/);
    expect(await error('5492915145142')).toBe('El celular va sin el 54 ni el 9 del código de país. Ej.: 2915145142.');
    expect(await error('29151451')).toBe('El celular tiene que tener 10 números (característica sin 0 + número sin 15); tiene 8. Ej.: 2915145142.');
    expect(await error('')).toMatch(/obligatorio/);
  });

  test('asignación por turnos pareja entre vendedores activos', async () => {
    const asignados = [];
    for (let i = 0; i < 6; i++) {
      const r = await alta({ nombre: `Cliente ${i}`, telefono: `29145512${String(i).padStart(2, '0')}` });
      asignados.push(r.body.cliente.vendedor.nombre);
    }
    expect(asignados.filter((n) => n === 'Lucas Gómez')).toHaveLength(3);
    expect(asignados.filter((n) => n === 'Sofía Díaz')).toHaveLength(3);
    for (let i = 1; i < 6; i++) expect(asignados[i]).not.toBe(asignados[i - 1]);
  });

  test('un vendedor desactivado no recibe clientes', async () => {
    await sofia.u.update({ activo: false });
    for (let i = 0; i < 3; i++) {
      expect((await alta({ nombre: `Cliente ${i}`, telefono: `29145513${i}0` })).body.cliente.vendedor.nombre).toBe('Lucas Gómez');
    }
  });

  test('cliente repetido: no se reasigna, avisa quién lo atiende', async () => {
    const a = await alta();
    const b = await alta({ nombre: 'Martin Rodriguez', telefono: '2914551201' });
    expect(b.status).toBe(409);
    expect(b.body.error).toContain(a.body.cliente.vendedor.nombre);
    expect(b.body.clienteId).toBe(a.body.cliente.id);
  });

  test('el Gerente puede elegir vendedor; Recepción no', async () => {
    const g = await alta({ vendedorId: sofia.u.id }, gerente);
    expect(g.body.cliente.vendedor.nombre).toBe('Sofía Díaz');
    const r = await alta({ nombre: 'Otro Cliente', telefono: '2914002222', vendedorId: sofia.u.id });
    expect(r.status).toBe(201); // se ignora el pedido y se asigna por turno
  });

  test('todos cargan clientes; lo que carga el vendedor le queda a él', async () => {
    const r = await alta({ vendedorId: sofia.u.id }, lucas);
    expect(r.status).toBe(201);
    expect(r.body.cliente.vendedorId).toBe(lucas.u.id);
    const ev = await Evento.findOne({ where: { clienteId: r.body.cliente.id } });
    expect(ev.detalle).toMatch(/Lo cargó el vendedor Lucas Gómez y le quedó asignado/);
    // Mismo celular: si es suyo, lo manda a la ficha; si es de otro, a Recepción (sin ver los datos del otro).
    const propio = await alta({}, lucas);
    expect(propio.status).toBe(409);
    expect(propio.body.error).toMatch(/ya es tu cliente/);
    const ajeno = await alta({}, sofia);
    expect(ajeno.status).toBe(409);
    expect(ajeno.body.error).toMatch(/ya es cliente de Lucas Gómez\. Pedile a Recepción/);
    expect(ajeno.body.coincidencia).toBeUndefined();
    // Caja también carga: se reparte por turno.
    const deCaja = await alta({ nombre: 'Rosa Paz', telefono: '2914771100' }, caja);
    expect(deCaja.status).toBe(201);
    const evCaja = await Evento.findOne({ where: { clienteId: deCaja.body.cliente.id } });
    expect(evCaja.detalle).toMatch(/Lo cargó Caja \(Andrea López\) y se asignó a/);
  });
});

describe('qué ve y qué puede editar cada uno', () => {
  let cLucas; let cSofia;
  beforeEach(async () => {
    cLucas = (await alta({ vendedorId: lucas.u.id, tieneUsado: true, usadoPatente: 'AB123CD', usadoModelo: 'Onix 2019' }, gerente)).body.cliente;
    cSofia = (await alta({ nombre: 'Laura Fernández', telefono: '2914338890', vendedorId: sofia.u.id }, gerente)).body.cliente;
  });

  test('el vendedor solo ve sus clientes', async () => {
    const lista = await api().get('/api/clientes').set('Authorization', lucas.auth);
    expect(lista.body.clientes.map((c) => c.id)).toEqual([cLucas.id]);
    expect((await api().get(`/api/clientes/${cSofia.id}`).set('Authorization', lucas.auth)).status).toBe(404);
    expect((await api().get('/api/clientes').set('Authorization', gerente.auth)).body.total).toBe(2);
    const busca = await api().get('/api/clientes?q=laura').set('Authorization', gerente.auth);
    expect(busca.body.clientes.map((c) => c.nombre)).toEqual(['Laura Fernández']);
    expect((await api().get('/api/clientes?q=laura').set('Authorization', lucas.auth)).body.total).toBe(0);
  });

  test('el vendedor no puede cambiar el teléfono ni quitar el usado declarado', async () => {
    expect((await api().patch(`/api/clientes/${cLucas.id}`).set('Authorization', lucas.auth).send({ telefono: '2914999999' })).status).toBe(403);
    expect((await api().patch(`/api/clientes/${cLucas.id}`).set('Authorization', lucas.auth).send({ tieneUsado: false })).status).toBe(403);
    expect((await api().patch(`/api/clientes/${cLucas.id}`).set('Authorization', lucas.auth).send({ usadoPatente: 'AA000AA' })).status).toBe(403);
    expect((await api().patch(`/api/clientes/${cLucas.id}`).set('Authorization', lucas.auth).send({ interes: 'Pulse Audace' })).status).toBe(200);
  });

  test('el vendedor sí puede declarar un usado que el cliente no había mencionado', async () => {
    const r = await api().patch(`/api/clientes/${cSofia.id}`).set('Authorization', sofia.auth).send({ tieneUsado: true, usadoPatente: 'AE220PL', usadoModelo: 'Onix 2019' });
    expect(r.status).toBe(200);
    expect(r.body.cliente).toMatchObject({ tieneUsado: true, usadoPatente: 'AE 220 PL' });
  });

  test('Gerencia reasigna y quita el usado, y queda registrado', async () => {
    const r = await api().patch(`/api/clientes/${cLucas.id}`).set('Authorization', gerente.auth).send({ vendedorId: sofia.u.id, tieneUsado: false });
    expect(r.status).toBe(200);
    const a = await Auditoria.findOne({ where: { accion: 'Cliente editado' } });
    expect(a.detalle).toMatch(/quitó el usado declarado AB 123 CD/);
    expect(a.detalle).toMatch(/reasignado a Sofía Díaz/);
    expect((await api().patch(`/api/clientes/${cSofia.id}`).set('Authorization', lucas.auth).send({ vendedorId: lucas.u.id })).status).toBe(404);
  });
});

describe('seguimiento, no compró y venta informada', () => {
  let c;
  beforeEach(async () => {
    c = (await alta({ vendedorId: lucas.u.id, tieneUsado: true, usadoPatente: 'AD117MN', usadoModelo: 'Fiesta 2018' }, gerente)).body.cliente;
  });
  const seguir = (datos, quien = lucas) => api().post(`/api/clientes/${c.id}/seguimientos`).set('Authorization', quien.auth).send(datos);

  test('el seguimiento exige detalle y próxima acción futura, y pasa el lead a seguimiento', async () => {
    expect((await seguir({ tipo: 'LLAMADO', detalle: 'corto', proximoContacto: enUnaHora() })).status).toBe(400);
    expect((await seguir({ tipo: 'LLAMADO', detalle: 'Le pasé cotización del Cronos', proximoContacto: '2020-01-01T10:00:00Z' })).status).toBe(400);
    const ok = await seguir({ tipo: 'WHATSAPP', detalle: 'Le pasé cotización del Cronos', proximoContacto: enUnaHora(), proximaAccion: 'Llamar para cerrar' });
    expect(ok.status).toBe(201);
    expect(ok.body.cliente).toMatchObject({ estado: 'En seguimiento', proximaAccion: 'Llamar para cerrar' });
    expect(ok.body.cliente.primerContactoEn).toBeTruthy();
  });

  test('al atenderlo, el vendedor marca qué le interesa: una unidad del stock o "Otro"', async () => {
    const base = { tipo: 'LLAMADO', detalle: 'Lo llamé, quiere ver opciones', proximoContacto: enUnaHora() };
    expect((await seguir({ ...base, interesTipo: 'Moto' })).status).toBe(400);
    expect((await seguir({ ...base, interesTipo: '0km' })).body.error).toMatch(/Elegí la unidad 0km/);
    const ok = await seguir({ ...base, interesTipo: 'Usado', interes: 'Etios 2019 · AE 774 ZX' });
    expect(ok.body.cliente).toMatchObject({ interesTipo: 'Usado', interes: 'Etios 2019 · AE 774 ZX' });
    const ev = (await api().get(`/api/clientes/${c.id}`).set('Authorization', lucas.auth)).body.eventos[0];
    expect(ev.detalle).toMatch(/Interesado en: Usado · Etios 2019/);
    // "Sin definir" no borra lo que ya había
    const sd = await seguir({ ...base, interesTipo: 'Sin definir' });
    expect(sd.body.cliente).toMatchObject({ interesTipo: 'Sin definir', interes: 'Etios 2019 · AE 774 ZX' });
  });

  test('otro vendedor no puede registrar seguimientos de un cliente ajeno', async () => {
    expect((await seguir({ tipo: 'LLAMADO', detalle: 'Intento de seguimiento ajeno', proximoContacto: enUnaHora() }, sofia)).status).toBe(404);
  });

  test('"no compró" exige motivo; con usado declarado genera alerta para llamarlo', async () => {
    const nc = (datos) => api().post(`/api/clientes/${c.id}/no-compro`).set('Authorization', lucas.auth).send(datos);
    expect((await nc({})).status).toBe(400);
    expect((await nc({ motivo: 'Otro' })).body.error).toMatch(/explicá/);
    const ok = await nc({ motivo: 'Precio', comentario: 'Consiguió mejor precio' });
    expect(ok.body.cliente).toMatchObject({ estado: 'No compró', motivoNoCompra: 'Precio' });
    const alerta = await Alerta.findOne({ where: { tipo: 'No vendido con usado declarado' } });
    expect(alerta.detalle).toMatch(/Fiesta 2018 \(AD 117 MN\)/);
    expect(alerta.detalle).toMatch(/Lucas Gómez/);
    // Un cliente cerrado no admite más seguimientos
    expect((await seguir({ tipo: 'LLAMADO', detalle: 'Volví a llamar al cliente', proximoContacto: enUnaHora() })).status).toBe(400);
  });

  test('Vendido: unidad obligatoria, fecha del momento o la que elija (nunca futura) y observaciones', async () => {
    const t = await titularCompleto(lucas);
    const tit = [{ titularId: t.id, rol: 'Comprador', porcentaje: 100, acceso: t.acceso }];
    const vender = (body) => api().post(`/api/clientes/${c.id}/venta-informada`).set('Authorization', lucas.auth).send({ titulares: tit, preventa: PREVENTA, ...body });
    expect((await vender({})).body.error).toMatch(/Elegí la unidad vendida/);
    expect((await vender({ unidad: 'Onix', fecha: new Date(Date.now() + 86400000).toISOString() })).body.error).toMatch(/no puede ser futura/);
    await sequelize.query('UPDATE clientes SET "createdAt" = :d WHERE id = :id', { replacements: { d: new Date(Date.now() - 86400000), id: c.id } });
    expect((await vender({ unidad: 'Onix', fecha: new Date(Date.now() - 3 * 86400000).toISOString() })).body.error).toMatch(/anterior al alta/);
    const ayer = new Date(Date.now() - 2 * 3600 * 1000);
    const v = await vender({ tipo: 'Usado', unidad: 'Etios 2019 · AE 774 ZX', fecha: ayer.toISOString(), observaciones: 'Paga con transferencia el lunes' });
    expect(v.body.cliente).toMatchObject({ estado: 'Venta informada', interes: 'Etios 2019 · AE 774 ZX', interesTipo: 'Usado' });
    const evs = (await api().get(`/api/clientes/${c.id}`).set('Authorization', lucas.auth)).body.eventos.map((e) => e.detalle);
    expect(evs).toContain('Titulares: Martín Rodríguez (comprador, 100 %).');
    const ev = evs.find((e) => e.startsWith('Vendido'));
    expect(ev).toMatch(/^Vendido \(Usado\) · Etios 2019 · AE 774 ZX · fecha de venta .+ · Paga con transferencia el lunes\. Pendiente de seña en Caja\.$/);
  });

  test('la venta informada no cierra la venta: la confirma la seña en Caja', async () => {
    const t = await titularCompleto(lucas);
    const v = await api().post(`/api/clientes/${c.id}/venta-informada`).set('Authorization', lucas.auth).send({ unidad: 'Strada Volcano Negro', preventa: PREVENTA, titulares: [{ titularId: t.id, rol: 'Comprador', porcentaje: 100, acceso: t.acceso }] });
    expect(v.body.cliente.estado).toBe('Venta informada');
    const strada = await Unidad.create({ vin: '8AP359A1DTU123458', motor: 'M1', modelo: 'Strada', version: 'Volcano', color: 'Negro', precio: 31800000, estado: 'Disponible' });
    await api().post('/api/pagos').set('Authorization', caja.auth)
      .send({ clienteId: c.id, concepto: 'Seña', monto: 1000000, medio: 'Transferencia', unidadTipo: '0km', unidadId: strada.id });
    expect((await Cliente.findByPk(c.id)).estado).toBe('Reservado');
    const eventos = (await api().get(`/api/clientes/${c.id}`).set('Authorization', lucas.auth)).body.eventos.map((e) => e.detalle);
    expect(eventos.some((d) => /Venta informada → Reservado/.test(d))).toBe(true);
  });
});

describe('tablero del vendedor', () => {
  test('agrupa leads y seguimientos como en el prototipo', async () => {
    const mk = (n, extra) => Cliente.create({ nombre: n, telefono: '2914000000', telefonoNormalizado: `549291${Math.floor(Math.random() * 1e7)}`, origen: 'Web', vendedorId: lucas.u.id, asignadoEn: new Date(), ...extra });
    await mk('Demorado', { asignadoEn: new Date(Date.now() - 3 * 3600 * 1000) });
    await mk('Reciente', { origen: 'Salón' });
    await mk('Atrasado', { estado: 'En seguimiento', proximoContacto: new Date(Date.now() - 86400000) });
    await mk('Más tarde', { estado: 'En seguimiento', proximoContacto: new Date(Date.now() + 2 * 86400000) });
    await mk('Cerrado', { estado: 'Vendido' });
    await mk('Perdido', { estado: 'No compró' });
    await Cliente.create({ nombre: 'De Sofía', telefono: '2914000001', telefonoNormalizado: '5492914000001', vendedorId: sofia.u.id, estado: 'Vendido' });
    await Cliente.create({ nombre: 'De Sofía 2', telefono: '2914000002', telefonoNormalizado: '5492914000002', vendedorId: sofia.u.id, estado: 'Entregado' });

    const t = (await api().get('/api/tablero').set('Authorization', lucas.auth)).body;
    expect(t.leadsNuevos.cantidad).toBe(2);
    expect(t.leadsNuevos.demorados.clientes.map((c) => c.nombre)).toEqual(['Demorado']);
    expect(t.leadsNuevos.derivadosRecientemente.clientes.map((c) => c.nombre)).toEqual(['Reciente']);
    expect(t.leadsNuevos.recepcion).toBeUndefined();
    expect(t.enSeguimiento.atrasados.clientes.map((c) => c.nombre)).toEqual(['Atrasado']);
    expect(t.enSeguimiento.proximosDias.clientes.map((c) => c.nombre)).toEqual(['Más tarde']);
    expect(t).toMatchObject({ vendidos: 1, noCompraron: 1, posicion: 2 });
    expect(t.ranking[0]).toMatchObject({ nombre: 'Sofía Díaz', ventas: 2 });

    // Recepción (y Gerencia sin elegir vendedor) ve la suma de todos los vendedores
    await Cliente.create({ nombre: 'Lead de Sofía', telefono: '2914000003', telefonoNormalizado: '5492914000003', vendedorId: sofia.u.id, estado: 'Lead nuevo', asignadoEn: new Date() });
    const tt = (await api().get('/api/tablero').set('Authorization', recepcion.auth)).body;
    expect(tt).toMatchObject({ todos: true, vendidos: 3, noCompraron: 1 });
    expect(tt.ranking).toBeUndefined(); // Recepción no ve el ranking
    expect(tt.leadsNuevos.cantidad).toBe(3);
    expect(tt.leadsNuevos.derivadosRecientemente.clientes.map((c) => [c.nombre, c.vendedor.nombre]).sort()).toEqual([['Lead de Sofía', 'Sofía Díaz'], ['Reciente', 'Lucas Gómez']]);
    expect(tt.enSeguimiento.cantidad).toBe(2);
    expect((await api().get('/api/tablero').set('Authorization', gerente.auth)).body.leadsNuevos.cantidad).toBe(3);

    // No vendidos: agrupados por mes, con datos del cliente, motivo y último evento
    await Cliente.create({ nombre: 'No compró hoy', telefono: '2914000004', telefonoNormalizado: '5492914000004', vendedorId: lucas.u.id, estado: 'No compró', motivoNoCompra: 'Precio', cerradoEn: new Date(), email: 'a@b.com' });
    await Cliente.create({ nombre: 'No compró hace 3 meses', telefono: '2914000005', telefonoNormalizado: '5492914000005', vendedorId: lucas.u.id, estado: 'No compró', motivoNoCompra: 'Otro', cerradoEn: new Date(Date.now() - 95 * 86400000) });
    const nv = (await api().get('/api/tablero').set('Authorization', lucas.auth)).body.noVendidos;
    expect(nv.cantidad).toBe(1);
    expect(nv.meses[0].clientes[0]).toMatchObject({ nombre: 'No compró hoy', motivo: 'Precio', email: 'a@b.com', vendedor: { nombre: 'Lucas Gómez' } });
    const desde = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
    const hasta = new Date().toISOString().slice(0, 10);
    const rango = (await api().get(`/api/tablero/no-vendidos?desde=${desde}&hasta=${hasta}`).set('Authorization', lucas.auth)).body;
    expect(rango.cantidad).toBe(2);
    expect(rango.meses.length).toBe(2);
    expect((await api().get(`/api/tablero/no-vendidos?desde=${hasta}&hasta=${desde}`).set('Authorization', lucas.auth)).status).toBe(400);
    expect((await api().get('/api/tablero/no-vendidos').set('Authorization', caja.auth)).status).toBe(403);
    expect((await api().get('/api/tablero/no-vendidos').set('Authorization', sofia.auth)).body.cantidad).toBe(0); // solo los suyos

    // Próximos a ser vendidos: separados de seguimiento, con los mismos grupos
    await Cliente.create({ nombre: 'Próximo atrasado', telefono: '2914000006', telefonoNormalizado: '5492914000006', vendedorId: lucas.u.id, estado: 'Próximo a vender', proximoContacto: new Date(Date.now() - 3600000) });
    await Cliente.create({ nombre: 'Reservado sin fecha', telefono: '2914000007', telefonoNormalizado: '5492914000007', vendedorId: lucas.u.id, estado: 'Reservado' });
    // Vendidos por mes, con la fecha de la factura
    await Cliente.create({ nombre: 'Vendido hoy', telefono: '2914000008', telefonoNormalizado: '5492914000008', vendedorId: lucas.u.id, estado: 'Vendido', vendidoEn: new Date(), interes: 'Tracker LTZ' });
    const t2 = (await api().get('/api/tablero').set('Authorization', lucas.auth)).body;
    expect(t2.proximos.atrasados.clientes.map((c) => c.nombre)).toEqual(['Próximo atrasado']);
    expect(t2.proximos.sinFecha.clientes.map((c) => c.nombre)).toEqual(['Reservado sin fecha']);
    expect(t2.enSeguimiento.atrasados.clientes.map((c) => c.nombre)).toEqual(['Atrasado']); // no se mezclan
    expect(t2.vendidosPorMes.meses[0].clientes[0]).toMatchObject({ nombre: 'Vendido hoy', interes: 'Tracker LTZ', estado: 'Vendido' });
    expect((await api().get(`/api/tablero/vendidos?desde=${desde}&hasta=${hasta}`).set('Authorization', lucas.auth)).body.cantidad).toBe(1);
  });

  test('el Gerente elige de qué vendedor ver el tablero; Caja no tiene tablero', async () => {
    expect((await api().get('/api/tablero?vendedorId=99999').set('Authorization', gerente.auth)).status).toBe(400);
    expect((await api().get(`/api/tablero?vendedorId=${sofia.u.id}`).set('Authorization', gerente.auth)).status).toBe(200);
    expect((await api().get('/api/tablero').set('Authorization', caja.auth)).status).toBe(403);
    // Un vendedor no puede pedir el tablero de otro: se ignora el parámetro
    const t = (await api().get(`/api/tablero?vendedorId=${sofia.u.id}`).set('Authorization', lucas.auth)).body;
    expect(t.posicion).toBeGreaterThan(0);
  });
});
