import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { desdeInputFecha, esJefe, fechaHora, paraInputFecha, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, useAviso } from '../components/ui';
import Conversacion from '../components/Conversacion';
import AyudaVendedor from '../components/AyudaVendedor';
import { PeritajesCliente } from './Peritajes';

const ABIERTOS = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada'];
const CON_UNIDAD = ['Reservado', 'Vendido', 'Entregado'];
const TIPOS_CONTACTO = [['LLAMADO', 'Llamado'], ['WHATSAPP', 'WhatsApp'], ['MAIL', 'Mail'], ['VISITA', 'Visita'], ['GENERAL', 'Otro']];

/** Formulario chico dentro de un modal: arma el body, llama a la API y avisa. */
function Accion({ titulo, boton, onCerrar, onListo, enviar, children }) {
  const accion = useAccion(async () => { const r = await enviar(); onListo(r); });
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

function Seguimiento({ cliente, onCerrar, onListo }) {
  const manana = new Date(Date.now() + 24 * 3600 * 1000);
  const [f, setF] = useState({ tipo: 'LLAMADO', detalle: '', proximaAccion: '', proximoContacto: paraInputFecha(manana), proximoAVender: false });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Accion titulo="Registrar seguimiento" boton="Guardar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/seguimientos`, { method: 'POST', body: { ...f, proximoContacto: desdeInputFecha(f.proximoContacto) } })}>
      <Campo label="Tipo de contacto">
        <select value={f.tipo} onChange={set('tipo')}>{TIPOS_CONTACTO.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      </Campo>
      <Campo label="Qué hablaron"><textarea value={f.detalle} onChange={set('detalle')} minLength={10} required /></Campo>
      <div className="grid g2">
        <Campo label="Próxima acción"><input value={f.proximaAccion} onChange={set('proximaAccion')} placeholder="Llamar para cerrar" /></Campo>
        <Campo label="Fecha y hora"><input type="datetime-local" value={f.proximoContacto} onChange={set('proximoContacto')} required /></Campo>
      </div>
      {['Lead nuevo', 'En seguimiento'].includes(cliente.estado) && (
        <label className="opciones"><span><input type="checkbox" checked={f.proximoAVender} onChange={(e) => setF({ ...f, proximoAVender: e.target.checked })} />Está próximo a comprar</span></label>
      )}
    </Accion>
  );
}

function NoCompro({ cliente, motivos, onCerrar, onListo }) {
  const [motivo, setMotivo] = useState('');
  const [comentario, setComentario] = useState('');
  return (
    <Accion titulo="No compró" boton="Confirmar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/no-compro`, { method: 'POST', body: { motivo, comentario } })}>
      {cliente.tieneUsado && <div className="lock">Este cliente declaró un usado ({cliente.usadoPatente}). Cerrarlo como "no compró" genera una alerta para Gerencia.</div>}
      <Campo label="Motivo">
        <select value={motivo} onChange={(e) => setMotivo(e.target.value)} required>
          <option value="">Elegí el motivo</option>
          {motivos.map((m) => <option key={m}>{m}</option>)}
        </select>
      </Campo>
      <Campo label="Comentario"><textarea value={comentario} onChange={(e) => setComentario(e.target.value)} /></Campo>
    </Accion>
  );
}

function InformarVenta({ cliente, onCerrar, onListo }) {
  const [unidad, setUnidad] = useState(cliente.interes || '');
  return (
    <Accion titulo="Informar venta" boton="Informar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/venta-informada`, { method: 'POST', body: { unidad } })}>
      <p className="muted">La venta queda pendiente hasta que el cliente pague la seña en Caja. La unidad se reserva recién con la seña.</p>
      <Campo label="Unidad acordada"><input value={unidad} onChange={(e) => setUnidad(e.target.value)} /></Campo>
    </Accion>
  );
}

function PedirDescuento({ cliente, onCerrar, onListo }) {
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  return (
    <Accion titulo="Pedir descuento" boton="Pedir aprobación" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api('/api/caja/descuentos', { method: 'POST', body: { clienteId: cliente.id, monto: Number(monto), motivo } })}>
      <p className="muted">Lo aprueba Gerencia o el Dueño. Recién aprobado se descuenta del estado de cuenta.</p>
      <Campo label="Monto"><input type="number" min="1" value={monto} onChange={(e) => setMonto(e.target.value)} required /></Campo>
      <Campo label="Motivo"><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} required /></Campo>
    </Accion>
  );
}

function PedirFinanciacion({ cliente, onCerrar, onListo }) {
  const opciones = useDatos('/api/caja/financiaciones/opciones');
  const [f, setF] = useState({ tipo: 'Crédito prendario', entidad: '', monto: '', cuotas: '12' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Accion titulo="Pedir financiación" boton="Iniciar carpeta" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api('/api/caja/financiaciones', { method: 'POST', body: { clienteId: cliente.id, tipo: f.tipo, entidad: f.entidad, monto: Number(f.monto), cuotas: Number(f.cuotas) } })}>
      <Campo label="Tipo">
        <select value={f.tipo} onChange={set('tipo')}>{(opciones.datos?.tipos || [f.tipo]).map((t) => <option key={t}>{t}</option>)}</select>
      </Campo>
      <Campo label="Entidad (banco o financiera)"><input value={f.entidad} onChange={set('entidad')} required /></Campo>
      <div className="grid g2">
        <Campo label="Monto a financiar"><input type="number" min="1" value={f.monto} onChange={set('monto')} required /></Campo>
        <Campo label="Cuotas"><input type="number" min="1" max="120" value={f.cuotas} onChange={set('cuotas')} required /></Campo>
      </div>
    </Accion>
  );
}

function EstadoCuenta({ clienteId, puedeEnviar, avisar }) {
  const { datos, error, cargando, recargar } = useDatos(`/api/caja/estado-cuenta/${clienteId}`);
  const enviar = useAccion(async () => {
    const r = await api(`/api/caja/estado-cuenta/${clienteId}/enviar`, { method: 'POST' });
    avisar(r.whatsapp.estado === 'fallido' ? `No se pudo enviar el WhatsApp: ${r.whatsapp.error || 'error'}. Se reintenta solo.` : `Estado de cuenta enviado por WhatsApp a ${r.whatsapp.telefono}.`);
    recargar();
  });
  if (error?.status === 404) return null;
  return (
    <div className="card">
      <h3>Estado de cuenta</h3>
      <ErrorMsg error={error || enviar.error} />
      {cargando && !datos ? <Cargando /> : datos && (
        <>
          <p className="sub">{datos.unidad.descripcion} · <Pill>{datos.unidad.estado}</Pill></p>
          <table>
            <tbody>
              <tr><td>Precio</td><td className="num">{pesos(datos.precio)}</td></tr>
              {datos.descuentos.map((d, i) => <tr key={`d${i}`}><td>Descuento · {d.motivo} <span className="muted">(aprobó {d.aprobadoPor})</span></td><td className="num">−{pesos(d.monto)}</td></tr>)}
              {datos.usadosEntregados.map((u) => <tr key={u.descripcion}><td>Usado entregado · {u.descripcion}</td><td className="num">−{pesos(u.valorToma)}</td></tr>)}
              {datos.pagos.map((p) => <tr key={p.recibo}><td>{p.recibo} · {p.concepto} · {p.medio}{p.pagador ? ` · ${p.pagador}` : ''} <span className="muted">{fechaHora(p.fecha)}</span></td><td className="num">−{pesos(p.monto)}</td></tr>)}
              <tr className="totales"><td>Saldo</td><td className="num">{pesos(datos.totales.saldo)}</td></tr>
            </tbody>
          </table>
          {puedeEnviar && <div className="acciones"><button type="button" className="btn ghost" onClick={enviar.ejecutar} disabled={enviar.enviando}>Enviar por WhatsApp al cliente</button></div>}
        </>
      )}
    </div>
  );
}

function Documentacion({ clienteId, puedeMarcar, onCambio }) {
  const { datos, error, recargar } = useDatos(`/api/ventas/${clienteId}/documentacion`);
  const [patente, setPatente] = useState('');
  const marcar = useAccion(async (clave, completo, valor) => {
    await api(`/api/ventas/${clienteId}/documentacion/${clave}`, { method: 'PUT', body: { completo, valor } });
    recargar(); onCambio?.();
  });
  if (error?.status === 404) return null;
  return (
    <div className="card">
      <h3>Documentación {datos && <span className="muted">({datos.hechos}/{datos.total})</span>}</h3>
      <ErrorMsg error={error || marcar.error} />
      {datos && (
        <ul className="lista-c">
          {datos.items.map((i) => (
            <li key={i.clave}>
              <label className="opciones" style={{ padding: 0 }}>
                <span>
                  <input type="checkbox" checked={i.completo} disabled={!puedeMarcar || i.automatico || marcar.enviando || (i.clave === 'dominio' && !i.completo)}
                    onChange={(e) => marcar.ejecutar(i.clave, e.target.checked)} />
                  {i.nombre}{i.valor ? ` · ${i.valor}` : ''}
                </span>
              </label>
              {i.automatico && <div className="meta">Se completa sola al emitir la factura.</div>}
              {i.actualizadoPor && <div className="meta">Marcó {i.actualizadoPor}</div>}
              {i.clave === 'dominio' && !i.completo && puedeMarcar && (
                <div className="barra" style={{ margin: '6px 0 0' }}>
                  <input value={patente} onChange={(e) => setPatente(e.target.value)} placeholder="Patente asignada" style={{ maxWidth: 180 }} />
                  <button type="button" className="btn sm" onClick={() => marcar.ejecutar('dominio', true, patente)}>Cargar patente</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {datos && !puedeMarcar && <p className="muted">La documentación la cargan Administración o Gerencia.</p>}
    </div>
  );
}

export default function FichaCliente() {
  const { id } = useParams();
  const { usuario } = useSesion();
  const avisar = useAviso();
  const { datos, error, cargando, recargar } = useDatos(`/api/clientes/${id}`);
  const opciones = useDatos('/api/clientes/opciones');
  const ia = useDatos('/api/ia/estado');
  const [modal, setModal] = useState(null);
  const [version, setVersion] = useState(0);
  const jefe = esJefe(usuario);
  const entregar = useAccion(async () => {
    const r = await api(`/api/ventas/${id}/entregar`, { method: 'POST' });
    avisar(`Unidad entregada: ${r.unidad}.`);
    recargar(); setVersion((v) => v + 1);
  });

  if (cargando && !datos) return <Cargando />;
  if (error) return <><Link className="volver" to="/clientes">← Clientes</Link><ErrorMsg error={error} /></>;
  const { cliente, eventos } = datos;
  const esSuyo = usuario.rol !== 'vendedor' || cliente.vendedorId === usuario.id;
  const atiende = jefe || (usuario.rol === 'vendedor' && esSuyo);
  const abierto = ABIERTOS.includes(cliente.estado);
  const conUnidad = CON_UNIDAD.includes(cliente.estado);
  const listo = (texto) => () => { setModal(null); avisar(texto); recargar(); setVersion((v) => v + 1); };

  return (
    <>
      <Link className="volver" to="/clientes">← Clientes</Link>
      <h2>{cliente.nombre} <Pill>{cliente.estado}</Pill></h2>
      <p className="lead">Vendedor: {cliente.vendedor?.nombre || '—'} · {cliente.origen}</p>

      <div className="grid g2">
        <div>
          <div className="card">
            <h3>Datos</h3>
            <dl className="dl">
              <dt>Celular</dt><dd>{cliente.telefono}</dd>
              <dt>Mail</dt><dd>{cliente.email || '—'}</dd>
              <dt>Le interesa</dt><dd>{cliente.interes || '—'}</dd>
              <dt>Usado</dt><dd>{cliente.tieneUsado ? <><Pill clase="p-warn">{cliente.usadoPatente || 'Patente pendiente'}</Pill> {cliente.usadoModelo}</> : 'No entrega usado'}</dd>
              <dt>Próximo contacto</dt><dd>{cliente.proximoContacto ? `${fechaHora(cliente.proximoContacto)} · ${cliente.proximaAccion || ''}` : '—'}</dd>
              {cliente.motivoNoCompra && <><dt>No compró</dt><dd>{cliente.motivoNoCompra}</dd></>}
              {cliente.encuestaRespuesta && <><dt>Encuesta postventa</dt><dd><Pill clase={cliente.encuestaRespuesta === 'Muy bien' ? 'p-ok' : 'p-bad'}>{cliente.encuestaRespuesta}</Pill></dd></>}
            </dl>
            <div className="acciones">
              {atiende && abierto && cliente.estado !== 'Venta informada' && <button type="button" className="btn" onClick={() => setModal('seguimiento')}>Registrar seguimiento</button>}
              {atiende && ['Lead nuevo', 'En seguimiento', 'Próximo a vender'].includes(cliente.estado) && <button type="button" className="btn ghost" onClick={() => setModal('venta')}>Informar venta</button>}
              {atiende && (abierto || cliente.estado === 'Reservado') && <button type="button" className="btn ghost" onClick={() => setModal('descuento')}>Pedir descuento</button>}
              {(atiende || ['admin', 'caja'].includes(usuario.rol)) && !['Entregado', 'No compró'].includes(cliente.estado) && <button type="button" className="btn ghost" onClick={() => setModal('financiacion')}>Pedir financiación</button>}
              {atiende && abierto && <button type="button" className="btn red" onClick={() => setModal('nocompro')}>No compró</button>}
              {cliente.estado === 'Reservado' && jefe && <button type="button" className="btn ok" onClick={entregar.ejecutar} disabled={entregar.enviando}>Autorizar entrega</button>}
            </div>
            <ErrorMsg error={entregar.error} />
            {cliente.estado === 'Venta informada' && <div className="lock">Pendiente de seña en Caja. Hasta que no se paga en Caja, la unidad no queda reservada.</div>}
          </div>
          {ia.datos?.disponible && atiende && <AyudaVendedor key={`ia${version}`} clienteId={cliente.id} puedeEnviar={jefe || esSuyo} avisar={avisar} onEnviado={() => setVersion((v) => v + 1)} />}
          {(cliente.tieneUsado || usuario.rol === 'usados') && (jefe || usuario.rol === 'usados' || (usuario.rol === 'vendedor' && esSuyo)) && (
            <PeritajesCliente key={`per${version}`} cliente={cliente} puedePeritar={jefe || usuario.rol === 'usados'} />
          )}
          {conUnidad && !['recepcion', 'usados'].includes(usuario.rol) && (
            <EstadoCuenta key={`ec${version}`} clienteId={cliente.id} avisar={avisar} puedeEnviar={jefe || ['admin', 'caja'].includes(usuario.rol)} />
          )}
          {conUnidad && <Documentacion key={`doc${version}`} clienteId={cliente.id} puedeMarcar={jefe || usuario.rol === 'admin'} />}
        </div>
        <div>
        <Conversacion key={`wa${version}`} cliente={cliente} usuario={usuario} avisar={avisar} onCambio={() => { recargar(); }} />
        <div className="card">
          <h3>Historial del cliente</h3>
          {!eventos.length ? <p className="muted">Sin movimientos.</p> : eventos.map((e) => (
            <div className="evento" key={e.id}>
              <div className="meta">{fechaHora(e.createdAt)} · {e.autor} · {e.tipo}</div>
              {e.detalle}
            </div>
          ))}
        </div>
        </div>
      </div>

      {modal === 'seguimiento' && <Seguimiento cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Seguimiento registrado.')} />}
      {modal === 'nocompro' && opciones.datos && <NoCompro cliente={cliente} motivos={opciones.datos.motivosNoCompra} onCerrar={() => setModal(null)} onListo={listo('Cliente cerrado como "no compró".')} />}
      {modal === 'venta' && <InformarVenta cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Venta informada. Falta la seña en Caja.')} />}
      {modal === 'descuento' && <PedirDescuento cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Descuento pedido. Lo aprueba Gerencia.')} />}
      {modal === 'financiacion' && <PedirFinanciacion cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Carpeta de financiación iniciada.')} />}
    </>
  );
}

