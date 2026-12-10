import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { pesos } from '../lib/formato';
import { Campo, ErrorMsg, Modal } from './ui';

/** Elegir el cliente con un buscador (nombre, celular o patente del usado). */
function BuscarCliente({ onElegir }) {
  const [q, setQ] = useState('');
  const [r, setR] = useState(null);
  const buscar = useAccion(async () => setR((await api(`/api/clientes?q=${encodeURIComponent(q.trim())}&limite=8`)).clientes));
  return (
    <div className="buscar-titular">
      <Campo label="Cliente">
        <div className="lupa">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscá por nombre, celular o patente" autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (q.trim().length >= 2) buscar.ejecutar(); } }} />
          <button type="button" aria-label="Buscar cliente" disabled={q.trim().length < 2 || buscar.enviando} onClick={() => buscar.ejecutar()}>🔍</button>
        </div>
      </Campo>
      <ErrorMsg error={buscar.error} />
      {r && (
        <div className="resultados">
          {r.filter((c) => !c.derivado).map((c) => (
            <div key={c.id} className="resultado">
              <span><b>{c.nombre}</b> <span className="muted">· {c.telefono} · {c.estado}{c.vendedor ? ` · ${c.vendedor.nombre}` : ''}</span></span>
              <button type="button" className="btn sm" onClick={() => onElegir(c)}>Elegir</button>
            </div>
          ))}
          {!r.length && <p className="muted">No se encontró. Cargalo primero con "Crear oportunidad".</p>}
        </div>
      )}
    </div>
  );
}

/**
 * Pedir financiación: tipo (prendario, personal, plan de ahorro, leasing), entidad (o "Otro" con detalle),
 * monto, gastos del crédito y cuotas. Desde la ficha el cliente ya viene; desde Caja se busca.
 */
export default function PedirFinanciacion({ cliente: fijo, onCerrar, onListo }) {
  const opciones = useDatos('/api/caja/financiaciones/opciones');
  const [cliente, setCliente] = useState(fijo || null);
  const [f, setF] = useState({ tipo: 'Crédito prendario', entidad: '', observaciones: '', monto: '', gastos: '', cuotas: '12' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pedir = useAccion(async () => {
    const r = await api('/api/caja/financiaciones', {
      method: 'POST',
      body: { clienteId: cliente.id, tipo: f.tipo, entidad: f.entidad, observaciones: f.observaciones, monto: Number(f.monto), gastos: f.gastos === '' ? 0 : Number(f.gastos), cuotas: Number(f.cuotas) },
    });
    onListo(r);
  });
  const otro = f.entidad === 'Otro';
  return (
    <Modal titulo="Pedir financiación" onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); pedir.ejecutar(); }}>
        {cliente ? (
          <p>Cliente: <b>{cliente.nombre}</b>{!fijo && <> <button type="button" className="btn sm ghost" onClick={() => setCliente(null)}>Cambiar</button></>}</p>
        ) : <BuscarCliente onElegir={setCliente} />}
        <div className="grid g2">
          <Campo label="Tipo">
            <select value={f.tipo} onChange={set('tipo')}>{(opciones.datos?.tipos || [f.tipo]).map((t) => <option key={t}>{t}</option>)}</select>
          </Campo>
          <Campo label="Entidad (banco o financiera)">
            <select value={f.entidad} onChange={set('entidad')} required>
              <option value="">Elegí</option>
              {(opciones.datos?.entidades || []).map((x) => <option key={x}>{x}</option>)}
            </select>
          </Campo>
        </div>
        {otro && <Campo label="Observaciones (¿cuál entidad?)"><textarea value={f.observaciones} onChange={set('observaciones')} maxLength={1000} required minLength={3} placeholder="Ej.: Mutual del sindicato, cooperativa…" /></Campo>}
        <div className="grid g3">
          <Campo label="Monto a financiar ($)"><input type="number" min="1" step="0.01" inputMode="decimal" value={f.monto} onChange={set('monto')} required /></Campo>
          <Campo label="Gastos del crédito ($)"><input type="number" min="0" step="0.01" inputMode="decimal" value={f.gastos} onChange={set('gastos')} placeholder="0" /></Campo>
          <Campo label="Cuotas"><input type="number" min="1" max="120" value={f.cuotas} onChange={set('cuotas')} required /></Campo>
        </div>
        {Number(f.monto) > 0 && <p className="muted">Monto {pesos(Number(f.monto))}{Number(f.gastos) > 0 ? ` + gastos del crédito ${pesos(Number(f.gastos))}` : ''} en {f.cuotas} cuotas.</p>}
        {!otro && <Campo label="Observaciones (opcional)"><textarea value={f.observaciones} onChange={set('observaciones')} maxLength={1000} /></Campo>}
        <ErrorMsg error={pedir.error} />
        <div className="acciones"><button className="btn" disabled={pedir.enviando || !cliente}>Iniciar carpeta</button></div>
      </form>
    </Modal>
  );
}
