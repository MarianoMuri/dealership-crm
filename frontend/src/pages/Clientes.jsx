import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { clasePuntaje, fecha } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Pill, Tabla } from '../components/ui';
import PerfilCliente from '../components/PerfilCliente';

export default function Clientes() {
  const { usuario } = useSesion();
  const navegar = useNavigate();
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [estado, setEstado] = useState('');
  const [perfil, setPerfil] = useState(null);
  const opciones = useDatos('/api/clientes/opciones');
  const { datos, error, cargando } = useDatos('/api/clientes', { q: busqueda, estado, limite: 100 });

  return (
    <>
      <h2>Clientes</h2>
      <p className="lead">{usuario.rol === 'vendedor' ? 'Tus clientes asignados.' : 'Todos los clientes de la concesionaria.'}</p>
      <form className="barra" onSubmit={(e) => { e.preventDefault(); setBusqueda(q.trim()); }}>
        <Campo label="Buscar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, celular o patente del usado" /></Campo>
        <Campo label="Estado">
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos</option>
            {opciones.datos?.estados.map((s) => <option key={s}>{s}</option>)}
          </select>
        </Campo>
        <button className="btn ghost">Buscar</button>
        <div className="der"><Link className="btn ok" to="/clientes/nueva">+ Crear oportunidad</Link></div>
      </form>
      <ErrorMsg error={error} />
      <div className="card">
        {cargando && !datos ? <Cargando /> : (
          <>
            <Tabla
              filas={datos?.clientes}
              vacio="No hay clientes con ese filtro."
              onFila={(c) => (c.derivado ? setPerfil(c.id) : navegar(`/clientes/${c.id}`))}
              columnas={[
                { titulo: 'Cliente', render: (c) => <><b>{c.nombre}</b><div className="muted">{c.telefono}</div></> },
                { titulo: 'Estado', render: (c) => <>{c.derivado && <><span className="pill-derivado" title={`Ahora lo atiende ${c.derivado.a || 'otro vendedor'}. Solo lectura.`}>Dato derivado</span> </>}<Pill>{c.estado}</Pill>{c.asistente === 'ia' && <> <Pill clase="p-info">IA</Pill></>}{c.puntaje != null && <> <span className={`puntaje ${clasePuntaje(c.puntaje)}`} title="Puntaje del asistente">{c.puntaje}</span></>}</> },
                { titulo: 'Usado', render: (c) => (c.tieneUsado ? <Pill clase="p-warn">{c.usadoPatente || 'Sin patente aún'}</Pill> : <span className="muted">No</span>) },
                { titulo: 'Interés', campo: 'interes' },
                { titulo: 'Vendedor', render: (c) => c.vendedor?.nombre || '—' },
                { titulo: 'Origen', campo: 'origen' },
                { titulo: 'Alta', render: (c) => fecha(c.createdAt) },
              ]}
            />
            {datos && <p className="muted">{datos.total} cliente(s){datos.total > datos.clientes.length ? ` · mostrando ${datos.clientes.length}` : ''}</p>}
          </>
        )}
      </div>
      {perfil && <PerfilCliente clienteId={perfil} onCerrar={() => setPerfil(null)} />}
    </>
  );
}
