import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { ROLES, fechaHora } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Modal, Pill, Tabla, useAviso } from '../components/ui';

/** Alta de usuarios con invitación por mail. El Dueño asigna cualquier rol; el Gerente, todos menos Dueño y Gerente. */
export default function Usuarios() {
  const { usuario } = useSesion();
  const avisar = useAviso();
  const { datos, error, cargando, recargar } = useDatos('/api/usuarios');
  const [nuevo, setNuevo] = useState(false);
  const [f, setF] = useState({ nombre: '', email: '', rol: '' });
  const [link, setLink] = useState(null);
  const crear = useAccion(async () => {
    const r = await api('/api/usuarios', { method: 'POST', body: f });
    setNuevo(false); setF({ nombre: '', email: '', rol: '' }); setLink(r.linkInvitacion || null);
    avisar(r.mailEnviado === false ? `Usuario creado, pero el mail a ${r.usuario.email} no salió. Probá "Reenviar invitación".` : `Invitación enviada a ${r.usuario.email}.`); recargar();
  });
  const cambiar = useAccion(async (u, cambios, texto) => {
    const r = await api(`/api/usuarios/${u.id}`, { method: 'PATCH', body: cambios });
    avisar(r.paraReasignar ? `${texto} Sus ${r.paraReasignar} cliente(s) abiertos quedaron en Recepción para pasárselos a otro (Tablero → "Para reasignar").` : texto); recargar();
  });
  const reenviar = useAccion(async (u) => {
    const r = await api(`/api/usuarios/${u.id}/reenviar-invitacion`, { method: 'POST' });
    setLink(r.linkInvitacion || null); avisar(r.mailEnviado === false ? `El mail a ${u.email} no salió. Revisá la configuración de mail.` : `Link reenviado a ${u.email}.`);
  });

  if (cargando && !datos) return <Cargando />;
  if (error) return <ErrorMsg error={error} />;
  const asigna = datos.rolesQueAsigna;

  return (
    <>
      <h2>Usuarios</h2>
      <p className="lead">Cada persona entra con su mail y su contraseña. Al desactivar a alguien, se le cortan todas las sesiones en el momento.</p>
      <p className="muted">{datos.administrador ? 'Sos administrador del sistema: podés crear, cambiar y desactivar también a los usuarios Dueño.'
        : usuario.rol === 'recepcion' ? 'Podés crear y desactivar vendedores.'
          : 'Podés crear todos los roles menos Dueño. A los usuarios Dueño los maneja solo el administrador del sistema.'}</p>
      <div className="barra"><div className="der"><button type="button" className="btn" onClick={() => setNuevo(true)}>+ Nuevo usuario</button></div></div>
      {link && <div className="ok-box">Link de invitación (solo en desarrollo; en producción llega por mail): <a href={link}>{link}</a></div>}
      <ErrorMsg error={cambiar.error || reenviar.error} />
      <div className="card">
        <Tabla filas={datos.usuarios} claseFila={(u) => (u.activo ? undefined : 'flag')}
          columnas={[
            { titulo: 'Nombre', render: (u) => <><b>{u.nombre}</b>{u.id === usuario.id && <span className="muted"> (vos)</span>}<div className="muted">{u.email}</div></> },
            { titulo: 'Rol', render: (u) => (asigna.includes(u.rol) && u.id !== usuario.id ? (
              <select value={u.rol} onChange={(e) => cambiar.ejecutar(u, { rol: e.target.value }, `${u.nombre} ahora es ${ROLES[e.target.value]}.`)} aria-label={`Rol de ${u.nombre}`}>
                {asigna.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
              </select>
            ) : ROLES[u.rol]) },
            { titulo: 'Celular', render: (u) => (['vendedor', 'gerente', 'duenio'].includes(u.rol) && (asigna.includes(u.rol) || u.id === usuario.id) ? (
              <input defaultValue={u.telefono || ''} placeholder="2915145142" inputMode="numeric" title="10 números, sin 0, sin 15 y sin espacios ni guiones" aria-label={`Celular de ${u.nombre}`} style={{ maxWidth: 150 }}
                onBlur={(e) => { if (e.target.value.trim() !== (u.telefono || '')) cambiar.ejecutar(u, { telefono: e.target.value.trim() }, `Celular de ${u.nombre} guardado: sale en sus presupuestos.`); }} />
            ) : (u.telefono || <span className="muted">—</span>)) },
            { titulo: 'Estado', render: (u) => <Pill clase={u.activo ? 'p-ok' : 'p-bad'}>{u.activo ? 'Activo' : 'Inactivo'}</Pill> },
            { titulo: 'Último ingreso', render: (u) => (u.ultimoIngreso ? fechaHora(u.ultimoIngreso) : <span className="muted">Nunca</span>) },
            { titulo: '', render: (u) => (asigna.includes(u.rol) && u.id !== usuario.id ? (
              <div className="opciones">
                {u.activo
                  ? <button type="button" className="btn sm red" onClick={() => { if (window.confirm(`¿Desactivar a ${u.nombre}? Deja de poder entrar y sus clientes abiertos quedan en Recepción para reasignar.`)) cambiar.ejecutar(u, { activo: false }, `${u.nombre} desactivado.`); }}>Desactivar</button>
                  : <button type="button" className="btn sm ghost" onClick={() => cambiar.ejecutar(u, { activo: true }, `${u.nombre} reactivado.`)}>Reactivar</button>}
                {u.activo && !u.ultimoIngreso && <button type="button" className="btn sm ghost" onClick={() => reenviar.ejecutar(u)}>Reenviar invitación</button>}
              </div>
            ) : null) },
          ]} />
      </div>
      {nuevo && (
        <Modal titulo="Nuevo usuario" onCerrar={() => setNuevo(false)}>
          <form onSubmit={(e) => { e.preventDefault(); crear.ejecutar(); }}>
            <Campo label="Nombre y apellido"><input value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} required /></Campo>
            <Campo label="Mail"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Campo>
            <Campo label="Rol">
              <select value={f.rol} onChange={(e) => setF({ ...f, rol: e.target.value })} required>
                <option value="">Elegí el rol</option>
                {asigna.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
              </select>
            </Campo>
            <p className="muted">Le llega un mail con un link para elegir su contraseña (vence en 72 horas).</p>
            <ErrorMsg error={crear.error} />
            <div className="acciones"><button className="btn" disabled={crear.enviando}>Crear e invitar</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}
