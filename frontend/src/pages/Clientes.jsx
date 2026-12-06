import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { clasePuntaje, esJefe, fecha } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, Tabla, useAviso } from '../components/ui';

function NuevoCliente({ onCerrar, onCreado, opciones, vendedores, puedeElegirVendedor }) {
  const [f, setF] = useState({ nombre: '', telefono: '', email: '', origen: 'Salón', interes: '', tieneUsado: null, usadoPatente: '', usadoModelo: '', vendedorId: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const crear = useAccion(async () => {
    if (f.tieneUsado === null) throw new Error('Respondé si entrega un usado.');
    const body = { ...f, vendedorId: f.vendedorId ? Number(f.vendedorId) : undefined };
    const r = await api('/api/clientes', { method: 'POST', body });
    onCreado(r.cliente);
  });
  return (
    <Modal titulo="Nuevo cliente" onCerrar={onCerrar}>
      <form onSubmit={(e) => { e.preventDefault(); crear.ejecutar(); }}>
        <Campo label="Nombre y apellido"><input value={f.nombre} onChange={set('nombre')} required /></Campo>
        <div className="grid g2">
          <Campo label="Celular" ayuda="Con código de área, ej. 291 412 3456"><input value={f.telefono} onChange={set('telefono')} inputMode="tel" required /></Campo>
          <Campo label="Mail (opcional)"><input type="email" value={f.email} onChange={set('email')} /></Campo>
        </div>
        <div className="grid g2">
          <Campo label="Origen">
            <select value={f.origen} onChange={set('origen')}>{opciones.origenes.map((o) => <option key={o}>{o}</option>)}</select>
          </Campo>
          <Campo label="Le interesa"><input value={f.interes} onChange={set('interes')} placeholder="Modelo, versión…" /></Campo>
        </div>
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
        {puedeElegirVendedor && (
          <Campo label="Vendedor" ayuda="Si lo dejás vacío, se asigna por turno.">
            <select value={f.vendedorId} onChange={set('vendedorId')}>
              <option value="">Por turno</option>
              {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
            </select>
          </Campo>
        )}
        <ErrorMsg error={crear.error} />
        {crear.error?.datos?.clienteId && <Link to={`/clientes/${crear.error.datos.clienteId}`}>Ver el cliente existente</Link>}
        <div className="acciones"><button className="btn" disabled={crear.enviando}>Cargar y asignar</button></div>
      </form>
    </Modal>
  );
}

export default function Clientes() {
  const { usuario } = useSesion();
  const navegar = useNavigate();
  const avisar = useAviso();
  const [q, setQ] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [estado, setEstado] = useState('');
  const [nuevo, setNuevo] = useState(false);
  const opciones = useDatos('/api/clientes/opciones');
  const jefe = esJefe(usuario);
  const usuarios = useDatos(jefe ? '/api/usuarios' : null);
  const { datos, error, cargando, recargar } = useDatos('/api/clientes', { q: busqueda, estado, limite: 100 });
  const puedeCargar = ['recepcion', 'gerente', 'duenio'].includes(usuario.rol);

  return (
    <>
      <h2>Clientes</h2>
      <p className="lead">{usuario.rol === 'vendedor' ? 'Tus clientes asignados.' : 'Todos los clientes de la concesionaria.'}</p>
      <form className="barra" onSubmit={(e) => { e.preventDefault(); setBusqueda(q.trim()); }}>
        <Campo label="Buscar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, celular o patente del usado" /></Campo>
        <Campo label="Estado">
          <select value={estado} onChange={(e) => setEstado(e.target.value)}>
            <option value="">Todos</option>
            {opciones.datos?.estados.map((s) => <option key={s}>{s}</option>)}
          </select>
        </Campo>
        <button className="btn ghost">Buscar</button>
        {puedeCargar && <div className="der"><button type="button" className="btn" onClick={() => setNuevo(true)} disabled={!opciones.datos}>+ Nuevo cliente</button></div>}
      </form>
      <ErrorMsg error={error} />
      <div className="card">
        {cargando && !datos ? <Cargando /> : (
          <>
            <Tabla
              filas={datos?.clientes}
              vacio="No hay clientes con ese filtro."
              onFila={(c) => navegar(`/clientes/${c.id}`)}
              columnas={[
                { titulo: 'Cliente', render: (c) => <><b>{c.nombre}</b><div className="muted">{c.telefono}</div></> },
                { titulo: 'Estado', render: (c) => <><Pill>{c.estado}</Pill>{c.asistente === 'ia' && <> <Pill clase="p-info">IA</Pill></>}{c.puntaje != null && <> <span className={`puntaje ${clasePuntaje(c.puntaje)}`} title="Puntaje del asistente">{c.puntaje}</span></>}</> },
                { titulo: 'Usado', render: (c) => (c.tieneUsado ? <Pill clase="p-warn">{c.usadoPatente || 'Sin patente aún'}</Pill> : <span className="muted">No</span>) },
                { titulo: 'Interés', campo: 'interes' },
                { titulo: 'Vendedor', render: (c) => c.vendedor?.nombre || '—' },
                { titulo: 'Origen', campo: 'origen' },
                { titulo: 'Alta', render: (c) => fecha(c.createdAt) },
              ]}
            />
            {datos && <p className="muted">{datos.total} cliente(s){datos.total > datos.clientes.length ? ` · mostrando ${datos.clientes.length}` : ''}</p>}
          </>
        )}
      </div>
      {nuevo && (
        <NuevoCliente
          opciones={opciones.datos}
          puedeElegirVendedor={jefe}
          vendedores={(usuarios.datos?.usuarios || []).filter((u) => u.rol === 'vendedor' && u.activo)}
          onCerrar={() => setNuevo(false)}
          onCreado={(c) => { setNuevo(false); avisar(`${c.nombre} quedó asignado a ${c.vendedor?.nombre}.`); recargar(); }}
        />
      )}
    </>
  );
}
