const request = require('supertest');
const jwt = require('jsonwebtoken');
const { sequelize, Usuario, Sesion, Alerta, Auditoria } = require('../src/db');
const { crearApp } = require('../src/app');
const { enviados } = require('../src/mail');
const { crearUsuario, CLAVE } = require('./helpers');

const app = crearApp();
const api = () => request(app);
const tokenDeLink = (link) => new URL(link).searchParams.get('token');

let duenio;
beforeEach(async () => {
  await sequelize.sync({ force: true });
  enviados.length = 0;
  duenio = await crearUsuario('duenio', 'Valeria Ortiz');
});
afterAll(() => sequelize.close());

describe('login', () => {
  test('con mail y contraseña correctos devuelve tokens y deja registro', async () => {
    const res = await api().post('/api/auth/login').send({ email: duenio.email.toUpperCase(), clave: CLAVE });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ usuario: { nombre: 'Valeria Ortiz', rol: 'duenio' } });
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeTruthy();
    expect(res.body.usuario.claveHash).toBeUndefined();

    const yo = await api().get('/api/auth/yo').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(yo.body).toMatchObject({ nombre: 'Valeria Ortiz', rol: 'duenio' });
    expect(await Auditoria.count({ where: { accion: 'Ingreso al sistema' } })).toBe(1);
  });

  test('mismo mensaje para mail inexistente y contraseña incorrecta (no revela usuarios)', async () => {
    const a = await api().post('/api/auth/login').send({ email: 'nadie@crm.test', clave: CLAVE });
    const b = await api().post('/api/auth/login').send({ email: duenio.email, clave: 'otraClave123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error).toBe(b.body.error);
  });

  test('5 intentos fallidos bloquean el usuario y generan alerta', async () => {
    for (let i = 0; i < 5; i++) await api().post('/api/auth/login').send({ email: duenio.email, clave: 'mal' + i });
    const res = await api().post('/api/auth/login').send({ email: duenio.email, clave: CLAVE });
    expect(res.status).toBe(423);
    expect(res.body.error).toMatch(/bloqueado/);
    expect(await Alerta.count({ where: { tipo: 'Usuario bloqueado' } })).toBe(1);

    await Usuario.update({ bloqueadoHasta: new Date(Date.now() - 1000) }, { where: { id: duenio.u.id } });
    expect((await api().post('/api/auth/login').send({ email: duenio.email, clave: CLAVE })).status).toBe(200);
  });

  test('un usuario desactivado no puede entrar', async () => {
    await duenio.u.update({ activo: false });
    expect((await api().post('/api/auth/login').send({ email: duenio.email, clave: CLAVE })).status).toBe(401);
  });

  test('rechaza tokens vencidos, adulterados o firmados con otra clave', async () => {
    const vencido = jwt.sign({ sub: String(duenio.u.id), tipo: 'acceso' }, process.env.JWT_SECRET, { expiresIn: -10 });
    const otro = jwt.sign({ sub: String(duenio.u.id), tipo: 'acceso' }, 'otra-clave-cualquiera-de-mas-de-32-caracteres');
    const sinAlg = jwt.sign({ sub: String(duenio.u.id), tipo: 'acceso' }, '', { algorithm: 'none' });
    for (const t of [vencido, otro, sinAlg, 'basura']) {
      expect((await api().get('/api/auth/yo').set('Authorization', `Bearer ${t}`)).status).toBe(401);
    }
  });
});

describe('sesiones (refresh token)', () => {
  const ingresar = async () => (await api().post('/api/auth/login').send({ email: duenio.email, clave: CLAVE })).body;

  test('renueva y rota el token', async () => {
    const s1 = await ingresar();
    const r = await api().post('/api/auth/renovar').send({ refreshToken: s1.refreshToken });
    expect(r.status).toBe(200);
    expect(r.body.refreshToken).not.toBe(s1.refreshToken);
  });

  test('reusar un token ya rotado corta la sesión completa y alerta (posible robo)', async () => {
    const s1 = await ingresar();
    const s2 = (await api().post('/api/auth/renovar').send({ refreshToken: s1.refreshToken })).body;
    const robo = await api().post('/api/auth/renovar').send({ refreshToken: s1.refreshToken });
    expect(robo.status).toBe(401);
    expect(await Alerta.count({ where: { tipo: 'Posible robo de sesión' } })).toBe(1);
    // El token legítimo también quedó revocado: hay que volver a ingresar
    expect((await api().post('/api/auth/renovar').send({ refreshToken: s2.refreshToken })).status).toBe(401);
  });

  test('logout invalida el refresh token', async () => {
    const s = await ingresar();
    expect((await api().post('/api/auth/logout').send({ refreshToken: s.refreshToken })).status).toBe(204);
    expect((await api().post('/api/auth/renovar').send({ refreshToken: s.refreshToken })).status).toBe(401);
  });

  test('desactivar a un usuario corta su acceso en el momento', async () => {
    const caja = await crearUsuario('caja', 'Andrea López');
    const s = (await api().post('/api/auth/login').send({ email: caja.email, clave: CLAVE })).body;
    await api().patch(`/api/usuarios/${caja.u.id}`).set('Authorization', duenio.auth).send({ activo: false });
    expect((await api().get('/api/auth/yo').set('Authorization', `Bearer ${s.accessToken}`)).status).toBe(401);
    expect((await api().post('/api/auth/renovar').send({ refreshToken: s.refreshToken })).status).toBe(401);
  });
});

describe('alta de usuarios e invitación', () => {
  test('el Dueño crea un usuario, le llega el mail y elige su contraseña con el link', async () => {
    const res = await api().post('/api/usuarios').set('Authorization', duenio.auth)
      .send({ nombre: 'Martina Ruiz', email: 'Martina@CRM.test', rol: 'vendedor' });
    expect(res.status).toBe(201);
    expect(res.body.usuario).toMatchObject({ email: 'martina@crm.test', rol: 'vendedor', activo: true });
    expect(enviados).toHaveLength(1);
    expect(enviados[0].para).toBe('martina@crm.test');
    expect(enviados[0].texto).toContain(res.body.linkInvitacion);

    // Antes de elegir la contraseña no puede entrar
    expect((await api().post('/api/auth/login').send({ email: 'martina@crm.test', clave: 'Cualquiera123' })).status).toBe(401);

    const token = tokenDeLink(res.body.linkInvitacion);
    const debil = await api().post('/api/auth/definir-clave').send({ token, clave: 'corta1' });
    expect(debil.status).toBe(400);
    const conNombre = await api().post('/api/auth/definir-clave').send({ token, clave: 'martina2026xx' });
    expect(conNombre.body.error).toMatch(/usuario|nombre/);

    expect((await api().post('/api/auth/definir-clave').send({ token, clave: 'Autos2026Bahia' })).status).toBe(200);
    expect((await api().post('/api/auth/login').send({ email: 'martina@crm.test', clave: 'Autos2026Bahia' })).status).toBe(200);
    // El link sirve una sola vez
    expect((await api().post('/api/auth/definir-clave').send({ token, clave: 'OtraClave2026' })).status).toBe(400);
  });

  test('el link vencido no sirve', async () => {
    const res = await api().post('/api/usuarios').set('Authorization', duenio.auth).send({ nombre: 'Paula Vega', email: 'paula@crm.test', rol: 'recepcion' });
    const { Invitacion } = require('../src/db');
    await Invitacion.update({ expira: new Date(Date.now() - 1000) }, { where: {} });
    const r = await api().post('/api/auth/definir-clave').send({ token: tokenDeLink(res.body.linkInvitacion), clave: 'Autos2026Bahia' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/venció/);
  });

  test('reenviar la invitación anula el link anterior', async () => {
    const r1 = await api().post('/api/usuarios').set('Authorization', duenio.auth).send({ nombre: 'Raúl Méndez', email: 'raul@crm.test', rol: 'usados' });
    const r2 = await api().post(`/api/usuarios/${r1.body.usuario.id}/reenviar-invitacion`).set('Authorization', duenio.auth);
    expect((await api().post('/api/auth/definir-clave').send({ token: tokenDeLink(r1.body.linkInvitacion), clave: 'Autos2026Bahia' })).status).toBe(400);
    expect((await api().post('/api/auth/definir-clave').send({ token: tokenDeLink(r2.body.linkInvitacion), clave: 'Autos2026Bahia' })).status).toBe(200);
  });

  test('no se repiten mails', async () => {
    const r = await api().post('/api/usuarios').set('Authorization', duenio.auth).send({ nombre: 'Otra Persona', email: duenio.email, rol: 'caja' });
    expect(r.status).toBe(409);
  });

  test('"olvidé mi contraseña" responde igual exista o no el mail', async () => {
    const a = await api().post('/api/auth/olvide-clave').send({ email: duenio.email });
    const b = await api().post('/api/auth/olvide-clave').send({ email: 'nadie@crm.test' });
    expect(a.body).toEqual(b.body);
    expect(enviados).toHaveLength(1);
    expect(enviados[0].para).toBe(duenio.email);
  });

  test('cambiar la contraseña cierra las sesiones abiertas', async () => {
    const s = (await api().post('/api/auth/login').send({ email: duenio.email, clave: CLAVE })).body;
    await api().post('/api/auth/olvide-clave').send({ email: duenio.email });
    const token = new URL(enviados[0].texto.match(/https?:\S+/)[0]).searchParams.get('token');
    await api().post('/api/auth/definir-clave').send({ token, clave: 'NuevaClave2026' });
    expect((await api().post('/api/auth/renovar').send({ refreshToken: s.refreshToken })).status).toBe(401);
    expect(await Sesion.count({ where: { revocada: false } })).toBe(0);
  });
});

describe('reglas de roles', () => {
  const config = require('../src/config'); // eslint-disable-line global-require
  afterEach(() => { config.administradores.length = 0; });

  test('Dueño y Gerente administran usuarios; Recepción solo crea vendedores; el resto no entra', async () => {
    for (const rol of ['vendedor', 'caja', 'admin', 'usados']) {
      const x = await crearUsuario(rol);
      expect((await api().get('/api/usuarios').set('Authorization', x.auth)).status).toBe(403);
      expect((await api().post('/api/usuarios').set('Authorization', x.auth).send({ nombre: 'Nuevo Usuario', email: `n.${rol}@crm.test`, rol: 'vendedor' })).status).toBe(403);
    }
    const rec = await crearUsuario('recepcion');
    const lista = await api().get('/api/usuarios').set('Authorization', rec.auth);
    expect(lista.body.rolesQueAsigna).toEqual(['vendedor']);
    expect((await api().post('/api/usuarios').set('Authorization', rec.auth).send({ nombre: 'Vendedor Nuevo', email: 'vn@crm.test', rol: 'vendedor' })).status).toBe(201);
    expect((await api().post('/api/usuarios').set('Authorization', rec.auth).send({ nombre: 'Caja Nueva', email: 'cn@crm.test', rol: 'caja' })).status).toBe(403);
    const caja = await crearUsuario('caja');
    expect((await api().patch(`/api/usuarios/${caja.u.id}`).set('Authorization', rec.auth).send({ activo: false })).status).toBe(403);
  });

  test('Gerente y Dueño crean todos los roles menos Dueño; a los Dueños los maneja solo el administrador', async () => {
    const gerente = await crearUsuario('gerente', 'Marcelo Ríos');
    const otroGerente = await crearUsuario('gerente', 'Otro Gerente');
    for (const q of [gerente, duenio]) {
      expect((await api().post('/api/usuarios').set('Authorization', q.auth).send({ nombre: 'Nuevo Dueño', email: `nd${q.u.id}@crm.test`, rol: 'duenio' })).status).toBe(403);
      expect((await api().get('/api/usuarios').set('Authorization', q.auth)).body.rolesQueAsigna).not.toContain('duenio');
    }
    expect((await api().post('/api/usuarios').set('Authorization', gerente.auth).send({ nombre: 'Gerente Nuevo', email: 'gn@crm.test', rol: 'gerente' })).status).toBe(201);
    expect((await api().patch(`/api/usuarios/${otroGerente.u.id}`).set('Authorization', gerente.auth).send({ rol: 'vendedor' })).status).toBe(200);
    expect((await api().patch(`/api/usuarios/${duenio.u.id}`).set('Authorization', gerente.auth).send({ activo: false })).status).toBe(403);
    // Un Dueño no puede desactivar ni cambiar a otro Dueño: solo el administrador del sistema.
    const otro = await crearUsuario('duenio', 'Segundo Dueño');
    expect((await api().patch(`/api/usuarios/${otro.u.id}`).set('Authorization', duenio.auth).send({ activo: false })).status).toBe(403);
    config.administradores.push(duenio.u.email);
    expect((await api().get('/api/usuarios').set('Authorization', duenio.auth)).body).toMatchObject({ administrador: true, rolesQueAsigna: expect.arrayContaining(['duenio']) });
    expect((await api().patch(`/api/usuarios/${otro.u.id}`).set('Authorization', duenio.auth).send({ activo: false })).status).toBe(200);
    expect((await api().post('/api/usuarios').set('Authorization', duenio.auth).send({ nombre: 'Tercer Dueño', email: 'td@crm.test', rol: 'duenio' })).status).toBe(201);
  });

  test('nadie se desactiva ni se cambia el rol a sí mismo, y siempre queda un Dueño', async () => {
    config.administradores.push(duenio.u.email);
    expect((await api().patch(`/api/usuarios/${duenio.u.id}`).set('Authorization', duenio.auth).send({ activo: false })).status).toBe(400);
    expect((await api().patch(`/api/usuarios/${duenio.u.id}`).set('Authorization', duenio.auth).send({ rol: 'vendedor' })).status).toBe(400);
    const otro = await crearUsuario('duenio', 'Segundo Dueño');
    expect((await api().patch(`/api/usuarios/${otro.u.id}`).set('Authorization', duenio.auth).send({ activo: false })).status).toBe(200);
    expect(await Usuario.count({ where: { rol: 'duenio', activo: true } })).toBe(1);
  });

  test('cambiar el rol rige al instante y queda en el historial', async () => {
    const vend = await crearUsuario('vendedor', 'Lucas Gómez');
    expect((await api().get('/api/usuarios').set('Authorization', vend.auth)).status).toBe(403);
    await api().patch(`/api/usuarios/${vend.u.id}`).set('Authorization', duenio.auth).send({ rol: 'gerente' });
    expect((await api().get('/api/usuarios').set('Authorization', vend.auth)).status).toBe(200);
    const a = await Auditoria.findOne({ where: { accion: 'Rol cambiado' } });
    expect(a.detalle).toBe('Lucas Gómez: Vendedor → Gerente');
    expect(a.usuario).toBe('Valeria Ortiz');
  });

  test('el listado no expone contraseñas', async () => {
    const res = await api().get('/api/usuarios').set('Authorization', duenio.auth);
    expect(JSON.stringify(res.body)).not.toMatch(/claveHash|\$2[aby]\$/);
    expect(res.body.rolesQueAsigna).toContain('gerente');
  });
});
