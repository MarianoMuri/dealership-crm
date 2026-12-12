import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Link, useNavigate } from 'react-router-dom';
import { useSesion } from '../lib/sesion';
import { useAccion, useDatos } from '../lib/hooks';
import { fecha, fechaHora } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Kpi, Modal, Pill } from '../components/ui';
import { ProcesoAnterior } from '../components/HistorialCliente';
import PerfilCliente from '../components/PerfilCliente';

/**
 * Antes de atender, el vendedor ve si el cliente ya tuvo gestiones (mismo celular), aunque las haya
 * atendido otro vendedor. Desde acá entra a atenderlo.
 */
function Coincidencia({ c, onCerrar, puedeAtender }) {
  const navegar = useNavigate();
  const { datos, error, cargando } = useDatos(`/api/clientes/${c.id}`);
  const previos = datos?.procesosAnteriores || [];
  return (
    <Modal titulo="Coincidencias" onCerrar={onCerrar} ancho={720}>
      <div className="ok-box" style={{ color: 'var(--ink)' }}>
        <div><b>Nombre:</b> {c.nombre}</div>
        <div><b>Email:</b> {c.email || '—'}</div>
        <div><b>Tel:</b> {c.telefono}</div>
      </div>
      {cargando && !datos && <Cargando />}
      <ErrorMsg error={error} />
      {datos && (previos.length ? (
        <>
          <h3 style={{ margin: '14px 0 6px' }}>Gestiones anteriores ({previos.length})</h3>
          <p className="muted" style={{ marginTop: 0 }}>El cliente ya había consultado. Tocá cada gestión para ver qué pasó.</p>
          {previos.map((p) => <ProcesoAnterior key={p.id} p={p} />)}
        </>
      ) : (
        <div className="card" style={{ textAlign: 'center', fontSize: 22, fontWeight: 600, padding: 28 }}>No se han encontrado gestiones</div>
      ))}
      {puedeAtender && <div className="acciones"><button type="button" className="btn" onClick={() => navegar(`/clientes/${c.id}?atender=1`)} disabled={!datos}>Atender</button></div>}
    </Modal>
  );
}

/** Lead nuevo: se despliega con sus datos y "Ver coincidencia", que muestra las gestiones anteriores y lleva a atenderlo. */
function Lead({ c, conVendedor, puedeAtender }) {
  const [abierto, setAbierto] = useState(false);
  const [coincidencia, setCoincidencia] = useState(false);
  const [perfil, setPerfil] = useState(false);
  return (
    <li>
      <button type="button" className="lead-hd" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        <span>
          👤 <b>{c.nombre}</b>
          {c.gestionesAnteriores > 0 && <span title="Ya tuvo gestiones anteriores: mirá la coincidencia" style={{ color: 'var(--bad)' }}> ⚠</span>}
          {c.reconsulta && <> <span className="pill-reconsulta" title="Ya era tu cliente y volvió a consultar">Volvió a consultar</span></>}
          {c.tieneUsado && <> <Pill clase="p-warn">Usado {c.usadoPatente}</Pill></>}
          {conVendedor && <span className="muted"> · {c.vendedor?.nombre || 'sin vendedor'}</span>}
        </span>
        <span className="meta">{haceCuanto(c.desde || c.asignadoEn)} {abierto ? '▾' : '▸'}</span>
      </button>
      {abierto && (
        <div className="lead-bd">
          <div>
            <dl className="dl">
              <dt>Teléfono</dt><dd><a href={`tel:${c.telefono}`}>{c.telefono}</a></dd>
              {c.email && <><dt>Email</dt><dd><a href={`mailto:${c.email}`}>{c.email}</a></dd></>}
              <dt>Origen</dt><dd>{c.origen}</dd>
              <dt>Consulta</dt><dd>{c.interes || '—'}</dd>
              {c.tieneUsado && <><dt>Usado</dt><dd>{c.usadoModelo} ({c.usadoPatente})</dd></>}
            </dl>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <button type="button" className="btn" onClick={() => setCoincidencia(true)}>Ver coincidencia</button>
            <button type="button" className="btn ghost" onClick={() => setPerfil(true)}>Ver cliente</button>
          </div>
        </div>
      )}
      {coincidencia && <Coincidencia c={c} onCerrar={() => setCoincidencia(false)} puedeAtender={puedeAtender} />}
      {perfil && <PerfilCliente clienteId={c.id} onCerrar={() => setPerfil(false)} />}
    </li>
  );
}

const haceCuanto = (d) => {
  const min = Math.max(0, Math.round((Date.now() - new Date(d)) / 60000));
  if (min < 60) return `Hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `Hace ${h} h` : `Hace ${Math.round(h / 24)} días`;
};

function Grupo({ titulo, grupo, vacio, conFecha, leads, alerta, conVendedor, puedeAtender = true }) {
  const [perfil, setPerfil] = useState(null);
  return (
    <div className="card">
      <h3 style={alerta && grupo.cantidad ? { color: 'var(--bad)' } : undefined}>{alerta && grupo.cantidad ? '⚠ ' : ''}{titulo} <span className="muted">({grupo.cantidad})</span></h3>
      {!grupo.cantidad ? <p className="muted">{vacio}</p> : (
        <ul className="lista-c">
          {grupo.clientes.map((c) => (leads ? <Lead key={c.id} c={c} conVendedor={conVendedor} puedeAtender={puedeAtender} /> : (
            <li key={c.id}>
              <Link to={`/clientes/${c.id}`}><b>{c.nombre}</b></Link> <Pill>{c.estado}</Pill>
              {' '}<button type="button" className="btn sm ghost" onClick={() => setPerfil(c.id)}>Ver cliente</button>
              {c.tieneUsado && <> <Pill clase="p-warn">Usado {c.usadoPatente}</Pill></>}
              {conVendedor && <span className="muted"> · {c.vendedor?.nombre || 'sin vendedor'}</span>}
              <div className="meta">
                {conFecha ? `${fechaHora(c.proximoContacto)} · ${c.proximaAccion || ''}` : `${c.origen} · asignado ${fechaHora(c.asignadoEn)}`}
                {c.interes ? ` · ${c.interes}` : ''}
              </div>
            </li>
          )))}
        </ul>
      )}
      {perfil && <PerfilCliente clienteId={perfil} onCerrar={() => setPerfil(null)} />}
    </div>
  );
}

/** Tablero del vendedor. Gerente y Dueño eligen de qué vendedor verlo. */
/** Un "no vendido": se despliega con sus datos, el motivo y el último evento (como en Tecnom). */
function NoVendido({ c, conVendedor, vendido }) {
  const [abierto, setAbierto] = useState(false);
  const [perfil, setPerfil] = useState(false);
  return (
    <li>
      <button type="button" className="lead-hd" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        <span><b>{fecha(c.cerradoEn)}</b> 👤 <b>{c.nombre}</b>{conVendedor && <span className="muted"> · {c.vendedor?.nombre || '—'}</span>}</span>
        <span>{vendido ? <span className="pill-vendido">{c.estado}{c.interes ? ` · ${c.interes}` : ''}</span> : <span className="pill-cierre">Finalizado - {c.motivo || 'No compró'}</span>} {abierto ? '▾' : '▸'}</span>
      </button>
      {abierto && (
        <div className="nv-bd">
          <div className="nv-sec">
            <div className="nv-tit">Cliente <button type="button" className="btn sm ghost" onClick={() => setPerfil(true)}>Ver cliente</button></div>
            <div>— <b>Descripción:</b> {c.nombre}</div>
            <div>— <b>Celular:</b> <a href={`tel:${c.telefono}`}>{c.telefono}</a></div>
            {c.email && <div>— <b>Email:</b> <a href={`mailto:${c.email}`}>{c.email}</a></div>}
          </div>
          <div className="nv-sec"><div className="nv-tit">Origen</div><div>— {c.origen}</div></div>
          {vendido
            ? <div className="nv-sec"><div className="nv-tit">Venta</div><div>— <b>Unidad:</b> {c.interes || '—'}{c.interesTipo ? ` (${c.interesTipo})` : ''}</div><div>— <b>Estado:</b> {c.estado}</div></div>
            : <div className="nv-sec"><div className="nv-tit">Próxima acción</div><div>— <b>Detalle:</b> Finalizado - {c.motivo || 'No compró'}</div></div>}
          {c.ultimoEvento && (
            <div className="nv-sec">
              <div className="nv-tit">Último evento</div>
              <div>— <b>Fecha:</b> {fecha(c.ultimoEvento.fecha)}</div>
              <div className="nv-desc">— <b>Descripción:</b> {c.ultimoEvento.detalle}</div>
            </div>
          )}
          <button type="button" className="link" onClick={() => setPerfil(true)}>➕ Ver historial completo de acciones</button>
        </div>
      )}
      {perfil && <PerfilCliente clienteId={c.id} onCerrar={() => setPerfil(false)} />}
    </li>
  );
}

function MesNoVendidos({ m, conVendedor, vendido, buscando }) {
  const [abierto, setAbierto] = useState(Boolean(buscando));
  return (
    <div className="nv-mes">
      <button type="button" className="nv-fila" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        <span>$ <b>{m.nombre}</b></span><span className="nv-num">{m.cantidad}</span>
      </button>
      {abierto && <ul className="lista-c">{m.clientes.map((c) => <NoVendido key={c.id} c={c} conVendedor={conVendedor} vendido={vendido} />)}</ul>}
    </div>
  );
}

/** Panel de "Vendidos" o "No vendidos": por mes, y "Cálculo entre fechas". */
function PanelNoVendidos({ datos, conVendedor, vendedorId, vendido = false, buscando }) {
  const hoy = new Date().toISOString().slice(0, 10);
  const [rango, setRango] = useState({ desde: '', hasta: hoy });
  const [calc, setCalc] = useState(null);
  const [verRango, setVerRango] = useState(false);
  const [err, setErr] = useState(null);
  const calcular = async () => {
    setErr(null);
    try { setCalc(await api(vendido ? '/api/tablero/vendidos' : '/api/tablero/no-vendidos', { query: { ...rango, vendedorId } })); } catch (e) { setErr(e); }
  };
  const meses = calc ? calc.meses : datos.meses;
  return (
    <div className="card nv">
      <div className={`nv-hd${vendido ? ' v' : ''}`}>{vendido ? 'Vendidos' : 'No vendidos'}{calc ? ` · del ${fecha(`${rango.desde}T12:00:00`)} al ${fecha(`${rango.hasta}T12:00:00`)} (${calc.cantidad})` : ''}</div>
      {!meses.length && <p className="muted" style={{ padding: '10px 16px' }}>No hay {vendido ? 'ventas' : 'no vendidos'} {buscando ? 'que coincidan' : 'en este período'}.</p>}
      {meses.map((m) => <MesNoVendidos key={`${buscando || ''}${m.mes}`} m={m} conVendedor={conVendedor} vendido={vendido} buscando={buscando} />)}
      <div className="nv-mes">
        <button type="button" className="nv-fila" onClick={() => setVerRango(!verRango)} aria-expanded={verRango}><span>📅 Cálculo entre fechas</span></button>
        {verRango && (
          <div className="barra" style={{ padding: '8px 16px' }}>
            <Campo label="Desde"><input type="date" value={rango.desde} max={rango.hasta} onChange={(e) => setRango({ ...rango, desde: e.target.value })} /></Campo>
            <Campo label="Hasta"><input type="date" value={rango.hasta} max={hoy} onChange={(e) => setRango({ ...rango, hasta: e.target.value })} /></Campo>
            <button type="button" className="btn" disabled={!rango.desde} onClick={calcular}>Calcular</button>
            {calc && <button type="button" className="btn ghost" onClick={() => setCalc(null)}>Volver a los últimos meses</button>}
          </div>
        )}
        <ErrorMsg error={err} />
      </div>
    </div>
  );
}

/** "Próximos a ser vendidos": los mismos grupos que "Oportunidades en seguimiento". */
function PanelProximos({ datos, conVendedor, buscando }) {
  return (
    <div className="card nv">
      <div className="nv-hd p">Próximos a ser vendidos</div>
      <div className="grid g2" style={{ padding: 12 }}>
        {(!buscando || datos.atrasados.cantidad > 0) && <Grupo titulo="Atrasados" grupo={datos.atrasados} vacio="Nada atrasado." conFecha alerta conVendedor={conVendedor} />}
        {(!buscando || datos.paraHoy.cantidad > 0) && <Grupo titulo="Para hoy" grupo={datos.paraHoy} vacio="Nada para hoy." conFecha conVendedor={conVendedor} />}
        {(!buscando || datos.proximosDias.cantidad > 0) && <Grupo titulo="Para los próximos días" grupo={datos.proximosDias} vacio="Nada agendado." conFecha conVendedor={conVendedor} />}
        {datos.sinFecha.cantidad > 0 && <Grupo titulo="Reservados o con venta informada (sin próxima acción)" grupo={datos.sinFecha} vacio="" conVendedor={conVendedor} />}
      </div>
    </div>
  );
}

/** Clientes que tenía y pasaron a otro vendedor: los puede mirar, no trabajar. */
/**
 * Clientes de quien dejó de trabajar: Recepción (o Gerencia) los pasa a otro. Siguen en el mismo lugar:
 * un lead nuevo va a los leads nuevos del nuevo vendedor; una oportunidad en seguimiento, a sus seguimientos.
 */
function ParaReasignar() {
  const { datos, recargar } = useDatos('/api/clientes/para-reasignar');
  const vendedores = useDatos('/api/clientes/vendedores');
  const [elegidos, setElegidos] = useState([]);
  const [a, setA] = useState('');
  const [hecho, setHecho] = useState(null);
  const pasar = useAccion(async () => {
    const r = await api('/api/clientes/reasignar', { method: 'POST', body: { clienteIds: elegidos, vendedorId: Number(a) } });
    setHecho(`Le pasaste ${r.reasignados} cliente(s) a ${r.vendedor.nombre}: ${r.resumen}.`);
    setElegidos([]); recargar();
  });
  const lista = datos?.clientes || [];
  if (!lista.length && !hecho) return null;
  const todos = lista.length > 0 && elegidos.length === lista.length;
  const marcar = (id) => setElegidos((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  return (
    <div className="card reasignar">
      <h3>Para reasignar <span className="muted">({lista.length})</span></h3>
      <p className="muted">Clientes de quien dejó de trabajar. Pasáselos a otro: siguen en el mismo lugar (un lead nuevo va a sus leads nuevos; uno en seguimiento, a sus seguimientos con la misma próxima acción).</p>
      {hecho && <div className="ok-msg">{hecho}</div>}
      {lista.length > 0 && (
        <>
          <table>
            <thead><tr>
              <th><input type="checkbox" checked={todos} onChange={() => setElegidos(todos ? [] : lista.map((c) => c.id))} aria-label="Elegir todos" /></th>
              <th>Cliente</th><th>Estado</th><th>Próxima acción</th><th>Lo tenía</th>
            </tr></thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id}>
                  <td><input type="checkbox" checked={elegidos.includes(c.id)} onChange={() => marcar(c.id)} aria-label={`Elegir ${c.nombre}`} /></td>
                  <td><Link to={`/clientes/${c.id}`}>{c.nombre}</Link><br /><span className="muted">{c.telefono}{c.interes ? ` · ${c.interes}` : ''}</span></td>
                  <td><Pill clase={c.estado === 'Lead nuevo' ? 'p-info' : 'p-warn'}>{c.estado}</Pill></td>
                  <td>{c.proximoContacto ? <>{fechaHora(c.proximoContacto)}<br /><span className="muted">{c.proximaAccion}</span></> : <span className="muted">—</span>}</td>
                  <td>{c.loTenia.nombre}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="barra" style={{ alignItems: 'flex-end' }}>
            <Campo label="Pasárselos a">
              <select value={a} onChange={(e) => setA(e.target.value)}>
                <option value="">Elegí el vendedor</option>
                {(vendedores.datos?.vendedores || []).map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
              </select>
            </Campo>
            <button type="button" className="btn" disabled={!elegidos.length || !a || pasar.enviando} onClick={() => pasar.ejecutar()}>
              Pasar {elegidos.length || ''} cliente{elegidos.length === 1 ? '' : 's'}
            </button>
          </div>
          <ErrorMsg error={pasar.error} />
        </>
      )}
    </div>
  );
}

function DatosDerivados({ lista }) {
  const [perfil, setPerfil] = useState(null);
  return (
    <div className="card">
      <h3>Datos derivados ({lista.length})</h3>
      <p className="muted">Clientes que tenías y ahora atiende otro vendedor (últimos 30 días). Podés ver su historial, pero no cargar nada.</p>
      <ul className="lista-simple">
        {lista.map((d) => (
          <li key={d.id}>
            <span className="pill-derivado">Dato derivado</span> <b>{d.nombre}</b> → {d.a || 'otro vendedor'} <span className="muted">· {fechaHora(d.en)}{d.motivo ? ` · ${d.motivo.toLowerCase()}` : ''}</span>
            {' '}<button type="button" className="btn sm ghost" onClick={() => setPerfil(d.id)}>Ver cliente</button>
          </li>
        ))}
      </ul>
      {perfil && <PerfilCliente clienteId={perfil} onCerrar={() => setPerfil(null)} />}
    </div>
  );
}

/** "Encontré 7: 2 en Leads nuevos, 1 en Seguimiento…": cuántos hay y en qué sección del tablero. */
export function seccionesBusqueda(d) {
  return [
    ['Leads nuevos', d.leadsNuevos.cantidad],
    ['Oportunidades en seguimiento', d.enSeguimiento.cantidad],
    ['Próximos a ser vendidos', d.proximos?.cantidad ?? d.proximosAVender],
    ['Vendidos', d.vendidosPorMes?.cantidad ?? d.vendidos],
    ['No vendidos', d.noVendidos?.cantidad ?? d.noCompraron],
  ].filter(([, n]) => n > 0);
}
function ResumenBusqueda({ datos, texto, vendedor }) {
  const secciones = seccionesBusqueda(datos);
  const total = secciones.reduce((a, [, n]) => a + n, 0);
  return (
    <div className="busca-resumen" role="status">
      🔍 {total ? <>Encontré <b className="busca-total">{total}</b> {total === 1 ? 'resultado' : 'resultados'} para “<b>{texto}</b>” {vendedor ? 'en todos tus clientes' : 'en todos los vendedores'}:{' '}
        {secciones.map(([l, n]) => <span key={l} className="busca-chip"><b>{n}</b> en {l}</span>)}
        <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>Seguí escribiendo para achicar, o entrá al que buscás desde su sección.</div></>
        : <>No encontré nada para “<b>{texto}</b>” {vendedor ? 'en tus clientes' : 'en ningún vendedor'}.</>}
    </div>
  );
}

export default function Tablero() {
  const { usuario } = useSesion();
  const vendedor = usuario.rol === 'vendedor';
  const recepcion = usuario.rol === 'recepcion';
  const [vendedorId, setVendedorId] = useState('todos');
  // Gerente y Dueño: el equipo (todos o un vendedor) o su propio tablero, con los clientes que atienden ellos.
  const lista = useDatos(vendedor || recepcion ? null : '/api/clientes/vendedores');
  const vendedores = (lista.datos?.vendedores || []).filter((u) => u.id !== usuario.id);
  const mio = vendedorId === 'yo';
  // Buscador: filtra el mismo tablero (como en Tecnom). Espera a que termines de escribir para consultar.
  const [texto, setTexto] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(texto.trim().length >= 2 ? texto.trim() : ''), 300); return () => clearTimeout(t); }, [texto]);
  const params = { ...(vendedor || recepcion ? {} : { vendedorId }), ...(q ? { q } : {}) };
  const { datos, error, cargando } = useDatos('/api/tablero', Object.keys(params).length ? params : undefined);
  const buscando = datos?.busqueda || '';
  const todos = Boolean(datos?.todos);
  const puedeAtender = !recepcion && !todos;
  const [panel, setPanel] = useState(null);

  return (
    <>
      <div className="barra" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ margin: 0 }}>{mio ? 'Mi tablero' : `Tablero${todos ? ' · todos los vendedores' : ''}`}</h2>
          <p className="lead" style={{ margin: 0 }}>{todos ? 'La suma de los leads y seguimientos de todos los vendedores.' : 'Leads para atender y seguimientos del día.'}</p>
        </div>
        <div className="acciones" style={{ margin: 0 }}>
          <Link className="btn ok" to={mio ? '/clientes/nueva?paraMi=1' : '/clientes/nueva'}>+ Crear oportunidad</Link>
          {!recepcion && <Link className="btn ghost" to="/calendario">📅 Calendario</Link>}
        </div>
      </div>
      <div className="barra">
        <Campo label="Buscar" ayuda={vendedor ? 'En todos tus clientes, también los históricos.' : 'En los clientes de todos los vendedores.'}>
          <span className="busca-tab">
            <input type="text" value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Nombre, celular o patente" maxLength={60} aria-label="Buscar en el tablero" />
            {texto && <button type="button" className="btn sm ghost" onClick={() => setTexto('')} aria-label="Limpiar búsqueda">✕</button>}
          </span>
        </Campo>
        {!vendedor && !recepcion && !buscando && (
          <Campo label="Ver">
            <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)}>
              <option value="yo">Mis clientes (los que atiendo yo)</option>
              <option value="todos">Todos los vendedores</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
            </select>
          </Campo>
        )}
      </div>
      {buscando && datos && <ResumenBusqueda datos={datos} texto={buscando} vendedor={vendedor} />}
      {!vendedor && (recepcion || todos) && !buscando && <ParaReasignar />}
      <ErrorMsg error={error} />
      {cargando && !datos && <Cargando />}
      {datos && (
        <>
          <div className="grid g4">
            <Kpi valor={datos.leadsNuevos.cantidad} label="Leads nuevos" clase={datos.leadsNuevos.demorados.cantidad ? 'bad' : ''} />
            <Kpi valor={datos.enSeguimiento.cantidad} label="Oportunidades en seguimiento" />
            <Kpi valor={datos.enSeguimiento.atrasados.cantidad} label="Seguimientos atrasados" clase={datos.enSeguimiento.atrasados.cantidad ? 'bad' : ''} />
            <Kpi valor={datos.proximos?.cantidad ?? datos.proximosAVender} label="Próximos a ser vendidos" onClick={() => setPanel(panel === 'px' ? null : 'px')} activo={panel === 'px'} />
            <Kpi valor={datos.vendidosPorMes?.cantidad ?? datos.vendidos} label="Vendidos" clase="ok" onClick={() => setPanel(panel === 'v' ? null : 'v')} activo={panel === 'v'} />
            <Kpi valor={datos.noVendidos?.cantidad ?? datos.noCompraron} label="No vendidos" clase="bad" onClick={() => setPanel(panel === 'nv' ? null : 'nv')} activo={panel === 'nv'} />
            {!todos && !mio && <Kpi valor={datos.posicion ? `#${datos.posicion}` : '—'} label="Ranking" />}
          </div>
          {(panel === 'nv' || (buscando && datos.noVendidos.cantidad > 0)) && <PanelNoVendidos datos={datos.noVendidos} conVendedor={todos} vendedorId={vendedor || recepcion ? undefined : vendedorId} buscando={buscando} />}
          {(panel === 'v' || (buscando && datos.vendidosPorMes.cantidad > 0)) && <PanelNoVendidos vendido datos={datos.vendidosPorMes} conVendedor={todos} vendedorId={vendedor || recepcion ? undefined : vendedorId} buscando={buscando} />}
          {(panel === 'px' || (buscando && datos.proximos.cantidad > 0)) && <PanelProximos datos={datos.proximos} conVendedor={todos} buscando={buscando} />}
          <div className="grid g2">
            <div>
              {(!buscando || datos.leadsNuevos.demorados.cantidad > 0) && <Grupo titulo="Demorados en la atención (más de 1 hora)" grupo={datos.leadsNuevos.demorados} vacio="Ninguno demorado." leads alerta conVendedor={todos} puedeAtender={puedeAtender} />}
              {(!buscando || datos.leadsNuevos.derivadosRecientemente.cantidad > 0) && <Grupo titulo="Derivados recientemente" grupo={datos.leadsNuevos.derivadosRecientemente} vacio="Sin leads nuevos." leads conVendedor={todos} puedeAtender={puedeAtender} />}
            </div>
            <div>
              {(!buscando || datos.enSeguimiento.atrasados.cantidad > 0) && <Grupo titulo="Atrasados" grupo={datos.enSeguimiento.atrasados} vacio="Nada atrasado." conFecha conVendedor={todos} />}
              {(!buscando || datos.enSeguimiento.paraHoy.cantidad > 0) && <Grupo titulo="Para hoy" grupo={datos.enSeguimiento.paraHoy} vacio="Nada para hoy." conFecha conVendedor={todos} />}
              {(!buscando || datos.enSeguimiento.proximosDias.cantidad > 0) && <Grupo titulo="Próximos días" grupo={datos.enSeguimiento.proximosDias} vacio="Sin seguimientos agendados." conFecha conVendedor={todos} />}
            </div>
          </div>
          {!buscando && datos.datosDerivados?.length > 0 && <DatosDerivados lista={datos.datosDerivados} />}
          {!buscando && datos.ranking && <div className="card">
            <h3>Ranking de ventas</h3>
            <ol>{datos.ranking.map((r) => <li key={r.vendedorId}>{r.nombre} — {r.ventas}</li>)}</ol>
          </div>}
        </>
      )}
    </>
  );
}
