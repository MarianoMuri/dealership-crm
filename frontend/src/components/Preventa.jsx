import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { useAccion, useDatos } from '../lib/hooks';
import { fechaHora, pesos } from '../lib/formato';
import { Campo, ErrorMsg, Modal, Pill } from './ui';

/**
 * Hoja de preventa: lo mismo que la hoja en papel (unidad, precio y forma de pago, usado que entrega, vendedores
 * y comisión, gastos, quién patenta, financiación). Se carga en "Vendido"; en la ficha se corrige, la firma
 * el gerente (o el dueño) y se imprime.
 */
const n = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v));
const vacio = (v) => (v === null || v === undefined ? '' : String(v));
const r2 = (x) => Math.round(x * 100) / 100;

/** Los gastos de la hoja, en orden (los mismos que valida el sistema). */
export const GASTOS = [['flete', 'Flete'], ['formularios', 'Formularios'], ['patentamiento', 'Gastos de patentamiento'], ['cedulaAzul', 'Cédula azul'],
  ['otorgamientoCredito', 'Otorgamiento de crédito'], ['sellado', 'Sellado'], ['prenda', 'Confección de prenda'], ['envio', 'Gastos de envío'],
  ['grabado', 'Grabado de autopartes (GP02)'], ['selladoPrenda', 'Sellado de prenda'], ['impuestoProvincial', 'Impuesto provincial'],
  ['proporcionalPatente', 'Proporcional de patente'], ['otros', 'Otros']];
const UNIDAD_VACIA = { stockTipo: '', stockId: '', interno: '', marca: '', modelo: '', version: '', anio: '', color1: '', color2: '', color3: '', dominio: '', vin: '', nroPosicion: '' };

export function preventaInicial(cliente, previa) {
  const s = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, typeof v === 'boolean' ? v : vacio(v)]));
  if (previa) {
    return {
      fecha: previa.fecha, sucursal: previa.sucursal || '', unidad: { ...UNIDAD_VACIA, ...s(previa.unidad), ...(previa.unidad.stockId ? {} : { stockTipo: 'manual', stockId: '' }) }, tipoStock: previa.unidad.stockTipo || (cliente.interesTipo === 'Usado' ? 'Usado' : '0km'),
      precioLista: vacio(previa.precioLista), precioVenta: vacio(previa.precioVenta), descuento: vacio(previa.descuento), pagos: { contadoInmediato: '', contadoAlRetirar: '', usado: '', financiacion: '', financiacionTipo: '', tarjeta: '', cheques: '', otros: '', observacion: '', ...s(previa.pagos) },
      usadoEntregado: s(previa.usadoEntregado || { copiaTitulo: false }), gastos: s(previa.gastos), patenta: previa.patenta,
      hojaDeRuta: previa.hojaDeRuta, financiacion: s(previa.financiacion || { prenda: false }), observaciones: previa.observaciones || '',
      vendedores: previa.vendedores.map((v) => ({ usuarioId: String(v.usuarioId), comision: vacio(v.comision) })).concat(previa.vendedores.length < 2 ? [{ usuarioId: '', comision: '' }] : []),
    };
  }
  return {
    fecha: '', sucursal: '', unidad: { ...UNIDAD_VACIA }, tipoStock: cliente.interesTipo === 'Usado' ? 'Usado' : '0km',
    precioLista: '', precioVenta: '', descuento: '', pagos: { contadoInmediato: '', contadoAlRetirar: '', usado: '', financiacion: '', financiacionTipo: '', tarjeta: '', cheques: '', otros: '', observacion: '' },
    usadoEntregado: { marca: '', modelo: '', anio: '', color: '', dominio: '', copiaTitulo: false },
    gastos: { ...Object.fromEntries(GASTOS.map(([k]) => [k, ''])), cedulaAzulCantidad: '', observacion: '' },
    patenta: '', hojaDeRuta: false,
    financiacion: { entidad: '', capital: '', plazo: '', cuotas: '', tasa: '', interes: '', prenda: false, valorPrimeraCuota: '', primerVencimiento: '' },
    observaciones: '',
    vendedores: [{ usuarioId: String(cliente.vendedorId || ''), comision: '' }, { usuarioId: '', comision: '' }],
  };
}

const totalPagos = (p) => n(p.contadoInmediato) + n(p.contadoAlRetirar) + n(p.usado) + n(p.financiacion) + n(p.tarjeta) + n(p.cheques) + n(p.otros);
const totalGastos = (g) => r2(GASTOS.reduce((a, [k]) => a + n(g?.[k]), 0));

/** Lo que se manda a la API. */
export function armarPreventa(v) {
  const usaUsado = n(v.pagos.usado) > 0;
  const financia = n(v.pagos.financiacion) > 0;
  const delStock = Boolean(v.unidad.stockId);
  return {
    ...(v.fecha ? { fecha: v.fecha } : {}),
    sucursal: v.sucursal || undefined,
    unidad: delStock ? { ...v.unidad, stockId: Number(v.unidad.stockId) } : { ...v.unidad, stockTipo: null, stockId: null },
    precioLista: v.precioLista, precioVenta: v.precioVenta, pagos: v.pagos, gastos: v.gastos, patenta: v.patenta, hojaDeRuta: v.hojaDeRuta,
    observaciones: v.observaciones,
    usadoEntregado: usaUsado ? v.usadoEntregado : null,
    financiacion: financia ? v.financiacion : null,
    vendedores: v.vendedores.filter((x) => x.usuarioId).map((x) => ({ usuarioId: Number(x.usuarioId), comision: x.comision })),
  };
}

function Num({ label, valor, onCambio, ...resto }) {
  return <Campo label={label}><input type="number" min="0" step="0.01" inputMode="decimal" value={valor} onChange={(e) => onCambio(e.target.value)} {...resto} /></Campo>;
}
function Txt({ label, valor, onCambio, ...resto }) {
  return <Campo label={label}><input value={valor} onChange={(e) => onCambio(e.target.value)} {...resto} /></Campo>;
}

/** Elegir la unidad del stock (0km o usado). Si no está, se carga a mano. */
function ElegirUnidad({ v, onCambio }) {
  const [q, setQ] = useState('');
  const stock = useDatos('/api/stock/para-preventa', { tipo: v.tipoStock, q });
  const lista = stock.datos?.unidades || [];
  const aMano = v.unidad.stockId === '' && v.unidad.stockTipo === 'manual';
  const elegir = (id) => {
    if (id === 'manual') { onCambio({ ...v, unidad: { ...UNIDAD_VACIA, stockTipo: 'manual' }, precioLista: '' }); return; }
    const x = lista.find((u) => String(u.stockId) === id);
    if (!x) { onCambio({ ...v, unidad: { ...UNIDAD_VACIA }, precioLista: '' }); return; }
    const unidad = { ...UNIDAD_VACIA, ...Object.fromEntries(Object.entries(x).filter(([k]) => k in UNIDAD_VACIA).map(([k, val]) => [k, vacio(val)])), marca: v.unidad.marca };
    const lp = String(x.precioLista || '');
    onCambio({ ...v, unidad, precioLista: lp, precioVenta: v.precioVenta || lp, descuento: v.precioVenta ? String(r2(n(lp) - n(v.precioVenta))) : '0' });
  };
  return (
    <>
      <div className="grid g3">
        <Campo label="Tipo">
          <select value={v.tipoStock} onChange={(e) => onCambio({ ...v, tipoStock: e.target.value, unidad: { ...UNIDAD_VACIA }, precioLista: '' })}>
            <option value="0km">0km</option><option value="Usado">Usado</option>
          </select>
        </Campo>
        <Txt label="Buscar en el stock" valor={q} onCambio={setQ} placeholder="Modelo, versión, VIN o patente" />
        <Campo label="Unidad que se vende">
          <select value={aMano ? 'manual' : v.unidad.stockId} onChange={(e) => elegir(e.target.value)} required>
            <option value="">Elegí del stock</option>
            {lista.map((u) => <option key={u.stockId} value={u.stockId}>{u.descripcion}{u.estado !== 'Disponible' && u.estado !== 'En stock' ? ` (${u.estado})` : ''}</option>)}
            {v.unidad.stockId && !lista.some((u) => String(u.stockId) === v.unidad.stockId) && <option value={v.unidad.stockId}>{v.unidad.modelo} (elegida)</option>}
            <option value="manual">No está en el stock: cargarla a mano</option>
          </select>
        </Campo>
      </div>
      {(v.unidad.stockId || aMano) && (
        <div className="grid g4">
          <Txt label="Interno" valor={v.unidad.interno} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, interno: x } })} maxLength={20} readOnly={Boolean(v.unidad.stockId) && v.tipoStock === '0km'} />
          <Txt label="Marca" valor={v.unidad.marca} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, marca: x } })} maxLength={40} />
          <Txt label="Modelo" valor={v.unidad.modelo} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, modelo: x } })} maxLength={120} required readOnly={Boolean(v.unidad.stockId)} />
          <Txt label="Versión" valor={v.unidad.version} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, version: x } })} maxLength={80} readOnly={Boolean(v.unidad.stockId)} />
          <Num label="Año" valor={v.unidad.anio} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, anio: x } })} step="1" max="2100" />
          <Txt label="Color 1" valor={v.unidad.color1} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, color1: x } })} maxLength={40} readOnly={Boolean(v.unidad.stockId)} />
          <Txt label="Color 2" valor={v.unidad.color2} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, color2: x } })} maxLength={40} />
          <Txt label="Color 3" valor={v.unidad.color3} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, color3: x } })} maxLength={40} />
          <Txt label="Dominio" valor={v.unidad.dominio} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, dominio: x } })} maxLength={12} readOnly={Boolean(v.unidad.stockId) && v.tipoStock === 'Usado'} />
          <Txt label="VIN / chasis" valor={v.unidad.vin} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, vin: x } })} maxLength={17} readOnly={Boolean(v.unidad.stockId) && v.tipoStock === '0km'} />
          <Txt label="N° de posición" valor={v.unidad.nroPosicion} onCambio={(x) => onCambio({ ...v, unidad: { ...v.unidad, nroPosicion: x } })} maxLength={20} />
        </div>
      )}
    </>
  );
}

export function CamposPreventa({ valor: v, onCambio }) {
  const vendedores = useDatos('/api/clientes/vendedores');
  const conc = useDatos('/api/concesionaria');
  const sucursales = conc.datos?.concesionaria?.sucursales || [];
  const set = (grupo, k) => (x) => onCambio({ ...v, [grupo]: { ...v[grupo], [k]: x } });
  const setVend = (i, k) => (x) => onCambio({ ...v, vendedores: v.vendedores.map((y, j) => (j === i ? { ...y, [k]: x } : y)) });
  // Precio de venta y descuento se calculan uno con el otro, a partir del precio de lista.
  const setVenta = (x) => onCambio({ ...v, precioVenta: x, descuento: x === '' || v.precioLista === '' ? '' : String(r2(n(v.precioLista) - n(x))) });
  const setDescuento = (x) => onCambio({ ...v, descuento: x, precioVenta: x === '' || v.precioLista === '' ? v.precioVenta : String(r2(n(v.precioLista) - n(x))) });
  const setLista = (x) => onCambio({ ...v, precioLista: x, descuento: v.precioVenta === '' || x === '' ? '' : String(r2(n(x) - n(v.precioVenta))) });
  const tg = totalGastos(v.gastos);
  const aPagar = r2(n(v.precioVenta) + tg);
  const tp = totalPagos(v.pagos);
  const dif = r2(aPagar - tp);
  const lista = vendedores.datos?.vendedores || [];
  const delStock = Boolean(v.unidad.stockId);
  return (
    <div className="preventa-form">
      {sucursales.length > 0 && (
        <div className="grid g3">
          <Campo label="Sucursal donde se vendió">
            <select value={v.sucursal} onChange={(e) => onCambio({ ...v, sucursal: e.target.value })} required>
              <option value="">Elegí</option>
              {sucursales.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Campo>
        </div>
      )}
      <h4 className="sub-tit">Unidad</h4>
      <ElegirUnidad v={v} onCambio={onCambio} />

      <h4 className="sub-tit">Precio</h4>
      <div className="grid g3">
        <Num label="Precio de lista" valor={v.precioLista} onCambio={setLista} required readOnly={delStock} />
        <Num label="Descuento" valor={v.descuento} onCambio={setDescuento} />
        <Num label="Precio de venta" valor={v.precioVenta} onCambio={setVenta} required />
      </div>
      {delStock && <p className="muted">El precio de lista sale del stock.</p>}
      {n(v.descuento) < 0 && <p className="pv-total mal">El precio de venta no puede ser mayor que el de lista.</p>}

      <h4 className="sub-tit">Gastos</h4>
      <div className="grid g4">
        {GASTOS.map(([k, label]) => <Num key={k} label={label} valor={v.gastos[k]} onCambio={set('gastos', k)} />)}
        <Num label="Cantidad de cédulas azules" valor={v.gastos.cedulaAzulCantidad} onCambio={set('gastos', 'cedulaAzulCantidad')} step="1" max="10" />
      </div>
      <p className="pv-total">Total gastos: <b>{pesos(tg)}</b></p>
      <Campo label="Observación de gastos (queda en el historial con tu nombre)">
        <textarea value={v.gastos.observacion} onChange={(e) => set('gastos', 'observacion')(e.target.value)} maxLength={1000} />
      </Campo>

      <h4 className="sub-tit">Forma de pago</h4>
      <div className="grid g3">
        <Num label="Contado inmediato" valor={v.pagos.contadoInmediato} onCambio={set('pagos', 'contadoInmediato')} />
        <Num label="Contado al retirar" valor={v.pagos.contadoAlRetirar} onCambio={set('pagos', 'contadoAlRetirar')} />
        <Num label="Usado" valor={v.pagos.usado} onCambio={set('pagos', 'usado')} />
        <Num label="Financiación" valor={v.pagos.financiacion} onCambio={set('pagos', 'financiacion')} />
        {n(v.pagos.financiacion) > 0 && <Txt label="Tipo de financiación" valor={v.pagos.financiacionTipo} onCambio={set('pagos', 'financiacionTipo')} placeholder="Prendario, personal, propia…" maxLength={60} required />}
        <Num label="Tarjetas de crédito" valor={v.pagos.tarjeta} onCambio={set('pagos', 'tarjeta')} />
        <Num label="Cheques" valor={v.pagos.cheques} onCambio={set('pagos', 'cheques')} />
        <Num label="Otros" valor={v.pagos.otros} onCambio={set('pagos', 'otros')} />
      </div>
      <Campo label="Observación de la forma de pago (queda en el historial con tu nombre)">
        <textarea value={v.pagos.observacion || ''} onChange={(e) => set('pagos', 'observacion')(e.target.value)} maxLength={1000} placeholder="Ej.: cheques a 30 y 60 días, tarjeta en 6 cuotas…" />
      </Campo>
      <div className={`pv-cuenta ${n(v.precioVenta) > 0 && Math.abs(dif) > 1 ? 'mal' : 'bien'}`}>
        <span>Precio de venta <b>{pesos(n(v.precioVenta))}</b></span>
        <span>+ Gastos <b>{pesos(tg)}</b></span>
        <span>= A pagar <b>{pesos(aPagar)}</b></span>
        <span>Forma de pago <b>{pesos(tp)}</b></span>
        <span className="pv-dif">{n(v.precioVenta) > 0 ? (Math.abs(dif) > 1 ? `${dif > 0 ? 'Faltan' : 'Sobran'} ${pesos(Math.abs(dif))}` : '✔ Coincide') : ''}</span>
      </div>

      {n(v.pagos.usado) > 0 && (
        <>
          <h4 className="sub-tit">Unidad usada que entrega</h4>
          <div className="grid g4">
            <Txt label="Marca" valor={v.usadoEntregado.marca} onCambio={set('usadoEntregado', 'marca')} maxLength={40} required />
            <Txt label="Modelo" valor={v.usadoEntregado.modelo} onCambio={set('usadoEntregado', 'modelo')} maxLength={120} required />
            <Num label="Año" valor={v.usadoEntregado.anio} onCambio={set('usadoEntregado', 'anio')} step="1" max="2100" />
            <Txt label="Color" valor={v.usadoEntregado.color} onCambio={set('usadoEntregado', 'color')} maxLength={40} />
            <Txt label="Dominio" valor={v.usadoEntregado.dominio} onCambio={set('usadoEntregado', 'dominio')} maxLength={12} required />
          </div>
          <label className="check"><input type="checkbox" checked={!!v.usadoEntregado.copiaTitulo} onChange={(e) => set('usadoEntregado', 'copiaTitulo')(e.target.checked)} /> Copia del título</label>
        </>
      )}

      <h4 className="sub-tit">Vendedores y comisión</h4>
      <div className="grid g2">
        {v.vendedores.map((x, i) => (
          <div key={i} className="grid g2">
            <Campo label={`Vendedor ${i + 1}`}>
              <select value={x.usuarioId} onChange={(e) => setVend(i, 'usuarioId')(e.target.value)} required={i === 0}>
                <option value="">{i === 0 ? 'Elegí' : 'Ninguno'}</option>
                {lista.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                {x.usuarioId && !lista.some((u) => String(u.id) === x.usuarioId) && <option value={x.usuarioId}>Vendedor #{x.usuarioId}</option>}
              </select>
            </Campo>
            <Num label="Comisión" valor={x.comision} onCambio={setVend(i, 'comision')} disabled={!x.usuarioId} />
          </div>
        ))}
      </div>

      <div className="grid g2">
        <Campo label="Patenta">
          <select value={v.patenta} onChange={(e) => onCambio({ ...v, patenta: e.target.value })} required>
            <option value="">Elegí</option><option>Concesionaria</option><option>Cliente</option>
          </select>
        </Campo>
        <label className="check pv-check"><input type="checkbox" checked={!!v.hojaDeRuta} onChange={(e) => onCambio({ ...v, hojaDeRuta: e.target.checked })} /> Hoja de ruta</label>
      </div>

      {n(v.pagos.financiacion) > 0 && (
        <>
          <h4 className="sub-tit">Financiación</h4>
          <div className="grid g4">
            <Txt label="Entidad" valor={v.financiacion.entidad} onCambio={set('financiacion', 'entidad')} maxLength={80} required />
            <Num label="Capital" valor={v.financiacion.capital} onCambio={set('financiacion', 'capital')} />
            <Txt label="Plazo" valor={v.financiacion.plazo} onCambio={set('financiacion', 'plazo')} maxLength={30} placeholder="24 meses" />
            <Num label="Cuotas" valor={v.financiacion.cuotas} onCambio={set('financiacion', 'cuotas')} step="1" max="240" />
            <Txt label="Tasa" valor={v.financiacion.tasa} onCambio={set('financiacion', 'tasa')} maxLength={20} placeholder="TNA %" />
            <Num label="% de interés" valor={v.financiacion.interes} onCambio={set('financiacion', 'interes')} />
            <Num label="Valor 1ª cuota" valor={v.financiacion.valorPrimeraCuota} onCambio={set('financiacion', 'valorPrimeraCuota')} />
            <Campo label="1º vencimiento"><input type="date" value={v.financiacion.primerVencimiento} onChange={(e) => set('financiacion', 'primerVencimiento')(e.target.value)} /></Campo>
          </div>
          <label className="check"><input type="checkbox" checked={!!v.financiacion.prenda} onChange={(e) => set('financiacion', 'prenda')(e.target.checked)} /> Con prenda</label>
        </>
      )}
      <Campo label="Observaciones de la preventa (quedan en el historial con tu nombre)"><textarea value={v.observaciones} onChange={(e) => onCambio({ ...v, observaciones: e.target.value })} maxLength={2000} /></Campo>
    </div>
  );
}

function EditarPreventa({ cliente, previa, onCerrar, onListo }) {
  const [v, setV] = useState(() => preventaInicial(cliente, previa));
  const guardar = useAccion(async () => { await api(`/api/clientes/${cliente.id}/preventa`, { method: 'PUT', body: armarPreventa(v) }); onListo(); });
  const firmadas = previa.firmas.filter((f) => f.usuario).length;
  return (
    <Modal titulo={`Corregir preventa ${previa.numero}`} onCerrar={onCerrar} ancho={980}>
      <form onSubmit={(e) => { e.preventDefault(); guardar.ejecutar(); }}>
        {firmadas > 0 && <div className="lock">Ya está firmada. Si la corregís, la firma se borra y el gerente (o el dueño) tiene que volver a firmar.</div>}
        <CamposPreventa valor={v} onCambio={setV} />
        <ErrorMsg error={guardar.error} />
        <div className="acciones"><button className="btn" disabled={guardar.enviando}>Guardar preventa</button></div>
      </form>
    </Modal>
  );
}

const documento = (t) => [t.dni && `DNI ${t.dni}`, t.cuit && `CUIT/CUIL ${t.cuit}`].filter(Boolean).join(' · ');
const domicilio = (t) => [[t.calle, t.numero].filter(Boolean).join(' '), t.piso && `Piso ${t.piso}`, t.depto && `Dto ${t.depto}`, t.localidad, t.codigoPostal && `CP ${t.codigoPostal}`, t.provincia].filter(Boolean).join(', ');

/** La hoja como la de papel, para imprimir y firmar a mano si hace falta. */
function HojaPreventa({ p, titulares, cliente, onCerrar }) {
  useEffect(() => { document.body.classList.add('con-hoja'); return () => document.body.classList.remove('con-hoja'); }, []);
  const conc = useDatos('/api/concesionaria');
  const c = conc.datos?.concesionaria || {};
  const u = p.unidad;
  const f = p.financiacion;
  const fila = (label, valor) => <tr><th>{label}</th><td>{valor ?? '—'}</td></tr>;
  const hoja = (
    <div className="hoja-preventa">
      <div className="hp-cab">
        {c.logo && <img src={c.logo} alt="" />}
        <div><b>{c.nombre}</b><br /><span>{[c.direccion, c.telefono, c.email].filter(Boolean).join(' · ')}</span></div>
        <div className="hp-num"><b>PREVENTA N° {p.numero}</b><br />Fecha: {p.fecha.split('-').reverse().join('/')}{p.sucursal && <><br />Sucursal: {p.sucursal}</>}</div>
      </div>
      <div className="hp-cuerpo">
      <h5>Titulares</h5>
      {titulares.map(({ titular: t, rol, porcentaje }) => (
        <table key={t.id} className="hp-t"><tbody>
          {fila(`${rol} (${porcentaje} %)`, <b>{t.nombre}</b>)}
          {fila('Documento', documento(t))}
          {t.tipo === 'Empresa' && t.representante && fila('Representante', `${t.representante.nombre} · DNI ${t.representante.dni} · ${t.representante.cargo}`)}
          {fila('Domicilio', domicilio(t))}
          {fila('Condición IVA / estado civil', [t.condicionIva, t.estadoCivil].filter(Boolean).join(' · '))}
          {t.conyuge?.nombre && fila('Cónyuge', [t.conyuge.nombre, t.conyuge.dni && `DNI ${t.conyuge.dni}`].filter(Boolean).join(' · '))}
          {fila('Contacto', [t.celular, t.telefonoFijo, t.email].filter(Boolean).join(' · '))}
        </tbody></table>
      ))}
      {!titulares.length && <p>Cliente: {cliente.nombre}</p>}
      <h5>Unidad</h5>
      <table className="hp-t"><tbody>
        {fila('Unidad', [u.marca, u.modelo, u.version].filter(Boolean).join(' ') + (u.anio ? ` · ${u.anio}` : ''))}
        {fila('Interno / N° posición', [u.interno, u.nroPosicion].filter(Boolean).join(' / ') || '—')}
        {fila('Colores', [u.color1, u.color2, u.color3].filter(Boolean).join(' / ') || '—')}
        {fila('Dominio / VIN', [u.dominio, u.vin].filter(Boolean).join(' · ') || '—')}
      </tbody></table>
      <h5>Precio</h5>
      <table className="hp-t"><tbody>
        {fila('Precio de lista', pesos(p.precioLista))}
        {fila('Descuento', pesos(p.descuento))}
        {fila('Precio de venta', <b>{pesos(p.precioVenta)}</b>)}
        {fila('Gastos', pesos(p.totalGastos))}
        {fila('Total a pagar', <b>{pesos(p.totalAPagar)}</b>)}
      </tbody></table>
      <h5>Forma de pago</h5>
      <table className="hp-t"><tbody>
        {fila('Contado inmediato', pesos(p.pagos.contadoInmediato))}
        {fila('Contado al retirar', pesos(p.pagos.contadoAlRetirar))}
        {fila('Usado', pesos(p.pagos.usado))}
        {fila('Financiación', `${pesos(p.pagos.financiacion)}${p.pagos.financiacionTipo ? ` · ${p.pagos.financiacionTipo}` : ''}`)}
        {fila('Tarjetas de crédito', pesos(p.pagos.tarjeta || 0))}
        {fila('Cheques', pesos(p.pagos.cheques || 0))}
        {fila('Otros', pesos(p.pagos.otros || 0))}
        {fila('Total', <b>{pesos(p.totalPagos)}</b>)}
        {p.pagos.observacion && fila('Observación', p.pagos.observacion)}
      </tbody></table>
      {p.usadoEntregado && (
        <>
          <h5>Unidad usada que entrega</h5>
          <table className="hp-t"><tbody>
            {fila('Unidad', `${p.usadoEntregado.marca} ${p.usadoEntregado.modelo}${p.usadoEntregado.anio ? ` · ${p.usadoEntregado.anio}` : ''}${p.usadoEntregado.color ? ` · ${p.usadoEntregado.color}` : ''}`)}
            {fila('Dominio', p.usadoEntregado.dominio)}
            {fila('Copia del título', p.usadoEntregado.copiaTitulo ? 'Sí' : 'No')}
          </tbody></table>
        </>
      )}
      <h5>Vendedores</h5>
      <table className="hp-t"><tbody>
        {p.vendedores.map((x, i) => <tr key={x.usuarioId}><th>Vendedor {i + 1}</th><td>{x.nombre} · comisión {pesos(x.comision)}</td></tr>)}
      </tbody></table>
      <h5>Gastos</h5>
      <table className="hp-t"><tbody>
        {GASTOS.map(([k, label]) => fila(k === 'cedulaAzul' ? `${label} (${p.gastos.cedulaAzulCantidad || 0})` : label, pesos(p.gastos[k])))}
        {fila('Total gastos', <b>{pesos(p.totalGastos)}</b>)}
        {p.gastos.observacion && fila('Observación', p.gastos.observacion)}
        {fila('Patenta', p.patenta)}
        {fila('Hoja de ruta', p.hojaDeRuta ? 'Sí' : 'No')}
      </tbody></table>
      {f && (
        <>
          <h5>Financiación</h5>
          <table className="hp-t"><tbody>
            {fila('Entidad', f.entidad)}
            {fila('Capital / plazo / cuotas', [pesos(f.capital), f.plazo, f.cuotas && `${f.cuotas} cuotas`].filter(Boolean).join(' · '))}
            {fila('Tasa / % interés', [f.tasa, f.interes ? `${f.interes} %` : null].filter(Boolean).join(' · ') || '—')}
            {fila('Prenda', f.prenda ? 'Sí' : 'No')}
            {fila('1ª cuota / 1º vencimiento', [pesos(f.valorPrimeraCuota), f.primerVencimiento?.split('-').reverse().join('/')].filter(Boolean).join(' · '))}
          </tbody></table>
        </>
      )}
      {(p.observaciones || p.notas?.length > 0) && (
        <>
          <h5>Observaciones</h5>
          <div className="hp-notas">
            {p.observaciones && <div><span>{p.autor} · al cargarla</span>{p.observaciones}</div>}
            {(p.notas || []).map((x) => <div key={x.fecha}><span>{x.autor} ({x.rol}) · {fechaHora(x.fecha)}</span>{x.texto}</div>)}
          </div>
        </>
      )}
      </div>
      <div className="hp-firmas">
        {p.firmas.map((x) => (
          <div key={x.sector}><span className="hp-linea">{x.usuario ? `✔ ${x.usuario}` : ''}</span>Firma del {x.sector.toLowerCase()}</div>
        ))}
      </div>
    </div>
  );
  return (
    <Modal titulo={`Hoja de preventa ${p.numero}`} onCerrar={onCerrar} ancho={900}>
      <div className="acciones"><button type="button" className="btn" onClick={() => window.print()}>Imprimir</button></div>
      {hoja}
      {createPortal(<div className="solo-imprimir">{hoja}</div>, document.body)}
    </Modal>
  );
}

/** En la ficha: resumen, firma del gerente, corregir e imprimir. */
export function SeccionPreventa({ cliente, puedeEditar, version, avisar }) {
  const { datos, recargar } = useDatos(`/api/clientes/${cliente.id}/preventa`, { v: version });
  const [modal, setModal] = useState(null);
  const firmar = useAccion(async (sector) => {
    await api(`/api/clientes/${cliente.id}/preventa/firmas`, { method: 'POST', body: { sector } });
    avisar?.('Preventa firmada.');
    recargar();
  });
  const [nota, setNota] = useState('');
  const observar = useAccion(async () => {
    await api(`/api/clientes/${cliente.id}/preventa/observaciones`, { method: 'POST', body: { texto: nota } });
    setNota(''); avisar?.('Observación agregada.'); recargar();
  });
  const p = datos?.preventa;
  if (!p) return null;
  const firmadas = p.firmas.filter((f) => f.usuario).length;
  return (
    <div className="card">
      <h3>Preventa {p.numero} <Pill clase={firmadas ? 'p-ok' : 'p-warn'}>{firmadas ? 'Firmada' : 'Falta la firma del gerente'}</Pill></h3>
      <dl className="dl">
        {p.sucursal && <><dt>Sucursal</dt><dd>{p.sucursal}</dd></>}
        <dt>Unidad</dt><dd>{[p.unidad.marca, p.unidad.modelo, p.unidad.version].filter(Boolean).join(' ')}{p.unidad.color1 ? ` · ${p.unidad.color1}` : ''}{p.unidad.stockTipo === '0km' ? ` · interno ${p.unidad.interno}` : p.unidad.stockTipo === 'Usado' ? ` · ${p.unidad.dominio}` : ' · cargada a mano'}</dd>
        <dt>Precio</dt><dd>lista {pesos(p.precioLista)} · descuento {pesos(p.descuento)} · <b>venta {pesos(p.precioVenta)}</b></dd>
        <dt>Forma de pago</dt><dd>{[['contadoInmediato', 'contado'], ['contadoAlRetirar', 'al retirar'], ['usado', 'usado'], ['financiacion', 'financiación'], ['tarjeta', 'tarjetas'], ['cheques', 'cheques'], ['otros', 'otros']].filter(([k]) => Number(p.pagos[k]) > 0).map(([k, l]) => `${l} ${pesos(p.pagos[k])}`).join(' · ')}{p.pagos.observacion ? ` · ${p.pagos.observacion}` : ''}</dd>
        {p.usadoEntregado && <><dt>Usado que entrega</dt><dd>{p.usadoEntregado.marca} {p.usadoEntregado.modelo} · {p.usadoEntregado.dominio}</dd></>}
        <dt>Vendedores</dt><dd>{p.vendedores.map((x) => x.nombre).join(' y ')}</dd>
        <dt>Gastos</dt><dd>{pesos(p.totalGastos)} · patenta {p.patenta === 'Cliente' ? 'el cliente' : 'la concesionaria'}{p.gastos.observacion ? ` · ${p.gastos.observacion}` : ''}</dd>
        <dt>Total a pagar</dt><dd><b>{pesos(p.totalAPagar)}</b></dd>
        {p.financiacion && <><dt>Financiación</dt><dd>{p.financiacion.entidad}{p.financiacion.cuotas ? ` · ${p.financiacion.cuotas} cuotas` : ''}</dd></>}
      </dl>
      <h4 className="sub-tit">Observaciones</h4>
      <ul className="pv-notas">
        {p.observaciones && <li><b>{p.autor}</b> <span className="muted">al cargarla</span><br />{p.observaciones}</li>}
        {(p.notas || []).map((x) => <li key={x.fecha}><b>{x.autor}</b> <span className="muted">({x.rol}) · {fechaHora(x.fecha)}</span><br />{x.texto}</li>)}
        {!p.observaciones && !p.notas?.length && <li className="muted">Sin observaciones.</li>}
      </ul>
      <form className="pv-nota" onSubmit={(e) => { e.preventDefault(); observar.ejecutar(); }}>
        <textarea value={nota} onChange={(e) => setNota(e.target.value)} maxLength={1000} placeholder="Escribí una observación (queda con tu nombre en el historial)" aria-label="Nueva observación" />
        <button className="btn sm" disabled={observar.enviando || nota.trim().length < 2}>Agregar observación</button>
      </form>
      <ErrorMsg error={observar.error} />
      <h4 className="sub-tit">Firma</h4>
      <div className="pv-firmas">
        {p.firmas.map((f) => (
          <div key={f.sector} className={`pv-firma ${f.usuario ? 'firmada' : ''}`}>
            <span className="pv-sector">Firma del {f.sector.toLowerCase()}</span>
            {f.usuario ? <span>✔ Firmó {f.usuario}<small>{fechaHora(f.fecha)}</small></span>
              : f.puedeFirmar ? <button type="button" className="btn sm" disabled={firmar.enviando} onClick={() => firmar.ejecutar(f.sector)}>Firmar</button>
                : <span className="muted">Pendiente</span>}
          </div>
        ))}
      </div>
      <ErrorMsg error={firmar.error} />
      <div className="acciones-chicas">
        <button type="button" className="btn sm ghost" onClick={() => setModal('hoja')}>Ver e imprimir hoja</button>
        {puedeEditar && <button type="button" className="btn sm ghost" onClick={() => setModal('editar')}>Corregir preventa</button>}
      </div>
      {modal === 'hoja' && <HojaPreventa p={p} titulares={datos.titulares || []} cliente={cliente} onCerrar={() => setModal(null)} />}
      {modal === 'editar' && <EditarPreventa cliente={cliente} previa={p} onCerrar={() => setModal(null)} onListo={() => { setModal(null); avisar?.('Preventa corregida. Si estaba firmada, el gerente tiene que volver a firmar.'); recargar(); }} />}
    </div>
  );
}
