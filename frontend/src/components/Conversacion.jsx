import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { ATIENDE, clasePuntaje, esJefe, fechaHora } from '../lib/formato';
import { Cargando, ErrorMsg, Pill } from './ui';

/** Conversación de WhatsApp del cliente, lo que averiguó el asistente y quién atiende. */
export default function Conversacion({ cliente, usuario, avisar, onCambio }) {
  const { datos, error, cargando, recargar } = useDatos(`/api/asistente/clientes/${cliente.id}/conversacion`);
  const [texto, setTexto] = useState('');
  const fin = useRef(null);
  const jefe = esJefe(usuario);
  const esSuyo = usuario.rol === 'vendedor' && cliente.vendedorId === usuario.id;
  const listo = (m) => { avisar(m); recargar(); onCambio?.(); };
  const tomar = useAccion(async () => { await api(`/api/asistente/clientes/${cliente.id}/tomar`, { method: 'POST' }); listo('Tomaste la conversación: el asistente deja de responder.'); });
  const cambiar = useAccion(async (atiende) => { await api(`/api/asistente/clientes/${cliente.id}/asistente`, { method: 'POST', body: { atiende } }); listo(atiende === 'ia' ? 'Lo atiende de nuevo el asistente.' : 'Asistente apagado para este cliente.'); });
  const enviar = useAccion(async () => { await api(`/api/asistente/clientes/${cliente.id}/whatsapp`, { method: 'POST', body: { texto } }); setTexto(''); listo('Mensaje enviado por WhatsApp.'); });
  useEffect(() => { fin.current?.scrollIntoView({ block: 'nearest' }); }, [datos]);

  if (cargando && !datos) return <div className="card"><Cargando /></div>;
  if (error) return <div className="card"><ErrorMsg error={error} /></div>;
  if (!datos.mensajes.length && !datos.asistente) return null;
  const cal = datos.calificacion || {};
  const usado = cal.usado ? [cal.usado.modelo, cal.usado.anio, cal.usado.km && `${Number(cal.usado.km).toLocaleString('es-AR')} km`, cal.usado.patente].filter(Boolean).join(' · ') : null;

  return (
    <div className="card">
      <h3>WhatsApp {datos.asistente && <Pill clase={datos.asistente === 'ia' ? 'p-info' : 'p-mute'}>{ATIENDE[datos.asistente]}</Pill>}</h3>
      {(datos.puntaje != null || cal.busca) && (
        <dl className="dl" style={{ marginBottom: 12 }}>
          {datos.puntaje != null && <><dt>Puntaje</dt><dd><span className={`puntaje ${clasePuntaje(datos.puntaje)}`}>{datos.puntaje}</span> {datos.puntajeMotivo}</dd></>}
          {cal.busca && <><dt>Busca</dt><dd>{cal.busca}</dd></>}
          {cal.formaPago && <><dt>Forma de pago</dt><dd>{cal.formaPago}</dd></>}
          {usado && <><dt>Usado</dt><dd>{usado}</dd></>}
          {cal.plazo && <><dt>Para cuándo</dt><dd>{cal.plazo}</dd></>}
          {cal.sinStock && <><dt>Sin stock</dt><dd><Pill clase="p-warn">{cal.sinStock}</Pill></dd></>}
          {datos.noContactar && <><dt>Contacto</dt><dd><Pill clase="p-bad">Pidió que no le escriban</Pill></dd></>}
        </dl>
      )}
      {datos.resumenIA && <div className="ok-box">Resumen del asistente: {datos.resumenIA}</div>}
      <div className="chat">
        {datos.mensajes.map((m) => (
          <div key={m.id} className={`burbuja ${m.direccion === 'entrante' ? 'cliente' : m.plantilla ? 'auto' : 'nuestro'}`}>
            {m.texto}
            <div className="meta">{m.autor} · {fechaHora(m.fecha)}{m.estado === 'fallido' ? ' · no se envió' : ''}</div>
          </div>
        ))}
        <div ref={fin} />
      </div>
      <ErrorMsg error={tomar.error || cambiar.error || enviar.error} />
      {(jefe || esSuyo) && (datos.ventanaAbierta ? (
        <form className="barra" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); enviar.ejecutar(); }}>
          <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribile por WhatsApp…" style={{ flex: 1 }} aria-label="Mensaje" />
          <button className="btn" disabled={enviar.enviando || texto.trim().length < 2}>Enviar</button>
        </form>
      ) : datos.mensajes.length > 0 && <p className="muted">Pasaron más de 24 h desde su último mensaje: por WhatsApp solo se le pueden mandar mensajes aprobados. Llamalo o esperá que escriba.</p>)}
      <div className="acciones">
        {datos.asistente === 'ia' && (jefe || esSuyo) && <button type="button" className="btn ghost" onClick={tomar.ejecutar} disabled={tomar.enviando}>Tomar la conversación</button>}
        {jefe && datos.asistente && datos.asistente !== 'ia' && <button type="button" className="btn ghost" onClick={() => cambiar.ejecutar('ia')}>Devolver al asistente</button>}
        {jefe && datos.asistente === 'ia' && <button type="button" className="btn ghost" onClick={() => cambiar.ejecutar('apagado')}>Apagar el asistente</button>}
      </div>
    </div>
  );
}
