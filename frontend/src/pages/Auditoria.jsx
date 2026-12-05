import { useState } from 'react';
import { useDatos } from '../lib/hooks';
import { fechaHora } from '../lib/formato';
import { Campo, Cargando, ErrorMsg, Tabla } from '../components/ui';

/** Historial inalterable: nadie lo puede editar ni borrar, ni desde el sistema ni desde la base. */
export default function Auditoria() {
  const [filtros, setFiltros] = useState({ area: '', usuario: '', q: '', desde: '', hasta: '' });
  const [aplicados, setAplicados] = useState(filtros);
  const [pagina, setPagina] = useState(1);
  const { datos, error, cargando } = useDatos('/api/auditoria', { ...aplicados, pagina, limite: 100 });
  const set = (k) => (e) => setFiltros({ ...filtros, [k]: e.target.value });
  const paginas = datos ? Math.max(1, Math.ceil(datos.total / 100)) : 1;

  return (
    <>
      <h2>Historial</h2>
      <p className="lead">Cada acción queda registrada con quién la hizo y cuándo. Este registro no se puede modificar.</p>
      <form className="barra" onSubmit={(e) => { e.preventDefault(); setPagina(1); setAplicados(filtros); }}>
        <Campo label="Área">
          <select value={filtros.area} onChange={set('area')}>
            <option value="">Todas</option>
            {datos?.areas.map((a) => <option key={a}>{a}</option>)}
          </select>
        </Campo>
        <Campo label="Usuario"><input value={filtros.usuario} onChange={set('usuario')} /></Campo>
        <Campo label="Texto"><input value={filtros.q} onChange={set('q')} placeholder="Patente, cliente, recibo…" /></Campo>
        <Campo label="Desde"><input type="date" value={filtros.desde} onChange={set('desde')} /></Campo>
        <Campo label="Hasta"><input type="date" value={filtros.hasta} onChange={set('hasta')} /></Campo>
        <button className="btn ghost">Filtrar</button>
      </form>
      <ErrorMsg error={error} />
      <div className="card">
        {cargando && !datos ? <Cargando /> : (
          <>
            <Tabla filas={datos?.registros} vacio="Sin registros con ese filtro."
              columnas={[
                { titulo: 'Fecha', render: (r) => fechaHora(r.createdAt) },
                { titulo: 'Usuario', campo: 'usuario' },
                { titulo: 'Área', campo: 'area' },
                { titulo: 'Acción', render: (r) => <b>{r.accion}</b> },
                { titulo: 'Detalle', campo: 'detalle' },
              ]} />
            {datos && (
              <div className="barra" style={{ marginTop: 12 }}>
                <span className="muted">{datos.total} registro(s) · página {pagina} de {paginas}</span>
                <div className="der">
                  <button type="button" className="btn sm ghost" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>Anterior</button>
                  <button type="button" className="btn sm ghost" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
