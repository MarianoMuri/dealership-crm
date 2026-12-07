import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { fechaHora, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Pill, Tabla } from '../components/ui';

/** Un cliente con sus pagos: se despliega con fecha, monto y observaciones de cada uno. */
function Cliente({ c, conVendedor }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <div className="proceso ok">
      <button type="button" className="proceso-hd" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        <span><b>{c.nombre}</b>{conVendedor && c.vendedor ? <span className="muted"> · {c.vendedor}</span> : null}</span>
        <span>{abierto ? '▾' : '▸'}</span>
      </button>
      {abierto && (
        <div style={{ padding: '8px 12px' }}>
          <p style={{ margin: '0 0 8px' }}>
            <Pill>{c.estado}</Pill> · {c.pagos.length} pago(s) · total <b>{pesos(c.total)}</b> · <Link to={`/clientes/${c.id}`}>Ver ficha</Link>
          </p>
          <Tabla filas={c.pagos} columnas={[
            { titulo: 'Fecha', render: (p) => fechaHora(p.fecha) },
            { titulo: 'Recibo', campo: 'recibo' },
            { titulo: 'Concepto', render: (p) => <>{p.concepto}<div className="muted">{p.unidad}</div></> },
            { titulo: 'Monto', num: true, render: (p) => pesos(p.monto) },
            { titulo: 'Medio', campo: 'medio' },
            { titulo: 'Pagó', render: (p) => <>{p.pagador}{p.pagaTercero && <> <Pill clase="p-bad">Tercero</Pill></>}</> },
            { titulo: 'Observaciones', render: (p) => <span style={{ whiteSpace: 'pre-wrap' }}>{p.observaciones || '—'}</span> },
          ]} />
        </div>
      )}
    </div>
  );
}

/** Reservas y pagos por cliente. El vendedor ve solo los suyos; Dueño, Gerencia, Caja y Administración, todos. */
export default function ReservasPagos() {
  const { usuario } = useSesion();
  const vendedor = usuario.rol === 'vendedor';
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const { datos, error, cargando } = useDatos('/api/pagos/por-cliente', { q: busqueda });
  const lista = datos?.clientes || [];
  return (
    <>
      <h2>Reservas y pagos</h2>
      <p className="lead">{vendedor ? 'Los pagos de tus clientes.' : 'Los pagos de todos los clientes.'} Tocá un cliente para ver cada pago con su fecha, monto y observaciones.</p>
      <form className="barra" onSubmit={(e) => { e.preventDefault(); setBusqueda(q.trim()); }}>
        <Campo label="Buscar cliente"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre" /></Campo>
        <button className="btn ghost">Buscar</button>
      </form>
      <ErrorMsg error={error} />
      <div className="card">
        {cargando && !datos ? <Cargando /> : lista.length
          ? lista.map((c) => <Cliente key={c.id} c={c} conVendedor={!vendedor} />)
          : <p className="muted">{busqueda ? 'Ningún cliente con ese nombre tiene pagos.' : 'Todavía no hay pagos registrados.'}</p>}
      </div>
    </>
  );
}
