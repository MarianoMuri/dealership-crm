import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { esJefe, pesos } from '../lib/formato';
import { leerExcel } from '../lib/excel';
import { Campo, Cargando, ErrorMsg, Kpi, Modal, Pill, Tabla, useAviso } from '../components/ui';
import AltaUsado from '../components/AltaUsado';

/** Filtro de estado: las mismas cuatro opciones para 0km y usados (el 0km dice "Disponible" y el usado "En stock", etc.). */
const FILTRO_ESTADO = {
  Disponible: { '0km': 'Disponible', usado: 'En stock' },
  Reservado: { '0km': 'Reservada', usado: 'Reservado' },
  Vendido: { '0km': 'Vendida,Entregada', usado: 'Vendido' },
  Bloqueado: { '0km': 'Bloqueada', usado: 'Bloqueado' },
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
  const { datos, error, cargando, recargar } = useDatos('/api/stock', { tipo: tipo === '0km' ? '0km' : 'usados', estado: estado ? FILTRO_ESTADO[estado][tipo] : '', q: busqueda });
  // 0km: Administración. Usados: el sector Usados da de alta desde un peritaje cotizado; el Excel (con valores de toma) es de Gerencia.
  const daAlta = esJefe(usuario) || (tipo === '0km' && usuario.rol === 'admin') || (tipo === 'usado' && usuario.rol === 'usados');
  const importa = esJefe(usuario) || (tipo === '0km' && usuario.rol === 'admin');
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
            {Object.keys(FILTRO_ESTADO).map((s) => <option key={s}>{s}</option>)}
          </select>
        </Campo>
        <Campo label="Buscar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tipo === '0km' ? 'Modelo o VIN' : 'Modelo o patente'} /></Campo>
        <button className="btn ghost">Buscar</button>
        {(daAlta || importa) && (
          <div className="der">
            {importa && <button type="button" className="btn ghost" onClick={() => setModal('importar')}>Importar Excel</button>}
            {daAlta && <button type="button" className="btn" onClick={() => setModal('alta')} disabled={!opciones.datos}>+ Alta {tipo === '0km' ? '0km' : 'usado'}</button>}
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
