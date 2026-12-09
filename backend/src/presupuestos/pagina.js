/**
 * Página del presupuesto que ve el cliente (link /p/:token), con los datos de la concesionaria como en Tecnom.
 * HTML armado en el servidor: no necesita el frontend del CRM y carga rápido en el celular.
 */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pesos = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 })}`;
const fecha = (d) => new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${d}T12:00:00Z`));
const soloDigitos = (t) => String(t || '').replace(/\D/g, '');
const parrafos = (t) => esc(t).split(/\n+/).filter((l) => l.trim()).map((l) => `<p>${l}</p>`).join('');

function pagina({ presupuesto: p, cliente, vendedor, concesionaria: k, vigente, foto }, { nonce, token }) {
  const titulo = p.items.length === 1 ? p.items[0].unidad : `Presupuesto ${p.numero}`;
  const whatsapp = soloDigitos(vendedor?.telefono || k.whatsapp);
  const saludo = encodeURIComponent(`Hola${vendedor ? ` ${vendedor.nombre.split(' ')[0]}` : ''}, vi el presupuesto ${p.numero} y quería consultarte.`);
  const u = p.usadoCliente;
  const datosK = [k.direccion, k.telefono && `Tel. ${k.telefono}`, k.email, k.web].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(titulo)} · ${esc(k.nombre)}</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:#eef0f3;color:#1f2430;font-size:15px}
.pag{max-width:1180px;margin:0 auto;padding:16px;display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:16px}
.card{background:#fff;border:1px solid #dde1e7;border-radius:6px;overflow:hidden}
.banda{background:#7a7d82;color:#fff;padding:22px 24px}.banda h1{margin:0;font-size:30px;line-height:1.15}.banda .sub{opacity:.9;margin-top:6px}
.cuerpo{padding:18px 24px}
.foto{background:#fff;border-bottom:1px solid #eceff3;display:flex;align-items:center;justify-content:center;height:380px;padding:16px}
.foto img{max-width:100%;max-height:100%;object-fit:contain}.foto.logo img{max-height:150px}.foto .nomk{font-size:40px;font-weight:800;color:#5b616b}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #eceff3;vertical-align:top}th{font-size:13px;color:#6b7280;font-weight:600}
td.n,th.n{text-align:right;white-space:nowrap}.total{font-weight:700}
.estado{display:inline-block;border-radius:12px;padding:3px 10px;font-size:13px;font-weight:600}.vig{background:#e5f4e8;color:#24733a}.venc{background:#fde7e5;color:#b3261e}
.dl{display:grid;grid-template-columns:170px 1fr;gap:6px 12px;margin:0}.dl dt{color:#6b7280}.dl dd{margin:0}
h2{font-size:15px;margin:0;padding:12px 18px;background:#f6f7f9;border-bottom:1px solid #e5e8ec;font-weight:600}
.marca{padding:16px 18px;text-align:center}.marca img{max-width:100%;max-height:90px}.marca .nom{font-size:22px;font-weight:800;margin-top:6px}.marca .dat{color:#6b7280;font-size:13px;margin-top:6px;line-height:1.5}
.vend{padding:16px 18px}.vend .et{color:#6b7280;font-size:13px}.vend .nom{font-size:18px;font-weight:700;margin:2px 0 12px}
.btn{display:block;text-align:center;text-decoration:none;border-radius:5px;padding:11px;margin-top:8px;font-weight:600;border:1px solid #c9ced6;color:#1f2430;background:#fff}
.btn.pri{background:#3d72b4;border-color:#3d72b4;color:#fff}
.cond{padding:14px 18px;white-space:normal}.cond p{margin:0 0 6px}
.acciones{max-width:1180px;margin:0 auto;padding:0 16px 20px;display:flex;gap:10px;justify-content:flex-end}
.acciones button{font:inherit;padding:10px 16px;border-radius:5px;border:1px solid #c9ced6;background:#fff;cursor:pointer}
.pie{color:#8a909a;font-size:12px;text-align:center;padding:0 0 24px}
@media (max-width:860px){.foto{height:240px}.foto .nomk{font-size:28px}.pag{display:flex;flex-direction:column;padding:10px}.pag>main,.pag>aside{display:contents}.o-marca{order:0}.o-presu{order:1}.o-vend{order:2}.o-com{order:3}.o-gen{order:4}.pag .card{margin-top:0!important}.banda{padding:18px}.banda h1{font-size:22px}.cuerpo{padding:14px}.dl{grid-template-columns:1fr}.dl dt{margin-top:6px}.acciones{padding:0 10px 16px}.acciones button{width:100%}
 thead{display:none}table,tbody,tr,td{display:block;width:100%}tr{border:1px solid #eceff3;border-radius:6px;margin-bottom:10px;padding:4px 0}td{border:0;padding:6px 12px;display:flex;justify-content:space-between;gap:12px}td::before{content:attr(data-et);color:#6b7280;font-size:13px;text-align:left}td.uni{font-weight:700;display:block}td.uni::before{content:none}}
@media print{body{background:#fff}.acciones,.btn,.pie{display:none}.pag{grid-template-columns:1fr 280px;padding:0}.card{break-inside:avoid}}
</style></head><body>
<div class="pag">
 <main>
  <div class="card o-presu">
   <div class="banda"><h1>${esc(titulo)}</h1><div class="sub">Presupuesto ${esc(p.numero)} · para ${esc(cliente.nombre)}</div></div>
   ${foto ? `<div class="foto"><img src="${esc(foto)}" alt="${esc(titulo)}"></div>`
    : `<div class="foto logo">${k.logo ? `<img src="${esc(k.logo)}" alt="${esc(k.nombre)}">` : `<span class="nomk">${esc(k.nombre)}</span>`}</div>`}
   <div class="cuerpo">
    <p><span class="estado ${vigente ? 'vig' : 'venc'}">${vigente ? `Válido hasta el ${fecha(p.validoHasta)}` : `Venció el ${fecha(p.validoHasta)}`}</span>
    ${vigente ? '' : ' <span>Pedile al vendedor un presupuesto actualizado.</span>'}</p>
    <table><thead><tr><th>${p.unidadTipo === 'Plan de Ahorro' ? 'Plan' : 'Unidad'} (${esc(p.unidadTipo)})</th><th class="n">Precio de lista</th>${p.tomaUsado ? '<th class="n">Toma de tu usado</th>' : ''}<th class="n">A pagar</th>${p.anticipo ? '<th class="n">Saldo</th>' : ''}</tr></thead><tbody>
    ${p.items.map((i) => `<tr><td class="uni">${esc(i.unidad)}</td><td class="n" data-et="Precio de lista">${pesos(i.precio)}</td>${p.tomaUsado ? `<td class="n" data-et="Toma de tu usado">− ${pesos(p.tomaUsado)}</td>` : ''}<td class="n total" data-et="A pagar">${pesos(i.aPagar)}</td>${p.anticipo ? `<td class="n" data-et="Saldo">${pesos(i.saldo)}</td>` : ''}</tr>`).join('')}
    </tbody></table>
    <dl class="dl" style="margin-top:16px">
     ${p.formaPago ? `<dt>Tipo de operación</dt><dd>${esc(p.formaPago)}</dd>` : ''}
     ${p.anticipo ? `<dt>Anticipo</dt><dd>${pesos(p.anticipo)}</dd>` : ''}
     ${u ? `<dt>Tu unidad actual</dt><dd>${esc([u.marca, u.modelo, u.anio].filter(Boolean).join(' '))}${u.dominio ? ` (${esc(u.dominio)})` : ''}${u.km != null ? ` · ${Number(u.km).toLocaleString('es-AR')} km` : ''} · ${u.permuta ? 'la entregás como parte de pago' : 'no la entregás'}</dd>` : ''}
     <dt>Fecha</dt><dd>${esc(new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short' }).format(new Date(p.createdAt)))}</dd>
    </dl>
   </div>
  </div>
  <div class="card o-gen" style="margin-top:16px"><h2>Condiciones generales</h2><div class="cond">${parrafos(k.condicionesGenerales)}</div></div>
 </main>
 <aside>
  <div class="card o-marca"><div class="marca">${k.logo ? `<img src="${esc(k.logo)}" alt="${esc(k.nombre)}">` : ''}<div class="nom">${esc(k.nombre)}</div>${datosK.length ? `<div class="dat">${datosK.map(esc).join('<br>')}</div>` : ''}</div></div>
  ${vendedor ? `<div class="card o-vend" style="margin-top:16px"><div class="vend"><div class="et">Vendedor:</div><div class="nom">${esc(vendedor.nombre)}</div>
   ${whatsapp ? `<a class="btn pri" href="https://wa.me/${whatsapp}?text=${saludo}" target="_blank" rel="noopener">Responder al vendedor por WhatsApp</a>` : ''}
   ${vendedor.telefono ? `<a class="btn" href="tel:+${soloDigitos(vendedor.telefono)}">${esc(vendedor.telefono)}</a>` : ''}
   ${vendedor.email ? `<a class="btn" href="mailto:${esc(vendedor.email)}?subject=${encodeURIComponent(`Presupuesto ${p.numero}`)}">${esc(vendedor.email)}</a>` : ''}
  </div></div>` : ''}
  ${p.observaciones ? `<div class="card o-com" style="margin-top:16px"><h2>Condiciones comerciales</h2><div class="cond">${parrafos(p.observaciones)}</div></div>` : ''}
 </aside>
</div>
<div class="acciones"><button type="button" id="imprimir">🖨 Imprimir o guardar en PDF</button></div>
<div class="pie">${esc(k.nombre)}</div>
<script nonce="${nonce}">
(function(){
  document.getElementById('imprimir').addEventListener('click', function(){ window.print(); });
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
