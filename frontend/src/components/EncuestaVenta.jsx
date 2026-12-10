import { useDatos } from '../lib/hooks';
import { fechaHora } from '../lib/formato';
import { Pill } from './ui';

/** Encuesta de venta del cliente (la ven Gerencia y Administración): cuándo sale, si la respondió y qué dijo. */
export default function EncuestaVenta({ clienteId, version }) {
  const { datos } = useDatos(`/api/clientes/${clienteId}/encuesta`, { v: version });
  const e = datos?.encuesta;
  if (!e) return null;
  const sino = (v) => (v ? 'Sí' : <b className="txt-mal">NO</b>);
  const malo = e.respondidaEn && (e.experiencia <= 6 || e.atencion <= 3 || !e.entregaOk || !e.pagosOk);
  const comento = e.respondidaEn && !malo && e.comentario; // un comentario también le llega a Gerencia
  return (
    <div className="card">
      <h3>Encuesta de venta{' '}
        {e.respondidaEn ? <Pill clase={malo ? 'p-bad' : comento ? 'p-warn' : 'p-ok'}>{malo ? 'Con reclamo' : comento ? 'Conforme, con comentario' : 'Conforme'}</Pill>
          : e.vencida ? <Pill>Vencida sin responder</Pill> : <Pill clase="p-warn">Sin responder</Pill>}
      </h3>
      {e.respondidaEn ? (
        <dl className="dl">
          <dt>Experiencia de compra</dt><dd><b>{e.experiencia}</b>/10</dd>
          <dt>Atención de {String(e.vendedor || 'el vendedor').split(' ')[0]}</dt><dd><b>{e.atencion}</b>/5</dd>
          <dt>Entrega como le prometieron</dt><dd>{sino(e.entregaOk)}</dd>
          <dt>Todo lo que pagó figura en los recibos</dt><dd>{sino(e.pagosOk)}</dd>
          {e.comentario && <><dt>Comentario</dt><dd>“{e.comentario}”</dd></>}
          <dt>Respondida</dt><dd>{fechaHora(e.respondidaEn)}</dd>
        </dl>
      ) : (
        <p className="muted">
          {new Date(e.enviarDesde) > new Date() ? `Sale el ${fechaHora(e.enviarDesde)} por WhatsApp${e.mailEnviadoEn === null ? ' (y por mail si tiene)' : ''}.` : `Enviada el ${fechaHora(e.enviarDesde)}${e.mailEnviadoEn ? ' por WhatsApp y mail' : ' por WhatsApp'}.`}
          {' '}Vence el {fechaHora(e.venceEn)}.
        </p>
      )}
    </div>
  );
}
