import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { esJefe, pesos } from '../lib/formato';
import { useSesion } from '../lib/sesion';
import { Campo, ErrorMsg, Modal } from './ui';

/** Lee la cédula, el título o el 08 con IA y completa el formulario (la foto no se guarda). */
export function LeerDocumento({ onDatos }) {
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

const describirPeritaje = (p) => `${p.modelo}${p.version ? ` ${p.version}` : ''} ${p.anio} · ${p.patente}`;

/**
 * Alta de un usado. El valor de toma lo pone Gerencia:
 * Usados da de alta desde un peritaje ya cotizado; Gerencia también puede cargar los valores a mano.
 */
export default function AltaUsado({ opciones, peritaje: inicial, onCerrar, onListo }) {
  const { usuario } = useSesion();
  const jefe = esJefe(usuario);
  const [modo, setModo] = useState('peritaje');
  const [peritajeId, setPeritajeId] = useState(inicial ? String(inicial.id) : '');
  const cotizados = useDatos(!inicial && modo === 'peritaje' ? '/api/peritajes' : null, { estado: 'Cotizado' });
  const lista = inicial ? [inicial] : cotizados.datos?.peritajes || [];
  const elegido = lista.find((p) => String(p.id) === peritajeId);

  const [f, setF] = useState({
    patente: '', modelo: '', anio: '', km: '', color: '', costo: '', mercado: '',
    origen: inicial?.cliente ? 'Parte de pago' : 'Compra directa', titular08: 'Sin 08 todavía', titularNombre: '', clienteId: '',
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const [buscar, setBuscar] = useState('');
  const necesitaCliente = f.origen === 'Parte de pago' && !(modo === 'peritaje' && elegido?.cliente);
  const clientes = useDatos(necesitaCliente && buscar.length >= 3 ? '/api/clientes' : null, { q: buscar, limite: 10 });
  const ia = useDatos('/api/ia/estado');

  const elegir = (id) => {
    setPeritajeId(id);
    const p = lista.find((x) => String(x.id) === id);
    if (p) setF((x) => ({ ...x, origen: p.cliente ? 'Parte de pago' : x.origen }));
  };
  const alta = useAccion(async () => {
    const titular = { origen: f.origen, titular08: f.titular08, titularNombre: f.titularNombre, clienteId: f.clienteId ? Number(f.clienteId) : undefined };
    const body = modo === 'peritaje' ? { peritajeId: Number(peritajeId), ...titular } : { ...f, ...titular };
    onListo((await api('/api/stock/usados', { method: 'POST', body })).unidad);
  });
  const completar = (d) => setF((x) => ({
    ...x,
    ...(modo === 'manual' ? { patente: d.patente || x.patente, modelo: [d.marca, d.modelo].filter(Boolean).join(' ') || x.modelo, anio: d.anio ? String(d.anio) : x.anio } : {}),
    titularNombre: d.titular || x.titularNombre,
    titular08: d.titular && x.titular08 === 'Sin 08 todavía' ? 'Otro (tercero)' : x.titular08,
  }));

  return (
    <Modal titulo="Alta de usado" onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); alta.ejecutar(); }}>
        {jefe && !inicial && (
          <div className="opciones" role="tablist" style={{ marginBottom: 12 }}>
            <button type="button" className={`btn sm ${modo === 'peritaje' ? '' : 'ghost'}`} onClick={() => setModo('peritaje')}>Desde un peritaje</button>
            <button type="button" className={`btn sm ${modo === 'manual' ? '' : 'ghost'}`} onClick={() => setModo('manual')}>Con valores a mano</button>
          </div>
        )}

        {modo === 'peritaje' ? (
          <>
            {!inicial && (
              <Campo label="Peritaje cotizado" ayuda="La toma la cotizó Gerencia. Si no aparece, falta el peritaje o la cotización.">
                <select value={peritajeId} onChange={(e) => elegir(e.target.value)} required>
                  <option value="">{cotizados.cargando ? 'Cargando…' : lista.length ? 'Elegí el peritaje' : 'No hay peritajes cotizados'}</option>
                  {lista.map((p) => <option key={p.id} value={p.id}>{describirPeritaje(p)}{p.cliente ? ` · ${p.cliente.nombre}` : ''}</option>)}
                </select>
              </Campo>
            )}
            <ErrorMsg error={cotizados.error} />
            {elegido && (
              <div className="ok-box" style={{ color: 'var(--ink)' }}>
                <b>{describirPeritaje(elegido)}</b> · {elegido.km.toLocaleString('es-AR')} km
                <div>Toma cotizada por {elegido.cotizadoPor}{elegido.toma != null ? <>: <b>{pesos(elegido.toma)}</b></> : null}{elegido.cliente ? <> · cliente {elegido.cliente.nombre}</> : null}</div>
              </div>
            )}
          </>
        ) : (
          <div className="grid g2">
            <Campo label="Patente"><input value={f.patente} onChange={set('patente')} required /></Campo>
            <Campo label="Modelo"><input value={f.modelo} onChange={set('modelo')} required /></Campo>
            <Campo label="Año"><input type="number" value={f.anio} onChange={set('anio')} required /></Campo>
            <Campo label="Km"><input type="number" min="0" value={f.km} onChange={set('km')} required /></Campo>
            <Campo label="Valor de toma"><input type="number" min="1" value={f.costo} onChange={set('costo')} required /></Campo>
            <Campo label="Valor de guía / mercado"><input type="number" min="1" value={f.mercado} onChange={set('mercado')} required /></Campo>
            <Campo label="Color"><input value={f.color} onChange={set('color')} /></Campo>
          </div>
        )}

        {ia.datos?.disponible && <LeerDocumento onDatos={completar} />}
        <Campo label="Origen">
          <select value={f.origen} onChange={set('origen')}>{opciones.origenUsado.map((o) => <option key={o}>{o}</option>)}</select>
        </Campo>
        {necesitaCliente && (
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
        <div className="acciones"><button className="btn" disabled={alta.enviando || (modo === 'peritaje' && !elegido)}>Dar de alta</button></div>
      </form>
    </Modal>
  );
}
