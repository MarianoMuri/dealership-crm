import { useState } from 'react';
import { api } from '../lib/api';
import { ErrorMsg } from './ui';

/**
 * "Necesidades del cliente" (como en Tecnom): texto libre que escribe el vendedor.
 * Se edita en el lugar y se guarda con ✓ o se descarta con ✗. Cada cambio queda en el historial.
 */
export default function Necesidades({ clienteId, valor, puedeEditar, onGuardado }) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(valor || '');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState(null);
  const abrir = () => { setTexto(valor || ''); setError(null); setEditando(true); };
  const guardar = async () => {
    setEnviando(true); setError(null);
    try {
      await api(`/api/clientes/${clienteId}/necesidades`, { method: 'PUT', body: { necesidades: texto } });
      setEditando(false);
      onGuardado?.();
    } catch (e) { setError(e); } finally { setEnviando(false); }
  };
  return (
    <div className="necesidades">
      <div className="necesidades-hd">
        <b>Necesidades del cliente:</b>
        {editando ? (
          <>
            <button type="button" className="nec-ok" onClick={guardar} disabled={enviando} aria-label="Guardar necesidades" title="Guardar">✓</button>
            <button type="button" className="nec-no" onClick={() => setEditando(false)} disabled={enviando} aria-label="Cancelar" title="Cancelar">✕</button>
          </>
        ) : puedeEditar && <button type="button" className="link" onClick={abrir}>{valor ? '✏ Editar' : '＋ Ingresar necesidades del cliente'}</button>}
      </div>
      {editando
        ? <textarea value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={2000} rows={4} autoFocus aria-label="Necesidades del cliente" placeholder="Qué busca: modelo, uso, cómo piensa pagar, si entrega usado, plazos…" />
        : <div className={valor ? 'nec-texto' : 'muted'}>{valor || 'Sin cargar.'}</div>}
      <ErrorMsg error={error} />
    </div>
  );
}
