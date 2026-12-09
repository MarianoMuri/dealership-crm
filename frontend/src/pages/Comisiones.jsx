import { useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { useSesion } from '../lib/sesion';
import { fecha, mesActual, pesos } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Kpi, Tabla, useAviso } from '../components/ui';

/** Comisión sobre el neto sin IVA. El vendedor ve su total; Gerencia y el Dueño, el detalle. */
export default function Comisiones() {
  const { usuario } = useSesion();
  const avisar = useAviso();
  const [mes, setMes] = useState(mesActual());
  const { datos, error, cargando, recargar } = useDatos('/api/comisiones', { mes });
  const [pct, setPct] = useState('');
  const cambiar = useAccion(async () => {
    await api('/api/comisiones/porcentaje', { method: 'PUT', body: { porcentaje: Number(pct) } });
    setPct(''); avisar('Porcentaje actualizado. Rige para las facturas nuevas.'); recargar();
  });
  const vendedor = usuario.rol === 'vendedor';

  return (
    <>
      <h2>Comisiones</h2>
      <p className="lead">Se calculan sobre el precio neto, sin IVA (autos 21 %, utilitarios 10,5 %), al momento de facturar.</p>
      <div className="barra">
        <Campo label="Mes"><input type="month" value={mes} onChange={(e) => setMes(e.target.value)} /></Campo>
      </div>
      <ErrorMsg error={error} />
      {cargando && !datos ? <Cargando /> : datos && (
        <>
          <div className="grid g3">
            <Kpi valor={pesos(datos.total)} label={vendedor ? 'Tu comisión del mes' : 'Total de comisiones del mes'} />
            <Kpi valor={(vendedor ? datos.ventas : datos.detalle).length} label="Unidades facturadas" />
            {!vendedor && <Kpi valor={`${datos.porcentajeActual}%`} label="Porcentaje vigente" />}
          </div>
          {vendedor ? (
            <div className="card">
              <Tabla filas={datos.ventas} claveFila={(v) => v.factura} vacio="Sin ventas facturadas este mes."
                columnas={[
                  { titulo: 'Fecha', render: (v) => fecha(v.fecha) },
                  { titulo: 'Cliente', campo: 'cliente' },
                  { titulo: 'Unidad', campo: 'unidad' },
                  { titulo: 'Comisión', num: true, render: (v) => pesos(v.comision) },
                ]} />
            </div>
          ) : (
            <>
              <div className="card">
                <h3>Por vendedor</h3>
                <Tabla filas={datos.porVendedor} claveFila={(v) => v.vendedor} vacio="Sin ventas facturadas este mes."
                  columnas={[
                    { titulo: 'Vendedor', campo: 'vendedor' },
                    { titulo: 'Unidades', num: true, campo: 'ventas' },
                    { titulo: 'Neto sin IVA', num: true, render: (v) => pesos(v.neto) },
                    { titulo: 'Comisión', num: true, render: (v) => <b>{pesos(v.comision)}</b> },
                  ]} />
              </div>
              <div className="card">
                <h3>Detalle por factura</h3>
                <Tabla filas={datos.detalle} claveFila={(v) => v.factura} vacio="Sin facturas."
                  columnas={[
                    { titulo: 'Factura', campo: 'factura' },
                    { titulo: 'Fecha', render: (v) => fecha(v.fecha) },
                    { titulo: 'Vendedor', campo: 'vendedor' },
                    { titulo: 'Cliente', campo: 'cliente' },
                    { titulo: 'Total', num: true, render: (v) => pesos(v.total) },
                    { titulo: 'IVA', num: true, render: (v) => `${v.alicuota}%` },
                    { titulo: 'Neto', num: true, render: (v) => pesos(v.neto) },
                    { titulo: '%', num: true, render: (v) => `${v.porcentaje}%` },
                    { titulo: 'Comisión', num: true, render: (v) => pesos(v.comision) },
                  ]} />
              </div>
              {['duenio', 'gerente'].includes(usuario.rol) && (
                <form className="card" onSubmit={(e) => { e.preventDefault(); cambiar.ejecutar(); }}>
                  <h3>Cambiar el porcentaje</h3>
                  <p className="sub">Solo el Dueño. Las facturas ya emitidas conservan el porcentaje con el que se hicieron.</p>
                  <div className="barra">
                    <Campo label="Nuevo %"><input type="number" step="0.1" min="0" max="10" value={pct} onChange={(e) => setPct(e.target.value)} required /></Campo>
                    <button className="btn" disabled={cambiar.enviando}>Guardar</button>
                  </div>
                  <ErrorMsg error={cambiar.error} />
                </form>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
