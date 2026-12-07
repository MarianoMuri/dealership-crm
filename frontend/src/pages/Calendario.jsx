import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { esJefe, fechaHora } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill } from '../components/ui';
import HistorialCliente from '../components/HistorialCliente';

// Los días se manejan como "AAAA-MM-DD" en hora argentina (UTC−3, sin horario de verano).
const ZONA = 'America/Argentina/Buenos_Aires';
const diaAR = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date(d));
const horaAR = (d) => new Intl.DateTimeFormat('es-AR', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));
const partes = (s) => s.split('-').map(Number);
const sumarDias = (s, n) => { const [y, m, d] = partes(s); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const diaSemana = (s) => { const [y, m, d] = partes(s); return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; }; // 0 = lunes
const inicioSemana = (s) => sumarDias(s, -diaSemana(s));
const inicioMes = (s) => `${s.slice(0, 8)}01`;
const sumarMeses = (s, n) => { const [y, m] = partes(s); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10); };
const aISO = (s) => `${s}T00:00:00-03:00`;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['lun.', 'mar.', 'mié.', 'jue.', 'vie.', 'sáb.', 'dom.'];
const tituloDia = (s) => { const [y, m, d] = partes(s); return `${DIAS[diaSemana(s)]} ${d} de ${MESES[m - 1]} ${y}`; };

/** Qué días muestra cada vista. El mes arranca el lunes de la semana del día 1 y muestra 6 semanas. */
function rangoVista(vista, ancla) {
  if (vista === 'dia') return { desde: ancla, dias: 1 };
  if (vista === 'semana') return { desde: inicioSemana(ancla), dias: 7 };
  return { desde: inicioSemana(inicioMes(ancla)), dias: 42 };
}
function tituloVista(vista, ancla) {
  const [y, m] = partes(ancla);
  if (vista === 'mes') return `${MESES[m - 1][0].toUpperCase()}${MESES[m - 1].slice(1)} ${y}`;
  if (vista === 'dia') return tituloDia(ancla);
  const ini = inicioSemana(ancla); const fin = sumarDias(ini, 6);
  return `${partes(ini)[2]} – ${partes(fin)[2]} de ${MESES[partes(fin)[1] - 1]} ${partes(fin)[0]}`;
}

function Chip({ e, conVendedor, onClick }) {
  return (
    <button type="button" className={`cal-ev ${e.atrasado ? 'atrasado' : 'pendiente'}`} onClick={() => onClick(e)}
      title={`${horaAR(e.fecha)} ${e.nombre} · ${e.accion}${e.vendedor ? ` · ${e.vendedor.nombre}` : ''}`}>
      <b>{horaAR(e.fecha)}</b> {e.nombre.toUpperCase()} – {e.accion}{conVendedor && e.vendedor ? ` · ${e.vendedor.nombre}` : ''}
    </button>
  );
}

/** Ficha rápida del cliente: datos, próxima acción y todo el historial, incluidos procesos anteriores. */
function FichaRapida({ clienteId, onCerrar }) {
  const { datos, error, cargando } = useDatos(`/api/clientes/${clienteId}`);
  const c = datos?.cliente;
  return (
    <Modal titulo={c ? c.nombre : 'Cliente'} onCerrar={onCerrar} ancho={760}>
      {cargando && !datos && <Cargando />}
      <ErrorMsg error={error} />
      {c && (
        <>
          <p>
            <Pill>{c.estado}</Pill> · {c.telefono}{c.email ? ` · ${c.email}` : ''} · vendedor {c.vendedor?.nombre || '—'}
            {c.interes ? <> · busca {c.interes}</> : null}
          </p>
          {c.proximoContacto && (
            <div className={new Date(c.proximoContacto) < new Date() ? 'lock' : 'ok-box'} style={{ color: 'var(--ink)' }}>
              Próxima acción: <b>{fechaHora(c.proximoContacto)}</b> · {c.proximaAccion || 'Realizar seguimiento'}
              {new Date(c.proximoContacto) < new Date() ? ' · atrasada' : ''}
            </div>
          )}
          <HistorialCliente eventos={datos.eventos} procesosAnteriores={datos.procesosAnteriores} />
          <div className="acciones"><Link className="btn" to={`/clientes/${c.id}`}>Abrir la ficha completa</Link></div>
        </>
      )}
    </Modal>
  );
}

export default function Calendario() {
  const { usuario } = useSesion();
  const jefe = esJefe(usuario);
  const hoy = diaAR(new Date());
  const [vista, setVista] = useState('mes');
  const [ancla, setAncla] = useState(hoy);
  const [vendedorId, setVendedorId] = useState('');
  const [abierto, setAbierto] = useState(null);
  const usuarios = useDatos(jefe ? '/api/usuarios' : null);
  const vendedores = (usuarios.datos?.usuarios || []).filter((u) => u.rol === 'vendedor' && u.activo);

  const { desde, dias } = rangoVista(vista, ancla);
  const params = useMemo(() => ({ desde: aISO(desde), hasta: aISO(sumarDias(desde, dias)), ...(vendedorId ? { vendedorId } : {}) }), [desde, dias, vendedorId]);
  const { datos, error, cargando } = useDatos('/api/clientes/agenda', params);
  const porDia = useMemo(() => {
    const m = new Map();
    for (const e of datos?.eventos || []) { const k = diaAR(e.fecha); if (!m.has(k)) m.set(k, []); m.get(k).push(e); }
    return m;
  }, [datos]);
  const lista = Array.from({ length: dias }, (_, i) => sumarDias(desde, i));
  const mover = (n) => setAncla(vista === 'mes' ? sumarMeses(ancla, n) : sumarDias(ancla, n * (vista === 'semana' ? 7 : 1)));
  const conVendedor = jefe && !vendedorId;
  const verDia = (d) => { setAncla(d); setVista('dia'); };

  return (
    <>
      <h2>Calendario</h2>
      <p className="lead">
        {jefe ? 'Las próximas acciones que agendó cada vendedor.' : 'Las próximas acciones que agendaste con tus clientes.'}{' '}
        Tocá un cliente para ver todo su historial.
      </p>
      <div className="barra">
        <div className="opciones" role="tablist" aria-label="Vista">
          {[['mes', 'Mes'], ['semana', 'Semana'], ['dia', 'Día']].map(([v, t]) => (
            <button key={v} type="button" className={`btn sm ${vista === v ? '' : 'ghost'}`} onClick={() => setVista(v)} aria-pressed={vista === v}>{t}</button>
          ))}
        </div>
        <h3 style={{ margin: '0 auto', fontSize: 20 }}>{tituloVista(vista, ancla)}</h3>
        {jefe && (
          <Campo label="Vendedor">
            <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)}>
              <option value="">Todos</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
            </select>
          </Campo>
        )}
        <div className="opciones">
          <button type="button" className="btn sm ghost" onClick={() => setAncla(hoy)}>Hoy</button>
          <button type="button" className="btn sm ghost" onClick={() => mover(-1)} aria-label="Anterior">‹</button>
          <button type="button" className="btn sm ghost" onClick={() => mover(1)} aria-label="Siguiente">›</button>
        </div>
      </div>
      <p className="cal-ref">
        <span className="cal-ev atrasado">Atrasado</span> <span className="cal-ev pendiente">Pendiente</span>
        {datos?.atrasados ? <span className="muted"> · {datos.atrasados} acción(es) atrasada(s) en total</span> : null}
      </p>
      <ErrorMsg error={error} />
      {cargando && !datos ? <Cargando /> : (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          {vista === 'dia' ? (
            <div style={{ padding: 16 }}>
              {(porDia.get(ancla) || []).length ? porDia.get(ancla).map((e) => <Chip key={e.clienteId} e={e} conVendedor={conVendedor} onClick={(x) => setAbierto(x.clienteId)} />)
                : <p className="muted">Nada agendado para este día.</p>}
            </div>
          ) : (
            <div className={`cal ${vista}`}>
              {DIAS.map((d) => <div key={d} className="cal-hd">{d}</div>)}
              {lista.map((d) => {
                const evs = porDia.get(d) || [];
                const max = vista === 'mes' ? 3 : 50;
                const fuera = vista === 'mes' && d.slice(0, 7) !== ancla.slice(0, 7);
                return (
                  <div key={d} className={`cal-dia${d === hoy ? ' hoy' : ''}${fuera ? ' fuera' : ''}`}>
                    <button type="button" className="cal-num" onClick={() => verDia(d)} aria-label={tituloDia(d)}>{partes(d)[2]}</button>
                    {evs.slice(0, max).map((e) => <Chip key={e.clienteId} e={e} conVendedor={conVendedor} onClick={(x) => setAbierto(x.clienteId)} />)}
                    {evs.length > max && <button type="button" className="cal-mas" onClick={() => verDia(d)}>+{evs.length - max} más</button>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {abierto && <FichaRapida clienteId={abierto} onCerrar={() => setAbierto(null)} />}
    </>
  );
}
