import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { ATIENDE, clasePuntaje, fechaHora } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Kpi, Pill, Tabla, useAviso } from '../components/ui';

/** Asistente de ventas por WhatsApp: ajustes y todas las conversaciones. */
export default function Asistente() {
  const navegar = useNavigate();
  const avisar = useAviso();
  const [atiende, setAtiende] = useState('');
  const ajustes = useDatos('/api/asistente/ajustes');
  const { datos, error, cargando } = useDatos('/api/asistente/conversaciones', { atiende });
  const guardar = useAccion(async (cambios) => {
    await api('/api/asistente/ajustes', { method: 'PUT', body: cambios });
    avisar('Ajustes guardados.'); ajustes.recargar();
  });
  const a = ajustes.datos;
  const ia = useDatos('/api/ia/estado');
  const funciones = useAccion(async (on) => { await api('/api/ia/estado', { method: 'PUT', body: { funciones: on } }); avisar(on ? 'Funciones de IA prendidas.' : 'Funciones de IA apagadas.'); ia.recargar(); });

  return (
    <>
      <h2>Asistente IA</h2>
      <p className="lead">Atiende el WhatsApp las 24 horas, califica a cada interesado y le pasa al vendedor los que están listos para comprar.</p>
      <div className="card">
        <h3>Ajustes</h3>
        <ErrorMsg error={ajustes.error || guardar.error} />
        {a && !a.configurada && <div className="lock">Falta cargar la clave de la IA (ANTHROPIC_API_KEY) en el servidor. Mientras tanto, el asistente no atiende.</div>}
        {a && (
          <div className="barra">
            <label className="interruptor">
              <input type="checkbox" checked={a.activa} disabled={!a.configurada || guardar.enviando} onChange={(e) => guardar.ejecutar({ activa: e.target.checked })} />
              {a.activa ? 'Prendido' : 'Apagado'}
            </label>
            <Campo label="Modelo">
              <select value={a.modelo} onChange={(e) => guardar.ejecutar({ modelo: e.target.value })} disabled={guardar.enviando}>
                {Object.entries(a.modelos).map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
              </select>
            </Campo>
            {ia.datos && (
              <label className="interruptor" title="Resumen con IA, ayuda al vendedor, lectura de documentos, toma sugerida y preguntas">
                <input type="checkbox" checked={ia.datos.funciones} disabled={!a.configurada || funciones.enviando} onChange={(e) => funciones.ejecutar(e.target.checked)} />
                IA para el equipo
              </label>
            )}
            <p className="muted" style={{ margin: 0 }}>
              Seguimientos a los {a.seguimientos.join(', ')} días sin respuesta; a los {a.dormidoDias} pasa a "Dormido". Las tasas se cargan en <Link to="/financiacion">Financiación</Link>.
            </p>
          </div>
        )}
      </div>
      {datos && (
        <div className="grid g4">
          <Kpi valor={datos.resumen.conversando} label="Conversando ahora" />
          <Kpi valor={datos.resumen.nuevos24h} label="Nuevos en 24 h" />
          <Kpi valor={datos.resumen.derivados24h} label="Derivados a vendedores en 24 h" />
          <Kpi valor={datos.resumen.dormidos} label="Dormidos" />
        </div>
      )}
      <div className="card">
        <div className="barra" style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>Conversaciones</h3>
          <div className="der">
            <select value={atiende} onChange={(e) => setAtiende(e.target.value)} aria-label="Quién atiende">
              <option value="">Todas</option>
              <option value="ia">Las atiende el asistente</option>
              <option value="vendedor">Derivadas a vendedores</option>
              <option value="apagado">Asistente apagado</option>
            </select>
          </div>
        </div>
        <ErrorMsg error={error} />
        {cargando && !datos ? <Cargando /> : (
          <Tabla filas={datos?.conversaciones} vacio="Todavía no hay conversaciones." onFila={(c) => navegar(`/clientes/${c.id}`)}
            columnas={[
              { titulo: 'Cliente', render: (c) => <><b>{c.nombre}</b><div className="muted">{c.busca || '—'}</div></> },
              { titulo: 'Puntaje', render: (c) => <span className={`puntaje ${clasePuntaje(c.puntaje)}`} title={c.puntajeMotivo || ''}>{c.puntaje ?? '—'}</span> },
              { titulo: 'Estado', render: (c) => <Pill>{c.estado}</Pill> },
              { titulo: 'Atiende', render: (c) => <>{ATIENDE[c.asistente]}{c.vendedor && <div className="muted">{c.vendedor}</div>}</> },
              { titulo: 'Último mensaje', render: (c) => (c.ultimo ? <><span className="muted">{c.ultimo.direccion === 'entrante' ? 'Cliente' : c.ultimo.autor || 'Automático'}:</span> {String(c.ultimo.texto).slice(0, 80)}<div className="muted">{fechaHora(c.ultimo.fecha)}</div></> : '—') },
            ]} />
        )}
      </div>
    </>
  );
}
