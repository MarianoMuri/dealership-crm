import { useState } from 'react';
import { descargar } from '../lib/api';
import { useAccion } from '../lib/hooks';
import { mesActual } from '../lib/formato';
import { Campo, ErrorMsg } from './ui';

const REPORTES = [
  { tipo: 'ventas', titulo: 'Ventas y comisiones', conMes: true },
  { tipo: 'pagos', titulo: 'Pagos de Caja', conMes: true },
  { tipo: 'clientes', titulo: 'Clientes del mes', conMes: true },
  { tipo: 'stock', titulo: 'Stock actual (0km y usados)', conMes: false },
];

/** Reportes en Excel para Gerencia y el Dueño. Cada descarga queda en el historial. */
export default function Reportes() {
  const [mes, setMes] = useState(mesActual());
  const bajar = useAccion((r) => descargar(`/api/reportes/${r.tipo}.xlsx`, r.conMes ? { mes } : undefined, `${r.tipo}${r.conMes ? `-${mes}` : ''}.xlsx`));
  return (
    <div className="card">
      <h3>Reportes en Excel</h3>
      <p className="sub">Incluyen costos y datos de clientes: cada descarga queda registrada en el historial.</p>
      <div className="barra">
        <Campo label="Mes"><input type="month" value={mes} onChange={(e) => setMes(e.target.value)} /></Campo>
        {REPORTES.map((r) => (
          <button key={r.tipo} type="button" className="btn ghost" onClick={() => bajar.ejecutar(r)} disabled={bajar.enviando}>{r.titulo}</button>
        ))}
      </div>
      <ErrorMsg error={bajar.error} />
    </div>
  );
}
