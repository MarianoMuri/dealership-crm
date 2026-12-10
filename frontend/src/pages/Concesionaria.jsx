import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { Campo, Cargando, ErrorMsg, useAviso } from '../components/ui';

const CAMPOS = ['nombre', 'direccion', 'telefono', 'whatsapp', 'email', 'web', 'logo', 'condicionesGenerales'];

/** Datos de la concesionaria que salen en el presupuesto que recibe el cliente. Los cargan el Dueño o Gerencia. */
export default function Concesionaria() {
  const avisar = useAviso();
  const { datos, error, cargando } = useDatos('/api/concesionaria');
  const [f, setF] = useState(null);
  useEffect(() => { if (datos) setF({ ...Object.fromEntries(CAMPOS.map((k) => [k, datos.concesionaria[k] || ''])), sucursales: (datos.concesionaria.sucursales || []).join('\n') }); }, [datos]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const guardar = useAccion(async () => {
    await api('/api/concesionaria', { method: 'PUT', body: f });
    avisar('Datos de la concesionaria guardados. Ya salen en los presupuestos.');
  });
  const elegirLogo = (e) => {
    const a = e.target.files?.[0];
    if (!a) return;
    if (a.size > 400 * 1024) { avisar('El logo es muy pesado: usá una imagen de menos de 400 KB.'); return; }
    const r = new FileReader();
    r.onload = () => setF((x) => ({ ...x, logo: r.result }));
    r.readAsDataURL(a);
  };
  if (cargando || !f) return <><ErrorMsg error={error} /><Cargando /></>;
  return (
    <>
      <h2>Datos de la concesionaria</h2>
      <p className="lead">Salen en el presupuesto y la encuesta de venta que recibe el cliente. El nombre y el logo se cambian solo acá.</p>
      <form className="card" onSubmit={(e) => { e.preventDefault(); guardar.ejecutar(); }}>
        <div className="grid g2">
          <Campo label="Nombre" ayuda="También firma todos los WhatsApp y mails automáticos."><input value={f.nombre} onChange={set('nombre')} required maxLength={200} /></Campo>
          <Campo label="Dirección"><input value={f.direccion} onChange={set('direccion')} maxLength={200} placeholder="Calle 123, Ciudad" /></Campo>
          <Campo label="Teléfono"><input value={f.telefono} onChange={set('telefono')} maxLength={40} /></Campo>
          <Campo label="WhatsApp de la concesionaria" ayuda="Se usa si el vendedor no tiene celular cargado."><input value={f.whatsapp} onChange={set('whatsapp')} maxLength={40} placeholder="291 412 3456" /></Campo>
          <Campo label="Mail"><input type="email" value={f.email} onChange={set('email')} maxLength={200} /></Campo>
          <Campo label="Web"><input value={f.web} onChange={set('web')} maxLength={200} placeholder="www.…" /></Campo>
        </div>
        <Campo label="Logo" ayuda="PNG o JPG, menos de 400 KB.">
          {f.logo && <img className="logo-preview" src={f.logo} alt="Logo" />}
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={elegirLogo} />
          {f.logo && <button type="button" className="btn sm ghost" onClick={() => setF({ ...f, logo: '' })}>Quitar logo</button>}
        </Campo>
        <Campo label="Sucursales" ayuda="Una por renglón. En la preventa se elige de qué sucursal se vendió.">
          <textarea rows={3} value={f.sucursales} onChange={set('sucursales')} placeholder={'Casa central\nSucursal Ruta 3'} />
        </Campo>
        <Campo label="Condiciones generales" ayuda="Van al pie de cada presupuesto.">
          <textarea rows={8} value={f.condicionesGenerales} onChange={set('condicionesGenerales')} maxLength={6000} />
        </Campo>
        <ErrorMsg error={guardar.error} />
        <div className="acciones"><button className="btn" disabled={guardar.enviando}>Guardar</button></div>
      </form>
    </>
  );
}
