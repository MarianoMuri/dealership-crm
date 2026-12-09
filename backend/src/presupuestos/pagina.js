/**
 * Página del presupuesto que ve el cliente (link /p/:token), con los datos de la concesionaria.
 * HTML armado en el servidor: no necesita el frontend del CRM y carga rápido en el celular.
 * Sin precios en la página: los montos van en las condiciones comerciales que escribe el vendedor.
 */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pesos = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 })}`;
const fecha = (d) => new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(`${d}T12:00:00Z`));
const soloDigitos = (t) => String(t || '').replace(/\D/g, '');
const parrafos = (t) => esc(t).split(/\n+/).filter((l) => l.trim()).map((l) => `<p>${l}</p>`).join('');
const iniciales = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');
const ETIQUETA = { '0km': '0 km', Usado: 'Usado', 'Plan de Ahorro': 'Plan de ahorro' };

function pagina({ presupuesto: p, cliente, vendedor, concesionaria: k, vigente, foto }, { nonce, token }) {
  const titulo = p.items[0]?.unidad || `Presupuesto ${p.numero}`;
  const otras = p.items.slice(1);
  const whatsapp = soloDigitos(vendedor?.telefono || k.whatsapp);
  const saludo = encodeURIComponent(`Hola${vendedor ? ` ${vendedor.nombre.split(' ')[0]}` : ''}, vi el presupuesto ${p.numero} y quería consultarte.`);
  const u = p.usadoCliente;
  const datosK = [k.direccion, k.telefono && `Tel. ${k.telefono}`, k.email, k.web].filter(Boolean);
  const emitido = new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(p.createdAt));
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#0f172a">
<title>${esc(titulo)} · ${esc(k.nombre)}</title>
<style nonce="${nonce}">
:root{--tinta:#0f172a;--suave:#64748b;--linea:#e2e8f0;--fondo:#f1f5f9;--acento:#2563eb;--wa:#16a34a}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:Inter,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:var(--fondo);color:var(--tinta);font-size:15px;line-height:1.5}
.top{background:#fff;border-bottom:1px solid var(--linea)}
.top .in{max-width:1120px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;gap:14px}
.top img{height:40px;max-width:180px;object-fit:contain}.top .nom{font-weight:700;font-size:17px}
.top .num{margin-left:auto;color:var(--suave);font-size:13px;text-align:right}
.pag{max-width:1120px;margin:0 auto;padding:24px 20px 40px;display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:24px;align-items:start}
.card{background:#fff;border-radius:18px;box-shadow:0 1px 2px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.06);overflow:hidden}
.foto{aspect-ratio:16/10;background:linear-gradient(180deg,#fff 0%,#f8fafc 100%);display:flex;align-items:center;justify-content:center;padding:24px}
.foto img{max-width:100%;max-height:100%;object-fit:contain;border-radius:10px}
.foto.logo img{max-height:42%;max-width:70%;border-radius:0}.foto .nomk{font-size:44px;font-weight:800;color:#cbd5e1;letter-spacing:-.02em}
.info{padding:24px 28px 28px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:4px 12px;font-size:13px;font-weight:600;background:#eff6ff;color:#1d4ed8}
.chip.ok{background:#ecfdf5;color:#047857}.chip.mal{background:#fef2f2;color:#b91c1c}
h1{margin:0;font-size:32px;line-height:1.15;letter-spacing:-.02em}
.para{color:var(--suave);margin-top:6px}
.otras{margin:18px 0 0;padding:0;list-style:none;display:grid;gap:8px}
.otras li{border:1px solid var(--linea);border-radius:12px;padding:10px 14px;font-weight:600}
.otras-t{margin-top:20px;font-size:13px;color:var(--suave);font-weight:600}
.datos{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:22px}
.dato{background:#f8fafc;border-radius:12px;padding:12px 14px}.dato .et{font-size:12px;color:var(--suave);text-transform:uppercase;letter-spacing:.04em}.dato .v{font-weight:600;margin-top:2px}
.sec{padding:22px 24px}.sec h2{margin:0 0 10px;font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--suave)}
.sec p{margin:0 0 6px}.cond-com p{font-size:16px;font-weight:500}.cond-gen p{font-size:13px;color:var(--suave)}
.vend{display:flex;align-items:center;gap:14px}.avatar{width:52px;height:52px;border-radius:50%;background:var(--tinta);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:18px;flex:none}
.vend .et{font-size:12px;color:var(--suave)}.vend .nom{font-size:18px;font-weight:700}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;border-radius:12px;padding:13px;margin-top:10px;font-weight:600;border:1px solid var(--linea);color:var(--tinta);background:#fff;font:inherit;font-weight:600;width:100%;cursor:pointer}
.btn.wa{background:var(--wa);border-color:var(--wa);color:#fff;margin-top:16px}
.btn svg{width:18px;height:18px}
.k{text-align:center}.k img{max-width:200px;max-height:70px;object-fit:contain}.k .nom{font-weight:700;margin-top:8px}.k .dat{color:var(--suave);font-size:13px;margin-top:4px}
.col{display:grid;gap:24px}
.pie{text-align:center;color:var(--suave);font-size:12px;padding-bottom:90px}
.barra{display:none}
@media (max-width:900px){
 .pag{grid-template-columns:minmax(0,1fr);padding:14px 12px 24px;gap:14px}.col{gap:14px}
 .info{padding:18px}h1{font-size:25px}.sec{padding:18px}.top .in{padding:10px 14px}.top img{height:32px}.top .nom{font-size:15px}
 .barra{display:flex;position:fixed;left:0;right:0;bottom:0;padding:10px 12px calc(10px + env(safe-area-inset-bottom));background:rgba(255,255,255,.96);border-top:1px solid var(--linea);gap:8px;z-index:5}
 .barra .btn{margin:0}.barra .btn.wa{flex:2}.barra .btn.imp{flex:1}
 .solo-pc{display:none}
}
@media print{body{background:#fff}.barra,.solo-pc,.btn{display:none!important}.card{box-shadow:none;border:1px solid var(--linea);break-inside:avoid}.pag{grid-template-columns:1fr 300px;padding:12px 0}.pie{padding:0}}
</style></head><body>
<header class="top"><div class="in">
 ${k.logo ? `<img src="${esc(k.logo)}" alt="${esc(k.nombre)}">` : `<span class="nom">${esc(k.nombre)}</span>`}
 <div class="num">Presupuesto ${esc(p.numero)}<br>${esc(emitido)}</div>
</div></header>
<div class="pag">
 <main class="col">
  <section class="card">
   ${foto ? `<div class="foto"><img src="${esc(foto)}" alt="${esc(titulo)}"></div>`
    : `<div class="foto logo">${k.logo ? `<img src="${esc(k.logo)}" alt="${esc(k.nombre)}">` : `<span class="nomk">${esc(k.nombre)}</span>`}</div>`}
   <div class="info">
    <div class="chips">
     <span class="chip">${esc(ETIQUETA[p.unidadTipo] || p.unidadTipo)}</span>
     ${vigente ? `<span class="chip ok">Vigente hasta el ${fecha(p.validoHasta)}</span>` : `<span class="chip mal">Venció el ${fecha(p.validoHasta)}</span>`}
    </div>
    <h1>${esc(titulo)}</h1>
    <div class="para">Preparado para ${esc(cliente.nombre)}${vigente ? '' : ' · Pedile al vendedor un presupuesto actualizado.'}</div>
    ${otras.length ? `<div class="otras-t">También te presupuestamos</div><ul class="otras">${otras.map((i) => `<li>${esc(i.unidad)}</li>`).join('')}</ul>` : ''}
    ${p.anticipo || u ? `<div class="datos">
     ${p.anticipo ? `<div class="dato"><div class="et">Anticipo</div><div class="v">${pesos(p.anticipo)}</div></div>` : ''}
     ${u ? `<div class="dato"><div class="et">Tu auto actual</div><div class="v">${esc([u.marca, u.modelo, u.anio].filter(Boolean).join(' '))}${u.dominio ? ` · ${esc(u.dominio)}` : ''}</div><div class="para" style="margin:0;font-size:13px">${u.permuta ? 'Lo entregás como parte de pago' : 'No lo entregás'}</div></div>` : ''}
    </div>` : ''}
   </div>
  </section>
  ${p.observaciones ? `<section class="card sec cond-com"><h2>Condiciones comerciales</h2>${parrafos(p.observaciones)}</section>` : ''}
  <section class="card sec cond-gen"><h2>Condiciones generales</h2>${parrafos(k.condicionesGenerales)}</section>
 </main>
 <aside class="col">
  ${vendedor ? `<section class="card sec">
   <div class="vend"><div class="avatar">${esc(iniciales(vendedor.nombre))}</div><div><div class="et">Tu vendedor</div><div class="nom">${esc(vendedor.nombre)}</div></div></div>
   ${whatsapp ? `<a class="btn wa" href="https://wa.me/${whatsapp}?text=${saludo}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.6-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>Escribile por WhatsApp</a>` : ''}
   ${vendedor.telefono ? `<a class="btn solo-pc" href="tel:+${soloDigitos(vendedor.telefono)}">📞 ${esc(vendedor.telefono)}</a>` : ''}
   ${vendedor.email ? `<a class="btn" href="mailto:${esc(vendedor.email)}?subject=${encodeURIComponent(`Presupuesto ${p.numero}`)}">✉️ ${esc(vendedor.email)}</a>` : ''}
  </section>` : ''}
  <section class="card sec k">
   ${k.logo ? `<img src="${esc(k.logo)}" alt="${esc(k.nombre)}">` : ''}
   <div class="nom">${esc(k.nombre)}</div>
   ${datosK.length ? `<div class="dat">${datosK.map(esc).join('<br>')}</div>` : ''}
   <button type="button" class="btn solo-pc" id="imprimir">🖨 Imprimir o guardar en PDF</button>
  </section>
 </aside>
</div>
<div class="pie">${esc(k.nombre)}</div>
<div class="barra">
 ${whatsapp ? `<a class="btn wa" href="https://wa.me/${whatsapp}?text=${saludo}" target="_blank" rel="noopener">Escribile al vendedor</a>` : ''}
 <button type="button" class="btn imp" id="imprimir2">PDF</button>
</div>
<script nonce="${nonce}">
(function(){
  ['imprimir','imprimir2'].forEach(function(id){ var b=document.getElementById(id); if (b) b.addEventListener('click', function(){ window.print(); }); });
  var q = new URLSearchParams(location.search);
  if (q.get('imprimir') === '1') { window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 300); }); return; }
  // No cuenta cuando lo abre alguien del CRM (vendedor, gerencia) desde su compu.
  var delCrm = false; try { delCrm = !!localStorage.getItem('crm.refresh'); } catch (e) {}
  if (delCrm) return;
  setTimeout(function(){ fetch('/p/${esc(token)}/visto', { method: 'POST' }).catch(function(){}); }, 1500);
})();
</script>
</body></html>`;
}

function noEncontrado() {
  return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Presupuesto no encontrado</title></head><body style="font-family:sans-serif;padding:40px;text-align:center;color:#333"><h1>Presupuesto no encontrado</h1><p>El link no es válido. Pedile a tu vendedor que te lo envíe de nuevo.</p></body></html>';
}

module.exports = { pagina, noEncontrado };
