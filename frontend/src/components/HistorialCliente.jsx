import { useState } from 'react';
import { fecha, fechaHora } from '../lib/formato';
import { Pill } from './ui';

function Eventos({ eventos }) {
  if (!eventos.length) return <p className="muted">Sin movimientos.</p>;
  return eventos.map((e) => (
    <div className="evento" key={e.id}>
      <div className="meta">{fechaHora(e.createdAt)} · {e.autor} · {e.tipo}</div>
      {e.detalle}
    </div>
  ));
}

export function ProcesoAnterior({ p }) {
  const [abierto, setAbierto] = useState(false);
  const cerrado = !['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada'].includes(p.estado);
  return (
    <div className={`proceso ${p.estado === 'No compró' || p.estado === 'Dormido' ? 'cerrado' : 'ok'}`}>
      <button type="button" className="proceso-hd" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        <span>
          <b>{cerrado ? `Fecha de cierre ${fecha(p.cierre)}` : `Desde ${fecha(p.desde)}`}</b> · {p.vendedor || 'sin vendedor'}
          {p.interes ? ` · ${p.interes}` : ''}
        </span>
        <span><Pill>{p.estado}</Pill>{p.motivoNoCompra ? <span className="muted"> {p.motivoNoCompra}</span> : null} {abierto ? '▾' : '▸'}</span>
      </button>
      {abierto && <div style={{ padding: '8px 12px' }}><Eventos eventos={p.eventos} /></div>}
    </div>
  );
}

/** Historial del proceso actual y de los anteriores del mismo cliente (aunque los haya atendido otro vendedor). */
export default function HistorialCliente({ eventos, procesosAnteriores = [] }) {
  return (
    <>
      <div className="card">
        <h3>Historial del cliente</h3>
        <Eventos eventos={eventos} />
      </div>
      {procesosAnteriores.length > 0 && (
        <div className="card">
          <h3>Procesos anteriores ({procesosAnteriores.length})</h3>
          <div className="sub">El cliente ya había consultado antes. Tocá cada proceso para ver todo lo que pasó.</div>
          {procesosAnteriores.map((p) => <ProcesoAnterior key={p.id} p={p} />)}
        </div>
      )}
    </>
  );
}
