// The sample invoice the film photographs: Scena Pro's second instalment (SCP 0442), the same document tools/make-demo-docs.mjs
// writes, rendered as a page image. Every company, tax ID and number is invented (the demo's suppliers).
import { createRequire } from 'module'; const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BUYER = { name: 'Festival Costinești SRL', cui: 'RO37215661', addr: 'Str. Faleza Nord 1, Costinești, Constanța' };
const fmt = (n) => n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = new Date();
const d = (days) => { const x = new Date(today); x.setDate(x.getDate() + days); return x.toLocaleDateString('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric' }); };
const css = `html{background:#fff} body{background:#fff;font:13px/1.45 Georgia,serif;color:#1d1d1d;margin:48px 56px} h1{font:700 22px Arial,sans-serif;margin:0 0 4px} .row{display:flex;justify-content:space-between;gap:24px}
  .box{border:1px solid #999;padding:10px 12px;width:46%} table{width:100%;border-collapse:collapse;margin-top:18px} th,td{border:1px solid #999;padding:6px 8px;text-align:left}
  td.n,th.n{text-align:right} .tot{margin-top:12px;margin-left:auto;width:46%} .tot td{border:0;padding:3px 0} .muted{color:#555;font-size:12px}`;
const sup = 'Scena Pro SRL', cui = 'RO39182749', regcom = 'J13/1842/2016', addr = 'Str. Industrială 14, Constanța', cur = 'EUR', vat = 21;
const items = [{ what: 'A doua tranșă (40%) conform contractului: Main Stage și Stage B, închiriere, montaj și demontaj', qty: 1, price: 246400 }];
const net = items.reduce((a, i) => a + i.qty * i.price, 0), tva = Math.round(net * vat) / 100;
const html = `<style>${css}</style><div class="row"><div><h1 id="f-sup">${sup}</h1><div class="muted" id="f-cui">CUI ${cui} · ${regcom}<br>${addr}</div></div>
  <div style="text-align:right"><h1>FACTURĂ</h1><div id="f-no">Seria SCP nr. 0442</div><div id="f-date">Data emiterii: ${d(-1)}</div><div id="f-due">Data scadenței: ${d(29)}</div></div></div>
  <div class="row" style="margin-top:22px"><div class="box"><b>Furnizor</b><br>${sup}<br>CUI ${cui}<br>${addr}</div><div class="box" id="f-buyer"><b>Cumpărător</b><br>${BUYER.name}<br>CUI ${BUYER.cui}<br>${BUYER.addr}</div></div>
  <table id="f-items"><tr><th>Nr.</th><th>Denumire</th><th class="n">Cant.</th><th class="n">Preț unitar (${cur})</th><th class="n">Valoare (${cur})</th></tr>
  ${items.map((i, k) => `<tr><td>${k + 1}</td><td>${i.what}</td><td class="n">${i.qty}</td><td class="n">${fmt(i.price)}</td><td class="n">${fmt(i.qty * i.price)}</td></tr>`).join('')}</table>
  <table class="tot"><tr id="f-net"><td>Total fără TVA</td><td class="n">${fmt(net)} ${cur}</td></tr><tr id="f-vat"><td>TVA ${vat}%</td><td class="n">${fmt(tva)} ${cur}</td></tr><tr id="f-total"><td><b>Total de plată</b></td><td class="n"><b>${fmt(net + tva)} ${cur}</b></td></tr></table>
  <div style="height:300px"></div><div class="muted" style="text-align:center">Factură circulă fără semnătură și ștampilă conform art. 319 alin. (29) din Codul fiscal.</div>`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
await p.setContent(html); await p.waitForTimeout(300);
const rects = {};
for (const id of ['f-sup', 'f-cui', 'f-no', 'f-date', 'f-due', 'f-buyer', 'f-items', 'f-net', 'f-vat', 'f-total']) { const r = await p.locator('#' + id).boundingBox(); rects[id] = r; }
await p.screenshot({ path: '../shots/invoice_scp0442.png' });
(await import('node:fs')).writeFileSync('../shots/invoice_scp0442.json', JSON.stringify({ w: 794, h: 1123, rects, net, tva, total: net + tva, issued: d(-1), due: d(29) }, null, 1));
await b.close(); console.log('ok', net, tva, net + tva);
