import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, urlApi } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { esJefe, fecha, fechaHora, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, Tabla, useAviso } from '../components/ui';

const LIBRE = ['Disponible', 'En stock'];
const RESERVADA = ['Reservada', 'Reservado'];
const BLOQUEADA = ['Bloqueada', 'Bloqueado'];

function Formulario({ titulo, boton, enviar, onCerrar, onListo, children, rojo }) {
  const accion = useAccion(async () => onListo(await enviar()));
  return (
    <Modal titulo={titulo} onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); accion.ejecutar(); }}>
        {children}
        <ErrorMsg error={accion.error} />
        <div className="acciones"><button className={`btn ${rojo ? 'red' : ''}`} disabled={accion.enviando}>{boton}</button></div>
      </form>
    </Modal>
  );
}

function Fotos({ unidad, puedeSubir, onSubidas, es0km = false }) {
  const { hash } = useLocation();
  const subir = useAccion(async (archivos) => {
    const fd = new FormData();
    for (const a of archivos) fd.append('fotos', a);
    const r = await api(`/api/stock/${es0km ? '0km' : 'usados'}/${unidad.id}/fotos`, { method: 'POST', body: fd });
    onSubidas(r);
  });
  useEffect(() => { if (hash === '#fotos') document.getElementById('fotos')?.scrollIntoView(); }, [hash]);
  return (
    <div className="card" id="fotos">
      <h3>Fotos ({unidad.galeria.length})</h3>
      <p className="sub">{es0km ? 'Subí primero la del frente: es la que sale en el presupuesto que recibe el cliente. ' : 'La primera (la del frente) es la que sale en el presupuesto. '}Los links vencen solos a la hora: compartí la ficha, no el link de la foto.</p>
      {unidad.galeria.length ? (
        <div className="fotos">
          {unidad.galeria.map((f) => (
            <a key={f.id} href={urlApi(f.url)} target="_blank" rel="noreferrer" title={`Subió ${f.subidaPor} · ${fechaHora(f.fecha)}`}>
              <img src={urlApi(f.url)} alt={`Foto ${f.id} de ${unidad.modelo}`} loading="lazy" />
            </a>
          ))}
        </div>
      ) : <p className="muted">Todavía no hay fotos.{unidad.estado === 'Pendiente de ingreso' ? ' El usado pasa al stock con la primera tanda.' : ''}</p>}
      {puedeSubir && (
        <div style={{ marginTop: 12 }}>
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={subir.enviando}
            onChange={(e) => e.target.files.length && subir.ejecutar([...e.target.files])} aria-label="Subir fotos" />
          {subir.enviando && <Cargando texto="Subiendo…" />}
          <ErrorMsg error={subir.error} />
        </div>
      )}
    </div>
  );
}

export default function FichaUnidad() {
  const { tipo, id } = useParams();
  const { usuario } = useSesion();
  const avisar = useAviso();
  const rutaApi = `/api/stock/${tipo === '0km' ? '0km' : 'usados'}/${id}`;
  const { datos, error, cargando, recargar } = useDatos(rutaApi);
  const opciones = useDatos('/api/stock/opciones');
  const [modal, setModal] = useState(null);
  const [f, setF] = useState({});
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const abrir = (m, inicial = {}) => { setF(inicial); setModal(m); };
  const listo = (texto) => () => { setModal(null); avisar(texto); recargar(); };
  const resolverBaja = useAccion(async (cambioId, aprobar) => {
    await api(`/api/stock/precios/${cambioId}/resolver`, { method: 'POST', body: { aprobar } });
    avisar(aprobar ? 'Baja de precio aprobada.' : 'Baja de precio rechazada.'); recargar();
  });
  const desbloquear = useAccion(async () => { await api(`${rutaApi}/desbloquear`, { method: 'POST' }); avisar('Unidad desbloqueada.'); recargar(); });

  if (cargando && !datos) return <Cargando />;
  if (error) return <><Link className="volver" to="/stock">← Stock</Link><ErrorMsg error={error} /></>;
  const u = datos.unidad;
  const jefe = esJefe(usuario);
  const esUsado = u.tipo === 'usado';
  const vendida = esUsado ? u.estado === 'Vendido' : ['Vendida', 'Entregada'].includes(u.estado);
  const puedePrecio = !vendida && (jefe || (esUsado && usuario.rol === 'usados'));
  const op = opciones.datos;

  return (
    <>
      <Link className="volver" to="/stock">← Stock</Link>
      <h2>{u.modelo} {esUsado ? `${u.anio} · ${u.patente}` : u.version} <Pill>{u.estado}</Pill></h2>
      <p className="lead">{esUsado ? `${u.origen} · ${u.km?.toLocaleString('es-AR')} km` : `${u.categoria} · ${u.color} · VIN ${u.vin}`}</p>
      {u.motivoBloqueo && <div className="lock">Bloqueada: {u.motivoBloqueo}</div>}
      {u.bajaPendiente && (
        <div className="lock">
          Baja de precio pendiente: {pesos(u.bajaPendiente.de)} → {pesos(u.bajaPendiente.a)} · {u.bajaPendiente.motivo} (pidió {u.bajaPendiente.pedidoPor})
          {jefe && (
            <div className="acciones">
              <button type="button" className="btn sm ok" onClick={() => resolverBaja.ejecutar(u.bajaPendiente.id, true)}>Aprobar</button>
              <button type="button" className="btn sm red" onClick={() => resolverBaja.ejecutar(u.bajaPendiente.id, false)}>Rechazar</button>
            </div>
          )}
        </div>
      )}
      <ErrorMsg error={resolverBaja.error || desbloquear.error} />

      <div className="grid g2">
        <div className="card">
          <h3>Ficha</h3>
          <dl className="dl">
            <dt>Precio</dt><dd><b>{pesos(u.precio)}</b></dd>
            {u.costo !== undefined && <><dt>{esUsado ? 'Valor de toma' : 'Costo'}</dt><dd>{pesos(u.costo)}</dd></>}
            {esUsado && <><dt>Mercado</dt><dd>{pesos(u.mercado)}</dd></>}
            {esUsado && <><dt>08 a nombre de</dt><dd>{u.titular08 === 'Concesionaria' ? 'Concesionaria' : `${u.titularNombre || '—'} (${u.titular08})`}</dd></>}
            {esUsado && u.ingresoEn && <><dt>En stock desde</dt><dd>{fecha(u.ingresoEn)} · {u.diasEnStock} día(s)</dd></>}
            {!esUsado && u.recibidaEn && <><dt>Recibida</dt><dd>{fecha(u.recibidaEn)}{u.recepcion ? ` · ${u.recepcion.km} km · recibió ${u.recepcion.recibioPor}` : ''}</dd></>}
            {u.comprador && <><dt>Comprador</dt><dd>{u.comprador}{u.precioVenta ? ` · ${pesos(u.precioVenta)}` : ''}</dd></>}
          </dl>
          {u.margen && (
            <p className="sub" style={{ marginTop: 12 }}>
              Margen {u.margen.real ? 'real' : 'estimado'}: <b>{pesos(u.margen.margen)}</b> (toma {pesos(u.margen.toma)} + gastos {pesos(u.margen.gastos)} = {pesos(u.margen.costoTotal)})
            </p>
          )}
          <div className="acciones">
            {puedePrecio && <button type="button" className="btn" onClick={() => abrir('precio', { precio: u.precio })}>Cambiar precio</button>}
            {!esUsado && u.estado === 'Pendiente de recepción' && (usuario.rol === 'admin' || jefe) && <button type="button" className="btn" onClick={() => abrir('recibir', { km: '', llaves: true, kit: true, danios: '' })}>Registrar recepción</button>}
            {esUsado && u.estado === 'Pendiente de ingreso' && (usuario.rol === 'usados' || jefe) && <button type="button" className="btn" onClick={() => abrir('ingresar', { titular08: u.titular08, titularNombre: u.titularNombre || '', km: u.km })}>Actualizar 08 y km</button>}
            {esUsado && u.estado === 'En stock' && (usuario.rol === 'usados' || jefe) && <button type="button" className="btn ghost" onClick={() => abrir('vender', { comprador: '', precio: u.precio })}>Registrar venta</button>}
            {esUsado && (jefe || usuario.rol === 'usados') && !vendida && <button type="button" className="btn ghost" onClick={() => abrir('gasto', { concepto: op?.conceptosGasto[0], monto: '', proveedor: '' })}>Cargar gasto</button>}
            {jefe && LIBRE.includes(u.estado) && <button type="button" className="btn ghost" onClick={() => abrir('bloquear', { motivo: '' })}>Bloquear</button>}
            {jefe && BLOQUEADA.includes(u.estado) && <button type="button" className="btn ghost" onClick={desbloquear.ejecutar}>Desbloquear</button>}
            {jefe && RESERVADA.includes(u.estado) && <button type="button" className="btn red" onClick={() => abrir('liberar', { motivo: '' })}>Liberar reserva</button>}
          </div>
        </div>
        <div className="card">
          <h3>Historial de precios</h3>
          <Tabla filas={u.precios} vacio="Sin cambios de precio."
            columnas={[
              { titulo: 'Fecha', render: (p) => fecha(p.fecha) },
              { titulo: 'Cambio', render: (p) => `${p.de == null ? 'Alta' : pesos(p.de)} → ${pesos(p.a)}` },
              { titulo: 'Motivo', render: (p) => <>{p.motivo}<div className="muted">{p.pedidoPor}{p.resueltoPor ? ` · resolvió ${p.resueltoPor}` : ''}</div></> },
              { titulo: 'Estado', render: (p) => <Pill>{p.estado}</Pill> },
            ]} />
          {u.Gastos && (
            <>
              <h3 style={{ marginTop: 16 }}>Gastos</h3>
              <Tabla filas={u.Gastos} vacio="Sin gastos."
                columnas={[
                  { titulo: 'Fecha', render: (g) => fecha(g.createdAt) },
                  { titulo: 'Concepto', render: (g) => <>{g.concepto}<div className="muted">{g.proveedor} · {g.cargadoPor}</div></> },
                  { titulo: 'Monto', num: true, render: (g) => pesos(g.monto) },
                ]} />
            </>
          )}
        </div>
      </div>
      {!esUsado && <Fotos unidad={u} es0km puedeSubir={u.estado !== 'Entregada'} onSubidas={(r) => { avisar(`${r.fotos.length} foto(s) en total.`); recargar(); }} />}
      {esUsado && <Fotos unidad={u} puedeSubir={(jefe || usuario.rol === 'usados') && !vendida} onSubidas={(r) => { avisar(`${r.fotos.length} foto(s) en total.${r.unidad.estado === 'En stock' ? ' El usado ya está en stock.' : ''}`); recargar(); }} />}

      {modal === 'precio' && (
        <Formulario titulo="Cambiar precio" boton="Guardar" onCerrar={() => setModal(null)} onListo={(r) => listo(r.pendiente || r.cambio?.estado === 'pendiente' ? 'Baja pedida: la aprueba Gerencia.' : 'Precio actualizado.')()}
          enviar={() => api(`${rutaApi}/precio`, { method: 'POST', body: { precio: Number(f.precio), motivo: f.motivo } })}>
          {esUsado && !jefe && <p className="muted">Si es una baja, queda pendiente hasta que la apruebe Gerencia.</p>}
          <Campo label="Nuevo precio"><input type="number" min="1" value={f.precio} onChange={set('precio')} required /></Campo>
          <Campo label="Motivo"><input value={f.motivo || ''} onChange={set('motivo')} required /></Campo>
        </Formulario>
      )}
      {modal === 'recibir' && (
        <Formulario titulo="Recepción en playa" boton="Registrar" onCerrar={() => setModal(null)} onListo={listo('Recepción registrada.')}
          enviar={() => api(`/api/stock/0km/${u.id}/recibir`, { method: 'POST', body: { km: Number(f.km), llaves: f.llaves, kit: f.kit, danios: f.danios } })}>
          <Campo label="Km de llegada"><input type="number" min="0" max="999" value={f.km} onChange={set('km')} required /></Campo>
          <div className="opciones">
            <label><input type="checkbox" checked={f.llaves} onChange={set('llaves')} />Llegaron las 2 llaves</label>
            <label><input type="checkbox" checked={f.kit} onChange={set('kit')} />Llegó el kit (rueda, gato, matafuego)</label>
          </div>
          <Campo label="Daños (si hay)" ayuda="Si cargás daños, la unidad queda bloqueada y se avisa a Gerencia."><textarea value={f.danios} onChange={set('danios')} /></Campo>
        </Formulario>
      )}
      {modal === 'ingresar' && op && (
        <Formulario titulo="08 y km del usado" boton="Guardar" onCerrar={() => setModal(null)} onListo={listo('Datos del usado actualizados.')}
          enviar={() => api(`/api/stock/usados/${u.id}/ingresar`, { method: 'POST', body: { titular08: f.titular08, titularNombre: f.titularNombre, km: Number(f.km) } })}>
          <Campo label="08 a nombre de"><select value={f.titular08} onChange={set('titular08')}>{op.titular08.map((o) => <option key={o}>{o}</option>)}</select></Campo>
          {f.titular08 !== 'Concesionaria' && <Campo label="Nombre del titular"><input value={f.titularNombre} onChange={set('titularNombre')} required /></Campo>}
          <Campo label="Km"><input type="number" min="0" value={f.km} onChange={set('km')} /></Campo>
        </Formulario>
      )}
      {modal === 'vender' && (
        <Formulario titulo="Venta del usado" boton="Registrar venta" onCerrar={() => setModal(null)} onListo={listo('Venta registrada.')}
          enviar={() => api(`/api/stock/usados/${u.id}/vender`, { method: 'POST', body: { comprador: f.comprador, precio: Number(f.precio) } })}>
          <p className="muted">Si se vende muy rápido y por debajo del mercado, o el comprador ya compró otros usados, se avisa a Gerencia.</p>
          <Campo label="Comprador"><input value={f.comprador} onChange={set('comprador')} required /></Campo>
          <Campo label="Precio de venta"><input type="number" min="1" value={f.precio} onChange={set('precio')} required /></Campo>
        </Formulario>
      )}
      {modal === 'gasto' && op && (
        <Formulario titulo="Cargar gasto" boton="Guardar" onCerrar={() => setModal(null)} onListo={listo('Gasto cargado.')}
          enviar={() => api(`/api/stock/usados/${u.id}/gastos`, { method: 'POST', body: { concepto: f.concepto, monto: Number(f.monto), proveedor: f.proveedor } })}>
          <Campo label="Concepto"><select value={f.concepto} onChange={set('concepto')}>{op.conceptosGasto.map((o) => <option key={o}>{o}</option>)}</select></Campo>
          <Campo label="Monto"><input type="number" min="1" value={f.monto} onChange={set('monto')} required /></Campo>
          <Campo label="Proveedor"><input value={f.proveedor} onChange={set('proveedor')} required /></Campo>
        </Formulario>
      )}
      {modal === 'bloquear' && op && (
        <Formulario titulo="Bloquear para la venta" boton="Bloquear" rojo onCerrar={() => setModal(null)} onListo={listo('Unidad bloqueada.')}
          enviar={() => api(`${rutaApi}/bloquear`, { method: 'POST', body: { motivo: f.motivo } })}>
          <Campo label="Motivo">
            <select value={f.motivo} onChange={set('motivo')} required><option value="">Elegí el motivo</option>{op.motivosBloqueo.map((o) => <option key={o}>{o}</option>)}</select>
          </Campo>
        </Formulario>
      )}
      {modal === 'liberar' && (
        <Formulario titulo="Liberar reserva" boton="Liberar" rojo onCerrar={() => setModal(null)} onListo={(r) => listo(r.pagado ? `Reserva liberada. Ojo: el cliente tenía ${pesos(r.pagado)} pagados.` : 'Reserva liberada.')()}
          enviar={() => api(`${rutaApi}/liberar-reserva`, { method: 'POST', body: { motivo: f.motivo } })}>
          <p className="muted">La unidad vuelve a estar a la venta. Queda registrado en el historial.</p>
          <Campo label="Motivo"><textarea value={f.motivo} onChange={set('motivo')} required /></Campo>
        </Formulario>
      )}
    </>
  );
}
