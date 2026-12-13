// Tickets sold through the festival's own provider (EPS): what was imported, and the import itself. The person picks the
// export file (CSV, as EPS and Excel save it), UAN matches its columns to its own fields (the person can change any match),
// shows the first rows as they will be read, then sends them in parts of 2.000 to console_ticket_import (migration 022),
// which adds new barcodes, updates changed ones (holder, birth date, type, price, a refund) and lists the rows it refused.
import { rpc, esc, eur, num, ro, fmtDate, toast, errText, modal, $, $$, tr } from '../lib.js';

const FIELDS = [
  ['order_ref', tr('Comandă'), true, ['comanda', 'nr comanda', 'numar comanda', 'id comanda', 'order', 'order id', 'order number', 'order ref']],
  ['barcode', tr('Cod bilet'), true, ['cod bilet', 'cod de bare', 'barcode', 'cod', 'ticket code', 'serie bilet', 'cod qr']],
  ['type', tr('Tip bilet'), true, ['tip bilet', 'tip', 'categorie', 'ticket type', 'abonament', 'produs']],
  ['price', tr('Preț'), true, ['pret', 'pret bilet', 'valoare', 'suma', 'price', 'amount']],
  ['sold_at', tr('Data comenzii'), false, ['data comenzii', 'data comanda', 'data achizitiei', 'data platii', 'data', 'order date', 'date']],
  ['holder', tr('Titular'), false, ['titular', 'nume titular', 'participant', 'holder', 'nume']],
  ['dob', tr('Data nașterii'), false, ['data nasterii', 'data de nastere', 'birth date', 'date of birth', 'dob']],
  ['buyer', tr('Cumpărător'), false, ['cumparator', 'nume cumparator', 'client', 'buyer']],
  ['status', tr('Stare'), false, ['status', 'stare', 'state']],
];
const ERR = { missing: tr('lipsește comanda, codul sau tipul'), bad_price: tr('preț greșit'), bad_date: tr('dată greșită') };
const PART = 2000;

// ---------------------------------------------------------------- reading the file
const plain = (h) => String(h || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [';', ',', '\t'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return { sep, head: rows[0] || [], rows: rows.slice(1) };
}
// "1.234,50", "179,00", "179" → "1234.50"
const money = (v) => { let x = String(v || '').replace(/[\s€]|lei|ron/gi, ''); if (/,\d{1,2}$/.test(x)) x = x.replace(/\./g, '').replace(',', '.'); else x = x.replace(/,/g, ''); return x; };
// a wall-clock time in Romania → ISO
function roIso(y, mo, d, h = '00', mi = '00', se = '00') {
  const asUtc = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se));
  const ro = new Date(asUtc.toLocaleString('en-US', { timeZone: 'Europe/Bucharest' }));
  const utc = new Date(asUtc.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(asUtc.getTime() - (ro - utc)).toISOString();
}
function when(v) {
  const s = String(v || '').trim(); if (!s) return '';
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(s) && !isNaN(Date.parse(s))) return new Date(s).toISOString();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return roIso(m[1], m[2], m[3], m[4], m[5], m[6]);
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return roIso(m[3], m[2], m[1], m[4], m[5], m[6]);
  return s; // the database refuses what it can't read, with the line
}
function day(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
const guess = (head) => Object.fromEntries(FIELDS.map(([k, , , names]) => {
  const ph = head.map(plain);
  let i = ph.findIndex((h) => names.includes(h));
  if (i < 0) i = ph.findIndex((h) => names.some((n) => n.length > 3 && h.includes(n)));
  return [k, i];
}));
const toRow = (r, map, line) => ({ line, order_ref: r[map.order_ref] ?? '', barcode: r[map.barcode] ?? '', type: r[map.type] ?? '', price: money(r[map.price]),
  sold_at: map.sold_at >= 0 ? when(r[map.sold_at]) : '', holder: map.holder >= 0 ? r[map.holder] : '', dob: map.dob >= 0 ? day(r[map.dob]) : '',
  buyer: map.buyer >= 0 ? r[map.buyer] : '', status: map.status >= 0 ? r[map.status] : '' });

// ---------------------------------------------------------------- the Bilete section of an edition sold through EPS
export function epsTickets(box, s, d, reload) {
  const k = d.ticketing, last = k.imports[0];
  box.innerHTML = `<div class="card mt">
      <div class="row between" style="gap:8px;flex-wrap:wrap"><div><h3 style="margin:0">${tr`Bilete vândute prin EPS`}</h3>
        <div class="tiny">${last ? tr`Ultimul import: ${esc(fmtDate(last.at))} · ${esc(last.file || '')}` : tr`Niciun import încă.`}</div></div>
        ${k.can_import ? `<label class="btn small dark" for="eps-file" style="cursor:pointer">${tr`Importă exportul EPS`}</label><input type="file" id="eps-file" accept=".csv,text/csv" hidden />` : ''}</div>
      <div class="kpis mt">
        <div class="kpi">${tr`<b>${num(k.tickets)}</b><span>bilete valabile</span>`}</div>
        <div class="kpi">${tr`<b>${num(k.orders)}</b><span>comenzi</span>`}</div>
        <div class="kpi">${tr`<b>${num(k.void)}</b><span>rambursate</span>`}</div>
      </div>
      <div class="scroll mt"><table><tr><th>${tr`Tip`}</th><th class="num">${tr`Preț`}</th><th>${tr`Vândute`}</th></tr>
        ${d.types.map((t) => `<tr><td><b>${esc(t.name)}</b>${t.addon ? ` <span class="tiny">· ${tr`extra`}</span>` : ''}</td><td class="num">${eur(t.price)}</td>
          <td style="min-width:140px"><div class="bar"><i style="width:${t.capacity ? Math.min(100, (t.sold / t.capacity) * 100) : 0}%"></i></div>
            <div class="tiny">${tr`${num(t.sold)} din ${num(t.capacity)}`}</div></td></tr>`).join('')}</table></div>
      <p class="tiny" style="margin:12px 0 0">${tr`Prețurile, tipurile și vânzarea se schimbă în EPS; aici ajung cu fiecare import.`}</p>
    </div>
    ${k.imports.length ? `<div class="card"><h3 style="margin:0">${tr`Importuri`}</h3><div class="scroll mt"><table>
      <tr><th>${tr`Când`}</th><th>${tr`Fișier`}</th><th class="num">${tr`Rânduri`}</th><th class="num">${tr`Noi`}</th><th class="num">${tr`Schimbate`}</th><th class="num">${tr`Erori`}</th><th>${tr`Cine`}</th></tr>
      ${k.imports.map((i) => `<tr><td class="tiny">${esc(fmtDate(i.at, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}</td>
        <td class="small" style="word-break:break-all">${esc(i.file || '')}</td><td class="num">${num(i.rows)}</td><td class="num">${num(i.added)}</td>
        <td class="num">${num(i.updated)}</td><td class="num ${i.errors ? 'bad-ink' : ''}">${num(i.errors)}</td><td class="small">${esc(String(i.by || '').split(' ·')[0])}</td></tr>`).join('')}
      </table></div></div>` : ''}`;
  const f = $('#eps-file', box);
  if (f) f.onchange = () => { const file = f.files[0]; f.value = ''; if (file) readFile(file, s, d, reload); };
}

async function readFile(file, s, d, reload) {
  const text = await file.text();
  const csv = parseCsv(text);
  if (!csv.head.length || !csv.rows.length) { toast(tr('Fișierul nu are rânduri de citit.'), 'bad'); return; }
  const map = guess(csv.head);
  modal(`<h3>${tr`Import din EPS`}</h3>
    <p class="small" style="margin-top:0">${tr`${esc(file.name)} · ${ro(csv.rows.length, 'rând', 'rânduri')}`}</p>
    <div class="scroll"><table class="epsmap"><tr><th>${tr`Câmp`}</th><th>${tr`Coloana din fișier`}</th><th>${tr`Primul rând`}</th></tr>
      ${FIELDS.map(([key, label, req]) => `<tr><td><b>${label}</b>${req ? '' : ` <span class="tiny">${tr`opțional`}</span>`}</td>
        <td><select data-map="${key}"><option value="-1">—</option>${csv.head.map((h, i) => `<option value="${i}" ${map[key] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></td>
        <td class="tiny" data-ex="${key}"></td></tr>`).join('')}</table></div>
    <p class="tiny" id="eps-miss"></p>
    <button class="btn primary block mt" id="eps-go">${tr`Importă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    const cur = () => Object.fromEntries($$('[data-map]', m).map((x) => [x.dataset.map, Number(x.value)]));
    const show = () => {
      const mp = cur(), r0 = toRow(csv.rows[0], mp, 2);
      FIELDS.forEach(([key]) => { $(`[data-ex="${key}"]`, m).textContent = mp[key] >= 0 ? String(key === 'sold_at' && r0.sold_at ? fmtDate(r0.sold_at) : r0[key] || '') : ''; });
      const miss = FIELDS.filter(([key, , req]) => req && mp[key] < 0).map(([, label]) => label);
      $('#eps-miss', m).textContent = miss.length ? tr`Alege coloana pentru: ${miss.join(', ')}.` : '';
      $('#eps-go', m).disabled = miss.length > 0;
      $('#eps-go', m).textContent = tr`Importă ${ro(csv.rows.length, 'rând', 'rânduri')}`;
    };
    $$('[data-map]', m).forEach((x) => x.onchange = show);
    show();
    $('#eps-go', m).onclick = async () => {
      const mp = cur(), btn = $('#eps-go', m);
      btn.disabled = true;
      const all = csv.rows.map((r, i) => toRow(r, mp, i + 2));
      const sum = { added: 0, updated: 0, unchanged: 0, errors: [] };
      let imp = null;
      for (let i = 0; i < all.length; i += PART) {
        btn.textContent = tr`Se importă… ${num(Math.min(i + PART, all.length))} din ${num(all.length)}`;
        const r = await rpc('console_ticket_import', { p_session: s.session, p_slug: d.event.slug, p_rows: all.slice(i, i + PART), p_file: file.name, p_import: imp });
        if (!r.ok) { toast(errText(r), 'bad'); btn.disabled = false; show(); return; }
        imp = r.import; sum.added += r.added; sum.updated += r.updated; sum.unchanged += r.unchanged; sum.errors.push(...r.errors);
      }
      close();
      modal(`<h3>${tr`Import gata`}</h3>
        <div class="kpis"><div class="kpi">${tr`<b>${num(sum.added)}</b><span>bilete noi</span>`}</div><div class="kpi">${tr`<b>${num(sum.updated)}</b><span>schimbate</span>`}</div>
          <div class="kpi">${tr`<b>${num(sum.unchanged)}</b><span>la fel</span>`}</div></div>
        ${sum.errors.length ? `<h4>${ro(sum.errors.length, 'rând refuzat', 'rânduri refuzate')}</h4><div class="small">${sum.errors.slice(0, 12).map((x) => tr`Rândul ${x.row}: ${ERR[x.error] || x.error}`).join('<br>')}${sum.errors.length > 12 ? tr`<br>și încă ${num(sum.errors.length - 12)}.` : ''}</div>` : ''}
        <button class="btn primary block mt" data-close>${tr`Gata`}</button>`);
      reload();
    };
  });
}

// ---------------------------------------------------------------- how an edition sells, while it has no sales
export function sourceCard(box, s, d, reload) {
  const k = d.ticketing;
  if (!k || !k.can_switch) return;
  const el = document.createElement('div');
  el.innerHTML = `<div class="card"><h3 style="margin:0">${tr`Unde se vând biletele`}</h3>
    <div class="seg mt" id="src">${[['own', tr('Pe New Horizon'), tr('Vânzarea, coada și revânzarea, aici')], ['eps', tr('Prin EPS'), tr('Biletele vin din exportul EPS')]]
      .map(([v, l, sub]) => `<button data-src="${v}" class="${k.ticketing === v ? 'on' : ''}"><b>${l}</b><span>${sub}</span></button>`).join('')}</div>
    <p class="tiny" style="margin:8px 0 0">${tr`Se poate schimba cât timp ediția nu are nicio vânzare.`}</p></div>`;
  box.appendChild(el);
  $$('[data-src]', el).forEach((b) => b.onclick = async () => {
    if (b.dataset.src === k.ticketing) return;
    const r = await rpc('console_ticketing_set', { p_session: s.session, p_slug: d.event.slug, p_source: b.dataset.src });
    toast(r.ok ? tr('Salvat.') : errText(r), r.ok ? 'ok' : 'bad');
    if (r.ok) reload();
  });
}
