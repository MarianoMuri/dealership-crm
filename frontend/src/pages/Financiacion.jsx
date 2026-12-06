import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { fechaHora, pesos } from '../lib/formato';
import { Campo, ErrorMsg, Modal, Pill, Tabla, useAviso } from '../components/ui';

const VACIA = { nombre: '', tipo: 'Crédito prendario', entidad: '', tna: '', cuotasMax: '24', porcentajeMax: '70', aplicaA: 'ambos', notas: '', activa: true };

/** Líneas de financiación: Gerencia las actualiza cuando cambian las tasas. El asistente simula con estas. */
export default function Financiacion() {
  const avisar = useAviso();
  const { datos, error, recargar } = useDatos('/api/asistente/financiacion');
  const [editar, setEditar] = useState(null);
  const [sim, setSim] = useState({ precio: '', anticipo: '', cuotas: '24', tipoUnidad: '0km' });
  const [resultado, setResultado] = useState(null);
  const guardar = useAccion(async () => {
    const body = { ...editar, tna: Number(editar.tna), cuotasMax: Number(editar.cuotasMax), porcentajeMax: Number(editar.porcentajeMax) };
    if (editar.id) await api(`/api/asistente/financiacion/${editar.id}`, { method: 'PUT', body });
    else await api('/api/asistente/financiacion', { method: 'POST', body });
    setEditar(null); avisar('Línea guardada. El asistente ya usa las tasas nuevas.'); recargar();
  });
  const activar = useAccion(async (l) => { await api(`/api/asistente/financiacion/${l.id}`, { method: 'PUT', body: { activa: !l.activa } }); recargar(); });
  const simular = useAccion(async () => setResultado(await api('/api/asistente/financiacion/simular', { method: 'POST', body: { ...sim, precio: Number(sim.precio), anticipo: Number(sim.anticipo || 0), cuotas: Number(sim.cuotas) } })));
  const set = (k) => (e) => setEditar({ ...editar, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  return (
    <>
      <h2>Financiación</h2>
      <p className="lead">Las tasas cambian seguido: actualizalas acá. El asistente simula cuotas con las líneas activas, siempre como valor orientativo y sujeto a aprobación.</p>
      <ErrorMsg error={error || activar.error} />
      <div className="card">
        <div className="barra" style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>Líneas</h3>
          <div className="der"><button type="button" className="btn" onClick={() => setEditar(VACIA)}>+ Nueva línea</button></div>
        </div>
        <Tabla filas={datos?.lineas} vacio="No hay líneas cargadas: el asistente dice que la financiación la consulta un asesor." claseFila={(l) => (l.activa ? undefined : 'flag')}
          columnas={[
            { titulo: 'Línea', render: (l) => <><b>{l.nombre}</b><div className="muted">{l.tipo} · {l.entidad}</div></> },
            { titulo: 'TNA', num: true, render: (l) => `${l.tna}%` },
            { titulo: 'Hasta', num: true, render: (l) => `${l.cuotasMax} cuotas` },
            { titulo: 'Financia', num: true, render: (l) => `${l.porcentajeMax}%` },
            { titulo: 'Para', render: (l) => ({ ambos: '0km y usados', '0km': '0km', usado: 'Usados' }[l.aplicaA]) },
            { titulo: 'Actualizada', render: (l) => <>{fechaHora(l.updatedAt)}<div className="muted">{l.actualizadaPor}</div></> },
            { titulo: '', render: (l) => <div className="opciones"><Pill clase={l.activa ? 'p-ok' : 'p-mute'}>{l.activa ? 'Activa' : 'Inactiva'}</Pill><button type="button" className="btn sm ghost" onClick={() => setEditar({ ...l })}>Editar</button><button type="button" className="btn sm ghost" onClick={() => activar.ejecutar(l)}>{l.activa ? 'Desactivar' : 'Activar'}</button></div> },
          ]} />
      </div>
      <form className="card" onSubmit={(e) => { e.preventDefault(); simular.ejecutar(); }}>
        <h3>Simulador</h3>
        <div className="barra">
          <Campo label="Precio"><input type="number" min="1" value={sim.precio} onChange={(e) => setSim({ ...sim, precio: e.target.value })} required /></Campo>
          <Campo label="Anticipo (efectivo + usado)"><input type="number" min="0" value={sim.anticipo} onChange={(e) => setSim({ ...sim, anticipo: e.target.value })} /></Campo>
          <Campo label="Cuotas"><input type="number" min="1" max="120" value={sim.cuotas} onChange={(e) => setSim({ ...sim, cuotas: e.target.value })} /></Campo>
          <Campo label="Unidad"><select value={sim.tipoUnidad} onChange={(e) => setSim({ ...sim, tipoUnidad: e.target.value })}><option value="0km">0km</option><option value="usado">Usado</option></select></Campo>
          <button className="btn ghost">Simular</button>
        </div>
        <ErrorMsg error={simular.error} />
        {resultado && (
          <>
            <Tabla filas={resultado.opciones} claveFila={(o) => o.linea} vacio={resultado.aviso}
              columnas={[
                { titulo: 'Línea', render: (o) => <><b>{o.linea}</b><div className="muted">{o.entidad} · TNA {o.tna}%</div></> },
                { titulo: 'Financia', num: true, render: (o) => pesos(o.montoFinanciado) },
                { titulo: 'Anticipo mínimo', num: true, render: (o) => pesos(o.anticipoMinimo) },
                { titulo: 'Cuota', num: true, render: (o) => <b>{o.cuotas} × {pesos(o.cuota)}</b> },
              ]} />
            <p className="muted">{resultado.aviso}</p>
          </>
        )}
      </form>
      {editar && (
        <Modal titulo={editar.id ? 'Editar línea' : 'Nueva línea'} onCerrar={() => setEditar(null)}>
          <form onSubmit={(e) => { e.preventDefault(); guardar.ejecutar(); }}>
            <Campo label="Nombre"><input value={editar.nombre} onChange={set('nombre')} placeholder="Prendario Banco X 24 meses" required /></Campo>
            <div className="grid g2">
              <Campo label="Tipo"><select value={editar.tipo} onChange={set('tipo')}>{(datos?.tipos || []).map((t) => <option key={t}>{t}</option>)}</select></Campo>
              <Campo label="Entidad"><input value={editar.entidad} onChange={set('entidad')} required /></Campo>
              <Campo label="TNA (%)"><input type="number" step="0.01" min="0" value={editar.tna} onChange={set('tna')} required /></Campo>
              <Campo label="Cuotas máximas"><input type="number" min="1" max="120" value={editar.cuotasMax} onChange={set('cuotasMax')} required /></Campo>
              <Campo label="Financia hasta (% del valor)"><input type="number" min="1" max="100" value={editar.porcentajeMax} onChange={set('porcentajeMax')} required /></Campo>
              <Campo label="Para"><select value={editar.aplicaA} onChange={set('aplicaA')}><option value="ambos">0km y usados</option><option value="0km">Solo 0km</option><option value="usado">Solo usados</option></select></Campo>
            </div>
            <Campo label="Notas (las puede mencionar el asistente)"><input value={editar.notas || ''} onChange={set('notas')} placeholder="Requiere recibo de sueldo" /></Campo>
            <ErrorMsg error={guardar.error} />
            <div className="acciones"><button className="btn" disabled={guardar.enviando}>Guardar</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}
