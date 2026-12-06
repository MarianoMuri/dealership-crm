import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion } from '../lib/hooks';
import { ErrorMsg } from './ui';

/** Resumen de la ficha, próximo paso y mensaje sugerido (IA). */
export default function AyudaVendedor({ clienteId, puedeEnviar, avisar, onEnviado }) {
  const [r, setR] = useState(null);
  const [mensaje, setMensaje] = useState('');
  const pedir = useAccion(async () => { const x = await api(`/api/ia/clientes/${clienteId}/ayuda`, { method: 'POST' }); setR(x); setMensaje(x.mensaje); });
  const enviar = useAccion(async () => { await api(`/api/asistente/clientes/${clienteId}/whatsapp`, { method: 'POST', body: { texto: mensaje } }); avisar('Mensaje enviado por WhatsApp.'); onEnviado?.(); });
  const copiar = async () => { try { await navigator.clipboard.writeText(mensaje); avisar('Mensaje copiado.'); } catch { avisar('No se pudo copiar.'); } };
  return (
    <div className="card">
      <div className="barra" style={{ marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>Ayuda IA</h3>
        <div className="der"><button type="button" className="btn sm ghost" onClick={pedir.ejecutar} disabled={pedir.enviando}>{pedir.enviando ? 'Pensando…' : r ? 'Volver a sugerir' : 'Resumir y sugerir próximo paso'}</button></div>
      </div>
      <ErrorMsg error={pedir.error || enviar.error} />
      {r && (
        <>
          <p style={{ marginTop: 0 }}>{r.resumen}</p>
          <p><b>Próximo paso:</b> {r.proximoPaso} <span className="muted">({r.cuando})</span></p>
          <textarea value={mensaje} onChange={(e) => setMensaje(e.target.value)} aria-label="Mensaje sugerido" />
          <div className="acciones">
            <button type="button" className="btn sm ghost" onClick={copiar}>Copiar</button>
            {puedeEnviar && r.ventanaAbierta && <button type="button" className="btn sm" onClick={enviar.ejecutar} disabled={enviar.enviando || mensaje.trim().length < 2}>Enviar por WhatsApp</button>}
          </div>
          {!r.ventanaAbierta && <p className="muted">Pasaron más de 24 h de su último mensaje: usalo como guion para llamarlo.</p>}
        </>
      )}
    </div>
  );
}
