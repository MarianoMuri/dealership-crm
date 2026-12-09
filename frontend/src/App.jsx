import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useSesion } from './lib/sesion';
import { inicioDe, puedeVer } from './lib/menu';
import Layout from './components/Layout';
import { Cargando } from './components/ui';
import Login from './pages/Login';
import DefinirClave from './pages/DefinirClave';
import Tablero from './pages/Tablero';
import Clientes from './pages/Clientes';
import NuevaOportunidad from './pages/NuevaOportunidad';
import Concesionaria from './pages/Concesionaria';
import BaseClientes from './pages/BaseClientes';
import FichaCliente from './pages/FichaCliente';
import Stock from './pages/Stock';
import FichaUnidad from './pages/FichaUnidad';
import Caja from './pages/Caja';
import Panel from './pages/Panel';
import Auditoria from './pages/Auditoria';
import Comisiones from './pages/Comisiones';
import Usuarios from './pages/Usuarios';
import Asistente from './pages/Asistente';
import Financiacion from './pages/Financiacion';
import Calendario from './pages/Calendario';
import ReservasPagos from './pages/ReservasPagos';
import Peritajes, { FichaPeritaje } from './pages/Peritajes';

/** Solo deja entrar a una sección si el rol la tiene en su menú. */
function Seccion({ ruta, children }) {
  const { usuario } = useSesion();
  return puedeVer(usuario.rol, ruta) ? children : <Navigate to={inicioDe(usuario.rol)} replace />;
}

export default function App() {
  const { usuario, cargando } = useSesion();
  const location = useLocation();

  if (cargando) return <main><Cargando texto="Abriendo sesión…" /></main>;

  return (
    <Routes>
      <Route path="/definir-clave" element={<DefinirClave />} />
      <Route path="/login" element={usuario ? <Navigate to={location.state?.desde || inicioDe(usuario.rol)} replace /> : <Login />} />
      {!usuario && <Route path="*" element={<Navigate to="/login" replace state={{ desde: location.pathname }} />} />}
      {usuario && (
        <Route element={<Layout />}>
          <Route index element={<Navigate to={inicioDe(usuario.rol)} replace />} />
          <Route path="/panel" element={<Seccion ruta="/panel"><Panel /></Seccion>} />
          <Route path="/tablero" element={<Seccion ruta="/tablero"><Tablero /></Seccion>} />
          <Route path="/clientes" element={<Seccion ruta="/clientes"><Clientes /></Seccion>} />
          <Route path="/clientes/nueva" element={<Seccion ruta="/clientes"><NuevaOportunidad /></Seccion>} />
          <Route path="/clientes/:id" element={<Seccion ruta="/clientes"><FichaCliente /></Seccion>} />
          <Route path="/base-clientes" element={<Seccion ruta="/base-clientes"><BaseClientes /></Seccion>} />
          <Route path="/stock" element={<Seccion ruta="/stock"><Stock /></Seccion>} />
          <Route path="/stock/:tipo/:id" element={<Seccion ruta="/stock"><FichaUnidad /></Seccion>} />
          <Route path="/pagos" element={<Seccion ruta="/pagos"><ReservasPagos /></Seccion>} />
          <Route path="/calendario" element={<Seccion ruta="/calendario"><Calendario /></Seccion>} />
          <Route path="/peritajes" element={<Seccion ruta="/peritajes"><Peritajes /></Seccion>} />
          <Route path="/peritajes/:id" element={<Seccion ruta="/peritajes"><FichaPeritaje /></Seccion>} />
          <Route path="/caja" element={<Seccion ruta="/caja"><Caja /></Seccion>} />
          <Route path="/comisiones" element={<Seccion ruta="/comisiones"><Comisiones /></Seccion>} />
          <Route path="/auditoria" element={<Seccion ruta="/auditoria"><Auditoria /></Seccion>} />
          <Route path="/concesionaria" element={<Seccion ruta="/concesionaria"><Concesionaria /></Seccion>} />
          <Route path="/usuarios" element={<Seccion ruta="/usuarios"><Usuarios /></Seccion>} />
          <Route path="/asistente" element={<Seccion ruta="/asistente"><Asistente /></Seccion>} />
          <Route path="/financiacion" element={<Seccion ruta="/financiacion"><Financiacion /></Seccion>} />
          <Route path="*" element={<Navigate to={inicioDe(usuario.rol)} replace />} />
        </Route>
      )}
    </Routes>
  );
}
