import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { pesos } from '../lib/formato';
import { leerExcel } from '../lib/excel';
import { Campo, Cargando, ErrorMsg, Kpi, Modal, Pill, Tabla, useAviso } from '../components/ui';

const ESTADOS = {
  '0km': ['Pendiente de recepción', 'Disponible', 'Bloqueada', 'Reservada', 'Vendida', 'Entregada'],
  usado: ['Pendiente de ingreso', 'En stock', 'Bloqueado', 'Reservado', 'Vendido'],
};

function Alta0km({ onCerrar, onListo }) {
  const [f, setF] = useState({ vin: '', motor: '', modelo: '', version: '', categoria: 'Auto', color: '', anio: String(new Date().getFullYear()), costo: '', precio: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const alta = useAccion(async () => onListo((await api('/api/stock/0km', { method: 'POST', body: f })).unidad));
  return (
    <Modal titulo="Alta de 0km" onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); alta.ejecutar(); }}>
        <div className="grid g2">
          <Campo label="VIN / chasis"><input value={f.vin} onChange={set('vin')} maxLength={17} required /></Campo>
          <Campo label="Motor"><input value={f.motor} onChange={set('motor')} required /></Campo>
          <Campo label="Modelo"><input value={f.modelo} onChange={set('modelo')} required /></Campo>
          <Campo label="Versión"><input value={f.version} onChange={set('version')} /></Campo>
          <Campo label="Categoría" ayuda="Define el IVA: autos 21 %, utilitarios 10,5 %.">
            <select value={f.categoria} onChange={set('categoria')}><option>Auto</option><option>Utilitario</option></select>
          </Campo>
          <Campo label="Color"><input value={f.color} onChange={set('color')} required /></Campo>
          <Campo label="Año"><input type="number" value={f.anio} onChange={set('anio')} /></Campo>
          <Campo label="Costo"><input type="number" min="0" value={f.costo} onChange={set('costo')} /></Campo>
        </div>
        <Campo label="Precio de lista"><input type="number" min="1" value={f.precio} onChange={set('precio')} required /></Campo>
        <p className="muted">Queda "Pendiente de recepción" hasta que se registra la llegada a la playa.</p>
        <ErrorMsg error={alta.error} />
        <div className="acciones"><button className="btn" disabled={alta.enviando}>Dar de alta</button></div>
      </form>
    </Modal>
  );
}

/** Lee la cédula, el título o el 08 con IA y completa el formulario (la foto no se guarda). */
function LeerDocumento({ onDatos }) {
  const leer = useAccion(async (archivo) => {
    const fd = new FormData();
    fd.append('foto', archivo);
    onDatos(await api('/api/ia/documento', { method: 'POST', body: fd }));
  });
  return (
    <div className="ok-box" style={{ color: 'var(--ink)' }}>
      <b>Completar con una foto</b> de la cédula, el título o el 08 (la foto no se guarda):{' '}
      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files[0] && leer.ejecutar(e.target.files[0])} disabled={leer.enviando} aria-label="Foto del documento" style={{ width: 'auto' }} />
      {leer.enviando && <span className="muted"> Leyendo…</span>}
      <ErrorMsg error={leer.error} />
    </div>
  );
}

/** Rango de toma sugerido con las operaciones propias (IA). */
function SugerirToma({ datos, onUsar }) {
  const [r, setR] = useState(null);
  const pedir = useAccion(async () => setR(await api('/api/ia/precio-toma', { method: 'POST', body: { modelo: datos.modelo, anio: Number(datos.anio), km: Number(datos.km), mercado: Number(datos.mercado) || undefined } })));
  return (
    <div style={{ marginTop: 8 }}>
      <button type="button" className="btn sm ghost" onClick={pedir.ejecutar} disabled={pedir.enviando || !datos.modelo}>{pedir.enviando ? 'Calculando…' : 'Sugerir toma con IA'}</button>
      <ErrorMsg error={pedir.error} />
      {r && (
        <div className="ok-box" style={{ color: 'var(--ink)' }}>
          {r.tomaMinima ? <>Toma sugerida: <b>{pesos(r.tomaMinima)} a {pesos(r.tomaMaxima)}</b>{r.ventaSugerida ? <> · venta {pesos(r.ventaSugerida)}</> : null} · confianza {r.confianza}</> : <>Sin rango (confianza {r.confianza}).</>}
          <ul>{r.razones.map((x) => <li key={x}>{x}</li>)}</ul>
          <small className="muted">Basado en {r.comparables} operación(es) propia(s). Es una sugerencia: decide quien tasa.</small>
          {r.tomaMinima && <div><button type="button" className="btn sm" onClick={() => onUsar(Math.round((r.tomaMinima + r.tomaMaxima) / 2))}>Usar el punto medio</button></div>}
        </div>
      )}
    </div>
  );
}

function AltaUsado({ opciones, onCerrar, onListo }) {
  const [f, setF] = useState({ patente: '', modelo: '', anio: '', km: '', color: '', costo: '', mercado: '', origen: 'Compra directa', titular08: 'Sin 08 todavía', titularNombre: '', clienteId: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const [buscar, setBuscar] = useState('');
  const clientes = useDatos(f.origen === 'Parte de pago' && buscar.length >= 3 ? '/api/clientes' : null, { q: buscar, limite: 10 });
  const alta = useAccion(async () => onListo((await api('/api/stock/usados', { method: 'POST', body: { ...f, clienteId: f.clienteId ? Number(f.clienteId) : undefined } })).unidad));
  const ia = useDatos('/api/ia/estado');
  const completar = (d) => setF((x) => ({
    ...x,
    patente: d.patente || x.patente,
    modelo: [d.marca, d.modelo].filter(Boolean).join(' ') || x.modelo,
    anio: d.anio ? String(d.anio) : x.anio,
    titularNombre: d.titular || x.titularNombre,
    titular08: d.titular && x.titular08 === 'Sin 08 todavía' ? 'Otro (tercero)' : x.titular08,
  }));
  return (
    <Modal titulo="Alta de usado" onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); alta.ejecutar(); }}>
        {ia.datos?.disponible && <LeerDocumento onDatos={completar} />}
        <div className="grid g2">
          <Campo label="Patente"><input value={f.patente} onChange={set('patente')} required /></Campo>
          <Campo label="Modelo"><input value={f.modelo} onChange={set('modelo')} required /></Campo>
          <Campo label="Año"><input type="number" value={f.anio} onChange={set('anio')} required /></Campo>
          <Campo label="Km"><input type="number" min="0" value={f.km} onChange={set('km')} required /></Campo>
          <Campo label="Valor de toma"><input type="number" min="1" value={f.costo} onChange={set('costo')} required /></Campo>
          <Campo label="Precio de mercado"><input type="number" min="1" value={f.mercado} onChange={set('mercado')} required /></Campo>
          <Campo label="Color"><input value={f.color} onChange={set('color')} /></Campo>
          <Campo label="Origen">
            <select value={f.origen} onChange={set('origen')}>{opciones.origenUsado.map((o) => <option key={o}>{o}</option>)}</select>
          </Campo>
        </div>
        {ia.datos?.disponible && <SugerirToma datos={f} onUsar={(v) => setF((x) => ({ ...x, costo: String(v) }))} />}
        {f.origen === 'Parte de pago' && (
          <Campo label="Cliente que lo entrega" ayuda="Se vincula con el usado que declaró el cliente.">
            <input value={buscar} onChange={(e) => { setBuscar(e.target.value); setF({ ...f, clienteId: '' }); }} placeholder="Buscá por nombre, celular o patente" />
            {clientes.datos?.clientes?.length > 0 && (
              <select value={f.clienteId} onChange={set('clienteId')} required style={{ marginTop: 6 }}>
                <option value="">Elegí el cliente</option>
                {clientes.datos.clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.usadoPatente ? ` · declaró ${c.usadoPatente}` : ''}</option>)}
              </select>
            )}
          </Campo>
        )}
        <div className="grid g2">
          <Campo label="08 a nombre de">
            <select value={f.titular08} onChange={set('titular08')}>{opciones.titular08.map((o) => <option key={o}>{o}</option>)}</select>
          </Campo>
          {f.titular08 !== 'Concesionaria' && <Campo label="Nombre del titular"><input value={f.titularNombre} onChange={set('titularNombre')} required /></Campo>}
        </div>
        <p className="muted">Entra como "Pendiente de ingreso" y pasa al stock cuando se suben las fotos.</p>
        <ErrorMsg error={alta.error} />
        <div className="acciones"><button className="btn" disabled={alta.enviando}>Dar de alta</button></div>
      </form>
    </Modal>
  );
}

function Importar({ tipo, onCerrar, onListo }) {
  const [filas, setFilas] = useState(null);
  const [revision, setRevision] = useState(null);
  const ruta = `/api/stock/${tipo === '0km' ? '0km' : 'usados'}/importar`;
  const leer = useAccion(async (archivo) => {
    setRevision(null);
    const r = await leerExcel(tipo, archivo);
    if (r.faltan.length) throw new Error(`Al archivo le faltan columnas: ${r.faltan.join(', ')}. Usá la plantilla.`);
    setFilas(r.filas);
    setRevision(await api(ruta, { method: 'POST', body: { filas: r.filas, confirmar: false } }));
  });
  const confirmar = useAccion(async () => onListo(await api(ruta, { method: 'POST', body: { filas, confirmar: true } })));
  const plantilla = tipo === '0km' ? 'plantilla-alta-0km.xlsx' : 'plantilla-alta-usados.xlsx';
  return (
    <Modal titulo={`Importar ${tipo === '0km' ? '0km' : 'usados'} desde Excel`} onCerrar={onCerrar} ancho={720}>
      <p className="muted">Primero se revisa cada fila; nada se carga hasta que confirmes. <a href={`/plantillas/${plantilla}`} download>Descargar plantilla</a></p>
      <input type="file" accept=".xlsx" onChange={(e) => e.target.files[0] && leer.ejecutar(e.target.files[0])} />
      {leer.enviando && <Cargando texto="Revisando el archivo…" />}
      <ErrorMsg error={leer.error || confirmar.error} />
      {revision && (
        <>
          <p><b>{revision.validas}</b> fila(s) válidas · <b>{revision.conErrores}</b> con errores (no se cargan)</p>
          <Tabla filas={revision.filas} claveFila={(f) => f.fila} claseFila={(f) => (f.errores.length ? 'flag' : undefined)}
            columnas={[
              { titulo: 'Fila', campo: 'fila' },
              { titulo: tipo === '0km' ? 'VIN' : 'Patente', campo: 'clave' },
              { titulo: 'Modelo', campo: 'modelo' },
              { titulo: 'Resultado', render: (f) => (f.errores.length ? <span style={{ color: 'var(--bad)' }}>{f.errores.join(' · ')}</span> : <Pill clase="p-ok">OK</Pill>) },
            ]} />
          <div className="acciones">
            <button type="button" className="btn" onClick={confirmar.ejecutar} disabled={!revision.validas || confirmar.enviando}>Importar {revision.validas} unidad(es)</button>
          </div>
        </>
      )}
    </Modal>
  );
}

export default function Stock() {
  const { usuario } = useSesion();
  const navegar = useNavigate();
  const avisar = useAviso();
  const [tipo, setTipo] = useState('0km');
  const [estado, setEstado] = useState('');
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [modal, setModal] = useState(null);
  const opciones = useDatos('/api/stock/opciones');
  const { datos, error, cargando, recargar } = useDatos('/api/stock', { tipo: tipo === '0km' ? '0km' : 'usados', estado, q: busqueda });
  const cargaEste = (tipo === '0km' && usuario.rol === 'admin') || (tipo === 'usado' && usuario.rol === 'usados');
  const verCosto = datos?.unidades?.some((u) => u.costo !== undefined);
  const cambiarTipo = (t) => { setTipo(t); setEstado(''); };
  const cerrar = (texto) => { setModal(null); avisar(texto); recargar(); };

  const columnas = tipo === '0km' ? [
    { titulo: 'Unidad', render: (u) => <><b>{u.modelo}</b> {u.version}<div className="muted">{u.color} · {u.anio || ''}</div></> },
    { titulo: 'VIN', render: (u) => <code>{u.vin}</code> },
    { titulo: 'Estado', render: (u) => <Pill>{u.estado}</Pill> },
    ...(verCosto ? [{ titulo: 'Costo', num: true, render: (u) => pesos(u.costo) }] : []),
    { titulo: 'Precio', num: true, render: (u) => pesos(u.precio) },
  ] : [
    { titulo: 'Usado', render: (u) => <><b>{u.modelo}</b> {u.anio}<div className="muted">{u.km?.toLocaleString('es-AR')} km · {u.origen}</div></> },
    { titulo: 'Patente', campo: 'patente' },
    { titulo: '08 a nombre de', render: (u) => (u.titular08 === 'Concesionaria' ? 'Concesionaria' : <>{u.titularNombre || '—'}<div className="muted">{u.titular08}</div></>) },
    { titulo: 'Estado', render: (u) => <Pill>{u.estado}</Pill> },
    { titulo: 'Fotos', render: (u) => (u.fotos ? <a href={`/stock/usado/${u.id}#fotos`} onClick={(e) => e.stopPropagation()}>Ver {u.fotos}</a> : <span className="muted">Sin fotos</span>) },
    { titulo: 'Días', num: true, render: (u) => u.diasEnStock ?? '—' },
    ...(verCosto ? [{ titulo: 'Toma', num: true, render: (u) => pesos(u.costo) }] : []),
    { titulo: 'Precio', num: true, render: (u) => pesos(u.precio) },
  ];

  return (
    <>
      <h2>Stock</h2>
      <p className="lead">0km y usados. Los costos solo los ven Administración, Usados, Gerencia y el Dueño.</p>
      {datos && (
        <div className="grid g3">
          {tipo === '0km' ? (
            <>
              <Kpi valor={datos.resumen.disponibles0km} label="0km disponibles" />
              <Kpi valor={datos.resumen.reservados0km} label="0km reservados" />
            </>
          ) : (
            <>
              <Kpi valor={datos.resumen.usadosEnStock} label="Usados en stock" />
              <Kpi valor={datos.resumen.usadosPendientes} label="Pendientes de ingreso (sin fotos)" />
            </>
          )}
          <Kpi valor={pesos(datos.resumen.valorDisponible)} label="Valor a la venta" />
        </div>
      )}
      <form className="barra" onSubmit={(e) => { e.preventDefault(); setBusqueda(q.trim()); }}>
        <div className="opciones" role="tablist">
          <button type="button" className={`btn sm ${tipo === '0km' ? '' : 'ghost'}`} onClick={() => cambiarTipo('0km')}>0km</button>
          <button type="button" className={`btn sm ${tipo === 'usado' ? '' : 'ghost'}`} onClick={() => cambiarTipo('usado')}>Usados</button>
        </div>
        <Campo label="Estado">
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos</option>
            {ESTADOS[tipo].map((s) => <option key={s}>{s}</option>)}
          </select>
        </Campo>
        <Campo label="Buscar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tipo === '0km' ? 'Modelo o VIN' : 'Modelo o patente'} /></Campo>
        <button className="btn ghost">Buscar</button>
        {cargaEste && (
          <div className="der">
            <button type="button" className="btn ghost" onClick={() => setModal('importar')}>Importar Excel</button>
            <button type="button" className="btn" onClick={() => setModal('alta')} disabled={!opciones.datos}>+ Alta {tipo === '0km' ? '0km' : 'usado'}</button>
          </div>
        )}
      </form>
      <ErrorMsg error={error} />
      <div className="card">
        {cargando && !datos ? <Cargando /> : (
          <Tabla filas={datos?.unidades} vacio="No hay unidades con ese filtro." claveFila={(u) => `${u.tipo}${u.id}`}
            onFila={(u) => navegar(`/stock/${u.tipo}/${u.id}`)} columnas={columnas} />
        )}
      </div>
      {modal === 'alta' && tipo === '0km' && <Alta0km onCerrar={() => setModal(null)} onListo={(u) => cerrar(`Alta: ${u.modelo} (VIN ${u.vin}).`)} />}
      {modal === 'alta' && tipo === 'usado' && <AltaUsado opciones={opciones.datos} onCerrar={() => setModal(null)} onListo={(u) => { setModal(null); navegar(`/stock/usado/${u.id}`); avisar(`Alta: ${u.modelo} (${u.patente}). Subí las fotos para pasarlo al stock.`); }} />}
      {modal === 'importar' && <Importar tipo={tipo} onCerrar={() => setModal(null)} onListo={(r) => cerrar(`Importadas ${r.importadas} unidad(es). ${r.conErrores} fila(s) rechazadas.`)} />}
    </>
  );
}
