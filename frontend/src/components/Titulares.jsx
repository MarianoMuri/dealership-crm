import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { fecha, fechaHora } from '../lib/formato';
import { Campo, ErrorMsg, Modal, Pill, CampoCelular } from './ui';

/**
 * Titulares: los datos del comprador para patentar o transferir (como la hoja de preventa).
 * Se cargan una vez y se reusan: se busca por DNI, CUIT/CUIL o apellido, y si existe solo se actualiza lo que cambió.
 */
const IVA = ['Consumidor final', 'Responsable inscripto', 'Monotributo', 'Exento'];
const CIVIL = ['Soltero/a', 'Casado/a', 'Divorciado/a', 'Viudo/a', 'Unión convivencial'];
const VACIO = {
  tipo: 'Persona', nombre: '', dni: '', cuit: '', fechaNacimiento: '', condicionIva: '', estadoCivil: '', profesion: '',
  calle: '', numero: '', piso: '', codigoPostal: '', localidad: '', provincia: '', email: '', telefonoFijo: '', celular: '',
  empresaNombre: '', empresaCuit: '', empresaDomicilio: '', empresaTelefono: '', consentimientoEmail: false, consentimientoTelefono: false,
};
const CONYUGE = { nombre: '', dni: '', cuit: '', fechaNacimiento: '', condicionIva: '', profesion: '', empresaNombre: '', empresaCuit: '', empresaDomicilio: '', empresaTelefono: '' };
const REPRESENTANTE = { nombre: '', dni: '', cuit: '', cargo: '' };
const aForm = (t) => ({
  ...VACIO, ...Object.fromEntries(Object.entries(t || {}).filter(([k, v]) => k in VACIO && v != null)),
  conyuge: { ...CONYUGE, ...(t?.conyuge || {}) }, representante: { ...REPRESENTANTE, ...(t?.representante || {}) },
});
export const documento = (t) => [t.dni && `DNI ${t.dni}`, t.cuit && `CUIT/CUIL ${t.cuit}`].filter(Boolean).join(' · ');
const conAcceso = (url, acceso) => (acceso ? `${url}?acceso=${encodeURIComponent(acceso)}` : url);

/** Alta o actualización de un titular. Al actualizar, cada cambio queda registrado (dato anterior y nuevo). */
export function FormTitular({ titular, acceso, onCerrar, onGuardado }) {
  const [f, setF] = useState(aForm(titular));
  const [existe, setExiste] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setC = (k) => (e) => setF({ ...f, conyuge: { ...f.conyuge, [k]: e.target.value } });
  const setR = (k) => (e) => setF({ ...f, representante: { ...f.representante, [k]: e.target.value } });
  const persona = f.tipo !== 'Empresa';
  const guardar = useAccion(async () => {
    const body = {
      ...f,
      conyuge: persona && f.estadoCivil === 'Casado/a' ? f.conyuge : (titular?.conyuge ? null : undefined),
      representante: !persona ? f.representante : (titular?.representante ? null : undefined),
    };
    try {
      const r = titular
        ? await api(conAcceso(`/api/titulares/${titular.id}`, acceso), { method: 'PATCH', body })
        : await api('/api/titulares', { method: 'POST', body });
      onGuardado(r.titular, r.titular.acceso || acceso);
    } catch (e) {
      if (e.datos?.titularId && !titular) { setExiste(e.message); return; }
      throw e;
    }
  });
  // Se abre por encima del formulario de "Vendido": va aparte (portal) para no anidar formularios.
  return createPortal(
    <Modal titulo={titular ? `Datos de ${titular.nombre}` : 'Nuevo titular'} onCerrar={onCerrar} ancho={980}>
      <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); guardar.ejecutar(); }}>
        {titular && <p className="muted">Revisá los datos y actualizá lo que cambió. Cada cambio queda registrado con el dato anterior.</p>}
        <div className="opciones" role="radiogroup" aria-label="Tipo de titular">
          {['Persona', 'Empresa'].map((t) => <label key={t}><input type="radio" name="tipoTitular" checked={f.tipo === t} onChange={() => setF({ ...f, tipo: t })} />{t}</label>)}
        </div>
        <h4 className="sub-tit">{persona ? 'Datos personales' : 'Datos de la empresa'}</h4>
        <div className="grid g3">
          <Campo label={persona ? 'Apellido y nombre' : 'Razón social'}><input value={f.nombre} onChange={set('nombre')} required maxLength={120} /></Campo>
          {persona && <Campo label="DNI"><input value={f.dni} onChange={set('dni')} inputMode="numeric" required /></Campo>}
          <Campo label={persona ? 'CUIT/CUIL' : 'CUIT'}><input value={f.cuit} onChange={set('cuit')} inputMode="numeric" required placeholder="20-12345678-9" /></Campo>
          {persona && <Campo label="Fecha de nacimiento"><input type="date" value={f.fechaNacimiento} onChange={set('fechaNacimiento')} required /></Campo>}
          <Campo label="IVA">
            <select value={f.condicionIva} onChange={set('condicionIva')} required><option value="">Elegí</option>{IVA.map((x) => <option key={x}>{x}</option>)}</select>
          </Campo>
          {persona && (
            <Campo label="Estado civil">
              <select value={f.estadoCivil} onChange={set('estadoCivil')} required><option value="">Elegí</option>{CIVIL.map((x) => <option key={x}>{x}</option>)}</select>
            </Campo>
          )}
          {persona && <Campo label="Profesión"><input value={f.profesion} onChange={set('profesion')} maxLength={80} /></Campo>}
        </div>
        <h4 className="sub-tit">Domicilio y contacto</h4>
        <div className="grid g3">
          <Campo label="Calle"><input value={f.calle} onChange={set('calle')} required maxLength={120} /></Campo>
          <Campo label="Número"><input value={f.numero} onChange={set('numero')} required maxLength={10} /></Campo>
          <Campo label="Piso / Depto"><input value={f.piso} onChange={set('piso')} maxLength={10} /></Campo>
          <Campo label="Código postal"><input value={f.codigoPostal} onChange={set('codigoPostal')} required maxLength={10} /></Campo>
          <Campo label="Localidad"><input value={f.localidad} onChange={set('localidad')} required maxLength={80} /></Campo>
          <Campo label="Provincia"><input value={f.provincia} onChange={set('provincia')} required maxLength={60} /></Campo>
          <CampoCelular valor={f.celular || ''} onCambio={(x) => setF({ ...f, celular: x })} />
          <CampoCelular label="Teléfono fijo" valor={f.telefonoFijo || ''} onCambio={(x) => setF({ ...f, telefonoFijo: x })} />
          <Campo label="Mail"><input type="email" value={f.email} onChange={set('email')} maxLength={120} /></Campo>
        </div>
        <div className="consentimiento">
          <span>Consentimiento de contacto:</span>
          <label className="check"><input type="checkbox" checked={f.consentimientoEmail} onChange={(e) => setF({ ...f, consentimientoEmail: e.target.checked })} /> Mail</label>
          <label className="check"><input type="checkbox" checked={f.consentimientoTelefono} onChange={(e) => setF({ ...f, consentimientoTelefono: e.target.checked })} /> Teléfono</label>
        </div>
        {persona && (
          <>
            <h4 className="sub-tit">Dónde trabaja</h4>
            <div className="grid g2">
              <Campo label="Nombre de la empresa"><input value={f.empresaNombre} onChange={set('empresaNombre')} maxLength={120} /></Campo>
              <Campo label="CUIT de la empresa"><input value={f.empresaCuit} onChange={set('empresaCuit')} inputMode="numeric" /></Campo>
              <Campo label="Domicilio"><input value={f.empresaDomicilio} onChange={set('empresaDomicilio')} maxLength={160} /></Campo>
              <CampoCelular label="Teléfono" etiqueta="El teléfono de la empresa" valor={f.empresaTelefono || ''} onCambio={(x) => setF({ ...f, empresaTelefono: x })} />
            </div>
          </>
        )}
        {!persona && (
          <>
            <h4 className="sub-tit">Representante o apoderado (quien firma)</h4>
            <div className="grid g4">
              <Campo label="Apellido y nombre"><input value={f.representante.nombre} onChange={setR('nombre')} required maxLength={120} /></Campo>
              <Campo label="DNI"><input value={f.representante.dni} onChange={setR('dni')} inputMode="numeric" required /></Campo>
              <Campo label="CUIT/CUIL"><input value={f.representante.cuit} onChange={setR('cuit')} inputMode="numeric" /></Campo>
              <Campo label="Cargo"><input value={f.representante.cargo} onChange={setR('cargo')} required maxLength={60} placeholder="Presidente, socio gerente, apoderado…" /></Campo>
            </div>
          </>
        )}
        {persona && f.estadoCivil === 'Casado/a' && (
          <>
            <h4 className="sub-tit">Cónyuge</h4>
            <div className="grid g3">
              <Campo label="Apellido y nombre"><input value={f.conyuge.nombre} onChange={setC('nombre')} required maxLength={120} /></Campo>
              <Campo label="DNI"><input value={f.conyuge.dni} onChange={setC('dni')} inputMode="numeric" required /></Campo>
              <Campo label="CUIT/CUIL"><input value={f.conyuge.cuit} onChange={setC('cuit')} inputMode="numeric" /></Campo>
              <Campo label="Fecha de nacimiento"><input type="date" value={f.conyuge.fechaNacimiento} onChange={setC('fechaNacimiento')} /></Campo>
              <Campo label="IVA"><select value={f.conyuge.condicionIva} onChange={setC('condicionIva')}><option value="">Elegí</option>{IVA.map((x) => <option key={x}>{x}</option>)}</select></Campo>
              <Campo label="Profesión"><input value={f.conyuge.profesion} onChange={setC('profesion')} maxLength={80} /></Campo>
              <Campo label="Empresa donde trabaja"><input value={f.conyuge.empresaNombre} onChange={setC('empresaNombre')} maxLength={120} /></Campo>
              <Campo label="CUIT de la empresa"><input value={f.conyuge.empresaCuit} onChange={setC('empresaCuit')} inputMode="numeric" /></Campo>
              <CampoCelular label="Teléfono de la empresa" etiqueta="El teléfono de la empresa del cónyuge" valor={f.conyuge.empresaTelefono || ''} onCambio={(x) => setF({ ...f, conyuge: { ...f.conyuge, empresaTelefono: x } })} />
            </div>
          </>
        )}
        {existe && <div className="lock">{existe}</div>}
        <ErrorMsg error={guardar.error} />
        <div className="acciones"><button className="btn" disabled={guardar.enviando}>{titular ? 'Guardar cambios' : 'Crear titular'}</button></div>
      </form>
    </Modal>,
    document.body,
  );
}

/** Buscar por DNI, CUIT/CUIL, celular o nombre y apellido (en cualquier orden, sin importar acentos). Si no existe, se crea. Nunca se duplica. */
export function BuscarTitular({ onElegir, onNuevo, excluir = [] }) {
  const [q, setQ] = useState('');
  const [r, setR] = useState(null);
  const buscar = useAccion(async () => setR(await api(`/api/titulares/buscar?q=${encodeURIComponent(q.trim())}`)));
  return (
    <div className="buscar-titular">
      <Campo label="Buscar titular">
        <div className="lupa">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="DNI, CUIT/CUIL, celular o nombre y apellido"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (q.trim()) buscar.ejecutar(); } }} />
          <button type="button" title="Buscar si ya existe" aria-label="Buscar" disabled={!q.trim() || buscar.enviando} onClick={() => buscar.ejecutar()}>🔍</button>
          <button type="button" className="lupa-mas" title="Cargar un cliente nuevo (queda en la Base de clientes)" aria-label="Cargar titular nuevo" onClick={onNuevo}>+</button>
        </div>
      </Campo>
      <ErrorMsg error={buscar.error} />
      {r && (
        <div className="resultados">
          {r.titulares.filter((t) => !excluir.includes(t.id)).map((t) => (
            <div key={t.id} className="resultado">
              <span><b>{t.nombre}</b> <span className="muted">· {documento(t)}{t.localidad ? ` · ${t.localidad}` : ''}</span></span>
              <button type="button" className="btn sm" onClick={() => onElegir(t)}>Usar estos datos</button>
            </div>
          ))}
          {!r.titulares.length && <p className="muted">No está cargado en la base: cargalo nuevo.</p>}
          {r.titulares.length > 0 && <p className="muted">Ya está en la base: tocá "Usar estos datos" y no hace falta cargarlo de nuevo.</p>}
          {r.hayMas && <p className="muted">Hay más resultados: buscá por DNI o CUIT para encontrarlo exacto.</p>}
          {!r.titulares.length && <button type="button" className="btn sm ghost" onClick={onNuevo}>+ Cargar titular nuevo</button>}
        </div>
      )}
    </div>
  );
}

/**
 * Titulares de la venta: un comprador y, si hay, condóminos con su porcentaje (100 %, 50/50, 70/30…).
 * valor: [{ titular, acceso, rol, porcentaje }]
 */
export function EditorTitulares({ valor, onCambio }) {
  const [form, setForm] = useState(null); // { titular, acceso } o { nuevo: true, rol }
  const [agregando, setAgregando] = useState(valor.length === 0);
  const total = Math.round(valor.reduce((a, x) => a + (Number(x.porcentaje) || 0), 0) * 100) / 100;
  const cambiar = (i, k, v) => onCambio(valor.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const agregar = (titular, acceso) => {
    const primero = valor.length === 0;
    onCambio([...valor, { titular, acceso, rol: primero ? 'Comprador' : 'Condómino', porcentaje: primero ? 100 : Math.max(0, 100 - total) }]);
    setAgregando(false);
  };
  const revisar = async (x) => {
    const r = await api(conAcceso(`/api/titulares/${x.titular.id}`, x.acceso));
    setForm({ titular: r.titular, acceso: x.acceso });
  };
  return (
    <div className="titulares-venta">
      {valor.map((x, i) => (
        <div key={x.titular.id} className="titular-fila">
          <div className="tf-nom"><b>{x.titular.nombre}</b><div className="muted">{documento(x.titular)}</div>
            <div className="muted tf-resumen">{[x.titular.estadoCivil, domicilio(x.titular), x.titular.celular || x.titular.email].filter(Boolean).join(' · ')}</div></div>
          <select value={x.rol} onChange={(e) => cambiar(i, 'rol', e.target.value)} aria-label={`Rol de ${x.titular.nombre}`}>
            <option>Comprador</option><option>Condómino</option>
          </select>
          <label className="pct"><input type="number" min="1" max="100" step="0.01" value={x.porcentaje} onChange={(e) => cambiar(i, 'porcentaje', e.target.value)} aria-label={`Porcentaje de ${x.titular.nombre}`} /> %</label>
          <button type="button" className="btn sm ghost" onClick={() => revisar(x)}>Revisar / actualizar datos</button>
          <button type="button" className="btn sm ghost" onClick={() => onCambio(valor.filter((_, j) => j !== i))} aria-label={`Quitar a ${x.titular.nombre}`}>✕</button>
        </div>
      ))}
      {valor.length > 0 && <p className={total === 100 ? 'muted' : 'presu-falta'}>Total: {total} % {total === 100 ? '✓' : '(tiene que sumar 100 %)'}</p>}
      {agregando ? (
        <BuscarTitular excluir={valor.map((x) => x.titular.id)} onElegir={async (t) => { const r = await api(conAcceso(`/api/titulares/${t.id}`, t.acceso)); agregar(r.titular, t.acceso); }}
          onNuevo={() => setForm({ nuevo: true })} />
      ) : <button type="button" className="btn sm ghost" onClick={() => setAgregando(true)}>{valor.length ? '+ Agregar condómino' : '+ Agregar titular'}</button>}
      {form && (
        <FormTitular titular={form.nuevo ? null : form.titular} acceso={form.acceso} onCerrar={() => setForm(null)}
          onGuardado={(t, acceso) => {
            if (form.nuevo || form.agregar) agregar(t, acceso);
            else onCambio(valor.map((x) => (x.titular.id === t.id ? { ...x, titular: t } : x)));
            setForm(null);
          }} />
      )}
    </div>
  );
}

const domicilio = (t) => [t.calle && `${t.calle} ${t.numero || ''}${t.piso ? `, ${t.piso}` : ''}`, t.codigoPostal && `CP ${t.codigoPostal}`, t.localidad, t.provincia].filter(Boolean).join(' · ');

/** Todos los datos de un titular (se usa en la ficha del cliente y en la base de clientes). */
export function DatosTitular({ t }) {
  return (
    <dl className="dl">
      <dt>Documento</dt><dd>{documento(t) || '—'}</dd>
      {t.fechaNacimiento && <><dt>Nacimiento</dt><dd>{fecha(`${t.fechaNacimiento}T12:00:00`)}</dd></>}
      <dt>IVA</dt><dd>{t.condicionIva || '—'}</dd>
      {t.tipo === 'Empresa' && <><dt>Representante</dt><dd>{t.representante?.nombre ? `${t.representante.nombre} · DNI ${t.representante.dni || '—'}${t.representante.cuit ? ` · CUIT/CUIL ${t.representante.cuit}` : ''} · ${t.representante.cargo || '—'}` : '—'}</dd></>}
      {t.tipo !== 'Empresa' && <><dt>Estado civil</dt><dd>{t.estadoCivil || '—'}{t.conyuge?.nombre ? ` · cónyuge: ${t.conyuge.nombre} (DNI ${t.conyuge.dni || '—'})` : ''}</dd></>}
      {t.profesion && <><dt>Profesión</dt><dd>{t.profesion}</dd></>}
      <dt>Domicilio</dt><dd>{domicilio(t) || '—'}</dd>
      <dt>Contacto</dt><dd>{[t.celular, t.telefonoFijo, t.email].filter(Boolean).join(' · ') || '—'}</dd>
      <dt>Acepta contacto</dt><dd>{[t.consentimientoEmail && 'por mail', t.consentimientoTelefono && 'por teléfono'].filter(Boolean).join(' y ') || 'No dio consentimiento'}</dd>
      {t.empresaNombre && <><dt>Trabaja en</dt><dd>{[t.empresaNombre, t.empresaCuit && `CUIT ${t.empresaCuit}`, t.empresaDomicilio, t.empresaTelefono].filter(Boolean).join(' · ')}</dd></>}
    </dl>
  );
}

export function TablaCambios({ cambios }) {
  return (
    <table className="tabla-cambios">
      <thead><tr><th>Fecha</th><th>Quién</th><th>Dato</th><th>Antes</th><th>Ahora</th></tr></thead>
      <tbody>
        {cambios.map((c) => (
          <tr key={c.id}><td>{fechaHora(c.createdAt)}</td><td>{c.autor}</td><td>{c.campo === 'alta' ? 'Alta' : c.etiqueta}</td><td className="muted">{c.antes ?? '—'}</td><td>{c.despues ?? '—'}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

/** Los datos para patentar o transferir, en la ficha del cliente (los usa Administración). */
export function SeccionTitulares({ clienteId, puedeEditar, version }) {
  const { datos, recargar } = useDatos(`/api/clientes/${clienteId}/titulares`, { v: version });
  const [form, setForm] = useState(null);
  const [cambios, setCambios] = useState(null);
  useEffect(() => { setCambios(null); }, [clienteId]);
  const lista = datos?.titulares || [];
  if (!lista.length) return null;
  const verCambios = async (t) => setCambios({ titular: t, ...(await api(`/api/titulares/${t.id}`)) });
  return (
    <div className="card">
      <h3>Titulares (para patentar o transferir)</h3>
      {lista.map(({ titular: t, rol, porcentaje }) => (
        <div key={t.id} className="titular-ficha">
          <div className="tf-cab"><b>{t.nombre}</b> <Pill clase="p-info">{rol} · {porcentaje} %</Pill></div>
          <DatosTitular t={t} />
          <div className="acciones-chicas">
            {puedeEditar && <button type="button" className="btn sm ghost" onClick={() => setForm(t)}>Actualizar datos</button>}
            <button type="button" className="btn sm ghost" onClick={() => verCambios(t)}>Ver cambios</button>
          </div>
        </div>
      ))}
      {form && <FormTitular titular={form} onCerrar={() => setForm(null)} onGuardado={() => { setForm(null); recargar(); }} />}
      {cambios && (
        <Modal titulo={`Cambios de ${cambios.titular.nombre}`} onCerrar={() => setCambios(null)} ancho={760}>
          <TablaCambios cambios={cambios.cambios} />
        </Modal>
      )}
    </div>
  );
}
