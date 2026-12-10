/**
 * Página de la encuesta de venta que abre el cliente (link /e/:token). HTML armado en el servidor,
 * sin JavaScript: un formulario común que se ve bien en el celular.
 */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iniciales = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');

function marco({ titulo, k, nonce, cuerpo }) {
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#1d4ed8">
<title>${esc(titulo)} · ${esc(k.nombre)}</title>
<style nonce="${nonce}">
:root{--azul:#1d4ed8;--borde:#e2e8f0;--texto:#0f172a;--suave:#64748b;--fondo:#eef2f7}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:Inter,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:var(--fondo);color:var(--texto);line-height:1.45}
.hoja{max-width:680px;margin:20px auto;padding:0 14px 40px}
.caja{background:#fff;border:1px solid var(--borde);border-radius:14px;margin-top:12px}
.cab{overflow:hidden;margin-top:0}.franja{height:10px;background:var(--azul)}
.cab-in{padding:18px 22px;display:flex;gap:14px;align-items:center}
.logo{width:52px;height:52px;border-radius:12px;background:#0f172a;color:#fff;display:grid;place-items:center;font-weight:800;font-size:20px;flex:none;overflow:hidden}
.logo.img{width:auto;max-width:130px;height:52px;background:#fff;border:1px solid var(--borde);padding:6px}.logo img{height:100%;max-width:118px;object-fit:contain}
h1{font-size:20px;margin:0 0 2px}.sub{color:var(--suave);font-size:14px;margin:0}
.hola{padding:16px 22px;font-size:15px}.hola b{color:var(--azul)}
fieldset{border:0;margin:0;padding:18px 22px}
legend{font-size:16px;font-weight:600;padding:0;margin-bottom:8px;float:left;width:100%}legend+*{clear:both}.req{color:#dc2626}
.ayuda{color:var(--suave);font-size:13px;margin:0 0 12px}
.ops{display:grid;gap:6px}.ops.once{grid-template-columns:repeat(11,minmax(0,1fr))}.ops.cinco{grid-template-columns:repeat(5,minmax(0,1fr));max-width:360px}.ops.dos{grid-template-columns:repeat(2,110px)}
.ops label{position:relative}
.ops input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}
.ops span{display:block;text-align:center;border:1px solid var(--borde);background:#f8fafc;border-radius:10px;padding:10px 0;font-size:15px;font-weight:600;cursor:pointer}
.ops input:checked+span{background:var(--azul);color:#fff;border-color:var(--azul)}
.ops input:focus-visible+span{outline:3px solid #93c5fd}
.extremos{display:flex;justify-content:space-between;font-size:12px;color:var(--suave);margin-top:6px}
textarea{width:100%;min-height:90px;border:1px solid var(--borde);border-radius:10px;padding:10px;font:inherit;resize:vertical}
.enviar{margin-top:16px;width:100%;border:0;background:var(--azul);color:#fff;font-size:16px;font-weight:700;border-radius:12px;padding:14px;cursor:pointer}
.error{background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;border-radius:12px;padding:12px 16px;margin-top:12px;font-size:14px}
.falta{border-color:#fca5a5}
.fin{text-align:center;padding:36px 22px}.fin .ico{font-size:44px}.fin h2{margin:8px 0 6px}
.pie{text-align:center;color:var(--suave);font-size:12px;margin-top:14px}
@media (max-width:520px){.ops.once{grid-template-columns:repeat(6,minmax(0,1fr))}.ops.dos{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style></head><body><div class="hoja">
<div class="caja cab"><div class="franja"></div><div class="cab-in">
<div class="logo${k.logo ? ' img' : ''}">${k.logo ? `<img src="${esc(k.logo)}" alt="">` : esc(iniciales(k.nombre))}</div>
<div><h1>${esc(titulo)}</h1><p class="sub">${esc(k.nombre)} · te lleva menos de 1 minuto</p></div></div></div>
${cuerpo}
</div></body></html>`;
}

const radios = (nombre, valores, actual, clase) => `<div class="ops ${clase}">${valores.map(([v, t]) => `<label><input type="radio" name="${nombre}" value="${v}"${String(actual) === String(v) ? ' checked' : ''} required><span>${t}</span></label>`).join('')}</div>`;

function formulario({ e, cliente, k, nonce, faltan = [], datos = {} }) {
  const vend = esc(String(e.vendedor || '').split(' ')[0] || 'tu asesor');
  const f = (k2) => (faltan.includes(k2) ? ' falta' : '');
  const val = (k2, def) => (datos[k2] === null || datos[k2] === undefined ? def : datos[k2]);
  const sino = (v) => (v === true ? 'si' : v === false ? 'no' : '');
  const cuerpo = `
<div class="caja hola">Hola <b>${esc(String(cliente.nombre).split(' ')[0])}</b>, gracias por elegirnos para tu <b>${esc(e.unidad || 'unidad')}</b>.<br>Queremos saber cómo fue tu experiencia de compra con <b>${vend}</b>.</div>
${faltan.length ? '<div class="error">Te faltó responder alguna pregunta (marcada en rojo).</div>' : ''}
<form method="post" action="">
<div class="caja${f('experiencia')}"><fieldset><legend>1. ¿Cómo calificarías tu experiencia de compra en ${esc(k.nombre)}? <span class="req">*</span></legend>
<p class="ayuda">0 = muy mala · 10 = excelente</p>
${radios('experiencia', Array.from({ length: 11 }, (_, i) => [i, i]), val('experiencia', ''), 'once')}
<div class="extremos"><span>Muy mala</span><span>Excelente</span></div></fieldset></div>
<div class="caja${f('atencion')}"><fieldset><legend>2. Del 1 al 5, ¿qué tan satisfecho/a estás con la atención de ${vend}? <span class="req">*</span></legend>
<p class="ayuda">1 = nada satisfecho · 5 = muy satisfecho</p>
${radios('atencion', [1, 2, 3, 4, 5].map((i) => [i, i]), val('atencion', ''), 'cinco')}</fieldset></div>
<div class="caja${f('entregaOk')}"><fieldset><legend>3. ¿La entrega fue como te prometieron: fecha, horario y estado de la unidad? <span class="req">*</span></legend>
${radios('entrega', [['si', 'SÍ'], ['no', 'NO']], sino(datos.entregaOk), 'dos')}</fieldset></div>
<div class="caja${f('pagosOk')}"><fieldset><legend>4. ¿Todo lo que pagaste figura en tus recibos? <span class="req">*</span></legend>
${radios('pagos', [['si', 'SÍ'], ['no', 'NO']], sino(datos.pagosOk), 'dos')}</fieldset></div>
<div class="caja"><fieldset><legend>5. ¿Querés dejarnos algún comentario?</legend>
<textarea name="comentario" maxlength="1000" placeholder="Tu comentario (opcional)" aria-label="Comentario">${esc(datos.comentario || '')}</textarea></fieldset></div>
<button class="enviar" type="submit">Enviar</button>
</form>
<p class="pie">Tus respuestas las ve solo la Gerencia de ${esc(k.nombre)}.</p>`;
  return marco({ titulo: 'Encuesta de satisfacción · Venta', k, nonce, cuerpo });
}

const final = ({ k, nonce, ico, titulo, texto }) => marco({ titulo: 'Encuesta de satisfacción · Venta', k, nonce, cuerpo: `<div class="caja fin"><div class="ico">${ico}</div><h2>${esc(titulo)}</h2><p>${esc(texto)}</p></div>` });

module.exports = { formulario, final };
