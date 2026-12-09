import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { fecha } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, Tabla } from '../components/ui';
import { DatosTitular, FormTitular, TablaCambios, documento } from '../components/Titulares';

/** Ficha de un titular: datos, compras y cambios. */
function FichaTitular({ id, onCerrar, onCambio }) {
  const { datos, error, recargar } = useDatos(`/api/titulares/${id}`);
  const [editar, setEditar] = useState(false);
  const [verCambios, setVerCambios] = useState(false);
  if (error) return <Modal titulo="Cliente" onCerrar={onCerrar}><ErrorMsg error={error} /></Modal>;
  if (!datos) return <Modal titulo="Cliente" onCerrar={onCerrar}><Cargando /></Modal>;
  const t = datos.titular;
  return (
    <>
      <Modal titulo={t.nombre} onCerrar={onCerrar} ancho={860}>
        <DatosTitular t={t} />
        <h4 className="sub-tit">Compras</h4>
        {datos.ventas.length ? (
          <Tabla filas={datos.ventas.map((v, i) => ({ ...v, id: i }))} columnas={[
            { titulo: 'Fecha', render: (v) => fecha(v.fecha) },
            { titulo: 'Unidad', render: (v) => <Link to={`/clientes/${v.clienteId}`}>{v.unidad || '—'}</Link> },
            { titulo: 'Titularidad', render: (v) => `${v.rol} · ${v.porcentaje} %` },
            { titulo: 'Estado', render: (v) => <Pill>{v.estado}</Pill> },
            { titulo: 'Vendedor', render: (v) => v.vendedor || '—' },
          ]} />
        ) : <p className="muted">Sin compras registradas.</p>}
        <div className="acciones">
          <button type="button" className="btn" onClick={() => setEditar(true)}>Actualizar datos</button>
          <button type="button" className="btn ghost" onClick={() => setVerCambios(!verCambios)}>{verCambios ? 'Ocultar cambios' : `Ver cambios (${datos.cambios.length})`}</button>
        </div>
        {verCambios && <TablaCambios cambios={datos.cambios} />}
      </Modal>
      {editar && <FormTitular titular={t} onCerrar={() => setEditar(false)} onGuardado={() => { setEditar(false); recargar(); onCambio(); }} />}
    </>
  );
}

/**
 * Base de clientes: todos los titulares en orden alfabético, con buscador (de a 50, sin exportación).
 * El vendedor ve nombre y localidad para saber si el cliente ya existe; los datos completos, solo de los suyos.
 */
export default function BaseClientes() {
  const { usuario } = useSesion();
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [pagina, setPagina] = useState(1);
  const [abierto, setAbierto] = useState(null);
  const { datos, error, cargando, recargar } = useDatos('/api/titulares', { q: busqueda, pagina });
  const vendedor = usuario.rol === 'vendedor';
  const paginas = datos ? Math.max(1, Math.ceil(datos.total / datos.porPagina)) : 1;
  const puedeAbrir = (t) => !vendedor || t.propio;
  return (
    <>
      <h2>Base de clientes</h2>
      <p className="lead">{vendedor
        ? 'Todos los clientes de la concesionaria, para saber si ya existen. Los datos completos los ves de tus clientes; los demás se eligen al marcar "Vendido".'
        : 'Todos los clientes (titulares) en orden alfabético, con sus datos para patentar o transferir y sus compras.'}</p>
      <form className="barra" onSubmit={(e) => { e.preventDefault(); setPagina(1); setBusqueda(q.trim()); }}>
        <Campo label="Buscar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre y apellido, DNI, CUIT/CUIL, celular o localidad" /></Campo>
        <button className="btn ghost">Buscar</button>
        {busqueda && <button type="button" className="btn ghost" onClick={() => { setQ(''); setBusqueda(''); setPagina(1); }}>Ver todos</button>}
      </form>
      <ErrorMsg error={error} />
      <div className="card">
        {cargando && !datos ? <Cargando /> : (
          <>
            <Tabla filas={datos?.titulares} vacio={busqueda ? 'No hay clientes con esa búsqueda.' : 'Todavía no hay clientes cargados.'}
              onFila={(t) => (puedeAbrir(t) ? setAbierto(t.id) : null)}
              columnas={[
                { titulo: 'Cliente', render: (t) => <><b>{t.nombre}</b>{t.tipo === 'Empresa' && <> <Pill clase="p-mute">Empresa</Pill></>}{t.propio && vendedor && <> <Pill clase="p-info">Tuyo</Pill></>}</> },
                ...(datos?.completo || vendedor ? [{ titulo: 'Documento', render: (t) => (t.dni || t.cuit ? documento(t) : <span className="muted">—</span>) }] : []),
                { titulo: 'Localidad', render: (t) => t.localidad || '—' },
                { titulo: 'Contacto', render: (t) => (t.celular || t.email ? [t.celular, t.email].filter(Boolean).join(' · ') : <span className="muted">—</span>) },
                { titulo: 'Compras', num: true, render: (t) => t.compras },
                { titulo: 'Última compra', render: (t) => (t.ultimaCompra ? fecha(t.ultimaCompra) : '—') },
              ]} />
            {datos && (
              <div className="paginas">
                <span className="muted">{datos.total} cliente(s){busqueda ? ` para "${busqueda}"` : ''} · página {datos.pagina} de {paginas}</span>
                <button type="button" className="btn sm ghost" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>← Anterior</button>
                <button type="button" className="btn sm ghost" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>Siguiente →</button>
              </div>
            )}
          </>
        )}
      </div>
      {abierto && <FichaTitular id={abierto} onCerrar={() => setAbierto(null)} onCambio={recargar} />}
    </>
  );
}
