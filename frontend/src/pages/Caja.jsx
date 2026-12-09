import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import PedirFinanciacion from '../components/PedirFinanciacion';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { describirUnidad, esJefe, fecha, fechaHora, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, Tabla, useAviso } from '../components/ui';

const MEDIOS = ['Efectivo', 'Transferencia', 'Tarjeta de débito', 'Tarjeta de crédito', 'Cheque'];

/** Buscador de clientes reutilizable. */
function ElegirCliente({ onElegir, estado }) {
  const [q, setQ] = useState('');
  const { datos } = useDatos(q.trim().length >= 3 ? '/api/clientes' : null, { q: q.trim(), estado, limite: 10 });
  return (
    <Campo label="Cliente">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, celular o patente (mínimo 3 letras)" />
      {datos?.clientes?.length > 0 && (
        <ul className="lista-c">
          {datos.clientes.map((c) => (
            <li key={c.id}>
              <button type="button" className="btn sm ghost" onClick={() => onElegir(c)}>Elegir</button> <b>{c.nombre}</b> · {c.telefono} <Pill>{c.estado}</Pill>
              <span className="muted"> · {c.vendedor?.nombre}</span>
            </li>
          ))}
        </ul>
      )}
      {datos && !datos.clientes.length && <small className="muted">Sin resultados.</small>}
    </Campo>
  );
}

function ElegirUnidad({ tipo, valor, onElegir }) {
  const [q, setQ] = useState('');
  const { datos, cargando } = useDatos('/api/stock', { tipo: tipo === '0km' ? '0km' : 'usados', estado: tipo === '0km' ? 'Disponible' : 'En stock', q: q.trim() });
  return (
    <Campo label={`Unidad a reservar (${tipo === '0km' ? '0km disponibles' : 'usados en stock'})`}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tipo === '0km' ? 'Modelo o VIN' : 'Modelo o patente'} />
      <select value={valor} onChange={(e) => onElegir(e.target.value)} required style={{ marginTop: 6 }}>
        <option value="">{cargando ? 'Cargando…' : 'Elegí la unidad'}</option>
        {datos?.unidades.map((u) => <option key={u.id} value={u.id}>{describirUnidad(u)} · {pesos(u.precio)}</option>)}
      </select>
    </Campo>
  );
}

function RegistrarPago({ avisar }) {
  const [cliente, setCliente] = useState(null);
  const [f, setF] = useState({ concepto: 'Seña', monto: '', medio: 'Efectivo', pagador: '', unidadTipo: '0km', unidadId: '', observaciones: '' });
  const [recibo, setRecibo] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const cuenta = useDatos(cliente ? `/api/caja/estado-cuenta/${cliente.id}` : null);
  const sinUnidad = cuenta.error?.status === 404;
  const necesitaUnidad = f.concepto === 'Seña' && sinUnidad;
  const pagar = useAccion(async () => {
    const body = { clienteId: cliente.id, concepto: f.concepto, monto: Number(f.monto), medio: f.medio, pagador: f.pagador || undefined, observaciones: f.observaciones || undefined };
    if (necesitaUnidad) Object.assign(body, { unidadTipo: f.unidadTipo, unidadId: Number(f.unidadId) });
    const r = await api('/api/pagos', { method: 'POST', body });
    setRecibo(r);
    avisar(`Pago registrado: ${r.pago.recibo}.`);
  });
  const reiniciar = () => { setCliente(null); setRecibo(null); setF({ ...f, monto: '', pagador: '', unidadId: '', observaciones: '' }); };

  if (recibo) {
    const wa = recibo.whatsapp;
    return (
      <div className="card">
        <h3>Recibo {recibo.pago.recibo}</h3>
        <dl className="dl">
          <dt>Cliente</dt><dd>{cliente.nombre}</dd>
          <dt>Concepto</dt><dd>{recibo.pago.concepto} · {pesos(recibo.pago.monto)} · {recibo.pago.medio}</dd>
          <dt>Unidad</dt><dd>{recibo.unidad.descripcion} <Pill>{recibo.unidad.estado}</Pill></dd>
          <dt>Pagó</dt><dd>{recibo.pago.pagador}{recibo.pago.pagaTercero && <> <Pill clase="p-bad">Tercero: se avisó a Gerencia</Pill></>}</dd>
          <dt>WhatsApp al cliente</dt><dd><Pill>{wa.estado}</Pill> {wa.telefono}{wa.error ? ` · ${wa.error} (se reintenta solo)` : ''}</dd>
        </dl>
        <div className="acciones"><button type="button" className="btn" onClick={reiniciar}>Registrar otro pago</button></div>
      </div>
    );
  }

  return (
    <div className="card">
      <h3>Registrar pago</h3>
      <p className="sub">El cliente recibe la confirmación por WhatsApp desde el número de la empresa en el momento.</p>
      {!cliente ? <ElegirCliente onElegir={setCliente} /> : (
        <form onSubmit={(e) => { e.preventDefault(); pagar.ejecutar(); }}>
          <p><b>{cliente.nombre}</b> · {cliente.telefono} <Pill>{cliente.estado}</Pill> <button type="button" className="btn sm ghost" onClick={() => setCliente(null)}>Cambiar</button></p>
          {cuenta.datos && <div className="ok-box">Unidad reservada: {cuenta.datos.unidad.descripcion} · saldo {pesos(cuenta.datos.totales.saldo)}</div>}
          <div className="grid g2">
            <Campo label="Concepto">
              <select value={f.concepto} onChange={set('concepto')}><option>Seña</option><option>Saldo</option></select>
            </Campo>
            <Campo label="Monto"><input type="number" min="1" value={f.monto} onChange={set('monto')} required /></Campo>
          </div>
          {necesitaUnidad && (
            <>
              <Campo label="La seña reserva">
                <div className="opciones">
                  <label><input type="radio" checked={f.unidadTipo === '0km'} onChange={() => setF({ ...f, unidadTipo: '0km', unidadId: '' })} />Un 0km</label>
                  <label><input type="radio" checked={f.unidadTipo === 'usado'} onChange={() => setF({ ...f, unidadTipo: 'usado', unidadId: '' })} />Un usado</label>
                </div>
              </Campo>
              <ElegirUnidad key={f.unidadTipo} tipo={f.unidadTipo} valor={f.unidadId} onElegir={(id) => setF({ ...f, unidadId: id })} />
            </>
          )}
          {sinUnidad && f.concepto !== 'Seña' && <div className="lock">El cliente no tiene unidad reservada: el primer pago tiene que ser la seña.</div>}
          <div className="grid g2">
            <Campo label="Medio de pago"><select value={f.medio} onChange={set('medio')}>{MEDIOS.map((m) => <option key={m}>{m}</option>)}</select></Campo>
            <Campo label="Pagó (si no es el cliente)" ayuda="Si paga otra persona, se avisa a Gerencia."><input value={f.pagador} onChange={set('pagador')} placeholder={cliente.nombre} /></Campo>
            <Campo label="Observaciones"><textarea value={f.observaciones} onChange={set('observaciones')} maxLength={1990} /></Campo>
          </div>
          <ErrorMsg error={pagar.error} />
          <div className="acciones"><button className="btn" disabled={pagar.enviando || cuenta.cargando}>Registrar pago y avisar al cliente</button></div>
        </form>
      )}
    </div>
  );
}

function EmitirFactura({ onCerrar, onListo }) {
  const opciones = useDatos('/api/caja/facturas/opciones');
  const [cliente, setCliente] = useState(null);
  const [f, setF] = useState({ condicionIva: 'Consumidor final', documento: '' });
  const emitir = useAccion(async () => onListo((await api('/api/caja/facturas', { method: 'POST', body: { clienteId: cliente.id, ...f } })).factura));
  return (
    <Modal titulo="Emitir factura" onCerrar={onCerrar}>
      {!cliente ? <ElegirCliente estado="Reservado" onElegir={setCliente} /> : (
        <form onSubmit={(e) => { e.preventDefault(); emitir.ejecutar(); }}>
          <p><b>{cliente.nombre}</b> <button type="button" className="btn sm ghost" onClick={() => setCliente(null)}>Cambiar</button></p>
          <Campo label="Condición frente al IVA" ayuda="Responsable inscripto → factura A. El resto → factura B.">
            <select value={f.condicionIva} onChange={(e) => setF({ ...f, condicionIva: e.target.value })}>{(opciones.datos?.condicionesIva || [f.condicionIva]).map((c) => <option key={c}>{c}</option>)}</select>
          </Campo>
          <Campo label={f.condicionIva === 'Consumidor final' ? 'DNI o CUIT' : 'CUIT'}><input value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} required /></Campo>
          <p className="muted">Factura el 0km reservado del cliente, con los descuentos aprobados. Los usados quedan pendientes del contador.</p>
          <ErrorMsg error={emitir.error} />
          <div className="acciones"><button className="btn" disabled={emitir.enviando}>Emitir</button></div>
        </form>
      )}
    </Modal>
  );
}

function Descuentos({ jefe, avisar }) {
  const { datos, error, recargar } = useDatos('/api/caja/descuentos', { estado: 'pendiente' });
  const resolver = useAccion(async (d, aprobar) => {
    await api(`/api/caja/descuentos/${d.id}/resolver`, { method: 'POST', body: { aprobar } });
    avisar(`Descuento ${aprobar ? 'aprobado' : 'rechazado'}.`); recargar();
  });
  return (
    <div className="card">
      <h3>Descuentos pendientes</h3>
      <ErrorMsg error={error || resolver.error} />
      <Tabla filas={datos?.descuentos} vacio="No hay descuentos pendientes."
        columnas={[
          { titulo: 'Cliente', render: (d) => <Link to={`/clientes/${d.Cliente.id}`}>{d.Cliente.nombre}</Link> },
          { titulo: 'Monto', num: true, render: (d) => pesos(d.monto) },
          { titulo: 'Motivo', render: (d) => <>{d.motivo}<div className="muted">{d.pedidoPor} · {fecha(d.createdAt)}</div></> },
          ...(jefe ? [{ titulo: '', render: (d) => <div className="opciones"><button type="button" className="btn sm ok" onClick={() => resolver.ejecutar(d, true)}>Aprobar</button><button type="button" className="btn sm red" onClick={() => resolver.ejecutar(d, false)}>Rechazar</button></div> }] : []),
        ]} />
    </div>
  );
}

function Financiaciones({ tramita, avisar }) {
  const { datos, error, recargar } = useDatos('/api/caja/financiaciones');
  const [rechazo, setRechazo] = useState(null);
  const [motivo, setMotivo] = useState('');
  const avanzar = useAccion(async (f) => {
    const r = await api(`/api/caja/financiaciones/${f.id}/avanzar`, { method: 'POST' });
    avisar(r.pago ? `Liquidada: entró el pago ${r.pago.recibo} y se avisó al cliente.` : `Carpeta en "${r.financiacion.estado}".`); recargar();
  });
  const rechazar = useAccion(async () => {
    await api(`/api/caja/financiaciones/${rechazo.id}/rechazar`, { method: 'POST', body: { motivo } });
    setRechazo(null); setMotivo(''); avisar('Carpeta rechazada.'); recargar();
  });
  const abiertas = (datos?.financiaciones || []).filter((f) => !['Liquidada', 'Rechazada'].includes(f.estado));
  const [pedir, setPedir] = useState(false);
  return (
    <div className="card">
      <div className="barra" style={{ justifyContent: 'space-between', margin: 0 }}>
        <h3 style={{ margin: 0 }}>Carpetas de financiación en curso</h3>
        {tramita && <button type="button" className="btn sm" onClick={() => setPedir(true)}>+ Pedir financiación</button>}
      </div>
      {pedir && <PedirFinanciacion onCerrar={() => setPedir(false)} onListo={() => { setPedir(false); avisar('Carpeta de financiación iniciada.'); recargar(); }} />}
      <ErrorMsg error={error || avanzar.error} />
      <Tabla filas={abiertas} vacio="No hay carpetas en curso."
        columnas={[
          { titulo: 'Cliente', render: (f) => <Link to={`/clientes/${f.Cliente.id}`}>{f.Cliente.nombre}</Link> },
          { titulo: 'Financiación', render: (f) => <>{f.tipo} · {f.entidad}{f.observaciones ? <span className="muted"> ({f.observaciones})</span> : null}<div className="muted">{pesos(f.monto)} en {f.cuotas} cuotas{Number(f.gastos) > 0 ? ` · gastos del crédito ${pesos(f.gastos)}` : ''}</div></> },
          { titulo: 'Etapa', render: (f) => <Pill clase="p-info">{f.estado}</Pill> },
          { titulo: 'Actualizada', render: (f) => fechaHora(f.updatedAt) },
          ...(tramita ? [{ titulo: '', render: (f) => <div className="opciones"><button type="button" className="btn sm" onClick={() => avanzar.ejecutar(f)} disabled={avanzar.enviando}>Siguiente etapa</button><button type="button" className="btn sm red" onClick={() => setRechazo(f)}>Rechazar</button></div> }] : []),
        ]} />
      {rechazo && (
        <Modal titulo={`Rechazar carpeta de ${rechazo.Cliente.nombre}`} onCerrar={() => setRechazo(null)}>
          <form onSubmit={(e) => { e.preventDefault(); rechazar.ejecutar(); }}>
            <Campo label="Motivo"><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} required /></Campo>
            <ErrorMsg error={rechazar.error} />
            <div className="acciones"><button className="btn red" disabled={rechazar.enviando}>Rechazar</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function Facturas({ puedeEmitir, avisar }) {
  const { datos, error, cargando, recargar } = useDatos('/api/caja/facturas');
  const [emitir, setEmitir] = useState(false);
  return (
    <div className="card">
      <div className="barra" style={{ marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>Facturas</h3>
        {puedeEmitir && <div className="der"><button type="button" className="btn sm" onClick={() => setEmitir(true)}>Emitir factura</button></div>}
      </div>
      <ErrorMsg error={error} />
      {cargando && !datos ? <Cargando /> : (
        <Tabla filas={datos?.facturas} vacio="Todavía no hay facturas."
          columnas={[
            { titulo: 'Número', render: (f) => <b>{f.numeroCompleto}</b> },
            { titulo: 'Fecha', render: (f) => fecha(f.createdAt) },
            { titulo: 'Cliente', render: (f) => f.Cliente?.nombre },
            { titulo: 'Detalle', render: (f) => <span className="muted">{f.detalle}</span> },
            { titulo: 'Neto', num: true, render: (f) => pesos(f.neto) },
            { titulo: 'IVA', num: true, render: (f) => `${pesos(f.iva)} (${f.alicuota}%)` },
            { titulo: 'Total', num: true, render: (f) => <b>{pesos(f.total)}</b> },
            { titulo: 'CAE', render: (f) => <code>{f.cae}</code> },
          ]} />
      )}
      {emitir && <EmitirFactura onCerrar={() => setEmitir(false)} onListo={(fa) => { setEmitir(false); avisar(`Factura ${fa.numeroCompleto} emitida.`); recargar(); }} />}
    </div>
  );
}

export default function Caja() {
  const { usuario } = useSesion();
  const avisar = useAviso();
  const jefe = esJefe(usuario);
  return (
    <>
      <h2>Caja</h2>
      <p className="lead">Los pagos se registran solo acá. Cada pago genera recibo, queda en el historial y le llega al cliente por WhatsApp.</p>
      {(usuario.rol === 'caja' || jefe) && <RegistrarPago avisar={avisar} />}
      <Descuentos jefe={jefe} avisar={avisar} />
      <Financiaciones tramita={jefe || ['admin', 'caja'].includes(usuario.rol)} avisar={avisar} />
      <Facturas puedeEmitir={jefe || ['caja', 'admin'].includes(usuario.rol)} avisar={avisar} />
    </>
  );
}
