import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { fecha } from '../lib/formato';
import { Cargando, ErrorMsg, Pill } from './ui';

/** Resumen diario (con o sin IA). Llega por mail a las 8; acá se puede ver y regenerar. */
export function ResumenDiario() {
  const { datos, error, recargar } = useDatos('/api/ia/resumen-diario');
  const generar = useAccion(async () => { await api('/api/ia/resumen-diario', { method: 'POST' }); recargar(); });
  const r = datos?.resumen;
  return (
    <div className="card">
      <div className="barra" style={{ marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>Resumen del día {r && <span className="muted">· {fecha(`${r.fecha}T12:00:00-03:00`)}</span>} {r?.conIA && <Pill clase="p-info">IA</Pill>}</h3>
        <div className="der"><button type="button" className="btn sm ghost" onClick={generar.ejecutar} disabled={generar.enviando}>{generar.enviando ? 'Generando…' : 'Generar ahora'}</button></div>
      </div>
      <ErrorMsg error={error || generar.error} />
      {r ? <div style={{ whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{r.texto.replace(/^Resumen del [^\n]*\n+/, '')}</div> : <p className="muted">Todavía no hay resumen. Sale todos los días a las 8 por mail al Dueño y a Gerencia.</p>}
    </div>
  );
}

/** Preguntas en lenguaje común sobre el negocio. */
export function Preguntar() {
  const [pregunta, setPregunta] = useState('');
  const [respuesta, setRespuesta] = useState(null);
  const enviar = useAccion(async () => setRespuesta(await api('/api/ia/preguntar', { method: 'POST', body: { pregunta } })));
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); enviar.ejecutar(); }}>
      <h3>Preguntale al sistema</h3>
      <p className="sub">Por ejemplo: "¿cuánto vendió Lucas este mes y con cuánto descuento?" o "¿qué usados llevan más de 60 días en stock?"</p>
      <div className="barra">
        <input value={pregunta} onChange={(e) => setPregunta(e.target.value)} placeholder="Escribí tu pregunta…" style={{ flex: 1 }} aria-label="Pregunta" />
        <button className="btn" disabled={enviar.enviando || pregunta.trim().length < 5}>{enviar.enviando ? 'Buscando…' : 'Preguntar'}</button>
      </div>
      <ErrorMsg error={enviar.error} />
      {respuesta && <div className="ok-box" style={{ whiteSpace: 'pre-wrap', color: 'var(--ink)' }}>{respuesta.respuesta}</div>}
    </form>
  );
}

const NIVEL = { revisar: 'p-bad', atención: 'p-warn', normal: 'p-ok' };

/** Análisis de patrones por vendedor (a pedido, porque usa IA). */
export function PatronesVendedores() {
  const [resultado, setResultado] = useState(null);
  const analizar = useAccion(async () => setResultado(await api('/api/ia/patrones')));
  return (
    <div className="card">
      <div className="barra" style={{ marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>Señales por vendedor (IA)</h3>
        <div className="der"><button type="button" className="btn sm ghost" onClick={analizar.ejecutar} disabled={analizar.enviando}>{analizar.enviando ? 'Analizando…' : 'Analizar últimos 90 días'}</button></div>
      </div>
      <p className="sub">Compara a cada vendedor con el resto: usados que no entran, tomas bajas, descuentos, pagos de terceros y tiempos de respuesta. Son señales para revisar, no conclusiones.</p>
      <ErrorMsg error={analizar.error} />
      {analizar.enviando && <Cargando texto="Analizando…" />}
      {resultado && (
        <>
          <ul className="lista-c">
            {resultado.vendedores.map((v) => (
              <li key={v.vendedor}>
                <b>{v.vendedor}</b> <Pill clase={NIVEL[v.nivel]}>{v.nivel}</Pill>
                <ul>{v.hallazgos.map((x) => <li key={x}>{x}</li>)}</ul>
                {v.sugerencia && <div className="meta">Sugerencia: {v.sugerencia}</div>}
              </li>
            ))}
          </ul>
          <p className="muted">{resultado.general}</p>
        </>
      )}
    </div>
  );
}
