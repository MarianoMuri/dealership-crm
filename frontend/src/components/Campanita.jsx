import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { fechaHora } from '../lib/formato';

const ICONO = { 'Dato asignado': '👤', Peritaje: '🔧', 'Presupuesto visto': '👁' };

/** Avisos del usuario (por ejemplo, "el cliente vio el presupuesto"). Se actualiza solo cada minuto. */
export default function Campanita() {
  const [datos, setDatos] = useState({ noLeidas: 0, notificaciones: [] });
  const [abierta, setAbierta] = useState(false);
  const caja = useRef(null);
  useEffect(() => {
    let vivo = true;
    const cargar = () => api('/api/notificaciones').then((d) => { if (vivo) setDatos(d); }).catch(() => {});
    cargar();
    const t = setInterval(cargar, 60000);
    return () => { vivo = false; clearInterval(t); };
  }, []);
  useEffect(() => {
    if (!abierta) return undefined;
    const fuera = (e) => { if (caja.current && !caja.current.contains(e.target)) setAbierta(false); };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [abierta]);
  const abrir = () => {
    setAbierta(!abierta);
    if (!abierta && datos.noLeidas) {
      api('/api/notificaciones/leidas', { method: 'POST' }).then(() => setDatos((d) => ({ ...d, noLeidas: 0 }))).catch(() => {});
    }
  };
  return (
    <div className="campanita" ref={caja}>
      <button type="button" className="btn sm ghost-dark" onClick={abrir} aria-label={`Avisos${datos.noLeidas ? `: ${datos.noLeidas} sin leer` : ''}`}>
        🔔{datos.noLeidas > 0 && <span className="campanita-n">{datos.noLeidas}</span>}
      </button>
      {abierta && (
        <div className="campanita-lista" role="dialog" aria-label="Avisos">
          {!datos.notificaciones.length && <p className="muted">No tenés avisos.</p>}
          {datos.notificaciones.map((n) => (
            <Link key={n.id} to={n.clienteId ? `/clientes/${n.clienteId}` : '#'} className={n.leida ? '' : 'nueva'} onClick={() => setAbierta(false)}>
              <span>{ICONO[n.tipo] || '🔔'} {n.texto}</span>
              <small className="muted">{fechaHora(n.createdAt)}</small>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
