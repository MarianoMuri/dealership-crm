import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { desdeInputFecha, esJefe, fechaHora, mananaALas, paraInputFecha, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, useAviso } from '../components/ui';
import Conversacion from '../components/Conversacion';
import AyudaVendedor from '../components/AyudaVendedor';
import HistorialCliente from '../components/HistorialCliente';
import PerfilCliente from '../components/PerfilCliente';
import GestionesCliente, { AgendarPrueba, ConsultaWeb, ofrecidasDe } from '../components/GestionesCliente';
import { EditorTitulares, SeccionTitulares } from '../components/Titulares';
import { CamposPreventa, SeccionPreventa, armarPreventa, preventaInicial } from '../components/Preventa';
import { PeritajesCliente } from './Peritajes';

const ABIERTOS = ['Lead nuevo', 'En seguimiento', 'Próximo a vender', 'Venta informada'];
const CON_UNIDAD = ['Reservado', 'Vendido', 'Entregado'];
const TIPOS_CONTACTO = [['LLAMADO', 'Llamado'], ['WHATSAPP', 'WhatsApp'], ['MAIL', 'Mail'], ['VISITA', 'Visita'], ['GENERAL', 'Otro']];

/** Formulario chico dentro de un modal: arma el body, llama a la API y avisa. */
function Accion({ titulo, boton, onCerrar, onListo, enviar, children, ancho }) {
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

/** Describe una unidad del stock para elegirla como interés del cliente. */
const describirUnidad = (u) => (u.tipo === '0km'
  ? `${u.modelo}${u.version ? ` ${u.version}` : ''}${u.color ? ` ${u.color}` : ''}`
  : `${u.modelo}${u.anio ? ` ${u.anio}` : ''} · ${u.patente}`);

/** "Está interesado en": 0km o usado del stock vigente (arriba de todo, "Otro"), o sin definir. */
function InteresadoEn({ valor, onCambio, tipos = ['0km', 'Usado', 'Sin definir'], etiqueta = 'Está interesado en' }) {
  const { tipo, interes, otro } = valor;
  const consulta = tipo === '0km' ? { tipo: '0km', estado: 'Disponible' } : tipo === 'Usado' ? { tipo: 'usados', estado: 'En stock' } : null;
  const stock = useDatos(consulta ? '/api/stock' : null, consulta || undefined);
  const unidades = stock.datos?.unidades || [];
  const opciones = unidades.map((u) => `${describirUnidad(u)} — ${pesos(u.precio)}`);
  const elegida = otro ? '__otro' : interes;
  return (
    <>
      <Campo label={etiqueta}>
        <div className="opciones" role="radiogroup" aria-label={etiqueta}>
          {tipos.map((t) => (
            <label key={t}><input type="radio" name="interesTipo" checked={tipo === t} onChange={() => onCambio({ tipo: t, interes: '', otro: false })} /> {t}</label>
          ))}
        </div>
      </Campo>
      {(tipo === '0km' || tipo === 'Usado') && (
        <Campo label={tipo === '0km' ? 'Unidad 0km' : 'Usado'}>
          <select value={elegida} onChange={(e) => onCambio(e.target.value === '__otro' ? { tipo, interes: '', otro: true } : { tipo, interes: e.target.value, otro: false })} required aria-label="Unidad que le interesa">
            <option value="">{stock.cargando ? 'Cargando stock…' : `Elegí ${tipo === '0km' ? 'el 0km' : 'el usado'}`}</option>
            <option value="__otro">Otro</option>
            {opciones.map((o) => <option key={o} value={o}>{o}</option>)}
            {interes && !otro && !opciones.includes(interes) && <option value={interes}>{interes}</option>}
          </select>
          {otro && <input style={{ marginTop: 6 }} value={interes} onChange={(e) => onCambio({ tipo, interes: e.target.value, otro: true })} placeholder="Escribí modelo, versión o año" required aria-label="Otro modelo" />}
        </Campo>
      )}
      <ErrorMsg error={stock.error} />
    </>
  );
}

function Seguimiento({ cliente, onCerrar, onListo }) {
  const [f, setF] = useState({ tipo: 'LLAMADO', detalle: '', proximaAccion: 'Realizar seguimiento', proximoContacto: mananaALas(11), proximoAVender: false });
  const [interes, setInteres] = useState({ tipo: cliente.interesTipo || 'Sin definir', interes: cliente.interesTipo && cliente.interesTipo !== 'Sin definir' ? (cliente.interes || '') : '', otro: false });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Accion titulo={cliente.estado === 'Lead nuevo' ? 'Atender' : 'Registrar seguimiento'} boton="Guardar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/seguimientos`, {
        method: 'POST',
        body: { ...f, proximoContacto: desdeInputFecha(f.proximoContacto), interesTipo: interes.tipo, interes: interes.interes },
      })}>
      {cliente.interes && <p className="muted">Consulta: {cliente.interes}</p>}
      <InteresadoEn valor={interes} onCambio={setInteres} />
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

/** Reabrir un caso cerrado, como en Tecnom: después se trabaja como un cliente que entró nuevo. */
function ReabrirCaso({ cliente, eligeVendedor, onCerrar, onListo }) {
  const vendedores = useDatos(eligeVendedor ? '/api/clientes/vendedores' : null);
  const [f, setF] = useState({ detalle: '', vendedorId: '', proximoContacto: mananaALas(11), proximaAccion: 'Realizar seguimiento' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Accion titulo="Reabrir caso" boton="Guardar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/reabrir`, {
        method: 'POST',
        body: { ...f, vendedorId: f.vendedorId ? Number(f.vendedorId) : undefined, proximoContacto: desdeInputFecha(f.proximoContacto) },
      })}>
      <p className="muted">Estaba "{cliente.estado}"{cliente.motivoNoCompra ? ` · ${cliente.motivoNoCompra}` : ''}. Vuelve a Leads nuevos y se trabaja como un cliente nuevo.</p>
      <Campo label="Causa o detalles de la reapertura"><textarea value={f.detalle} onChange={set('detalle')} minLength={10} maxLength={1990} required /></Campo>
      {eligeVendedor ? (
        <Campo label="Vendedor al que le asignás el caso">
          <select value={f.vendedorId} onChange={set('vendedorId')} required>
            <option value="">Seleccioná un vendedor</option>
            {(vendedores.datos?.vendedores || []).map((v) => <option key={v.id} value={v.id}>{v.nombre}{v.id === cliente.vendedorId ? ' (lo tenía)' : ''}</option>)}
          </select>
        </Campo>
      ) : <p className="muted">El caso te queda a vos.</p>}
      <div className="grid g2">
        <Campo label="Próxima acción · fecha y hora"><input type="datetime-local" value={f.proximoContacto} onChange={set('proximoContacto')} required /></Campo>
        <Campo label="Acción"><input value={f.proximaAccion} onChange={set('proximaAccion')} maxLength={120} /></Campo>
      </div>
      <ErrorMsg error={vendedores.error} />
    </Accion>
  );
}

function NoCompro({ cliente, motivos, onCerrar, onListo, onPrueba }) {
  const [motivo, setMotivo] = useState('');
  const [comentario, setComentario] = useState('');
  // Si no se hizo la prueba de manejo, se puede indicar desde acá (no es obligatoria para cerrar el dato).
  const gestiones = useDatos(`/api/clientes/${cliente.id}/gestiones`);
  const [prueba, setPrueba] = useState(false);
  const hecha = (gestiones.datos?.pruebas || []).some((p) => p.estado === 'Realizada');
  return (
    <>
    <Accion titulo="No compró" boton="Confirmar" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/no-compro`, { method: 'POST', body: { motivo, comentario } })}>
      {cliente.tieneUsado && <div className="lock">Este cliente declaró un usado ({cliente.usadoPatente}). Cerrarlo como "no compró" genera una alerta para Gerencia.</div>}
      <Campo label="Motivo">
        <select value={motivo} onChange={(e) => setMotivo(e.target.value)} required>
          <option value="">Elegí el motivo</option>
          {motivos.map((m) => <option key={m}>{m}</option>)}
        </select>
      </Campo>
      {gestiones.datos && !hecha && <button type="button" className="link-azul" onClick={() => setPrueba(true)}>Indicar Prueba de Manejo</button>}
      <Campo label="Observaciones"><textarea value={comentario} onChange={(e) => setComentario(e.target.value)} maxLength={1990} placeholder="Qué pasó con el cliente" /></Campo>
    </Accion>
    {prueba && (
      <AgendarPrueba cliente={cliente} ofrecidas={ofrecidasDe(gestiones.datos?.presupuestos)} onCerrar={() => setPrueba(false)}
        onListo={() => { setPrueba(false); gestiones.recargar(); onPrueba?.(); }} />
    )}
    </>
  );
}

/** "Vendido": unidad (la que le interesaba, se puede cambiar), fecha de venta (el momento, editable) y observaciones. */
function InformarVenta({ cliente, onCerrar, onListo }) {
  const tipo0 = cliente.interesTipo === 'Usado' ? 'Usado' : '0km';
  const [unidad, setUnidad] = useState({ tipo: tipo0, interes: cliente.interesTipo === tipo0 ? (cliente.interes || '') : '', otro: false });
  const [fecha, setFecha] = useState(paraInputFecha(new Date()));
  const [observaciones, setObservaciones] = useState('');
  // Titulares (comprador y condóminos): si ya estaban cargados en esta venta, vienen; si no, se buscan o se crean.
  const previos = useDatos(`/api/clientes/${cliente.id}/titulares`);
  const [titulares, setTitulares] = useState(null);
  const lista = titulares ?? (previos.datos?.titulares || []).map((x) => ({ titular: x.titular, rol: x.rol, porcentaje: x.porcentaje }));
  const [preventa, setPreventa] = useState(() => preventaInicial(cliente));
  return (
    <Accion titulo="Vendido" boton="Guardar" ancho={980} onCerrar={onCerrar} onListo={onListo}
      enviar={() => api(`/api/clientes/${cliente.id}/venta-informada`, {
        method: 'POST',
        body: {
          tipo: unidad.tipo, unidad: unidad.interes, fecha: desdeInputFecha(fecha), observaciones,
          titulares: lista.map((x) => ({ titularId: x.titular.id, rol: x.rol, porcentaje: Number(x.porcentaje), acceso: x.acceso })),
          preventa: armarPreventa(preventa),
        },
      })}>
      <h4 className="sub-tit">Titular (datos para patentar o transferir)</h4>
      {previos.cargando && !previos.datos ? <p className="muted">Cargando…</p> : <EditorTitulares valor={lista} onCambio={setTitulares} />}
      <h4 className="sub-tit">Venta</h4>
      <InteresadoEn valor={unidad} onCambio={setUnidad} tipos={['0km', 'Usado']} etiqueta="Tipo de venta" />
      <Campo label="Fecha de venta"><input type="datetime-local" value={fecha} max={paraInputFecha(new Date())} onChange={(e) => setFecha(e.target.value)} required /></Campo>
      <Campo label="Observaciones"><textarea value={observaciones} onChange={(e) => setObservaciones(e.target.value)} maxLength={1990} /></Campo>
      <h4 className="sub-tit pv-titulo">Hoja de preventa</h4>
      <CamposPreventa valor={preventa} onCambio={setPreventa} />
      <p className="muted">La venta queda pendiente hasta que el cliente pague la seña en Caja. La unidad se reserva recién con la seña.</p>
    </Accion>
  );
}

/** Al cerrar el negocio, Gerencia o el Dueño ponen el precio final de la operación (el vendedor no pide descuentos). */
function PrecioFinal({ clienteId, ec, onCerrar, onListo }) {
  const actual = ec.precio - ec.totales.descuentos;
  const [precio, setPrecio] = useState(String(actual));
  const [motivo, setMotivo] = useState('');
  const dif = Number(precio) - ec.precio;
  return (
    <Accion titulo="Precio final de la operación" boton="Guardar precio" onCerrar={onCerrar} onListo={onListo}
      enviar={() => api('/api/caja/precio-final', { method: 'POST', body: { clienteId, precio: Number(precio), motivo } })}>
      <p>{ec.unidad.descripcion}</p>
      <table><tbody>
        <tr><td>Precio de lista</td><td className="num">{pesos(ec.precio)}</td></tr>
        <tr><td>Precio actual de la operación</td><td className="num">{pesos(actual)}</td></tr>
      </tbody></table>
      <Campo label="Precio final"><input type="number" min="1" value={precio} onChange={(e) => setPrecio(e.target.value)} required /></Campo>
      {Number(precio) > 0 && dif !== 0 && <p className="muted">{dif < 0 ? `${pesos(-dif)} menos que la lista` : `${pesos(dif)} más que la lista`}. Queda en el historial del cliente y en la auditoría.</p>}
      <Campo label="Motivo (opcional)"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: igualar otra agencia, pago contado" maxLength={200} /></Campo>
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

function EstadoCuenta({ clienteId, puedeEnviar, puedePrecio, avisar }) {
  const [precio, setPrecio] = useState(false);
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
              {datos.descuentos.map((d, i) => <tr key={`d${i}`}><td>{d.motivo.startsWith('Precio final') ? 'Ajuste de precio' : 'Descuento'} · {d.motivo} <span className="muted">({d.aprobadoPor})</span></td><td className="num">{d.monto >= 0 ? '−' : '+'}{pesos(Math.abs(d.monto))}</td></tr>)}
              {datos.usadosEntregados.map((u) => <tr key={u.descripcion}><td>Usado entregado · {u.descripcion}</td><td className="num">−{pesos(u.valorToma)}</td></tr>)}
              {datos.pagos.map((p) => <tr key={p.recibo}><td>{p.recibo} · {p.concepto} · {p.medio}{p.pagador ? ` · ${p.pagador}` : ''} <span className="muted">{fechaHora(p.fecha)}</span></td><td className="num">−{pesos(p.monto)}</td></tr>)}
              <tr className="totales"><td>Saldo</td><td className="num">{pesos(datos.totales.saldo)}</td></tr>
            </tbody>
          </table>
          <div className="acciones">
            {puedePrecio && datos.unidad.estado !== 'Vendida' && <button type="button" className="btn" onClick={() => setPrecio(true)}>Precio final de la operación</button>}
            {puedeEnviar && <button type="button" className="btn ghost" onClick={enviar.ejecutar} disabled={enviar.enviando}>Enviar por WhatsApp al cliente</button>}
          </div>
          {precio && <PrecioFinal clienteId={clienteId} ec={datos} onCerrar={() => setPrecio(false)} onListo={() => { setPrecio(false); avisar('Precio final guardado.'); recargar(); }} />}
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
  const [busqueda, setBusqueda] = useSearchParams();
  const navegar = useNavigate();
  const [modal, setModal] = useState(busqueda.get('atender') ? 'seguimiento' : null);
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
  const seguible = abierto || Boolean(cliente.reconsultaEn); // si volvió a consultar, se lo atiende aunque esté reservado
  const conUnidad = CON_UNIDAD.includes(cliente.estado);
  const eligeVendedor = jefe || usuario.rol === 'recepcion';
  const puedeReabrir = ['No compró', 'Dormido'].includes(cliente.estado) && (eligeVendedor || (usuario.rol === 'vendedor' && esSuyo));
  const listo = (texto) => () => { setModal(null); avisar(texto); recargar(); setVersion((v) => v + 1); };

  return (
    <>
      <Link className="volver" to="/clientes">← Clientes</Link>
      <h2>{cliente.nombre} <Pill>{cliente.estado}</Pill></h2>
      <p className="lead">
        Vendedor: {cliente.vendedor?.nombre || '—'} · {cliente.origen}
        {' '}<button type="button" className="btn sm ghost" onClick={() => setModal('perfil')}>Ver historial completo</button>
      </p>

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
              {atiende && seguible && cliente.estado !== 'Venta informada' && <button type="button" className="btn" onClick={() => setModal('seguimiento')}>Registrar seguimiento</button>}
              {atiende && ['Lead nuevo', 'En seguimiento', 'Próximo a vender'].includes(cliente.estado) && <button type="button" className="btn ok" onClick={() => setModal('venta')}>✔ Vendido</button>}
              {(atiende || ['admin', 'caja'].includes(usuario.rol)) && !['Entregado', 'No compró'].includes(cliente.estado) && <button type="button" className="btn ghost" onClick={() => setModal('financiacion')}>Pedir financiación</button>}
              {atiende && abierto && <button type="button" className="btn red" onClick={() => setModal('nocompro')}>No compró</button>}
              {puedeReabrir && <button type="button" className="btn" onClick={() => setModal('reabrir')}>Reabrir caso</button>}
              {cliente.estado === 'Reservado' && jefe && <button type="button" className="btn ok" onClick={entregar.ejecutar} disabled={entregar.enviando}>Autorizar entrega</button>}
            </div>
            <ErrorMsg error={entregar.error} />
            {cliente.estado === 'Venta informada' && <div className="lock">Pendiente de seña en Caja. Hasta que no se paga en Caja, la unidad no queda reservada.</div>}
            <ConsultaWeb consulta={cliente.consulta} />
          </div>
          {usuario.rol !== 'usados' && (
            <GestionesCliente key={`ges${version}`} cliente={cliente} avisar={avisar} onCambio={() => { recargar(); setVersion((v) => v + 1); }}
              presupuestar={busqueda.get('presupuestar') || ''} onPresupuestoAbierto={() => { if (busqueda.get('presupuestar')) setBusqueda({}, { replace: true }); }}
              puedeCargar={atiende && (abierto || cliente.estado === 'Reservado')} />
          )}
          {ia.datos?.disponible && atiende && <AyudaVendedor key={`ia${version}`} clienteId={cliente.id} puedeEnviar={jefe || esSuyo} avisar={avisar} onEnviado={() => setVersion((v) => v + 1)} />}
          {(cliente.tieneUsado || usuario.rol === 'usados') && (jefe || usuario.rol === 'usados' || (usuario.rol === 'vendedor' && esSuyo)) && (
            <PeritajesCliente key={`per${version}`} cliente={cliente} puedePeritar={jefe || usuario.rol === 'usados'} />
          )}
          {conUnidad && !['recepcion', 'usados'].includes(usuario.rol) && (
            <EstadoCuenta key={`ec${version}`} clienteId={cliente.id} avisar={avisar} puedePrecio={jefe} puedeEnviar={jefe || ['admin', 'caja'].includes(usuario.rol)} />
          )}
          <SeccionTitulares clienteId={cliente.id} version={version} puedeEditar={jefe || usuario.rol === 'admin' || (usuario.rol === 'vendedor' && esSuyo)} />
          {!['usados'].includes(usuario.rol) && (
            <SeccionPreventa cliente={cliente} version={version} avisar={avisar}
              puedeEditar={['gerente', 'duenio', 'admin'].includes(usuario.rol) || (usuario.rol === 'vendedor' && esSuyo && !['Facturado', 'Entregado'].includes(cliente.estado))} />
          )}
          {conUnidad && <Documentacion key={`doc${version}`} clienteId={cliente.id} puedeMarcar={jefe || usuario.rol === 'admin'} />}
        </div>
        <div>
        <Conversacion key={`wa${version}`} cliente={cliente} usuario={usuario} avisar={avisar} onCambio={() => { recargar(); }} />
        <HistorialCliente eventos={eventos} procesosAnteriores={datos.procesosAnteriores} />
        </div>
      </div>

      {modal === 'seguimiento' && atiende && seguible && (
        <Seguimiento cliente={cliente} onCerrar={() => { setModal(null); if (busqueda.get('atender')) setBusqueda({}, { replace: true }); }}
          onListo={() => {
            const vinoDeAtender = busqueda.get('atender') || cliente.estado === 'Lead nuevo';
            if (busqueda.get('atender')) setBusqueda({}, { replace: true });
            listo(vinoDeAtender ? 'Atención registrada.' : 'Seguimiento registrado.')();
            if (vinoDeAtender) setModal('despues');
          }} />
      )}
      {modal === 'perfil' && <PerfilCliente clienteId={cliente.id} onCerrar={() => setModal(null)} conFicha={false} />}
      {modal === 'despues' && (
        <Modal titulo="Atención guardada" onCerrar={() => setModal(null)}>
          <p className="muted">¿A dónde querés ir?</p>
          <div className="despues">
            <button type="button" className="btn" onClick={() => navegar(usuario.rol === 'vendedor' ? '/tablero' : '/clientes')}>
              {usuario.rol === 'vendedor' ? 'Ir al Tablero del Vendedor' : 'Ir a Clientes'}
            </button>
            <button type="button" className="btn ok" onClick={() => setModal('perfil')}>Ver perfil del cliente</button>
          </div>
        </Modal>
      )}
      {modal === 'nocompro' && opciones.datos && <NoCompro cliente={cliente} motivos={opciones.datos.motivosNoCompra} onPrueba={() => { avisar('Prueba de manejo registrada.'); setVersion((v) => v + 1); recargar(); }} onCerrar={() => setModal(null)} onListo={listo('Cliente cerrado como "no compró".')} />}
      {modal === 'reabrir' && puedeReabrir && <ReabrirCaso cliente={cliente} eligeVendedor={eligeVendedor} onCerrar={() => setModal(null)} onListo={listo('Caso reabierto: vuelve a Leads nuevos.')} />}
      {modal === 'venta' && <InformarVenta cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Venta informada. Falta la seña en Caja.')} />}
      {modal === 'financiacion' && <PedirFinanciacion cliente={cliente} onCerrar={() => setModal(null)} onListo={listo('Carpeta de financiación iniciada.')} />}
    </>
  );
}

