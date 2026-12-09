/**
 * Qué secciones ve cada rol. El backend vuelve a controlar cada acción: esto solo ordena la pantalla.
 * El Gerente y el Dueño tienen permiso para todo, así que ven todas las secciones.
 */
export const SECCIONES = [
  { ruta: '/panel', titulo: 'Panel', roles: ['duenio', 'gerente'] },
  { ruta: '/tablero', titulo: 'Tablero', roles: ['recepcion', 'vendedor', 'gerente', 'duenio'] },
  { ruta: '/calendario', titulo: 'Calendario', roles: ['vendedor', 'gerente', 'duenio'] },
  { ruta: '/clientes', titulo: 'Clientes', roles: ['vendedor', 'recepcion', 'gerente', 'duenio', 'caja', 'admin', 'usados'] },
  { ruta: '/base-clientes', titulo: 'Base de clientes', roles: ['vendedor', 'recepcion', 'gerente', 'duenio', 'caja', 'admin'] },
  { ruta: '/stock', titulo: 'Stock', roles: ['vendedor', 'recepcion', 'gerente', 'duenio', 'caja', 'admin', 'usados'] },
  { ruta: '/peritajes', titulo: 'Peritajes', roles: ['usados', 'gerente', 'duenio', 'vendedor'] },
  { ruta: '/asistente', titulo: 'Asistente IA', roles: ['gerente', 'duenio'] },
  { ruta: '/caja', titulo: 'Caja', roles: ['caja', 'admin', 'gerente', 'duenio'] },
  { ruta: '/pagos', titulo: 'Reservas y pagos', roles: ['vendedor', 'caja', 'admin', 'gerente', 'duenio'] },
  { ruta: '/financiacion', titulo: 'Financiación', roles: ['gerente', 'duenio'] },
  { ruta: '/comisiones', titulo: 'Comisiones', roles: ['vendedor', 'gerente', 'duenio'] },
  { ruta: '/auditoria', titulo: 'Historial', roles: ['gerente', 'duenio'] },
  { ruta: '/usuarios', titulo: 'Usuarios', roles: ['gerente', 'duenio', 'recepcion'] },
  { ruta: '/concesionaria', titulo: 'Concesionaria', roles: ['gerente', 'duenio'] },
];

export const seccionesDe = (rol) => SECCIONES.filter((s) => s.roles.includes(rol));
/** Lo que va en el encabezado: quien tiene Tablero entra al Calendario desde el botón del Tablero (a la derecha), no desde el menú. */
export const menuDe = (rol) => {
  const s = seccionesDe(rol);
  const conTablero = s.some((x) => x.ruta === '/tablero');
  return s.filter((x) => !(conTablero && x.ruta === '/calendario'));
};
export const inicioDe = (rol) => seccionesDe(rol)[0]?.ruta || '/clientes';
export const puedeVer = (rol, ruta) => SECCIONES.some((s) => s.ruta === ruta && s.roles.includes(rol));
