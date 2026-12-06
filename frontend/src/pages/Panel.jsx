import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { fechaHora, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Kpi, Modal, Pill, Tabla, useAviso } from '../components/ui';
import Reportes from '../components/Reportes';
import { PatronesVendedores, Preguntar, ResumenDiario } from '../components/PanelIA';

/** Panel del Dueño y Gerencia: alertas abiertas e indicadores por vendedor. */
export default function Panel() {
  const avisar = useAviso();
  const { datos, error, cargando, recargar } = useDatos('/api/panel');
  const ia = useDatos('/api/ia/estado');
  const [tipo, setTipo] = useState('');
  const [resolver, setResolver] = useState(null);
  const [resolucion, setResolucion] = useState('');
  const cerrar = useAccion(async () => {
    await api(`/api/alertas/${resolver.id}/resolver`, { method: 'POST', body: { resolucion } });
    setResolver(null); setResolucion(''); avisar('Alerta cerrada. Queda en el historial.'); recargar();
  });

  if (cargando && !datos) return <Cargando />;
  if (error) return <ErrorMsg error={error} />;
  const alertas = datos.alertas.filter((a) => !tipo || a.tipo === tipo);
  const revisar = datos.indicadores.filter((i) => i.revisar).length;

  return (
    <>
      <h2>Panel</h2>
      <p className="lead">Lo que hay que mirar hoy: alertas cruzadas y señales por vendedor.</p>
      <div className="grid g4">
        <Kpi valor={datos.alertas.length} label="Alertas abiertas" clase={datos.alertas.length ? 'bad' : ''} />
        <Kpi valor={datos.alertasPorTipo['Usado declarado que no entró'] || 0} label="Usados declarados que no entraron" clase={datos.alertasPorTipo['Usado declarado que no entró'] ? 'bad' : ''} />
        <Kpi valor={datos.alertasPorTipo['Pago de un tercero'] || 0} label="Pagos de terceros" />
        <Kpi valor={revisar} label="Vendedores para revisar" clase={revisar ? 'bad' : ''} />
      </div>

      <ResumenDiario />
      {ia.datos?.disponible && <Preguntar />}

      <div className="card">
        <h3>Por vendedor</h3>
        <p className="sub">Se marca "revisar" con 3 o más señales: usados declarados que no entraron, pagos de terceros y "no compró" con usado.</p>
        <Tabla filas={datos.indicadores} claveFila={(i) => i.vendedorId} claseFila={(i) => (i.revisar ? 'flag' : undefined)}
          columnas={[
            { titulo: 'Vendedor', render: (i) => <>{i.nombre}{!i.activo && <span className="muted"> (inactivo)</span>} {i.revisar && <Pill clase="p-bad">Revisar</Pill>}</> },
            { titulo: 'Clientes', num: true, campo: 'clientes' },
            { titulo: 'Ventas', num: true, campo: 'ventas' },
            { titulo: 'Conversión', num: true, render: (i) => `${i.conversion}%` },
            { titulo: 'Usado declarado que no entró', num: true, render: (i) => `${i.usadoDeclaradoQueNoEntro} / ${i.ventasConUsadoDeclarado}` },
            { titulo: 'No compró con usado', num: true, campo: 'noComproConUsado' },
            { titulo: 'Pagos de terceros', num: true, campo: 'pagosDeTerceros' },
            { titulo: 'Descuentos', num: true, render: (i) => pesos(i.descuentosAprobados) },
          ]} />
      </div>

      {ia.datos?.disponible && <PatronesVendedores />}
      <Reportes />

      <div className="card">
        <div className="barra" style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>Alertas abiertas</h3>
          <div className="der">
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Filtrar por tipo">
              <option value="">Todas ({datos.alertas.length})</option>
              {Object.entries(datos.alertasPorTipo).map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
            </select>
          </div>
        </div>
        {!alertas.length ? <p className="muted">Sin alertas abiertas.</p> : alertas.map((a) => (
          <div className="alerta" key={a.id}>
            <b>{a.tipo}</b>
            {a.detalle}
            <div className="barra" style={{ margin: '8px 0 0' }}>
              <small className="muted">{fechaHora(a.fecha)}</small>
              <div className="der"><button type="button" className="btn sm ghost" onClick={() => setResolver(a)}>Resolver</button></div>
            </div>
          </div>
        ))}
      </div>

      {resolver && (
        <Modal titulo="Resolver alerta" onCerrar={() => setResolver(null)}>
          <form onSubmit={(e) => { e.preventDefault(); cerrar.ejecutar(); }}>
            <p><b>{resolver.tipo}</b><br />{resolver.detalle}</p>
            <Campo label="Qué se verificó o qué se hizo"><textarea value={resolucion} onChange={(e) => setResolucion(e.target.value)} minLength={10} required /></Campo>
            <ErrorMsg error={cerrar.error} />
            <div className="acciones"><button className="btn" disabled={cerrar.enviando}>Cerrar alerta</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}
