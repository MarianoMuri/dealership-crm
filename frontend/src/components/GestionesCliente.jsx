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

const descUsado = (u) => (u ? `${[u.marca, u.modelo, u.anio].filter(Boolean).join(' ')}${u.dominio ? ` (${u.dominio})` : ''}${u.km != null ? ` · ${Number(u.km).toLocaleString('es-AR')} km` : ''}` : '');

/** Escribe el presupuesto en una ventana lista para imprimir o guardar como PDF. */
export function imprimirPresupuesto(p, cliente, ventana = null) {
  const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const w = ventana || window.open('', '_blank', 'width=900,height=900');
  if (!w) return;
  const filas = p.items.map((i) => `<tr><td>${esc(i.unidad)}</td><td>${esc(pesos(i.precio))}</td><td>${i.bonificacion ? `− ${esc(pesos(i.bonificacion))}` : '—'}</td>${p.tomaUsado ? `<td>− ${esc(pesos(p.tomaUsado))}</td>` : ''}<td><b>${esc(pesos(i.aPagar))}</b></td>${p.anticipo ? `<td>${esc(pesos(i.saldo))}</td>` : ''}</tr>`).join('');
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Presupuesto ${esc(p.numero)}</title>
  <style>body{font-family:system-ui,sans-serif;margin:40px;color:#111}h1{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:18px 0}th,td{padding:8px;border-bottom:1px solid #ddd;text-align:left}th{background:#f3f3f3}.m{color:#666}.c{white-space:pre-wrap}</style></head><body>
  <h1>Presupuesto ${esc(p.numero)}</h1><div class="m">${esc(fecha(p.createdAt))} · Válido hasta ${esc(fecha(`${p.validoHasta}T12:00:00`))} · Vendedor: ${esc(p.autor)}</div>
  <p><b>Cliente:</b> ${esc(cliente.nombre)} · ${esc(cliente.telefono || '')}${cliente.email ? ` · ${esc(cliente.email)}` : ''}</p>
  <p><b>Tipo:</b> ${esc(p.unidadTipo)}${p.formaPago ? ` · <b>Operación:</b> ${esc(p.formaPago)}` : ''}</p>
  <table><tr><th>Unidad</th><th>Precio</th><th>Bonificación</th>${p.tomaUsado ? '<th>Toma de su usado</th>' : ''}<th>A pagar</th>${p.anticipo ? `<th>Saldo (anticipo ${esc(pesos(p.anticipo))})</th>` : ''}</tr>${filas}</table>
  ${p.usadoCliente ? `<p><b>Unidad actual:</b> ${esc(descUsado(p.usadoCliente))} · ${p.usadoCliente.permuta ? 'Permuta' : 'No permuta'}${p.usadoCliente.otros ? ` · ${esc(p.usadoCliente.otros)}` : ''}</p>` : ''}
  ${p.observaciones ? `<p><b>Condiciones comerciales:</b></p><div class="c">${esc(p.observaciones)}</div>` : ''}
  <p class="m">Precios sujetos a disponibilidad de la unidad.${p.tomaUsado ? ' La toma del usado queda sujeta a la revisión final del vehículo.' : ''}</p>
  <script>window.onload=()=>window.print()</script></body></html>`);
  w.document.close();
}

/** Manda un presupuesto ya hecho: WhatsApp abre el chat con el texto listo; el mail lo manda el sistema. */
export async function enviarPresupuestoPor(clienteId, p, canal, avisar, despues) {
  const v = canal === 'whatsapp' ? window.open('', '_blank') : null; // con el clic, si no el navegador la bloquea
  try {
    const r = await api(`/api/clientes/${clienteId}/presupuestos/${p.id}/enviar`, { method: 'POST', body: { canal } });
    if (v) v.location.href = r.link; else avisar(`Presupuesto ${p.numero} enviado por mail.`);
    despues?.();
  } catch (e) { v?.close(); avisar(e.message); }
}

/** Listas de solo lectura (las usa también "Ver cliente"). */
export function ListaGestiones({ presupuestos = [], pruebas = [], adjuntos = [], cliente, onCerrarPrueba, onEnviar }) {
  if (!presupuestos.length && !pruebas.length && !adjuntos.length) return <p className="muted">Sin presupuestos, pruebas de manejo ni archivos.</p>;
  return (
    <div className="gestiones">
      {presupuestos.length > 0 && <h4>Presupuestos</h4>}
      {presupuestos.map((p) => (
        <div key={p.id} className="gestion">
          <div><b>{p.numero}</b> · {p.unidadTipo} · {p.items.length} unidad{p.items.length === 1 ? '' : 'es'}{p.formaPago ? ` · ${p.formaPago}` : ''}</div>
          <ul className="presu-items">
            {p.items.map((i) => (
              <li key={`${i.unidadId}-${i.unidad}`}>{i.unidad}: {pesos(i.precio)}{i.bonificacion ? ` − bonif. ${pesos(i.bonificacion)}` : ''}{p.tomaUsado ? ` − toma ${pesos(p.tomaUsado)}` : ''} = <b>{pesos(i.aPagar)}</b></li>
            ))}
          </ul>
          <div className="muted">
            {fechaHora(p.createdAt)} · {p.autor} · válido hasta {fecha(`${p.validoHasta}T12:00:00`)}
            {p.anticipo ? ` · anticipo ${pesos(p.anticipo)}` : ''}
            {p.usadoCliente ? ` · unidad actual: ${descUsado(p.usadoCliente)} (${p.usadoCliente.permuta ? 'permuta' : 'no permuta'})` : ''}
          </div>
          {p.observaciones && <div className="muted presu-cond">{p.observaciones}</div>}
          {cliente && (
            <div className="acciones-chicas">
              <button type="button" className="btn sm ghost" onClick={() => { imprimirPresupuesto(p, cliente); if (onEnviar) api(`/api/clientes/${cliente.id}/presupuestos/${p.id}/enviar`, { method: 'POST', body: { canal: 'imprimir' } }).catch(() => {}); }}>Imprimir / PDF</button>
              {onEnviar && <button type="button" className="btn sm ghost" onClick={() => onEnviar(p, 'whatsapp')}>WhatsApp</button>}
              {onEnviar && <button type="button" className="btn sm ghost" onClick={() => onEnviar(p, 'email')}>Email</button>}
            </div>
          )}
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

function Formulario({ titulo, boton, onCerrar, onListo, enviar, children, ancho }) {
  const accion = useAccion(async () => { const r = await enviar(); onListo(r); });
  return (
    <Modal titulo={titulo} onCerrar={onCerrar} ancho={ancho}>
      <form onSubmit={(e) => { e.preventDefault(); accion.ejecutar(); }}>
        {children}
        <ErrorMsg error={accion.error} />
        <div className="acciones"><button className="btn" disabled={accion.enviando}>{boton}</button></div>
      </form>
    </Modal>
  );
}

const MARCAS = ['Chevrolet', 'Fiat', 'Ford', 'Peugeot', 'Renault', 'Toyota', 'Volkswagen', 'Citroën', 'Nissan', 'Honda', 'Jeep', 'Otra'];
const OPERACIONES = ['Contado', 'Financiado', 'Contado y financiado', 'Leasing'];

/** Elegir varias unidades del stock (con tilde) y agregar las que no están en stock. */
function ElegirUnidades({ tipo, items, setItems }) {
  const q = tipo === '0km' ? { tipo: '0km', estado: 'Disponible' } : tipo === 'Usado' ? { tipo: 'usados', estado: 'En stock' } : null;
  const stock = useDatos(q ? '/api/stock' : null, q || undefined);
  const [filtro, setFiltro] = useState('');
  const unidades = (stock.datos?.unidades || []).filter((u) => describirUnidad(u).toLowerCase().includes(filtro.toLowerCase()));
  const elegida = (id) => items.find((i) => i.unidadId === id);
  const alternar = (u) => setItems(elegida(u.id) ? items.filter((i) => i.unidadId !== u.id) : [...items, { unidadId: u.id, unidad: describirUnidad(u), precio: Number(u.precio), bonificacion: '' }]);
  const cambiar = (idx, k, v) => setItems(items.map((it, i) => (i === idx ? { ...it, [k]: v } : it)));
  return (
    <div className="presu-unidades">
      {q && (
        <>
          <input placeholder="Buscar en el stock…" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Buscar unidad" />
          <div className="presu-stock">
            {stock.cargando && <p className="muted">Cargando stock…</p>}
            {!stock.cargando && !unidades.length && <p className="muted">No hay unidades {tipo === '0km' ? 'disponibles' : 'en stock'}.</p>}
            {unidades.map((u) => (
              <label key={u.id} className={elegida(u.id) ? 'sel' : ''}>
                <input type="checkbox" checked={Boolean(elegida(u.id))} onChange={() => alternar(u)} /> {describirUnidad(u)} <span className="muted">— {pesos(u.precio)}</span>
              </label>
            ))}
          </div>
        </>
      )}
      {items.length === 0 && <div className="presu-vacio">Seleccioná al menos una unidad para presupuestar</div>}
      {items.length > 0 && (
        <table className="presu-tabla">
          <thead><tr><th>Unidad</th><th>Precio</th><th>Bonificación</th><th aria-label="Quitar" /></tr></thead>
          <tbody>
            {items.map((it, idx) => (
              <tr key={it.unidadId || `m${idx}`}>
                <td>{it.unidadId ? it.unidad : <input value={it.unidad} onChange={(e) => cambiar(idx, 'unidad', e.target.value)} placeholder={tipo === 'Plan de Ahorro' ? 'Plan y modelo' : 'Modelo, versión, año'} required aria-label="Unidad" />}</td>
                <td>{it.unidadId ? pesos(it.precio) : <input type="number" min="1" value={it.precio} onChange={(e) => cambiar(idx, 'precio', e.target.value)} required aria-label="Precio" />}</td>
                <td><input type="number" min="0" value={it.bonificacion} onChange={(e) => cambiar(idx, 'bonificacion', e.target.value)} aria-label={`Bonificación ${it.unidad}`} /></td>
                <td><button type="button" className="btn sm ghost" onClick={() => setItems(items.filter((_, i) => i !== idx))} aria-label="Quitar">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button type="button" className="btn sm ghost" onClick={() => setItems([...items, { unidadId: null, unidad: '', precio: '', bonificacion: '' }])}>
        + {tipo === 'Plan de Ahorro' ? 'Agregar plan' : 'Agregar una que no está en stock'}
      </button>
      {items.some((i) => n(i.bonificacion)) && <p className="muted">Con bonificación, Gerencia recibe un aviso.</p>}
      <ErrorMsg error={stock.error} />
    </div>
  );
}

function NuevoPresupuesto({ cliente, onCerrar, onListo }) {
  const [tipo, setTipo] = useState('');
  const [items, setItems] = useState([]);
  const [f, setF] = useState({ tipoOperacion: '', condiciones: '', anticipo: '', validoHasta: paraInputFecha(new Date(Date.now() + 7 * 86400000)).slice(0, 10) });
  const [sinUsado, setSinUsado] = useState(!cliente.tieneUsado);
  const [u, setU] = useState({ marca: '', modelo: cliente.usadoModelo || '', anio: '', km: '', dominio: cliente.usadoPatente || '', permuta: Boolean(cliente.tieneUsado), otros: '', toma: '' });
  const [enviarPor, setEnviarPor] = useState({ whatsapp: false, email: false, imprimir: false });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setUs = (k) => (e) => setU({ ...u, [k]: e.target.value });
  const toma = !sinUsado && u.permuta ? n(u.toma) : 0;
  const elegirTipo = (t) => { setTipo(t); setItems([]); };

  const enviar = async () => {
    if (!tipo) throw new Error('Seleccioná un tipo de unidad: 0km, usado o plan de ahorro.');
    if (enviarPor.email && !cliente.email) throw new Error('El cliente no tiene mail cargado: destildá "Email" o cargale el mail.');
    // Las ventanas se abren ahora (con el clic); si no, el navegador las bloquea.
    const vImprimir = enviarPor.imprimir ? window.open('', '_blank', 'width=900,height=900') : null;
    const vWhatsApp = enviarPor.whatsapp ? window.open('', '_blank') : null;
    try {
      const { presupuesto } = await api(`/api/clientes/${cliente.id}/presupuestos`, {
        method: 'POST',
        body: {
          unidadTipo: tipo, tipoOperacion: f.tipoOperacion || undefined, condiciones: f.condiciones, anticipo: f.anticipo, validoHasta: f.validoHasta,
          items: items.map((i) => ({ unidadId: i.unidadId || undefined, unidad: i.unidad, precio: i.precio, bonificacion: i.bonificacion })),
          usadoCliente: sinUsado ? null : { marca: u.marca, modelo: u.modelo, anio: u.anio || null, km: u.km === '' ? null : u.km, dominio: u.dominio, permuta: u.permuta, otros: u.otros },
          tomaUsado: toma,
        },
      });
      const avisos = [];
      if (vImprimir) { imprimirPresupuesto(presupuesto, cliente, vImprimir); await api(`/api/clientes/${cliente.id}/presupuestos/${presupuesto.id}/enviar`, { method: 'POST', body: { canal: 'imprimir' } }); }
      if (vWhatsApp) { const r = await api(`/api/clientes/${cliente.id}/presupuestos/${presupuesto.id}/enviar`, { method: 'POST', body: { canal: 'whatsapp' } }); vWhatsApp.location.href = r.link; }
      if (enviarPor.email) { await api(`/api/clientes/${cliente.id}/presupuestos/${presupuesto.id}/enviar`, { method: 'POST', body: { canal: 'email' } }); avisos.push(`mail enviado a ${cliente.email}`); }
      return { presupuesto, avisos };
    } catch (e) {
      vImprimir?.close(); vWhatsApp?.close();
      throw e;
    }
  };

  return (
    <Formulario titulo="Nuevo presupuesto" boton="Guardar" onCerrar={onCerrar} onListo={onListo} enviar={enviar} ancho={1100}>
      <div className="presu-hd">
        <h3>Datos de la relación comercial</h3>
        <div className="opciones" role="radiogroup" aria-label="Tipo de unidad">
          {['0km', 'Usado', 'Plan de Ahorro'].map((t) => <label key={t}><input type="radio" name="tipoUnidad" checked={tipo === t} onChange={() => elegirTipo(t)} /> {t}</label>)}
        </div>
      </div>
      {!tipo && <p className="presu-falta">*Seleccioná un tipo de unidad</p>}
      <div className="presu-grid">
        <div>
          <Campo label="Tipo de operación">
            <select value={f.tipoOperacion} onChange={set('tipoOperacion')}>
              <option value="">Elegí</option>
              {OPERACIONES.map((o) => <option key={o}>{o}</option>)}
            </select>
          </Campo>
          {tipo ? <ElegirUnidades key={tipo} tipo={tipo} items={items} setItems={setItems} /> : <div className="presu-vacio">Seleccioná al menos una unidad para presupuestar</div>}
          <div className="grid g2">
            <Campo label="Anticipo"><input type="number" min="0" value={f.anticipo} onChange={set('anticipo')} /></Campo>
            <Campo label="Válido hasta"><input type="date" value={f.validoHasta} min={paraInputFecha().slice(0, 10)} onChange={set('validoHasta')} required /></Campo>
          </div>
        </div>
        <Campo label="Condiciones comerciales">
          <textarea className="presu-condiciones" value={f.condiciones} onChange={set('condiciones')} placeholder="Indicá las condiciones comerciales" maxLength={4000} />
        </Campo>
      </div>

      <div className="presu-hd">
        <h3>Datos de la unidad actual del cliente</h3>
        <label className="check"><input type="checkbox" checked={sinUsado} onChange={(e) => setSinUsado(e.target.checked)} /> No tiene unidad actual</label>
      </div>
      {!sinUsado && (
        <>
          <div className="grid g4">
            <Campo label="Marca"><select value={u.marca} onChange={setUs('marca')}><option value="">Marca</option>{MARCAS.map((m) => <option key={m}>{m}</option>)}</select></Campo>
            <Campo label="Modelo"><input value={u.modelo} onChange={setUs('modelo')} /></Campo>
            <Campo label="Año"><input type="number" min="1950" max={new Date().getFullYear() + 1} value={u.anio} onChange={setUs('anio')} /></Campo>
            <Campo label="Kilómetros"><input type="number" min="0" value={u.km} onChange={setUs('km')} /></Campo>
            <Campo label="Valor toma" ayuda="Hasta la que cotizó Gerencia en el peritaje.">
              <input type="number" min="0" value={u.toma} onChange={setUs('toma')} disabled={!u.permuta} />
            </Campo>
            <Campo label="Dominio"><input value={u.dominio} onChange={setUs('dominio')} maxLength={12} /></Campo>
            <Campo label="¿Permuta?">
              <div className="segmentado" role="radiogroup" aria-label="Permuta">
                <button type="button" className={u.permuta ? 'on' : ''} aria-pressed={u.permuta} onClick={() => setU({ ...u, permuta: true })}>Permuta</button>
                <button type="button" className={!u.permuta ? 'on' : ''} aria-pressed={!u.permuta} onClick={() => setU({ ...u, permuta: false, toma: '' })}>No permuta</button>
              </div>
            </Campo>
          </div>
          <Campo label="Otros datos"><input value={u.otros} onChange={setUs('otros')} maxLength={300} /></Campo>
        </>
      )}

      {items.length > 0 && (
        <div className="total-presupuesto">
          {items.map((i, idx) => {
            const aPagar = n(i.precio) - n(i.bonificacion) - toma;
            return <div key={i.unidadId || `t${idx}`}>{i.unidad || 'Unidad'}: a pagar <b>{pesos(aPagar)}</b>{n(f.anticipo) ? <> · saldo <b>{pesos(aPagar - n(f.anticipo))}</b></> : null}</div>;
          })}
        </div>
      )}

      <div className="presu-enviar">
        <span>Enviar presupuesto por</span>
        {[['whatsapp', 'WhatsApp'], ['email', 'Email'], ['imprimir', 'Imprimir']].map(([k, l]) => (
          <label key={k} className="check"><input type="checkbox" checked={enviarPor[k]} onChange={(e) => setEnviarPor({ ...enviarPor, [k]: e.target.checked })} /> {l}</label>
        ))}
      </div>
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
  const listo = (t) => (r) => { setModal(null); avisar(r?.avisos?.length ? `${t} ${r.avisos.join(' · ')}.` : t); recargar(); onCambio?.(); };
  const enviarPres = (p, canal) => enviarPresupuestoPor(cliente.id, p, canal, avisar, () => { recargar(); onCambio?.(); });
  return (
    <div className="card">
      <h3>Presupuestos, pruebas y archivos</h3>
      <ErrorMsg error={error} />
      {datos && <ListaGestiones {...datos} cliente={cliente} onCerrarPrueba={puedeCargar ? (p) => setModal({ prueba: p }) : null} onEnviar={puedeCargar ? enviarPres : null} />}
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
