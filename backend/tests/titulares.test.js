const request = require('supertest');
const { sequelize, Cliente, CambioTitular, Auditoria } = require('../src/db');
const { crearApp } = require('../src/app');
const { crearUsuario } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const get = (q, url) => api().get(url).set('Authorization', q.auth);
const post = (q, url, body) => api().post(url).set('Authorization', q.auth).send(body);
const patch = (q, url, body) => api().patch(url).set('Authorization', q.auth).send(body);
const put = (q, url, body) => api().put(url).set('Authorization', q.auth).send(body);

const datos = (extra = {}) => ({
  nombre: 'Pérez, Juan Carlos', dni: '28.444.555', cuit: '20-28444555-5', fechaNacimiento: '1980-03-15', condicionIva: 'Consumidor final',
  estadoCivil: 'Soltero/a', profesion: 'Comerciante', calle: 'Alsina', numero: '120', codigoPostal: '8000', localidad: 'Bahía Blanca',
  provincia: 'Buenos Aires', celular: '291 455-1201', email: 'JUAN@mail.com', ...extra,
});

let admin; let lucas; let sofia; let cliente;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  admin = await crearUsuario('admin', 'Ana Administración');
  lucas = await crearUsuario('vendedor', 'Lucas Gómez');
  sofia = await crearUsuario('vendedor', 'Sofía Díaz');
  cliente = await Cliente.create({ nombre: 'Juan Pérez', telefono: '291 455-1201', telefonoNormalizado: '5492914551201', estado: 'En seguimiento', vendedorId: lucas.u.id });
});
afterAll(() => sequelize.close());

describe('titulares', () => {
  test('se crea una sola vez: DNI y CUIT/CUIL no se duplican', async () => {
    const r = await post(lucas, '/api/titulares', datos());
    expect(r.status).toBe(201);
    expect(r.body.titular).toMatchObject({ dni: '28444555', cuit: '20284445555', email: 'juan@mail.com', creadoPor: 'Lucas Gómez' });
    const otra = await post(sofia, '/api/titulares', datos({ nombre: 'Otro nombre', cuit: null }));
    expect(otra.status).toBe(409);
    expect(otra.body).toMatchObject({ titularId: r.body.titular.id });
    expect(otra.body.error).toMatch(/Ya existe: Pérez, Juan Carlos/);
    expect((await post(lucas, '/api/titulares', datos({ dni: '1', cuit: null }))).status).toBe(400);
    expect((await post(lucas, '/api/titulares', datos({ dni: null, cuit: '20284445556' }))).body.error).toMatch(/CUIT\/CUIL: número inválido/);
  });

  test('buscar por DNI, CUIT o apellido: pocos resultados, solo lo necesario, y queda registrado', async () => {
    const t = (await post(lucas, '/api/titulares', datos())).body.titular;
    for (const q of ['28444555', '20-28444555-5', 'pérez', 'Juan Carlos']) {
      const r = await get(sofia, `/api/titulares/buscar?q=${encodeURIComponent(q)}`);
      expect(r.status).toBe(200);
      expect(r.body.titulares).toEqual([{ id: t.id, nombre: 'Pérez, Juan Carlos', tipo: 'Persona', dni: '28444555', cuit: '20284445555', localidad: 'Bahía Blanca', acceso: expect.any(String) }]);
    }
    expect((await get(sofia, '/api/titulares/buscar?q=pe')).status).toBe(400);
    expect((await get(sofia, '/api/titulares/buscar?q=')).status).toBe(400);
    expect(await Auditoria.count({ where: { accion: 'Búsqueda de titular' } })).toBe(4);
  });

  test('busca nombre y apellido en cualquier orden, sin importar acentos, y por celular', async () => {
    const t = (await post(lucas, '/api/titulares', datos())).body.titular;
    await post(lucas, '/api/titulares', datos({ nombre: 'Pereyra, Juana', dni: '30111333', cuit: null, celular: '011 4555-9999' }));
    const ids = async (q) => (await get(sofia, `/api/titulares/buscar?q=${encodeURIComponent(q)}`)).body.titulares.map((x) => x.nombre);
    expect(await ids('juan pérez')).toEqual(['Pérez, Juan Carlos']);
    expect(await ids('PÉREZ juan')).toEqual(['Pérez, Juan Carlos']);
    expect(await ids('juan')).toEqual(['Pereyra, Juana', 'Pérez, Juan Carlos']);
    if (sequelize.getDialect() === 'postgres') { // sin acento (la base real es PostgreSQL)
      expect(await ids('perez')).toEqual(['Pérez, Juan Carlos']);
      expect(await ids('juan perez')).toEqual(['Pérez, Juan Carlos']);
    }
    // Celular: con o sin característica, 15, 0 o +54 9.
    for (const q of ['291 455-1201', '2914551201', '+54 9 291 455 1201', '0291 15 455-1201', '4551201']) expect(await ids(q)).toEqual(['Pérez, Juan Carlos']);
    expect(await ids('1145559999')).toEqual(['Pereyra, Juana']);
    expect(t.id).toBeGreaterThan(0);
  });

  test('cada cambio queda registrado con el dato anterior y el nuevo', async () => {
    const t = (await post(lucas, '/api/titulares', datos())).body.titular;
    expect(t).toMatchObject({ consentimientoEmail: false, consentimientoTelefono: false });
    const r = await patch(admin, `/api/titulares/${t.id}`, { estadoCivil: 'Casado/a', email: 'juan.perez@mail.com', consentimientoTelefono: true, conyuge: { nombre: 'Gómez, Laura', dni: '30111222' } });
    expect(r.status).toBe(200);
    const v = await get(admin, `/api/titulares/${t.id}`);
    const cambios = v.body.cambios.map((c) => [c.etiqueta, c.antes, c.despues, c.autor]);
    expect(cambios).toEqual(expect.arrayContaining([
      ['Estado civil', 'Soltero/a', 'Casado/a', 'Ana Administración'],
      ['Mail', 'juan@mail.com', 'juan.perez@mail.com', 'Ana Administración'],
      ['Cónyuge · Nombre', null, 'Gómez, Laura', 'Ana Administración'],
      ['Cónyuge · DNI', null, '30111222', 'Ana Administración'],
      ['Consentimiento de contacto por teléfono', 'No', 'Sí', 'Ana Administración'],
    ]));
    // Sin cambios, no se registra nada.
    const antes = await CambioTitular.count();
    await patch(admin, `/api/titulares/${t.id}`, { email: 'juan.perez@mail.com' });
    expect(await CambioTitular.count()).toBe(antes);
    // El registro de cambios no se puede tocar.
    await expect(CambioTitular.destroy({ where: {} })).rejects.toThrow(/no se puede/);
  });

  test('el vendedor ve y actualiza un titular solo si está en una venta suya', async () => {
    const t = (await post(lucas, '/api/titulares', datos())).body.titular;
    // Sin el permiso de la búsqueda (o del alta) no se puede ver: no se recorre la base cambiando el número.
    expect((await get(sofia, `/api/titulares/${t.id}`)).status).toBe(404);
    expect((await get(lucas, `/api/titulares/${t.id}`)).status).toBe(404);
    expect((await get(sofia, `/api/titulares/${t.id}?acceso=${t.acceso}`)).status).toBe(404); // el permiso es de Lucas
    expect((await get(lucas, `/api/titulares/${t.id}?acceso=${t.acceso}`)).status).toBe(200);
    expect((await put(lucas, `/api/clientes/${cliente.id}/titulares`, { titulares: [{ titularId: t.id, rol: 'Comprador', porcentaje: 100 }] })).status).toBe(403);
    expect((await put(lucas, `/api/clientes/${cliente.id}/titulares`, { titulares: [{ titularId: t.id, rol: 'Comprador', porcentaje: 100, acceso: t.acceso }] })).status).toBe(200);
    expect((await get(lucas, `/api/titulares/${t.id}`)).status).toBe(200); // ya está en una venta suya
    expect((await patch(lucas, `/api/titulares/${t.id}`, { profesion: 'Docente' })).status).toBe(200);
    expect((await patch(sofia, `/api/titulares/${t.id}`, { profesion: 'X' })).status).toBe(404);
    expect((await get(admin, `/api/titulares/${t.id}`)).status).toBe(200);
  });

  test('titulares de la venta: un comprador, condóminos y porcentajes que suman 100', async () => {
    const t1 = (await post(lucas, '/api/titulares', datos())).body.titular;
    const t2 = (await post(lucas, '/api/titulares', datos({ nombre: 'Díaz, María', dni: '32555666', cuit: '27325556663' }))).body.titular;
    const url = `/api/clientes/${cliente.id}/titulares`;
    expect((await put(lucas, url, { titulares: [{ titularId: t1.id, rol: 'Comprador', porcentaje: 70, acceso: t1.acceso }, { titularId: t2.id, rol: 'Condómino', porcentaje: 20, acceso: t2.acceso }] })).body.error).toMatch(/sumar 100 % \(suman 90 %\)/);
    expect((await put(lucas, url, { titulares: [{ titularId: t1.id, rol: 'Condómino', porcentaje: 100, acceso: t1.acceso }] })).body.error).toMatch(/un comprador/);
    const ok = await put(lucas, url, { titulares: [{ titularId: t1.id, rol: 'Comprador', porcentaje: 70, acceso: t1.acceso }, { titularId: t2.id, rol: 'Condómino', porcentaje: 30, acceso: t2.acceso }] });
    expect(ok.status).toBe(200);
    expect(ok.body.titulares.map((x) => [x.titular.nombre, x.rol, x.porcentaje])).toEqual([['Pérez, Juan Carlos', 'Comprador', 70], ['Díaz, María', 'Condómino', 30]]);
    expect((await get(admin, url)).body.titulares).toHaveLength(2);
    expect((await put(sofia, url, { titulares: [] })).status).toBe(404);
  });

  test('base de clientes: orden alfabético, buscador y lo que ve cada rol', async () => {
    const z = (await post(lucas, '/api/titulares', datos({ nombre: 'Zapata, Ana', dni: '32555666', cuit: '27325556663', localidad: 'Punta Alta' }))).body.titular;
    const p = (await post(lucas, '/api/titulares', datos())).body.titular;
    await put(lucas, `/api/clientes/${cliente.id}/titulares`, { titulares: [{ titularId: p.id, rol: 'Comprador', porcentaje: 100, acceso: p.acceso }] });
    const todos = await get(admin, '/api/titulares');
    expect(todos.body.titulares.map((t) => t.nombre)).toEqual(['Pérez, Juan Carlos', 'Zapata, Ana']);
    expect(todos.body.titulares[0]).toMatchObject({ dni: '28444555', celular: '291 455-1201', compras: 1 });
    expect((await get(admin, '/api/titulares?q=punta')).body.titulares.map((t) => t.id)).toEqual([z.id]);
    expect((await get(admin, '/api/titulares?q=32555')).body.titulares.map((t) => t.id)).toEqual([z.id]);
    // El vendedor ve la lista (para saber si existe) pero los datos solo de los suyos.
    const v = (await get(sofia, '/api/titulares')).body.titulares;
    expect(v[0]).toEqual({ id: p.id, nombre: 'Pérez, Juan Carlos', tipo: 'Persona', localidad: 'Bahía Blanca', compras: 1, ultimaCompra: expect.any(String), propio: false });
    const l = (await get(lucas, '/api/titulares')).body.titulares;
    expect(l[0]).toMatchObject({ propio: true, dni: '28444555' });
    expect(l[1].dni).toBeUndefined();
    // La ficha muestra sus compras.
    const f = await get(admin, `/api/titulares/${p.id}`);
    expect(f.body.ventas).toEqual([expect.objectContaining({ clienteId: cliente.id, rol: 'Comprador', porcentaje: 100, vendedor: 'Lucas Gómez' })]);
  });

  test('para patentar hacen falta todos los datos (y el cónyuge si está casado)', async () => {
    const t = (await post(lucas, '/api/titulares', { nombre: 'Incompleto, Pedro', dni: '25111222' })).body.titular;
    const r = await put(lucas, `/api/clientes/${cliente.id}/titulares`, { titulares: [{ titularId: t.id, rol: 'Comprador', porcentaje: 100, acceso: t.acceso }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Faltan datos de Incompleto, Pedro: CUIT\/CUIL, Fecha de nacimiento/);
    const c = (await post(lucas, '/api/titulares', datos({ estadoCivil: 'Casado/a' }))).body.titular;
    const r2 = await put(lucas, `/api/clientes/${cliente.id}/titulares`, { titulares: [{ titularId: c.id, rol: 'Comprador', porcentaje: 100, acceso: c.acceso }] });
    expect(r2.body.error).toMatch(/Nombre y DNI del cónyuge/);
  });

  test('empresa: hace falta el representante o apoderado, y sus cambios quedan registrados', async () => {
    const e = (await post(lucas, '/api/titulares', {
      tipo: 'Empresa', nombre: 'Transportes del Sur SRL', cuit: '30712345671', condicionIva: 'Responsable inscripto',
      calle: 'Colón', numero: '800', codigoPostal: '8000', localidad: 'Bahía Blanca', provincia: 'Buenos Aires', telefonoFijo: '0291 455-0000',
    })).body.titular;
    const url = `/api/clientes/${cliente.id}/titulares`;
    const sin = await put(lucas, url, { titulares: [{ titularId: e.id, rol: 'Comprador', porcentaje: 100, acceso: e.acceso }] });
    expect(sin.body.error).toMatch(/Representante o apoderado \(nombre, DNI y cargo\)/);
    expect((await patch(lucas, `/api/titulares/${e.id}?acceso=${e.acceso}`, { representante: { nombre: 'López, Carlos', dni: '25111222', cuit: '20251112227', cargo: 'Socio gerente' } })).status).toBe(400);
    expect((await patch(lucas, `/api/titulares/${e.id}?acceso=${e.acceso}`, { representante: { nombre: 'López, Carlos', dni: '25111222', cargo: 'Socio gerente' } })).status).toBe(200);
    expect((await put(lucas, url, { titulares: [{ titularId: e.id, rol: 'Comprador', porcentaje: 100, acceso: e.acceso }] })).status).toBe(200);
    const v = await get(admin, `/api/titulares/${e.id}`);
    expect(v.body.titular.representante).toMatchObject({ nombre: 'López, Carlos', dni: '25111222', cargo: 'Socio gerente' });
    expect(v.body.cambios.map((c) => c.etiqueta)).toEqual(expect.arrayContaining(['Representante · Nombre', 'Representante · DNI', 'Representante · Cargo']));
  });

  test('si le vuelve a comprar dentro de unos años, el titular ya está: se busca y se reusa', async () => {
    const t = (await post(lucas, '/api/titulares', datos())).body.titular;
    await put(lucas, `/api/clientes/${cliente.id}/titulares`, { titulares: [{ titularId: t.id, rol: 'Comprador', porcentaje: 100, acceso: t.acceso }] });
    const nueva = await Cliente.create({ nombre: 'Juan Pérez', telefono: '291 455-1201', telefonoNormalizado: '5492914551201', estado: 'En seguimiento', vendedorId: sofia.u.id });
    const b = await get(sofia, '/api/titulares/buscar?q=28444555');
    expect(b.body.titulares[0].id).toBe(t.id);
    const { acceso } = b.body.titulares[0];
    expect((await get(sofia, `/api/titulares/${t.id}?acceso=${acceso}`)).body.titular.estadoCivil).toBe('Soltero/a'); // revisa los datos
    expect((await patch(sofia, `/api/titulares/${t.id}?acceso=${acceso}`, { estadoCivil: 'Casado/a', conyuge: { nombre: 'Gómez, Laura', dni: '30111222' } })).status).toBe(200);
    expect((await put(sofia, `/api/clientes/${nueva.id}/titulares`, { titulares: [{ titularId: t.id, rol: 'Comprador', porcentaje: 100, acceso }] })).status).toBe(200);
    expect((await get(sofia, `/api/titulares/${t.id}`)).body.titular.domicilio).toBeUndefined();
    expect((await get(sofia, `/api/titulares/${t.id}`)).body.titular.calle).toBe('Alsina');
  });
});
