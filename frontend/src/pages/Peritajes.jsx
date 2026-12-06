import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, urlApi } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { esJefe, fecha, fechaHora, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, Tabla, useAviso } from '../components/ui';
import AltaUsado, { LeerDocumento } from '../components/AltaUsado';

const ESTADOS = ['Pendiente de cotización', 'Cotizado', 'Tomado', 'No tomado'];
const siNo = (v) => (v === true ? 'Sí' : v === false ? 'No' : '—');
const totalArreglos = (a) => a.reduce((s, x) => s + (Number(x.costo) || 0), 0);
export const describirPeritaje = (p) => `${p.modelo}${p.version ? ` ${p.version}` : ''} ${p.anio}`;

// ---------------------------------------------------------------------------
// Nuevo peritaje (el perito: sin precios)
// ---------------------------------------------------------------------------
function NuevoPeritaje({ opciones, cliente, onCerrar, onListo }) {
  const [f, setF] = useState({
    patente: '', modelo: '', version: '', anio: '', km: '', color: '', vtv: '', vtvVence: '', grabadoAutopartes: '',
    cubiertas: '', llaves: '2', serviceAlDia: '', observaciones: '', clienteId: cliente ? String(cliente.id) : '',
  });
  const [arreglos, setArreglos] = useState([{ detalle: '', costo: '' }]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const [buscar, setBuscar] = useState('');
  const clientes = useDatos(!cliente && buscar.length >= 3 ? '/api/clientes' : null, { q: buscar, limite: 10 });
  const ia = useDatos('/api/ia/estado');
  const bool = (v) => (v === 'si' ? true : v === 'no' ? false : undefined);
  const crear = useAccion(async () => {
    const body = {
      ...f, anio: Number(f.anio), km: Number(f.km), llaves: Number(f.llaves),
      grabadoAutopartes: bool(f.grabadoAutopartes), serviceAlDia: bool(f.serviceAlDia) ?? null,
      clienteId: f.clienteId ? Number(f.clienteId) : undefined,
      arreglos: arreglos.filter((a) => a.detalle.trim()).map((a) => ({ detalle: a.detalle, costo: a.costo === '' ? null : Number(a.costo) })),
    };
    onListo((await api('/api/peritajes', { method: 'POST', body })).peritaje);
  });
  const completar = (d) => setF((x) => ({ ...x, patente: d.patente || x.patente, modelo: [d.marca, d.modelo].filter(Boolean).join(' ') || x.modelo, anio: d.anio ? String(d.anio) : x.anio }));
  const cambiarArreglo = (i, k, v) => setArreglos((l) => l.map((a, j) => (j === i ? { ...a, [k]: v } : a)));

  return (
    <Modal titulo="Nuevo peritaje" onCerrar={onCerrar} ancho={720}>
      <form onSubmit={(e) => { e.preventDefault(); crear.ejecutar(); }}>
        <p className="muted">Cargá cómo está el auto. El valor de toma lo cotiza Gerencia.</p>
        {ia.datos?.disponible && <LeerDocumento onDatos={completar} />}
        {cliente ? <p>Cliente: <b>{cliente.nombre}</b></p> : (
          <Campo label="Cliente (si lo entrega en parte de pago)">
            <input value={buscar} onChange={(e) => { setBuscar(e.target.value); setF({ ...f, clienteId: '' }); }} placeholder="Buscá por nombre, celular o patente" />
            {clientes.datos?.clientes?.length > 0 && (
              <select value={f.clienteId} onChange={set('clienteId')} style={{ marginTop: 6 }}>
                <option value="">Sin cliente</option>
                {clientes.datos.clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.usadoPatente ? ` · declaró ${c.usadoPatente}` : ''}</option>)}
              </select>
            )}
          </Campo>
        )}
        <div className="grid g3">
          <Campo label="Patente"><input value={f.patente} onChange={set('patente')} required /></Campo>
          <Campo label="Modelo"><input value={f.modelo} onChange={set('modelo')} required /></Campo>
          <Campo label="Versión"><input value={f.version} onChange={set('version')} /></Campo>
          <Campo label="Año"><input type="number" value={f.anio} onChange={set('anio')} required /></Campo>
          <Campo label="Km"><input type="number" min="0" value={f.km} onChange={set('km')} required /></Campo>
          <Campo label="Color"><input value={f.color} onChange={set('color')} /></Campo>
          <Campo label="VTV">
            <select value={f.vtv} onChange={set('vtv')} required>
              <option value="">Elegí</option>{opciones.vtv.map((o) => <option key={o}>{o}</option>)}
            </select>
          </Campo>
          {f.vtv === 'Vigente' && <Campo label="VTV vence"><input type="date" value={f.vtvVence} onChange={set('vtvVence')} /></Campo>}
          <Campo label="Grabado de autopartes">
            <select value={f.grabadoAutopartes} onChange={set('grabadoAutopartes')} required>
              <option value="">Elegí</option><option value="si">Sí</option><option value="no">No</option>
            </select>
          </Campo>
          <Campo label="Cubiertas">
            <select value={f.cubiertas} onChange={set('cubiertas')} required>
              <option value="">Elegí</option>{opciones.cubiertas.map((o) => <option key={o}>{o}</option>)}
            </select>
          </Campo>
          <Campo label="Llaves"><input type="number" min="0" max="5" value={f.llaves} onChange={set('llaves')} /></Campo>
          <Campo label="Service al día">
            <select value={f.serviceAlDia} onChange={set('serviceAlDia')}>
              <option value="">No sé</option><option value="si">Sí</option><option value="no">No</option>
            </select>
          </Campo>
        </div>

        <h4 style={{ margin: '14px 0 6px' }}>Arreglos que necesita</h4>
        {arreglos.map((a, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div className="grid g2" key={i} style={{ gridTemplateColumns: '3fr 1fr auto', alignItems: 'end' }}>
            <Campo label={i === 0 ? 'Detalle' : ''}><input value={a.detalle} onChange={(e) => cambiarArreglo(i, 'detalle', e.target.value)} placeholder="Ej. paragolpe trasero rayado" aria-label={`Arreglo ${i + 1}`} /></Campo>
            <Campo label={i === 0 ? 'Costo estimado (opcional)' : ''}><input type="number" min="0" value={a.costo} onChange={(e) => cambiarArreglo(i, 'costo', e.target.value)} aria-label={`Costo del arreglo ${i + 1}`} /></Campo>
            <button type="button" className="btn sm ghost" onClick={() => setArreglos((l) => (l.length > 1 ? l.filter((_, j) => j !== i) : [{ detalle: '', costo: '' }]))} aria-label={`Quitar arreglo ${i + 1}`}>×</button>
          </div>
        ))}
        <button type="button" className="btn sm ghost" onClick={() => setArreglos((l) => [...l, { detalle: '', costo: '' }])}>+ Agregar arreglo</button>

        <Campo label="Observaciones"><textarea value={f.observaciones} onChange={set('observaciones')} placeholder="Estado general, interior, motor, papeles…" /></Campo>
        <p className="muted">Después de guardarlo, subí las fotos del peritaje.</p>
        <ErrorMsg error={crear.error} />
        <div className="acciones"><button className="btn" disabled={crear.enviando}>Guardar peritaje</button></div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Cotización (Gerencia)
// ---------------------------------------------------------------------------
function SugerirTomaIA({ p, valorGuia }) {
  const [r, setR] = useState(null);
  const pedir = useAccion(async () => setR(await api('/api/ia/precio-toma', { method: 'POST', body: { modelo: p.modelo, anio: p.anio, km: p.km, mercado: Number(valorGuia) || undefined } })));
  return (
    <div style={{ marginTop: 8 }}>
      <button type="button" className="btn sm ghost" onClick={pedir.ejecutar} disabled={pedir.enviando}>{pedir.enviando ? 'Calculando…' : 'Comparar con nuestras operaciones (IA)'}</button>
      <ErrorMsg error={pedir.error} />
      {r && (
        <div className="ok-box" style={{ color: 'var(--ink)' }}>
          {r.tomaMinima ? <>Rango según operaciones propias: <b>{pesos(r.tomaMinima)} a {pesos(r.tomaMaxima)}</b>{r.ventaSugerida ? <> · venta {pesos(r.ventaSugerida)}</> : null} · confianza {r.confianza}</> : <>Sin rango (confianza {r.confianza}).</>}
          <ul>{r.razones.map((x) => <li key={x}>{x}</li>)}</ul>
          <small className="muted">Basado en {r.comparables} operación(es) propia(s).</small>
        </div>
      )}
    </div>
  );
}

function Cotizar({ p, opciones, ia, onListo }) {
  const [valorGuia, setValorGuia] = useState(p.valorGuia ? String(p.valorGuia) : '');
  const [fuente, setFuente] = useState(p.fuenteGuia || 'ACARA');
  const [toma, setToma] = useState(p.toma && p.estado === 'Cotizado' ? String(p.toma) : '');
  const pct = p.descuentoVigente;
  const sugerida = Number(valorGuia) > 0 ? Math.round(Number(valorGuia) * (1 - pct / 100)) : null;
  const arreglos = totalArreglos(p.arreglos);
  const cotizar = useAccion(async () => onListo((await api(`/api/peritajes/${p.id}/cotizar`, { method: 'POST', body: { valorGuia: Number(valorGuia), fuenteGuia: fuente, toma: toma === '' ? undefined : Number(toma) } })).peritaje));
  return (
    <form onSubmit={(e) => { e.preventDefault(); cotizar.ejecutar(); }}>
      <div className="grid g2">
        <Campo label="Valor de la guía" ayuda={<>Consultalo en la <a href="https://www.acara.org.ar/" target="_blank" rel="noreferrer">guía de ACARA</a> para {describirPeritaje(p)}.</>}>
          <input type="number" min="1" value={valorGuia} onChange={(e) => setValorGuia(e.target.value)} required aria-label="Valor de la guía" />
        </Campo>
        <Campo label="Fuente">
          <select value={fuente} onChange={(e) => setFuente(e.target.value)}>{opciones.fuentes.map((o) => <option key={o}>{o}</option>)}</select>
        </Campo>
      </div>
      {sugerida && (
        <div className="ok-box" style={{ color: 'var(--ink)' }}>
          Toma sugerida (guía − {pct} %): <b>{pesos(sugerida)}</b>
          {arreglos > 0 && <div className="muted">Arreglos estimados por el perito: {pesos(arreglos)}. Si los descontás: {pesos(sugerida - arreglos)}.</div>}
        </div>
      )}
      <Campo label="Toma final" ayuda="Si lo dejás vacío, queda la sugerida.">
        <input type="number" min="1" value={toma} onChange={(e) => setToma(e.target.value)} placeholder={sugerida ? String(sugerida) : ''} aria-label="Toma final" />
      </Campo>
      {ia && <SugerirTomaIA p={p} valorGuia={valorGuia} />}
      <ErrorMsg error={cotizar.error} />
      <div className="acciones"><button className="btn" disabled={cotizar.enviando}>{p.estado === 'Cotizado' ? 'Recotizar' : 'Cotizar toma'}</button></div>
    </form>
  );
}

function NoTomado({ p, onCerrar, onListo }) {
  const [motivo, setMotivo] = useState('');
  const enviar = useAccion(async () => onListo((await api(`/api/peritajes/${p.id}/no-tomado`, { method: 'POST', body: { motivo } })).peritaje));
  return (
    <Modal titulo="No se toma el usado" onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); enviar.ejecutar(); }}>
        <Campo label="Motivo"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. el cliente no aceptó la toma" required /></Campo>
        <ErrorMsg error={enviar.error} />
        <div className="acciones"><button className="btn red" disabled={enviar.enviando}>Confirmar</button></div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Ficha del peritaje
// ---------------------------------------------------------------------------
export function FichaPeritaje() {
  const { id } = useParams();
  const { usuario } = useSesion();
  const jefe = esJefe(usuario);
  const avisar = useAviso();
  const navegar = useNavigate();
  const [modal, setModal] = useState(null);
  const { datos, error, cargando, recargar } = useDatos(`/api/peritajes/${id}`);
  const opciones = useDatos('/api/peritajes/opciones');
  const opcionesStock = useDatos(['usados', 'gerente', 'duenio'].includes(usuario.rol) ? '/api/stock/opciones' : null);
  const ia = useDatos(jefe ? '/api/ia/estado' : null);
  const subir = useAccion(async (archivos) => {
    const fd = new FormData();
    for (const a of archivos) fd.append('fotos', a);
    await api(`/api/peritajes/${id}/fotos`, { method: 'POST', body: fd });
    recargar();
  });

  if (cargando && !datos) return <Cargando />;
  if (error) return <><Link className="volver" to="/peritajes">← Peritajes</Link><ErrorMsg error={error} /></>;
  const p = datos.peritaje;
  const abierto = ['Pendiente de cotización', 'Cotizado'].includes(p.estado);
  const peritaFotos = (jefe || usuario.rol === 'usados') && abierto;
  const listo = (texto) => () => { setModal(null); avisar(texto); recargar(); };

  return (
    <>
      <Link className="volver" to="/peritajes">← Peritajes</Link>
      <h2>{describirPeritaje(p)} · {p.patente} <Pill>{p.estado}</Pill></h2>
      <p className="lead">Peritó {p.peritadoPor} el {fecha(p.fecha)}{p.cliente ? <> · cliente <Link to={`/clientes/${p.cliente.id}`}>{p.cliente.nombre}</Link></> : null}</p>

      <div className="grid g2">
        <div>
          <div className="card">
            <h3>Peritaje</h3>
            <dl className="dl">
              <dt>Km</dt><dd>{p.km.toLocaleString('es-AR')}</dd>
              <dt>Color</dt><dd>{p.color || '—'}</dd>
              <dt>VTV</dt><dd><Pill clase={p.vtv === 'Vigente' ? 'p-ok' : 'p-bad'}>{p.vtv}</Pill>{p.vtvVence ? ` · vence ${fecha(`${p.vtvVence}T12:00:00`)}` : ''}</dd>
              <dt>Grabado de autopartes</dt><dd><Pill clase={p.grabadoAutopartes ? 'p-ok' : 'p-bad'}>{siNo(p.grabadoAutopartes)}</Pill></dd>
              <dt>Cubiertas</dt><dd><Pill clase={p.cubiertas === 'Buenas' ? 'p-ok' : p.cubiertas === 'Regulares' ? 'p-warn' : 'p-bad'}>{p.cubiertas}</Pill></dd>
              <dt>Llaves</dt><dd>{p.llaves}</dd>
              <dt>Service al día</dt><dd>{siNo(p.serviceAlDia)}</dd>
              <dt>Observaciones</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{p.observaciones || '—'}</dd>
            </dl>
          </div>
          <div className="card">
            <h3>Arreglos ({p.arreglos.length})</h3>
            <Tabla filas={p.arreglos} vacio="No necesita arreglos." claveFila={(a) => a.detalle}
              columnas={[{ titulo: 'Detalle', campo: 'detalle' }, { titulo: 'Costo estimado', num: true, render: (a) => (a.costo == null ? '—' : pesos(a.costo)) }]} />
            {totalArreglos(p.arreglos) > 0 && <p style={{ textAlign: 'right' }}>Total estimado: <b>{pesos(totalArreglos(p.arreglos))}</b></p>}
          </div>
          <div className="card" id="fotos">
            <h3>Fotos ({p.galeria.length})</h3>
            {p.galeria.length ? (
              <div className="fotos">
                {p.galeria.map((x) => (
                  <a key={x.id} href={urlApi(x.url)} target="_blank" rel="noreferrer" title={`Subió ${x.subidaPor} · ${fechaHora(x.fecha)}`}>
                    <img src={urlApi(x.url)} alt={`Foto ${x.id} del peritaje`} loading="lazy" />
                  </a>
                ))}
              </div>
            ) : <p className="muted">Todavía no hay fotos.</p>}
            {peritaFotos && (
              <div style={{ marginTop: 12 }}>
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={subir.enviando}
                  onChange={(e) => e.target.files.length && subir.ejecutar([...e.target.files])} aria-label="Subir fotos del peritaje" />
                {subir.enviando && <Cargando texto="Subiendo…" />}
                <ErrorMsg error={subir.error} />
              </div>
            )}
          </div>
        </div>

        <div>
          <div className="card">
            <h3>{usuario.rol === 'usados' ? 'Estado' : 'Toma'}</h3>
            {p.toma != null && (
              <p style={{ fontSize: 20 }}>
                <b>{pesos(p.toma)}</b> <span className="muted" style={{ fontSize: 13 }}>· cotizó {p.cotizadoPor} el {fecha(p.cotizadoEn)}</span>
              </p>
            )}
            {jefe && p.valorGuia != null && (
              <p className="muted">Guía {p.fuenteGuia}: {pesos(p.valorGuia)} − {p.descuentoPct} % = sugerida {pesos(p.tomaSugerida)}</p>
            )}
            {p.estado === 'Pendiente de cotización' && !jefe && <p className="muted">Esperando la cotización de Gerencia.</p>}
            {p.estado === 'Cotizado' && usuario.rol === 'usados' && <p className="muted">Cotizado por Gerencia. Si el cliente lo entrega, dalo de alta en stock.</p>}
            {usuario.rol === 'vendedor' && p.estado === 'Cotizado' && <div className="lock">Pasale este valor al cliente: vale para el auto en el estado en que se peritó.</div>}
            {p.estado === 'No tomado' && <div className="lock">No se tomó: {p.motivoNoTomado}</div>}
            {p.estado === 'Tomado' && p.usadoId && <p>Ya está en stock: <Link to={`/stock/usado/${p.usadoId}`}>ver el usado</Link>.</p>}

            {jefe && abierto && opciones.datos && <Cotizar key={p.estado + (p.toma || '')} p={p} opciones={opciones.datos} ia={ia.datos?.disponible} onListo={(x) => { avisar(`Toma cotizada: ${pesos(x.toma)}.`); recargar(); }} />}

            <div className="acciones">
              {p.estado === 'Cotizado' && opcionesStock.datos && <button type="button" className="btn ok" onClick={() => setModal('alta')}>Dar de alta en stock</button>}
              {abierto && (jefe || usuario.rol === 'vendedor') && <button type="button" className="btn red" onClick={() => setModal('notomado')}>No se toma</button>}
            </div>
          </div>
        </div>
      </div>

      {modal === 'notomado' && <NoTomado p={p} onCerrar={() => setModal(null)} onListo={listo('Peritaje cerrado: no se toma.')} />}
      {modal === 'alta' && <AltaUsado opciones={opcionesStock.datos} peritaje={p} onCerrar={() => setModal(null)} onListo={(u) => { setModal(null); avisar(`Alta: ${u.modelo} (${u.patente}). Subí las fotos para pasarlo al stock.`); navegar(`/stock/usado/${u.id}`); }} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Descuento de la toma (Gerencia)
// ---------------------------------------------------------------------------
function Descuento({ pct, onCambio }) {
  const [editar, setEditar] = useState(false);
  const [v, setV] = useState(String(pct));
  const guardar = useAccion(async () => { await api('/api/peritajes/ajustes', { method: 'PUT', body: { descuentoPct: Number(v) } }); setEditar(false); onCambio(); });
  return (
    <div className="card">
      {editar ? (
        <form className="barra" onSubmit={(e) => { e.preventDefault(); guardar.ejecutar(); }}>
          <Campo label="Descuento sobre la guía (%)"><input type="number" min="0" max="50" step="0.5" value={v} onChange={(e) => setV(e.target.value)} /></Campo>
          <button className="btn" disabled={guardar.enviando}>Guardar</button>
          <button type="button" className="btn ghost" onClick={() => setEditar(false)}>Cancelar</button>
        </form>
      ) : (
        <p style={{ margin: 0 }}>Toma sugerida = valor de la guía <b>− {pct} %</b>. <button type="button" className="btn sm ghost" onClick={() => setEditar(true)}>Cambiar</button></p>
      )}
      <ErrorMsg error={guardar.error} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Listado
// ---------------------------------------------------------------------------
export default function Peritajes() {
  const { usuario } = useSesion();
  const jefe = esJefe(usuario);
  const navegar = useNavigate();
  const [estado, setEstado] = useState(jefe ? 'Pendiente de cotización' : '');
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [nuevo, setNuevo] = useState(false);
  const opciones = useDatos('/api/peritajes/opciones');
  const { datos, error, cargando } = useDatos('/api/peritajes', { estado, q: busqueda });
  const perita = jefe || usuario.rol === 'usados';

  return (
    <>
      <h2>Peritajes</h2>
      <p className="lead">{usuario.rol === 'usados' ? 'Cargá el estado de cada usado. La toma la cotiza Gerencia.' : jefe ? 'Cotizá la toma con el valor de la guía.' : 'La toma cotizada de los usados de tus clientes.'}</p>
      {jefe && opciones.datos && <Descuento pct={opciones.datos.descuentoPct} onCambio={opciones.recargar} />}
      <form className="barra" onSubmit={(e) => { e.preventDefault(); setBusqueda(q.trim()); }}>
        <Campo label="Estado">
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos</option>{ESTADOS.map((s) => <option key={s}>{s}</option>)}
          </select>
        </Campo>
        <Campo label="Buscar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Modelo o patente" /></Campo>
        <button className="btn ghost">Buscar</button>
        {perita && <div className="der"><button type="button" className="btn" onClick={() => setNuevo(true)} disabled={!opciones.datos}>+ Nuevo peritaje</button></div>}
      </form>
      <ErrorMsg error={error} />
      <div className="card">
        {cargando && !datos ? <Cargando /> : (
          <Tabla filas={datos?.peritajes} vacio="No hay peritajes con ese filtro." onFila={(p) => navegar(`/peritajes/${p.id}`)}
            columnas={[
              { titulo: 'Usado', render: (p) => <><b>{describirPeritaje(p)}</b><div className="muted">{p.km.toLocaleString('es-AR')} km · {p.arreglos.length} arreglo(s)</div></> },
              { titulo: 'Patente', campo: 'patente' },
              { titulo: 'Cliente', render: (p) => p.cliente?.nombre || '—' },
              { titulo: 'Peritó', render: (p) => <>{p.peritadoPor}<div className="muted">{fecha(p.fecha)}</div></> },
              { titulo: 'Estado', render: (p) => <Pill>{p.estado}</Pill> },
              ...(usuario.rol === 'usados' ? [] : [{ titulo: 'Toma', num: true, render: (p) => (p.toma == null ? '—' : pesos(p.toma)) }]),
            ]} />
        )}
      </div>
      {nuevo && <NuevoPeritaje opciones={opciones.datos} onCerrar={() => setNuevo(false)} onListo={(p) => { setNuevo(false); navegar(`/peritajes/${p.id}#fotos`); }} />}
    </>
  );
}

/** Peritajes de un cliente, en su ficha. */
export function PeritajesCliente({ cliente, puedePeritar }) {
  const navegar = useNavigate();
  const [nuevo, setNuevo] = useState(false);
  const { datos, error } = useDatos('/api/peritajes', { clienteId: cliente.id });
  const opciones = useDatos(puedePeritar ? '/api/peritajes/opciones' : null);
  if (!datos?.peritajes?.length && !puedePeritar) return null;
  return (
    <div className="card">
      <h3>Peritaje del usado</h3>
      <ErrorMsg error={error} />
      {datos?.peritajes?.length ? datos.peritajes.map((p) => (
        <p key={p.id}>
          <Link to={`/peritajes/${p.id}`}>{describirPeritaje(p)} · {p.patente}</Link> <Pill>{p.estado}</Pill>
          {p.toma != null && <> · toma <b>{pesos(p.toma)}</b></>}
        </p>
      )) : <p className="muted">Sin peritajes.</p>}
      {puedePeritar && <button type="button" className="btn sm ghost" onClick={() => setNuevo(true)} disabled={!opciones.datos}>+ Peritar usado</button>}
      {nuevo && <NuevoPeritaje opciones={opciones.datos} cliente={cliente} onCerrar={() => setNuevo(false)} onListo={(p) => navegar(`/peritajes/${p.id}#fotos`)} />}
    </div>
  );
}
