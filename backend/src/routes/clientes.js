const express = require('express');
const { Op } = require('sequelize');
const { sequelize, Usuario, Cliente, Evento, ESTADOS_CLIENTE, MOTIVOS_NO_COMPRA, ORIGENES } = require('../db');
const { requiereRol } = require('../middleware/auth');
const svc = require('../clientes/servicio');

const router = express.Router();

const { ErrorTitular, deCliente: titularesDe, definirTitulares } = require('../titulares/servicio');
const preventas = require('../preventas/servicio');

const conErrores = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof svc.ErrorCliente || err instanceof ErrorTitular || err instanceof preventas.ErrorPreventa) return res.status(err.status).json({ error: err.message, ...err.extra });
    return next(err);
  }
};
const vista = (c) => {
  const j = c.toJSON();
  if (c.vendedor) j.vendedor = { id: c.vendedor.id, nombre: c.vendedor.nombre };
  delete j.telefonoNormalizado;
  return j;
};
const conVendedor = { model: Usuario, as: 'vendedor', attributes: ['id', 'nombre'] };

router.get('/opciones', (_req, res) => res.json({ origenes: ORIGENES, estados: ESTADOS_CLIENTE, motivosNoCompra: MOTIVOS_NO_COMPRA }));

router.get('/', conErrores(async (req, res) => {
  const where = { ...svc.alcance(req.user) };
  // El vendedor también ve los "datos derivados" (los que tenía y pasaron a otro), solo para mirar.
  const derivados = req.user.rol === 'vendedor' ? await svc.derivadosDe(req.user.id) : [];
  if (derivados.length) { delete where.vendedorId; where[Op.and] = [{ [Op.or]: [{ vendedorId: req.user.id }, { id: derivados }] }]; }
  if (req.query.estado) where.estado = String(req.query.estado).split(',').filter((e) => ESTADOS_CLIENTE.includes(e));
  if (req.query.vendedorId && req.user.rol !== 'vendedor') where.vendedorId = Number(req.query.vendedorId);
  const q = String(req.query.q || '').trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, '')}%`;
    const op = sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like; // sin distinguir mayúsculas
    where[Op.or] = [{ nombre: { [op]: like } }, { telefono: { [op]: like } }, { usadoPatente: { [op]: like.toUpperCase() } }];
  }
  const limite = Math.min(Number(req.query.limite) || 50, 200);
  const pagina = Math.max(Number(req.query.pagina) || 1, 1);
  const { rows, count } = await Cliente.findAndCountAll({
    where, include: [conVendedor], order: [['updatedAt', 'DESC']], limit: limite, offset: (pagina - 1) * limite,
  });
  res.json({
    total: count, pagina,
    clientes: rows.map((c) => (req.user.rol === 'vendedor' && c.vendedorId !== req.user.id ? { ...vista(c), derivado: { a: c.vendedor?.nombre || null } } : vista(c))),
  });
}));

router.post('/', conErrores(async (req, res) => {
  const c = await svc.crear(req.body || {}, req.user);
  res.status(201).json({ cliente: vista(c) });
}));

router.get('/coincidencia', conErrores(async (req, res) => res.json(await svc.coincidencia(req.query.telefono, req.user))));
router.post('/:id/reconsulta', conErrores(async (req, res) => {
  const r = await svc.reconsulta(req.params.id, req.body || {}, req.user);
  res.json({ cliente: vista(r.cliente), vendedor: r.vendedor, cambio: r.cambio });
}));

router.post('/:id/reabrir', conErrores(async (req, res) => {
  const r = await svc.reabrir(req.params.id, req.body || {}, req.user);
  res.json({ cliente: vista(r.cliente), vendedor: r.vendedor, cambio: r.cambio });
}));
/** Vendedores activos, para elegir a quién se le da un caso (Recepción no ve la lista de usuarios). */
// Clientes de usuarios que dejaron de trabajar: Recepción (o Gerencia) los pasa a otro y siguen en el mismo lugar.
router.get('/para-reasignar', conErrores(async (req, res) => res.json({ clientes: await svc.paraReasignar(req.user) })));
router.post('/reasignar', conErrores(async (req, res) => res.json(await svc.reasignar(req.body?.clienteIds, req.body?.vendedorId, req.user))));

router.get('/vendedores', requiereRol('recepcion', 'gerente', 'duenio', 'vendedor', 'admin'), conErrores(async (_req, res) => {
  res.json({ vendedores: await svc.vendedoresActivos() });
}));

// Titulares de la venta (comprador y condóminos con su porcentaje): los ve y corrige quien ve al cliente.
router.get('/:id/titulares', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  res.json({ titulares: await titularesDe(c.id) });
}));
router.put('/:id/titulares', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  if (req.user.rol === 'vendedor' && c.vendedorId !== req.user.id) throw new svc.ErrorCliente('Cliente inexistente.', 404);
  if (!['vendedor', 'gerente', 'duenio', 'admin'].includes(req.user.rol)) throw new svc.ErrorCliente('Tu rol no puede cambiar los titulares.', 403);
  const { sequelize } = require('../db'); // eslint-disable-line global-require
  await sequelize.transaction((transaction) => definirTitulares(c, req.body?.titulares, req.user, transaction));
  res.json({ titulares: await titularesDe(c.id) });
}));

// Preventa: la ven quienes ven al cliente; la corrigen el vendedor, Administración y Gerencia; la firma cada sector.
// Encuesta de venta del cliente: la ven Gerencia y Administración.
router.get('/:id/encuesta', requiereRol('admin', 'gerente', 'duenio'), conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  // eslint-disable-next-line global-require
  res.json({ encuesta: await require('../encuestas/servicio').deCliente(c.id) });
}));
router.get('/:id/preventa', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  res.json({ preventa: await preventas.ver(c, req.user), titulares: await titularesDe(c.id) });
}));
router.put('/:id/preventa', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  const { sequelize } = require('../db'); // eslint-disable-line global-require
  await sequelize.transaction((transaction) => preventas.guardar(c, req.body, req.user, transaction));
  res.json({ preventa: await preventas.ver(c, req.user) });
}));
router.post('/:id/preventa/observaciones', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  res.status(201).json({ preventa: await preventas.observar(c, req.body?.texto, req.user) });
}));
router.post('/:id/preventa/firmas', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id);
  res.json({ preventa: await preventas.firmar(c, req.body?.sector, req.user) });
}));

router.get('/:id/perfil', conErrores(async (req, res) => res.json(await svc.perfil(req.params.id, req.user))));

router.get('/agenda', conErrores(async (req, res) => res.json(await svc.agenda(req.user, req.query))));

router.get('/:id', conErrores(async (req, res) => {
  const c = await svc.buscarVisible(req.user, req.params.id, { include: [conVendedor, { model: Evento }], order: [[Evento, 'createdAt', 'DESC']] });
  res.json({ cliente: vista(c), eventos: c.Eventos, procesosAnteriores: await svc.procesosAnteriores(c, req.user) });
}));

router.patch('/:id', conErrores(async (req, res) => {
  const c = await svc.editar(req.params.id, req.body || {}, req.user);
  res.json({ cliente: vista(c) });
}));

// Necesidades del cliente (texto libre): el vendedor del cliente, Gerencia o el Dueño.
router.put('/:id/necesidades', conErrores(async (req, res) => {
  const c = await svc.necesidades(req.params.id, (req.body || {}).necesidades, req.user);
  res.json({ cliente: vista(c) });
}));

router.post('/:id/seguimientos', conErrores(async (req, res) => {
  const c = await svc.seguimiento(req.params.id, req.body || {}, req.user);
  res.status(201).json({ cliente: vista(c) });
}));

router.post('/:id/no-compro', conErrores(async (req, res) => {
  const c = await svc.noCompro(req.params.id, req.body || {}, req.user);
  res.json({ cliente: vista(c) });
}));

router.post('/:id/venta-informada', conErrores(async (req, res) => {
  const c = await svc.informarVenta(req.params.id, req.body || {}, req.user);
  res.json({ cliente: vista(c) });
}));

module.exports = router;
