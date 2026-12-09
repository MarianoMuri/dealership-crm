import { NavLink, Outlet } from 'react-router-dom';
import { useSesion } from '../lib/sesion';
import { seccionesDe } from '../lib/menu';
import { ROLES } from '../lib/formato';
import Campanita from './Campanita';

export default function Layout() {
  const { usuario, salir } = useSesion();
  return (
    <>
      <header>
        <div className="logo">Dealership <span>CRM</span></div>
        <div className="role">
          <Campanita />
          <span>{usuario.nombre} · <b>{ROLES[usuario.rol]}</b></span>
          <button type="button" className="btn sm ghost-dark" onClick={salir}>Salir</button>
        </div>
      </header>
      <nav aria-label="Secciones">
        {seccionesDe(usuario.rol).map((s) => (
          <NavLink key={s.ruta} to={s.ruta} className={({ isActive }) => (isActive ? 'active' : undefined)}>{s.titulo}</NavLink>
        ))}
      </nav>
      <main><Outlet /></main>
    </>
  );
}
