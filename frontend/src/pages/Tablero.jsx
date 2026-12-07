import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSesion } from '../lib/sesion';
import { useDatos } from '../lib/hooks';
import { fechaHora } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Kpi, Pill } from '../components/ui';

function Grupo({ titulo, grupo, vacio, conFecha }) {
  return (
    <div className="card">
      <h3>{titulo} <span className="muted">({grupo.cantidad})</span></h3>
      {!grupo.cantidad ? <p className="muted">{vacio}</p> : (
        <ul className="lista-c">
          {grupo.clientes.map((c) => (
            <li key={c.id}>
              <Link to={`/clientes/${c.id}`}><b>{c.nombre}</b></Link> <Pill>{c.estado}</Pill>
              {c.tieneUsado && <> <Pill clase="p-warn">Usado {c.usadoPatente}</Pill></>}
              <div className="meta">
                {conFecha ? `${fechaHora(c.proximoContacto)} · ${c.proximaAccion || ''}` : `${c.origen} · asignado ${fechaHora(c.asignadoEn)}`}
                {c.interes ? ` · ${c.interes}` : ''}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Tablero del vendedor. Gerente y Dueño eligen de qué vendedor verlo. */
export default function Tablero() {
  const { usuario } = useSesion();
  const vendedor = usuario.rol === 'vendedor';
  const [vendedorId, setVendedorId] = useState('');
  const usuarios = useDatos(vendedor ? null : '/api/usuarios');
  const vendedores = (usuarios.datos?.usuarios || []).filter((u) => u.rol === 'vendedor' && u.activo);
  const elegido = vendedor || vendedorId;
  const { datos, error, cargando } = useDatos(elegido ? '/api/tablero' : null, vendedor ? undefined : { vendedorId });

  return (
    <>
      <div className="barra" style={{ justifyContent: 'space-between' }}>
        <div><h2 style={{ margin: 0 }}>Tablero</h2><p className="lead" style={{ margin: 0 }}>Leads para atender y seguimientos del día.</p></div>
        <Link className="btn ghost" to="/calendario">📅 Calendario</Link>
      </div>
      {!vendedor && (
        <div className="barra">
          <Campo label="Vendedor">
            <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)}>
              <option value="">Elegí un vendedor</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
            </select>
          </Campo>
        </div>
      )}
      <ErrorMsg error={error} />
      {elegido && cargando && !datos && <Cargando />}
      {datos && elegido && (
        <>
          <div className="grid g4">
            <Kpi valor={datos.leadsNuevos.cantidad} label="Leads nuevos" clase={datos.leadsNuevos.demorados.cantidad ? 'bad' : ''} />
            <Kpi valor={datos.enSeguimiento.atrasados.cantidad} label="Seguimientos atrasados" clase={datos.enSeguimiento.atrasados.cantidad ? 'bad' : ''} />
            <Kpi valor={datos.proximosAVender} label="Próximos a vender" />
            <Kpi valor={datos.posicion ? `#${datos.posicion}` : '—'} label={`Ranking (${datos.vendidos} vendidos)`} />
          </div>
          <div className="grid g2">
            <div>
              <Grupo titulo="Leads demorados (más de 1 hora)" grupo={datos.leadsNuevos.demorados} vacio="Ninguno demorado." />
              <Grupo titulo="Leads recientes" grupo={datos.leadsNuevos.derivadosRecientemente} vacio="Sin leads nuevos." />
            </div>
            <div>
              <Grupo titulo="Atrasados" grupo={datos.enSeguimiento.atrasados} vacio="Nada atrasado." conFecha />
              <Grupo titulo="Para hoy" grupo={datos.enSeguimiento.paraHoy} vacio="Nada para hoy." conFecha />
              <Grupo titulo="Próximos días" grupo={datos.enSeguimiento.proximosDias} vacio="Sin seguimientos agendados." conFecha />
            </div>
          </div>
          <div className="card">
            <h3>Ranking de ventas</h3>
            <ol>{datos.ranking.map((r) => <li key={r.vendedorId}>{r.nombre} — {r.ventas}</li>)}</ol>
          </div>
        </>
      )}
    </>
  );
}
