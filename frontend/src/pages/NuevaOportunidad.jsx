import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { esJefe } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Pill, useAviso } from '../components/ui';

/** El cliente ya es de un vendedor: no se duplica. Recepción se lo da al mismo o elige otro, y vuelve a "Leads nuevos". */
function VolvioAConsultar({ co, f, onListo }) {
  const [vendedorId, setVendedorId] = useState(String(co.vendedor?.id || ''));
  const [comentario, setComentario] = useState('');
  const pasar = useAccion(async () => {
    const r = await api(`/api/clientes/${co.cliente.id}/reconsulta`, { method: 'POST', body: { vendedorId: Number(vendedorId), origen: f.origen, interes: f.interes, comentario } });
    onListo(co.cliente, r.vendedor);
  });
  return (
    <div className="coincide">
      <p><b>⚠ {co.cliente.nombre}</b> ({co.cliente.telefono}) ya es cliente de <b>{co.vendedor?.nombre || 'nadie'}</b> · <Pill>{co.cliente.estado}</Pill></p>
      <p className="muted">No se carga de nuevo. Pasalo como &quot;volvió a consultar&quot;: entra en los Leads nuevos del vendedor que elijas.</p>
      <div className="grid g2">
        <Campo label="Dárselo a">
          <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)} aria-label="Dárselo a">
            {co.vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}{v.id === co.vendedor?.id ? ' (lo tiene)' : ''}</option>)}
          </select>
        </Campo>
        <Campo label="Comentario (opcional)"><input value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Ej.: vino con la esposa a ver la Tracker" maxLength={500} /></Campo>
      </div>
      {co.vendedor && String(co.vendedor.id) !== vendedorId && <p className="muted">Se lo sacás a {co.vendedor.nombre}: queda en el historial y Gerencia recibe el aviso.</p>}
      <ErrorMsg error={pasar.error} />
      <div className="acciones">
        <Link to={`/clientes/${co.cliente.id}`} className="btn ghost">Ver el cliente</Link>
        <button type="button" className="btn" disabled={pasar.enviando || !vendedorId} onClick={() => pasar.ejecutar()}>Pasar a Leads nuevos</button>
      </div>
    </div>
  );
}

const PRESUPUESTAR = ['0km', 'Usado', 'Plan de Ahorro'];

/**
 * "Crear oportunidad" (como "Nueva oportunidad" en Tecnom): solo los campos para cargar al cliente.
 * Lo pueden cargar todos los usuarios; si lo carga el vendedor, le queda a él. En el historial queda quién lo cargó.
 * Si elige presupuestar, al guardar se abre el presupuesto en la ficha del cliente.
 */
export default function NuevaOportunidad() {
  const { usuario } = useSesion();
  const navegar = useNavigate();
  const avisar = useAviso();
  const opciones = useDatos('/api/clientes/opciones');
  const jefe = esJefe(usuario);
  const esVendedor = usuario.rol === 'vendedor';
  const vendedores = useDatos(jefe ? '/api/clientes/vendedores' : null);
  const [f, setF] = useState({ nombre: '', telefono: '', email: '', origen: 'Salón', interes: '', tieneUsado: null, usadoPatente: '', usadoModelo: '', vendedorId: '' });
  const [presupuestar, setPresupuestar] = useState('');
  const [co, setCo] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  // Apenas carga el celular, Recepción y los jefes ven si ya es cliente de alguien.
  const revisar = async () => {
    if (esVendedor || String(f.telefono).replace(/\D/g, '').length < 8) { setCo(null); return; }
    try { setCo((await api(`/api/clientes/coincidencia?telefono=${encodeURIComponent(f.telefono)}`)).coincidencia); } catch { /* lo revisa igual al guardar */ }
  };
  const ir = (c) => navegar(`/clientes/${c.id}${presupuestar ? `?presupuestar=${encodeURIComponent(presupuestar)}` : ''}`);
  const crear = useAccion(async () => {
    if (f.tieneUsado === null) throw new Error('Respondé si entrega un usado.');
    try {
      const r = await api('/api/clientes', { method: 'POST', body: { ...f, vendedorId: f.vendedorId ? Number(f.vendedorId) : undefined } });
      avisar(esVendedor ? `${r.cliente.nombre} quedó cargado a tu nombre.` : `${r.cliente.nombre} quedó asignado a ${r.cliente.vendedor?.nombre}.`);
      ir(r.cliente);
    } catch (e) {
      if (e.datos?.coincidencia) { setCo(e.datos.coincidencia); return; }
      throw e;
    }
  });
  if (!opciones.datos) return <><ErrorMsg error={opciones.error} /><Cargando /></>;

  return (
    <>
      <Link className="volver" to={esVendedor ? '/tablero' : '/clientes'}>← Volver</Link>
      <h2>Nueva oportunidad</h2>
      <form onSubmit={(e) => { e.preventDefault(); crear.ejecutar(); }}>
        <div className="card">
          <h3>Datos personales y de contacto</h3>
          <div className="grid g2">
            <Campo label="Nombre y apellido"><input value={f.nombre} onChange={set('nombre')} required={!co} autoFocus /></Campo>
            <Campo label="Celular" ayuda="Con código de área, ej. 291 412 3456"><input value={f.telefono} onChange={(e) => { set('telefono')(e); setCo(null); }} onBlur={revisar} inputMode="tel" required /></Campo>
          </div>
          <Campo label="Mail (opcional)"><input type="email" value={f.email} onChange={set('email')} /></Campo>
        </div>
        <div className="card">
          <Campo label="Presupuestar">
            <div className="opciones" role="radiogroup" aria-label="Presupuestar">
              {PRESUPUESTAR.map((t) => <label key={t}><input type="radio" name="presupuestar" checked={presupuestar === t} onChange={() => setPresupuestar(t)} />{t}</label>)}
              <label><input type="radio" name="presupuestar" checked={presupuestar === ''} onChange={() => setPresupuestar('')} />No presupuestar</label>
            </div>
          </Campo>
          <div className="grid g2">
            <Campo label="El cliente llegó por">
              <select value={f.origen} onChange={set('origen')}>{opciones.datos.origenes.map((o) => <option key={o}>{o}</option>)}</select>
            </Campo>
            <Campo label="Está interesado en"><input value={f.interes} onChange={set('interes')} placeholder="Modelo, versión…" /></Campo>
          </div>
          {co ? <VolvioAConsultar co={co} f={f} onListo={(c, v) => { avisar(`${c.nombre} volvió a consultar: pasó a Leads nuevos de ${v.nombre}.`); navegar(`/clientes/${c.id}`); }} /> : (
            <>
              <Campo label="¿Entrega un usado?">
                <div className="opciones" role="radiogroup">
                  <label><input type="radio" name="usado" checked={f.tieneUsado === true} onChange={() => setF({ ...f, tieneUsado: true })} />Sí</label>
                  <label><input type="radio" name="usado" checked={f.tieneUsado === false} onChange={() => setF({ ...f, tieneUsado: false })} />No</label>
                </div>
              </Campo>
              {f.tieneUsado && (
                <div className="grid g2">
                  <Campo label="Patente del usado"><input value={f.usadoPatente} onChange={set('usadoPatente')} placeholder="AB 123 CD" required /></Campo>
                  <Campo label="Modelo y año"><input value={f.usadoModelo} onChange={set('usadoModelo')} required /></Campo>
                </div>
              )}
              {jefe && (
                <Campo label="Vendedor" ayuda="Si lo dejás vacío, se asigna por turno.">
                  <select value={f.vendedorId} onChange={set('vendedorId')}>
                    <option value="">Por turno</option>
                    {(vendedores.datos?.vendedores || []).map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
                  </select>
                </Campo>
              )}
              <p className="muted">{esVendedor ? 'Te queda asignado a vos.' : jefe ? '' : 'El sistema le asigna el vendedor por turno.'} En el historial queda que lo cargaste vos.</p>
              <ErrorMsg error={crear.error} />
              {crear.error?.datos?.clienteId && <p><Link to={`/clientes/${crear.error.datos.clienteId}`}>Ir a la ficha del cliente</Link></p>}
              <div className="acciones"><button className="btn ok" disabled={crear.enviando}>{presupuestar ? 'Guardar y presupuestar' : 'Guardar cliente'}</button></div>
            </>
          )}
        </div>
      </form>
    </>
  );
}
