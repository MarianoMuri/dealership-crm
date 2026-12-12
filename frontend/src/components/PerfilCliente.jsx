import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useDatos } from '../lib/hooks';
import { fecha, fechaHora } from '../lib/formato';
import { Cargando, ErrorMsg, Modal, Pill, useAviso } from './ui';
import { useSesion } from '../lib/sesion';
import { ConsultaWeb, ListaGestiones, enviarPresupuestoPor } from './GestionesCliente';
import Necesidades from './Necesidades';

const COMPRADO = ['Reservado', 'Vendido', 'Entregado'];
const color = (p) => (COMPRADO.includes(p.estado) ? 'ok' : p.cerrado ? 'cerrado' : 'abierto');
const haceCuanto = (d) => {
  const dias = Math.round((Date.now() - new Date(d)) / 86400000);
  if (dias < 1) return 'hoy';
  if (dias < 31) return `hace ${dias} día${dias === 1 ? '' : 's'}`;
  const meses = Math.round(dias / 30);
  return meses < 12 ? `hace ${meses} mes${meses === 1 ? '' : 'es'}` : `hace ${Math.round(meses / 12)} año(s)`;
};
const demora = (m) => (m < 60 ? `${m} minutos` : m < 2880 ? `${Math.round(m / 60)} horas` : `${Math.round(m / 1440)} días`);

/** Una línea del historial: separa la planificación/replanificación para que se lea como en Tecnom. */
function Evento({ e }) {
  const [texto, ...resto] = String(e.detalle).split('\n');
  return (
    <div className="ev-hist">
      <div className="ev-quien"><b>{fechaHora(e.createdAt)}</b><div>{e.autor}</div></div>
      <div className="ev-que">
        <div><span className="muted">{e.tipo === 'SISTEMA' ? 'Sistema' : e.tipo}</span> · {texto}</div>
        {resto.map((l) => {
          const [titulo, ...cuerpo] = l.split(': ');
          if (!/^(Replanificación|Planificación|Consulta|Condiciones|Necesidades del cliente)$/.test(titulo)) return <div key={l}>{l}</div>;
          return cuerpo.length ? <div key={l} className="ev-agenda"><u><b>{titulo}:</b></u> {cuerpo.join(': ')}</div> : <div key={l}>{l}</div>;
        })}
      </div>
    </div>
  );
}

function Proceso({ p, abiertoInicial, cliente, onEnviar, editaNecesidades, onCambio }) {
  const [abierto, setAbierto] = useState(abiertoInicial);
  const titulo = COMPRADO.includes(p.estado)
    ? <><span className="pc-label">{p.estado}</span><b>{fecha(p.cierre || p.desde)}</b> {p.interes}</>
    : p.cerrado
      ? <><span className="pc-label">Fecha de cierre</span><b>{fecha(p.cierre)}</b> {String(p.motivoNoCompra || p.estado).toUpperCase()}</>
      : <><span className="pc-label">Próxima acción</span><b>{p.proximoContacto ? fecha(p.proximoContacto) : '—'}</b> {p.proximaAccion || 'Realizar seguimiento'}</>;
  return (
    <div className={`pc pc-${color(p)}`}>
      <button type="button" className="pc-hd" onClick={() => setAbierto(!abierto)} aria-expanded={abierto}>
        <span className="pc-ico">🚗</span>
        <span className="pc-tit">{titulo}</span>
        <span className="pc-av" title={p.vendedor || ''}>{(p.vendedor || '?')[0]}</span>
      </button>
      {abierto && (
        <div className="pc-bd">
          <dl className="dl">
            <dt>Fecha de alta</dt><dd>{fecha(p.desde)} ({haceCuanto(p.desde)})</dd>
            <dt>Vendedor</dt><dd>{p.vendedor || '—'}</dd>
            <dt>Origen</dt><dd>{p.origen}</dd>
            <dt>Tipo venta / búsqueda</dt><dd>{p.interesTipo || 'Sin definir'}{p.interes ? ` · ${p.interes}` : ''}</dd>
            <dt>Unidad actual del cliente</dt><dd>{p.usado ? `${p.usado.modelo} (${p.usado.patente})` : 'No posee unidad de permuta'}</dd>
            <dt>Estado</dt><dd><Pill>{p.estado}</Pill>{p.motivoNoCompra ? ` ${p.motivoNoCompra}` : ''}</dd>
            {p.demoraMin != null && <><dt>Primera atención</dt><dd>Se demoró <b>{demora(p.demoraMin)}</b></dd></>}
          </dl>
          {(p.actual || p.necesidades) && <Necesidades clienteId={p.id} valor={p.necesidades} puedeEditar={editaNecesidades} onGuardado={onCambio} />}
          <ConsultaWeb consulta={p.consulta} />
          {(p.presupuestos?.length || p.pruebas?.length || p.adjuntos?.length) ? <ListaGestiones presupuestos={p.presupuestos} pruebas={p.pruebas} adjuntos={p.adjuntos} cliente={cliente} onEnviar={onEnviar ? (pr, canal) => onEnviar(p.id, pr, canal) : null} /> : null}
          <h4 className="pc-hist">Historial de eventos</h4>
          {p.eventos.length ? p.eventos.map((e) => <Evento key={e.id} e={e} />) : <p className="muted">Sin eventos.</p>}
        </div>
      )}
    </div>
  );
}

/** "Ver cliente": todo el historial del cliente. Solo se pueden escribir las necesidades y reenviar presupuestos. */
export default function PerfilCliente({ clienteId, onCerrar, conFicha = true }) {
  const { datos, error, cargando, recargar } = useDatos(`/api/clientes/${clienteId}/perfil`);
  const { usuario } = useSesion();
  const avisar = useAviso();
  // Nada se modifica acá, pero el presupuesto se puede volver a imprimir o mandar: el vendedor, los de sus clientes; Gerencia, todos.
  const jefe = ['gerente', 'duenio'].includes(usuario?.rol);
  const puedeEnviar = (p) => !datos?.soloLectura && (jefe || (usuario?.rol === 'vendedor' && p.actual));
  // Las necesidades del cliente (texto libre) las escribe su vendedor, Gerencia o el Dueño, en el proceso actual.
  const editaNecesidades = (p) => !datos?.soloLectura && p.actual && (jefe || usuario?.rol === 'vendedor');
  const enviar = (procesoId, pr, canal) => enviarPresupuestoPor(procesoId, pr, canal, avisar, recargar);
  return (
    <Modal titulo="Perfil del cliente" onCerrar={onCerrar} ancho={980}>
      {cargando && !datos && <Cargando />}
      <ErrorMsg error={error} />
      {datos?.derivado && (
        <div className="derivado-aviso">
          <b>Dato derivado</b> · ahora lo atiende {datos.derivado.a || 'otro vendedor'} desde el {fecha(datos.derivado.en)}{datos.derivado.motivo ? ` (${datos.derivado.motivo.toLowerCase()})` : ''}. Podés ver todo el historial, pero no cargar nada.
        </div>
      )}
      {datos && (
        <div className="perfil">
          <div>
            <div className="perfil-hd">
              <div className="perfil-av">👤</div>
              <div>
                <h3 style={{ margin: 0 }}>{datos.cliente.nombre}</h3>
                <div>📞 {datos.cliente.telefono}{datos.cliente.email ? <> · ✉ {datos.cliente.email}</> : null}</div>
              </div>
            </div>
            <h4>Procesos comerciales</h4>
            {datos.procesos.map((p) => <Proceso key={p.id} p={p} abiertoInicial={p.actual} cliente={datos.cliente} onEnviar={puedeEnviar(p) ? enviar : null} editaNecesidades={editaNecesidades(p)} onCambio={recargar} />)}
            {conFicha && !datos.soloLectura && <div className="acciones"><Link className="btn ghost" to={`/clientes/${datos.cliente.id}`}>Abrir la ficha para atenderlo</Link></div>}
          </div>
          <aside className="perfil-lado">
            <div className="perfil-lado-hd">Perfil del cliente</div>
            <div className="perfil-num"><b>{datos.resumen.procesos}</b> Procesos comerciales</div>
            <div className="perfil-num"><b>{datos.resumen.comprados}</b> Vehículos comprados</div>
            <div className="perfil-num"><b>{datos.resumen.presupuestos ?? 0}</b> Presupuestos</div>
            <div className="perfil-num"><b>{datos.resumen.pruebas ?? 0}</b> Pruebas de manejo</div>
            <div className="perfil-num"><b>{datos.resumen.adjuntos ?? 0}</b> Archivos</div>
          </aside>
        </div>
      )}
    </Modal>
  );
}
