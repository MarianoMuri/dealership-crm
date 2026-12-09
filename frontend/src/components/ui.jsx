import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { claseEstado, errorCelular } from '../lib/formato';

export const Pill = ({ children, clase }) => <span className={`pill ${clase || claseEstado(children)}`}>{children}</span>;

export const Cargando = ({ texto = 'Cargando…' }) => <p className="muted" role="status">{texto}</p>;

export function ErrorMsg({ error }) {
  if (!error) return null;
  const extra = error.datos?.errores?.length > 1 ? error.datos.errores : null;
  const faltan = error.datos?.faltan;
  return (
    <div className="lock" role="alert">
      {error.message}
      {extra && <ul>{extra.map((e) => <li key={e}>{e}</li>)}</ul>}
      {Array.isArray(faltan) && <ul>{faltan.map((e) => <li key={e}>{e}</li>)}</ul>}
    </div>
  );
}

export function Modal({ titulo, onCerrar, children, ancho }) {
  const ref = useRef(null);
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onCerrar();
    document.addEventListener('keydown', esc);
    ref.current?.querySelector('input,select,textarea,button')?.focus();
    return () => document.removeEventListener('keydown', esc);
  }, [onCerrar]);
  return (
    <div className="ov" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className="md" role="dialog" aria-modal="true" aria-label={titulo} ref={ref} style={ancho ? { maxWidth: ancho } : undefined}>
        <div className="hd"><span>{titulo}</span><button type="button" className="x" onClick={onCerrar} aria-label="Cerrar">×</button></div>
        <div className="bd">{children}</div>
      </div>
    </div>
  );
}

export function Campo({ label, children, ayuda }) {
  return (
    <label className="campo">
      <span>{label}</span>
      {children}
      {ayuda && <small className="muted">{ayuda}</small>}
    </label>
  );
}

export function Kpi({ valor, label, clase, onClick, activo }) {
  const cuerpo = <><div className="kpi">{valor}</div><div className="kpi-l">{label}{onClick ? <span className="kpi-ver"> {activo ? '▴' : '▾'}</span> : null}</div></>;
  if (!onClick) return <div className={`card kpi-card ${clase || ''}`}>{cuerpo}</div>;
  return <button type="button" className={`card kpi-card kpi-boton ${clase || ''}${activo ? ' activo' : ''}`} onClick={onClick} aria-expanded={Boolean(activo)}>{cuerpo}</button>;
}

const ContextoAviso = createContext(() => {});
export function ProveedorAvisos({ children }) {
  const [aviso, setAviso] = useState(null);
  const avisar = useCallback((texto) => {
    setAviso({ texto, id: Date.now() });
  }, []);
  useEffect(() => {
    if (!aviso) return undefined;
    const t = setTimeout(() => setAviso(null), 4500);
    return () => clearTimeout(t);
  }, [aviso]);
  return (
    <ContextoAviso.Provider value={avisar}>
      {children}
      <div className={`toast ${aviso ? 'show' : ''}`} role="status" aria-live="polite">{aviso?.texto}</div>
    </ContextoAviso.Provider>
  );
}
export const useAviso = () => useContext(ContextoAviso);

export function Tabla({ columnas, filas, vacio = 'Sin datos.', claveFila = (f) => f.id, onFila, claseFila }) {
  if (!filas?.length) return <p className="muted">{vacio}</p>;
  return (
    <div className="tabla">
      <table>
        <thead><tr>{columnas.map((c) => <th key={c.titulo} className={c.num ? 'num' : undefined}>{c.titulo}</th>)}</tr></thead>
        <tbody>
          {filas.map((f) => (
            <tr key={claveFila(f)} onClick={onFila ? () => onFila(f) : undefined} className={[onFila && 'clic', claseFila?.(f)].filter(Boolean).join(' ') || undefined}>
              {columnas.map((c) => <td key={c.titulo} className={c.num ? 'num' : undefined}>{c.render ? c.render(f) : f[c.campo]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Celular cargado a mano: avisa mientras escriben y no deja guardar si no son 10 números sin 0 ni 15. */
export function CampoCelular({ label = 'Celular', valor, onCambio, etiqueta, required, ...resto }) {
  const ref = useRef(null);
  const error = errorCelular(valor, etiqueta || (label === 'Celular' ? 'El celular' : `El ${label.toLowerCase()}`));
  useEffect(() => { ref.current?.setCustomValidity(error || ''); }, [error]);
  return (
    <label className="campo">
      <span>{label}</span>
      <input ref={ref} value={valor} onChange={(e) => onCambio(e.target.value)} inputMode="numeric" maxLength={13} placeholder="2915145142"
        aria-invalid={Boolean(error)} className={error ? 'invalido' : undefined} required={required} {...resto} />
      {error ? <small className="campo-error">{error}</small> : <small className="muted">10 números, sin 0, sin 15 y sin espacios ni guiones. Ej.: 2915145142</small>}
    </label>
  );
}
