import { useState } from 'react';
import { api, urlApi } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { desdeInputFecha, describirUnidad, fecha, fechaHora, paraInputFecha, pesos } from '../lib/formato';
import { Campo, ErrorMsg, Modal, Pill } from './ui';

const n = (v) => Number(v) || 0;
const CONSULTA = [
  ['plataforma', 'Plataforma'], ['campana', 'Campaña'], ['conjunto', 'Conjunto de anuncios'], ['anuncio', 'Anuncio'],
  ['formulario', 'Formulario'], ['pagina', 'Página'], ['producto', 'Producto'], ['mensaje', 'Mensaje'],
];

/** Datos de la consulta que entró por un formulario (web, Instagram o Facebook). */
export function ConsultaWeb({ consulta }) {
  if (!consulta) return null;
  const filas = CONSULTA.filter(([k]) => consulta[k]);
  if (!filas.length) return null;
  return (
    <div className="consulta">
      <h4>Consulta {consulta.plataforma && consulta.plataforma !== 'web' ? `de ${consulta.plataforma}` : 'web'}</h4>
      <dl className="dl">
        {filas.map(([k, label]) => <div key={k} style={{ display: 'contents' }}><dt>{label}</dt><dd>{consulta[k]}</dd></div>)}
        {consulta.recibidoEn && <><dt>Recibida</dt><dd>{fechaHora(consulta.recibidoEn)}</dd></>}
      </dl>
    </div>
  );
}

/** Abre una ventana lista para imprimir o guardar como PDF. */
export function imprimirPresupuesto(p, cliente) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fila = (k, v, fuerte) => `<tr><td>${k}</td><td style="text-align:right">${fuerte ? `<b>${v}</b>` : v}</td></tr>`;
  const w = window.open('', '_blank', 'width=800,height=900');
  if (!w) return;
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Presupuesto ${esc(p.numero)}</title>
  <style>body{font-family:system-ui,sans-serif;margin:40px;color:#111}h1{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:18px 0}td{padding:8px;border-bottom:1px solid #ddd}.m{color:#666}</style></head><body>
  <h1>Presupuesto ${esc(p.numero)}</h1><div class="m">${esc(fecha(p.createdAt))} · Válido hasta ${esc(fecha(`${p.validoHasta}T12:00:00`))} · Vendedor: ${esc(p.autor)}</div>
  <p><b>Cliente:</b> ${esc(cliente.nombre)} · ${esc(cliente.telefono || '')}${cliente.email ? ` · ${esc(cliente.email)}` : ''}</p>
  <p><b>Unidad:</b> ${esc(p.unidad)} (${esc(p.unidadTipo)})</p>
  <table>${fila('Precio', esc(pesos(p.precio)))}${p.bonificacion ? fila('Bonificación', `− ${esc(pesos(p.bonificacion))}`) : ''}${p.tomaUsado ? fila('Toma de su usado', `− ${esc(pesos(p.tomaUsado))}`) : ''}
  ${fila('Total', esc(pesos(p.total)), true)}${p.anticipo ? fila('Anticipo', esc(pesos(p.anticipo))) + fila('Saldo', esc(pesos(p.saldo)), true) : ''}</table>
  ${p.formaPago ? `<p><b>Forma de pago:</b> ${esc(p.formaPago)}</p>` : ''}${p.observaciones ? `<p><b>Observaciones:</b> ${esc(p.observaciones)}</p>` : ''}
  <p class="m">Precios sujetos a disponibilidad de la unidad. La toma del usado queda sujeta a la revisión final del vehículo.</p>
  <script>window.onload=()=>window.print()</script></body></html>`);
  w.document.close();
}

/** Listas de solo lectura (las usa también "Ver cliente"). */
export function ListaGestiones({ presupuestos = [], pruebas = [], adjuntos = [], cliente, onCerrarPrueba }) {
  if (!presupuestos.length && !pruebas.length && !adjuntos.length) return <p className="muted">Sin presupuestos, pruebas de manejo ni archivos.</p>;
  return (
    <div className="gestiones">
      {presupuestos.length > 0 && <h4>Presupuestos</h4>}
      {presupuestos.map((p) => (
        <div key={p.id} className="gestion">
          <div><b>{p.numero}</b> · {p.unidad} · total <b>{pesos(p.total)}</b>{p.bonificacion ? ` (bonif. ${pesos(p.bonificacion)})` : ''}{p.tomaUsado ? ` · toma ${pesos(p.tomaUsado)}` : ''}</div>
          <div className="muted">{fechaHora(p.createdAt)} · {p.autor} · válido hasta {fecha(`${p.validoHasta}T12:00:00`)}{p.formaPago ? ` · ${p.formaPago}` : ''}</div>
          {cliente && <button type="button" className="btn sm ghost" onClick={() => imprimirPresupuesto(p, cliente)}>Imprimir / PDF</button>}
        </div>
      ))}
      {pruebas.length > 0 && <h4>Pruebas de manejo</h4>}
      {pruebas.map((p) => (
        <div key={p.id} className="gestion">
          <div><b>{p.unidad}</b> · {fechaHora(p.fecha)} <Pill clase={p.estado === 'Realizada' ? 'p-ok' : p.estado === 'Cancelada' ? 'p-bad' : 'p-warn'}>{p.estado}</Pill></div>
          {(p.resultado || p.observaciones) && <div className="muted">{p.resultado || p.observaciones}</div>}
          {onCerrarPrueba && p.estado === 'Agendada' && <button type="button" className="btn sm ghost" onClick={() => onCerrarPrueba(p)}>Cerrar prueba</button>}
        </div>
      ))}
      {adjuntos.length > 0 && <h4>Archivos</h4>}
      {adjuntos.map((a) => (
        <div key={a.id} className="gestion">
          <a href={urlApi(a.url)} target="_blank" rel="noreferrer">{a.tipoMime === 'application/pdf' ? '📄' : '🖼️'} {a.nombre}</a>
          <span className="muted"> · {a.subidoPor} · {fechaHora(a.createdAt)}</span>
        </div>
      ))}
    </div>
  );
}

function Formulario({ titulo, boton, onCerrar, onListo, enviar, children }) {
  const accion = useAccion(async () => { await enviar(); onListo(); });
  return (
    <Modal titulo={titulo} onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); accion.ejecutar(); }}>
        {children}
        <ErrorMsg error={accion.error} />
        <div className="acciones"><button className="btn" disabled={accion.enviando}>{boton}</button></div>
      </form>
    </Modal>
  );
}

function NuevoPresupuesto({ cliente, onCerrar, onListo }) {
  const [tipo, setTipo] = useState(cliente.interesTipo === 'Usado' ? 'Usado' : '0km');
  const [f, setF] = useState({ unidadId: '', unidad: '', precio: '', bonificacion: '', tomaUsado: '', anticipo: '', formaPago: '', observaciones: '', validoHasta: paraInputFecha(new Date(Date.now() + 7 * 86400000)).slice(0, 10) });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const q = tipo === '0km' ? { tipo: '0km', estado: 'Disponible' } : { tipo: 'usados', estado: 'En stock' };
  const stock = useDatos('/api/stock', q);
  const unidades = stock.datos?.unidades || [];
  const elegida = unidades.find((u) => String(u.id) === f.unidadId);
  const precio = elegida ? n(elegida.precio) : n(f.precio);
  const total = precio - n(f.bonificacion) - n(f.tomaUsado);
  return (
    <Formulario titulo="Nuevo presupuesto" boton="Guardar presupuesto" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/presupuestos`, {
        method: 'POST',
        body: {
          unidadTipo: tipo, unidadId: f.unidadId && f.unidadId !== 'otro' ? Number(f.unidadId) : undefined, unidad: f.unidad, precio: f.precio,
          bonificacion: f.bonificacion, tomaUsado: f.tomaUsado, anticipo: f.anticipo, formaPago: f.formaPago, observaciones: f.observaciones, validoHasta: f.validoHasta,
        },
      })}>
      <Campo label="Tipo">
        <div className="opciones" role="radiogroup" aria-label="Tipo">
          {['0km', 'Usado'].map((t) => <label key={t}><input type="radio" name="tipoP" checked={tipo === t} onChange={() => { setTipo(t); setF({ ...f, unidadId: '' }); }} /> {t}</label>)}
        </div>
      </Campo>
      <Campo label="Unidad">
        <select value={f.unidadId} onChange={set('unidadId')} required aria-label="Unidad del presupuesto">
          <option value="">{stock.cargando ? 'Cargando stock…' : 'Elegí la unidad'}</option>
          <option value="otro">Otro (no está en stock)</option>
          {unidades.map((u) => <option key={u.id} value={u.id}>{describirUnidad(u)} — {pesos(u.precio)}</option>)}
        </select>
      </Campo>
      {f.unidadId === 'otro' && (
        <div className="grid g2">
          <Campo label="¿Cuál?"><input value={f.unidad} onChange={set('unidad')} required placeholder="Modelo, versión, año" /></Campo>
          <Campo label="Precio"><input type="number" min="1" value={f.precio} onChange={set('precio')} required /></Campo>
        </div>
      )}
      <div className="grid g2">
        <Campo label="Bonificación" ayuda="Si ponés bonificación, Gerencia recibe un aviso."><input type="number" min="0" value={f.bonificacion} onChange={set('bonificacion')} /></Campo>
        {cliente.tieneUsado && <Campo label="Toma de su usado" ayuda="Hasta la toma que cotizó Gerencia en el peritaje."><input type="number" min="0" value={f.tomaUsado} onChange={set('tomaUsado')} /></Campo>}
        <Campo label="Anticipo"><input type="number" min="0" value={f.anticipo} onChange={set('anticipo')} /></Campo>
        <Campo label="Válido hasta"><input type="date" value={f.validoHasta} min={paraInputFecha().slice(0, 10)} onChange={set('validoHasta')} required /></Campo>
      </div>
      <Campo label="Forma de pago"><input value={f.formaPago} onChange={set('formaPago')} placeholder="Contado, crédito prendario, plan…" maxLength={200} /></Campo>
      <Campo label="Observaciones"><textarea value={f.observaciones} onChange={set('observaciones')} maxLength={1990} /></Campo>
      {precio > 0 && <p className="total-presupuesto">Total: <b>{pesos(total)}</b>{n(f.anticipo) ? <> · Saldo: <b>{pesos(total - n(f.anticipo))}</b></> : null}</p>}
      <ErrorMsg error={stock.error} />
    </Formulario>
  );
}

function AgendarPrueba({ cliente, onCerrar, onListo }) {
  const manana = new Date(Date.now() + 86400000); manana.setHours(11, 0, 0, 0);
  const [f, setF] = useState({ unidad: cliente.interes || '', fecha: paraInputFecha(manana), observaciones: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Formulario titulo="Prueba de manejo" boton="Agendar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/pruebas`, { method: 'POST', body: { ...f, fecha: desdeInputFecha(f.fecha) } })}>
      <Campo label="Unidad"><input value={f.unidad} onChange={set('unidad')} required placeholder="Modelo y versión" /></Campo>
      <Campo label="Fecha y hora"><input type="datetime-local" value={f.fecha} onChange={set('fecha')} required /></Campo>
      <Campo label="Observaciones"><textarea value={f.observaciones} onChange={set('observaciones')} maxLength={1990} /></Campo>
      <p className="muted">Queda en tu calendario. Antes de salir, pedile el registro de conducir vigente.</p>
    </Formulario>
  );
}

function CerrarPrueba({ cliente, prueba, onCerrar, onListo }) {
  const [f, setF] = useState({ estado: 'Realizada', registroVerificado: false, resultado: '' });
  return (
    <Formulario titulo={`Prueba de manejo · ${prueba.unidad}`} boton="Guardar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/pruebas/${prueba.id}/cerrar`, { method: 'POST', body: f })}>
      <Campo label="¿Se hizo?">
        <div className="opciones" role="radiogroup" aria-label="¿Se hizo?">
          {['Realizada', 'Cancelada'].map((e) => <label key={e}><input type="radio" name="estadoPrueba" checked={f.estado === e} onChange={() => setF({ ...f, estado: e })} /> {e}</label>)}
        </div>
      </Campo>
      {f.estado === 'Realizada' && (
        <label className="check"><input type="checkbox" checked={f.registroVerificado} onChange={(e) => setF({ ...f, registroVerificado: e.target.checked })} /> Verifiqué el registro de conducir vigente</label>
      )}
      <Campo label={f.estado === 'Realizada' ? '¿Cómo le fue?' : 'Motivo'}><textarea value={f.resultado} onChange={(e) => setF({ ...f, resultado: e.target.value })} required={f.estado === 'Realizada'} maxLength={1990} /></Campo>
    </Formulario>
  );
}

function Adjuntar({ cliente, onCerrar, onListo }) {
  const [archivo, setArchivo] = useState(null);
  const [nombre, setNombre] = useState('');
  return (
    <Formulario titulo="Adjuntar archivo" boton="Subir" onCerrar={onCerrar} onListo={onListo}
      enviar={() => {
        const fd = new FormData();
        fd.append('archivos', archivo);
        fd.append('nombres', nombre || archivo.name);
        return api(`/api/clientes/${cliente.id}/adjuntos`, { method: 'POST', body: fd });
      }}>
      <Campo label="Archivo" ayuda="PDF, JPG, PNG o WEBP. Hasta 10 MB."><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setArchivo(e.target.files[0] || null)} required /></Campo>
      <Campo label="Nombre"><input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej.: DNI frente, recibo de sueldo" maxLength={120} /></Campo>
    </Formulario>
  );
}

/** Presupuestos, pruebas de manejo y archivos del cliente, en su ficha. */
export default function GestionesCliente({ cliente, puedeCargar, avisar, onCambio }) {
  const { datos, error, recargar } = useDatos(`/api/clientes/${cliente.id}/gestiones`);
  const [modal, setModal] = useState(null);
  const listo = (t) => () => { setModal(null); avisar(t); recargar(); onCambio?.(); };
  return (
    <div className="card">
      <h3>Presupuestos, pruebas y archivos</h3>
      <ErrorMsg error={error} />
      {datos && <ListaGestiones {...datos} cliente={cliente} onCerrarPrueba={puedeCargar ? (p) => setModal({ prueba: p }) : null} />}
      {puedeCargar && (
        <div className="acciones">
          <button type="button" className="btn ghost" onClick={() => setModal('presupuesto')}>Presupuesto</button>
          <button type="button" className="btn ghost" onClick={() => setModal('prueba')}>Prueba de manejo</button>
          <button type="button" className="btn ghost" onClick={() => setModal('adjunto')}>Adjuntar archivo</button>
        </div>
      )}
      {modal === 'presupuesto' && <NuevoPresupuesto cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Presupuesto guardado.')} />}
      {modal === 'prueba' && <AgendarPrueba cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Prueba de manejo agendada.')} />}
      {modal === 'adjunto' && <Adjuntar cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Archivo adjuntado.')} />}
      {modal?.prueba && <CerrarPrueba cliente={cliente} prueba={modal.prueba} onCerrar={() => setModal(null)} onListo={listo('Prueba de manejo cerrada.')} />}
    </div>
  );
}
