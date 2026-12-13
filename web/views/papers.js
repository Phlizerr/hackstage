// UAN's invoices and contracts for an edition (migration 034). A document is sent once (a photo or PDF, here or to the Telegram
// bot); the reader reads what is printed on it and the database checks it, finds its order and files it, or keeps it in
// "De verificat" with the reason and the reading prefilled for a person to place. Facturi shows that inbox, the payments due
// (invoices to confirm or pay, contract payments still to be invoiced) and what was paid; Contracte the contracts with their
// payment schedules. The database decides who sees and does what.
import { rpc, esc, eur, num, toast, errText, modal, $, $$, tr, LOCALE, raw } from '../lib.js';
import { download } from './docs-export.js';
import { zipXml } from './docs-io.js';

const first = (n) => String(n || '').split(' ·')[0];
const day = (v) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Bucharest' }) : '');
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' });
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const chip = (m, k) => (m[k] ? `<span class="chip ${m[k][1]}">${m[k][0]}</span>` : '');
const CAP = { reading: [tr('Se citește'), 'sun'], to_place: [tr('De verificat'), 'warn'], waiting: [tr('Așteaptă comanda'), 'warn'], filed: [tr('Pus la locul lui'), 'ok'],
  duplicate: [tr('Deja înregistrată'), ''], discarded: [tr('Pus deoparte'), ''] };
const DUE = { received: [tr('De confirmat'), 'warn'], confirmed: [tr('De plătit'), 'sun'], expected: [tr('Din contract'), ''] };
const DONE = { paid: [tr('Plătită'), 'ok'], rejected: [tr('Respinsă'), 'bad'] };
const KST = { draft: [tr('Ciornă'), 'warn'], pending: [tr('Așteaptă aprobarea'), 'warn'], approved: [tr('Aprobat, de semnat'), 'sun'], signed: [tr('Semnat'), 'ok'], cancelled: [tr('Anulat'), ''] };
const csv = (rows) => rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
const save = (name, rows) => download(name, new Blob([`﻿${csv(rows)}`], { type: 'text/csv;charset=utf-8' }));

async function load(box, s, slug) {
  const r = await rpc('console_invoices', { p_session: s.session, p_slug: slug });
  if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return null; }
  return r;
}

// ---------------------------------------------------------------- sending a document
// a photo is scaled down to 2000 px on its long side (enough to read, much lighter); a PDF goes as it is
async function readFile(file) {
  const asB64 = (blob) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = no; fr.readAsDataURL(blob); });
  if (file.type === 'application/pdf') return { mime: 'application/pdf', name: file.name, data: await asB64(file) };
  // an e-Factura: its XML, or the ZIP the SPV gives (the invoice's XML is taken out of it)
  if (/\.xml$/i.test(file.name) || /xml/.test(file.type)) return { mime: 'application/xml', name: file.name, data: await asB64(file) };
  if (/\.zip$/i.test(file.name) || /zip/.test(file.type)) {
    const x = await zipXml(await file.arrayBuffer());
    if (!x || !x.text) throw new Error('file_type');
    return { mime: 'application/xml', name: x.name, data: await asB64(new Blob([x.text], { type: 'application/xml' })) };
  }
  if (!/^image\//.test(file.type)) throw new Error('file_type');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.86));
    return { mime: 'image/jpeg', name: file.name.replace(/\.\w+$/, '') + '.jpg', data: await asB64(blob) };
  } finally { URL.revokeObjectURL(url); }
}

// opts: { team, depts, myDept, reader } → done(capture) once it is read (or right away when there is no reader)
export function sendDocModal(s, slug, opts, done) {
  const depts = opts.depts || [];
  modal(`<h3>${tr`Trimite o factură sau un contract`}</h3>
    <label class="filedrop" for="sd-f"><input id="sd-f" type="file" accept="image/*,application/pdf,.xml,.zip,application/xml,text/xml"><span id="sd-fn">${tr`Fă o poză, alege un PDF sau XML-ul e-Factura`}</span></label>
    <label>${tr`Ce e`}</label><div class="seg" id="sd-k"><button type="button" class="on" data-k="auto">${tr`Află singur`}</button><button type="button" data-k="invoice">${tr`Factură`}</button><button type="button" data-k="contract">${tr`Contract`}</button></div>
    ${!opts.team && depts.length > 1 ? `<label for="sd-d">${tr`Pentru departamentul`}</label><select id="sd-d">${depts.map((x) => `<option value="${esc(x.id)}" ${x.id === opts.myDept ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
    <p class="tiny" id="sd-h">${opts.reader === undefined ? '' : opts.reader ? tr`UAN citește ce scrie pe document, îl verifică și îl pune pe comanda lui. Ce nu e sigur ajunge la „De verificat”.` : tr`Documentul ajunge la „De verificat”, unde completezi datele.`}</p>
    <button class="btn primary block mt" id="sd-go">${tr`Trimite`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    let kind = 'auto';
    $$('[data-k]', m).forEach((b) => b.onclick = () => { kind = b.dataset.k; $$('[data-k]', m).forEach((x) => x.classList.toggle('on', x === b)); });
    $('#sd-f', m).onchange = () => { const f = $('#sd-f', m).files[0]; $('#sd-fn', m).textContent = f ? f.name : tr('Fă o poză, alege un PDF sau XML-ul e-Factura'); };
    $('#sd-go', m).onclick = async () => {
      const f = $('#sd-f', m).files[0];
      if (!f) return toast(tr('Alege documentul.'), 'bad');
      const go = $('#sd-go', m); go.disabled = true; go.textContent = tr('Se trimite…');
      let file;
      try { file = await readFile(f); } catch { go.disabled = false; go.textContent = tr('Trimite'); return toast(tr('Trimite o poză, un PDF sau XML-ul unei facturi e-Factura.'), 'bad'); }
      const r = await rpc('capture_add', { p_session: s.session, p_slug: slug, p_doc: { ...file, kind, team: opts.team || ($('#sd-d', m) ? $('#sd-d', m).value : '') } });
      if (!r.ok) { go.disabled = false; go.textContent = tr('Trimite'); return toast(errText(r), 'bad'); }
      if (r.same_file) toast(tr('Documentul acesta l-ai mai trimis.'), 'ok');
      // already decided (an e-Factura is filed at once, a known file is what it was): say what happened
      if (r.status !== 'reading') { const x = await rpc('capture_get', { p_session: s.session, p_id: r.id }); close(); return done(r.id, x.ok ? x.capture : undefined); }
      // read while the person waits: usually some seconds
      go.textContent = tr('Se citește…'); $('#sd-h', m).textContent = tr('Citesc documentul. Poți închide: îl găsești la „De verificat”.');
      const t0 = Date.now();
      const poll = async () => {
        if (!m.isConnected) return;
        const x = await rpc('capture_get', { p_session: s.session, p_id: r.id });
        if (x.ok && x.capture.status !== 'reading') { close(); return done(r.id, x.capture); }
        if (Date.now() - t0 > 120000) { close(); return done(r.id); }
        setTimeout(poll, 2000);
      };
      setTimeout(poll, 1500);
    };
  });
}

// what happened, in one line, after a document is read
export function captureToast(c) {
  if (!c) return toast(tr('Documentul e la „De verificat”, în Buget › Facturi.'), 'ok');
  if (c.status === 'filed' && c.filed_on) toast(tr`Factura e pusă pe ${c.filed_on}.`, 'ok');
  else if (c.status === 'filed') toast(tr('Pus la locul lui.'), 'ok');
  else if (c.status === 'duplicate') toast(tr`Factura e deja înregistrată.`, 'ok');
  else if (c.note) toast(c.note, 'bad');
}

// ---------------------------------------------------------------- the document's sheet: what was read, where it goes
async function preview(el, s, id) {
  const f = await rpc('capture_file', { p_session: s.session, p_id: id });
  if (!f.ok || !el.isConnected) { el.innerHTML = ''; return; }
  const bin = Uint8Array.from(atob(f.data), (ch) => ch.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bin], { type: f.mime }));
  el.innerHTML = f.mime === 'application/pdf' ? `<iframe src="${url}" title="${esc(f.name || 'PDF')}"></iframe>`
    : /xml/.test(f.mime) ? `<p class="small" style="margin:0 0 6px">${tr`Factură e-Factura (XML): datele sunt luate exact din fișier.`}</p>` : `<img src="${url}" alt="${esc(f.name || '')}">`;
  el.insertAdjacentHTML('beforeend', `<a class="tiny" href="${url}" target="_blank" rel="noopener">${tr`Deschide documentul`}</a>`);
}
// a field of the reading: its value, what was printed, whether it is sure
const pr = (c, k) => (c.read && c.read.printed && c.read.printed[k] ? `<span class="cap-pr">${tr`pe document: „${esc(c.read.printed[k])}”`}</span>` : '');
const unsure = (c, ...ks) => (c.read && (c.read.unsure || []).some((k) => ks.includes(k)) ? 'unsure' : '');

export function captureSheet(s, slug, I, c, done) {
  const isContract = c.found === 'contract' || (c.kind === 'contract' && c.found !== 'invoice');
  if (c.status === 'to_place' && isContract) return contractForm(s, slug, I, null, c, done);
  const R = c.read || {}, F = c.fields || {};
  const v = (k, rk) => (F[k] ?? (rk ? (rk.split('.').reduce((o, x) => (o ? o[x] : null), R)) : R[k]) ?? '');
  const open = c.status === 'to_place';
  const guess = c.guess && c.guess.po;
  const sup = String(v('supplier', 'supplier.name')).toLowerCase();
  const orders = [...I.orders].sort((a, b) => Number(b.id === guess) - Number(a.id === guess) || Number(b.supplier.toLowerCase() === sup) - Number(a.supplier.toLowerCase() === sup));
  modal(`<div class="capsheet">
    <div class="cap-prev" id="cs-p"><div class="small">${tr`Se încarcă…`}</div></div>
    <div class="cap-form">
      <div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${esc(v('supplier', 'supplier.name') || c.name || tr('Document'))}</h3>${chip(CAP, c.status)}</div>
      <div class="tiny">${esc([c.source === 'telegram' ? 'Telegram' : tr('încărcat'), c.sent_by, day(c.at), c.dept].filter(Boolean).join(' · '))}</div>
      ${c.note ? `<p class="small cap-note">${esc(c.note)}</p>` : ''}
      ${c.status === 'filed' && c.filed_on ? `<p class="small">${c.placed_by && c.placed_by !== 'UAN' ? tr`Pusă pe ${esc(c.filed_on)} de ${esc(c.placed_by)}.` : tr`Pusă pe ${esc(c.filed_on)}.`}</p>` : ''}
      ${open ? `
      <div class="field-row"><div class="${unsure(c, 'supplier')}"><label for="cs-s">${tr`Furnizor`}</label><input id="cs-s" maxlength="160" value="${esc(v('supplier', 'supplier.name'))}">${pr(c, 'supplier')}</div>
        <div class="${unsure(c, 'tax_id')}"><label for="cs-t">${tr`Cod fiscal`}</label><input id="cs-t" maxlength="20" value="${esc(v('tax_id', 'supplier.tax_id'))}">${pr(c, 'tax_id')}</div></div>
      <div class="field-row"><div class="${unsure(c, 'number')}"><label for="cs-n">${tr`Numărul facturii`}</label><input id="cs-n" maxlength="40" value="${esc(v('number'))}">${pr(c, 'number')}</div>
        <div class="${unsure(c, 'issued_on')}"><label for="cs-i">${tr`Emisă pe`}</label><input id="cs-i" type="date" value="${esc(v('issued_on'))}">${pr(c, 'issued_on')}</div></div>
      <div class="field-row"><div class="${unsure(c, 'net', 'currency')}"><label for="cs-a">${tr`Suma fără TVA, în euro`}</label><input id="cs-a" type="number" step="0.01" min="0" value="${esc(F.amount ?? (R.currency && R.currency !== 'EUR' ? '' : R.net ?? ''))}">${pr(c, 'net')}</div>
        <div class="${unsure(c, 'due_on')}"><label for="cs-d">${tr`Scadentă pe`}</label><input id="cs-d" type="date" value="${esc(v('due_on'))}">${pr(c, 'due_on')}</div></div>
      ${R.currency && R.currency !== 'EUR' ? `<p class="tiny">${R.exchange_rate ? tr`Pe factură: ${esc(num(R.net ?? 0))} ${esc(R.currency)} fără TVA, curs ${esc(R.exchange_rate)}.` : tr`Pe factură: ${esc(num(R.net ?? 0))} ${esc(R.currency)} fără TVA.`}</p>` : ''}
      <div class="tiny">${[R.vat != null ? tr`TVA ${eur(R.vat)}` : '', R.total != null ? tr`total ${eur(R.total)}` : '', R.iban ? `IBAN ${esc(R.iban)}` : '', R.order_ref ? tr`comanda ${esc(R.order_ref)}` : ''].filter(Boolean).join(' · ')}</div>
      <label for="cs-o">${tr`Pe ce comandă`}</label>
      <select id="cs-o">${orders.map((o) => `<option value="${esc(o.id)}">${esc(o.number)} · ${esc(o.supplier)} · ${tr`mai are ${eur(o.room)}`}</option>`).join('')}<option value="new">${tr`O comandă nouă pe o linie de buget…`}</option></select>
      <div id="cs-new" hidden><label for="cs-l">${tr`Linia de buget`}</label><select id="cs-l">${I.lines.map((l) => `<option value="${esc(l.id)}">${esc(l.dept || '')} › ${esc(l.name)} · ${tr`rămân ${eur(l.left)}`}</option>`).join('')}</select>
        <label for="cs-x">${tr`Ce s-a cumpărat`}</label><input id="cs-x" maxlength="300"></div>
      <button class="btn primary block mt" id="cs-go">${tr`Pune factura`}</button>
      <button class="btn ghost block" id="cs-c" style="margin-top:6px">${tr`E un contract`}</button>
      <button class="btn ghost block" id="cs-rm" style="margin-top:6px">${tr`Pune deoparte`}</button>` : `
      <dl class="bf">${[[tr('Furnizor'), v('supplier', 'supplier.name')], [tr('Cod fiscal'), v('tax_id', 'supplier.tax_id')], [tr('Numărul'), v('number')], [tr('Emisă pe'), day(v('issued_on'))], [tr('Scadentă pe'), day(v('due_on'))],
        [tr('Fără TVA'), R.net != null ? `${num(R.net)} ${R.currency || ''}` : ''], [tr('TVA'), R.vat != null ? num(R.vat) : ''], [tr('Total'), R.total != null ? num(R.total) : '']]
        .filter((x) => x[1]).map(([k, x]) => `<dt>${k}</dt><dd>${esc(x)}</dd>`).join('')}</dl>
      ${c.status === 'duplicate' ? `<button class="btn ghost block mt" id="cs-rm">${tr`Pune deoparte`}</button>` : ''}`}
      ${c.read_model ? `<p class="tiny">${tr`Citit de pe document; verifică valorile cu documentul.`}</p>` : ''}
      <button class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>
    </div></div>`, (m, close) => {
    m.classList.add('wide');
    preview($('#cs-p', m), s, c.id);
    const sel = $('#cs-o', m);
    if (sel) {
      const flip = () => { $('#cs-new', m).hidden = sel.value !== 'new'; };
      // no order of this supplier and no guess: a new order is the likelier answer
      if (!orders.length || (!guess && !orders.some((o) => o.supplier.toLowerCase() === sup))) sel.value = 'new';
      flip(); sel.onchange = flip;
      $('#cs-go', m).onclick = async () => {
        const p = { supplier: $('#cs-s', m).value, tax_id: $('#cs-t', m).value, number: $('#cs-n', m).value, issued_on: $('#cs-i', m).value, due_on: $('#cs-d', m).value,
          amount: $('#cs-a', m).value, vat: R.vat ?? '', total: R.total ?? '', currency: R.currency && R.currency !== 'EUR' ? R.currency : 'EUR', orig_amount: R.currency && R.currency !== 'EUR' ? R.net : '', rate: R.exchange_rate ?? '' };
        if (sel.value === 'new') { p.line = $('#cs-l', m).value; p.description = $('#cs-x', m).value; } else p.po = sel.value;
        const x = await rpc('capture_place', { p_session: s.session, p_id: c.id, p });
        if (!x.ok) return toast(errText(x), 'bad');
        close(); toast(x.status === 'waiting' ? tr`Comanda ${x.po} așteaptă aprobarea lui ${first(x.approver)}; factura se pune singură după aceea.` : tr`Factura e pusă pe ${x.po}.`, 'ok'); done();
      };
      $('#cs-c', m).onclick = () => { close(); contractForm(s, slug, I, null, c, done); };
    }
    const rm = $('#cs-rm', m);
    if (rm) rm.onclick = async () => { const x = await rpc('capture_discard', { p_session: s.session, p_id: c.id, p_note: null }); if (!x.ok) return toast(errText(x), 'bad'); close(); done(); };
  });
}

// ---------------------------------------------------------------- invoices: what waits, what is due, what was paid
export async function invoicesSec(box, s, d) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const I = await load(box, s, d.event.slug); if (!I) return;
  const slug = d.event.slug, T = today();
  const reload = () => invoicesSec(box, s, d);
  // opened from a department's page: its invoices
  let dep = new URLSearchParams(location.hash.split('?')[1] || '').get('dep') || '';
  if (dep) history.replaceState(null, '', `#/e/${slug}/facturi`);
  const draw = () => {
    const inDep = (x) => !dep || x.dept === dep;
    const waiting = I.captures.filter((c) => ['to_place', 'reading', 'waiting'].includes(c.status));
    const due = I.due.filter(inDep), done = I.done.filter(inDep);
    const sum = (list) => list.reduce((a, x) => a + Number(x.amount), 0);
    const inv = due.filter((x) => x.kind === 'invoice');
    const toConfirm = inv.filter((x) => x.status === 'received'), toPay = inv.filter((x) => x.status === 'confirmed'), late = due.filter((x) => x.late);
    const buckets = [[tr('Scadența a trecut'), due.filter((x) => x.due_on && x.due_on < T), 'late'], [tr('În următoarele 7 zile'), due.filter((x) => x.due_on && x.due_on >= T && x.due_on <= addDays(T, 7))],
      [tr('În următoarele 30 de zile'), due.filter((x) => x.due_on && x.due_on > addDays(T, 7) && x.due_on <= addDays(T, 30))], [tr('Mai târziu'), due.filter((x) => !x.due_on || x.due_on > addDays(T, 30))]];
    const depts = [...new Set([...I.due, ...I.done].map((x) => x.dept).filter(Boolean))];
    const row = (x) => `<div class="invrow ${x.late ? 'late' : ''}"><div class="grow"><b>${esc(x.supplier)}</b> · ${esc(x.kind === 'expected' ? x.label : x.number)}
        <div class="tiny">${esc([x.po, x.line, x.dept, x.due_on ? (x.late ? tr`scadentă pe ${day(x.due_on)}` : day(x.due_on)) : tr('fără scadență')].filter(Boolean).join(' · '))}${x.capture ? ` · <button class="linkbtn" data-file="${esc(x.capture)}">${tr`documentul`}</button>` : ''}</div></div>
      <span class="num">${eur(x.amount)}</span>${chip(DUE, x.status)}
      ${x.kind === 'invoice' ? `<div class="row" style="gap:6px">${x.status === 'received' && x.can_confirm ? `<button class="btn small dark" data-ok="${esc(x.id)}">${tr`Confirm livrarea`}</button>` : ''}
        ${x.status === 'confirmed' && I.can.pay ? `<button class="btn small dark" data-pay="${esc(x.id)}">${tr`Marchează plătită`}</button>` : ''}
        <button class="btn small ghost" data-rej="${esc(x.id)}">${tr`Respinge`}</button></div>` : ''}</div>`;
    box.innerHTML = `
      <div class="kpis mt">
        <div class="kpi ${waiting.length ? 'warn' : ''}">${tr`<b>${num(waiting.length)}</b><span>documente de verificat</span>`}</div>
        <div class="kpi">${tr`<b>${eur(sum(toConfirm))}</b><span>de confirmat de departamente · ${num(toConfirm.length)}</span>`}</div>
        <div class="kpi">${tr`<b>${eur(sum(toPay))}</b><span>de plătit · ${num(toPay.length)}</span>`}</div>
        <div class="kpi ${late.length ? 'bad' : ''}">${tr`<b>${eur(sum(late))}</b><span>cu scadența trecută</span>`}</div>
      </div>
      <div class="row between mt2" style="gap:8px;flex-wrap:wrap;align-items:center"><h2 style="margin:0">${tr`De verificat`}</h2>
        <button class="btn small dark" id="iv-send">${tr`+ Trimite un document`}</button></div>
      ${waiting.length ? `<div class="caps">${waiting.map((c) => `<button type="button" class="capc" data-cap="${esc(c.id)}">
          <span class="row between" style="gap:6px;width:100%"><b>${esc((c.fields && c.fields.supplier) || (c.read && c.read.supplier && c.read.supplier.name) || c.name || tr('Document'))}</b>${chip(CAP, c.status)}</span>
          <span class="tiny">${esc([c.found === 'contract' ? tr('contract') : (c.fields && c.fields.number) || '', c.fields && c.fields.amount ? eur(c.fields.amount) : '', c.sent_by, day(c.at)].filter(Boolean).join(' · '))}</span>
          ${c.note ? `<span class="small">${esc(c.note)}</span>` : ''}</button>`).join('')}</div>`
        : `<div class="card"><p class="small" style="margin:0">${I.can.reader ? tr`Nimic de verificat. Trimite o factură de aici sau pune-i o poză botului UAN pe Telegram: o citește și o pune pe comanda ei.` : tr`Nimic de verificat.`}</p></div>`}
      ${depts.length > 1 ? `<div class="row mt2" style="gap:6px;flex-wrap:wrap"><button class="chipbtn ${dep ? '' : 'on'}" data-dep="">${tr`Toate departamentele`}</button>${depts.map((x) => `<button class="chipbtn ${dep === x ? 'on' : ''}" data-dep="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
      <div class="row between mt2" style="gap:8px;align-items:center"><h2 style="margin:0">${tr`De plătit`}</h2><button class="btn small ghost" id="iv-csv">${tr`Export pentru contabilitate`}</button></div>
      ${due.length ? buckets.map(([l, list, cls]) => (list.length ? `<h3 class="phase ${cls || ''}">${l} <span class="tiny">${num(list.length)} · ${eur(sum(list))}</span></h3><div class="card">${list.map(row).join('')}</div>` : '')).join('')
        : `<div class="card"><p class="small" style="margin:0">${tr`Nimic de plătit.`}</p></div>`}
      ${done.length ? `<details class="card mt"><summary><b>${tr`Plătite și respinse`}</b> <span class="tiny">${num(done.length)}</span></summary>${done.map((x) => `<div class="invrow"><div class="grow"><b>${esc(x.supplier)}</b> · ${esc(x.number)}
          <div class="tiny">${esc([x.po, x.line, x.dept, x.paid_on ? tr`plătită pe ${day(x.paid_on)}` : x.note].filter(Boolean).join(' · '))}</div></div><span class="num">${eur(x.amount)}</span>${chip(DONE, x.status)}</div>`).join('')}</details>` : ''}
      ${I.captures.some((c) => !['to_place', 'reading', 'waiting'].includes(c.status)) ? `<details class="card mt"><summary><b>${tr`Documente trimise în ultimele 30 de zile`}</b></summary>${I.captures.filter((c) => !['to_place', 'reading', 'waiting'].includes(c.status)).map((c) =>
          `<button type="button" class="capr" data-cap="${esc(c.id)}"><span class="grow">${esc((c.fields && c.fields.supplier) || c.name || tr('Document'))} <span class="tiny">${esc([c.filed_on, c.sent_by, day(c.at)].filter(Boolean).join(' · '))}</span></span>${chip(CAP, c.status)}</button>`).join('')}</details>` : ''}`;
    $$('[data-dep]', box).forEach((b) => b.onclick = () => { dep = b.dataset.dep; draw(); });
    $$('[data-cap]', box).forEach((b) => b.onclick = () => captureSheet(s, slug, I, I.captures.find((c) => c.id === b.dataset.cap), reload));
    $$('[data-file]', box).forEach((b) => b.onclick = () => fileModal(s, b.dataset.file));
    $('#iv-send', box).onclick = () => sendDocModal(s, slug, { depts: I.depts, myDept: I.my_dept, reader: I.can.reader }, async (id, c) => {
      captureToast(c);
      const x = await load(box, s, slug); if (!x) return;
      Object.assign(I, x); draw();
      const cc = I.captures.find((y) => y.id === id);
      if (cc && ['to_place', 'duplicate'].includes(cc.status)) captureSheet(s, slug, I, cc, reload);
    });
    const act = async (fn, args, msg) => { const x = await rpc(fn, { p_session: s.session, ...args }); if (!x.ok) return toast(errText(x), 'bad'); toast(msg, 'ok'); reload(); };
    $$('[data-ok]', box).forEach((b) => b.onclick = () => act('invoice_confirm', { p_invoice: b.dataset.ok }, tr('Livrare confirmată.')));
    $$('[data-pay]', box).forEach((b) => b.onclick = () => modal(`<h3>${tr`Plătită pe`}</h3><input type="date" id="pd" value="${T}">
      <p class="tiny">${tr`Plata se face din bancă; aici rămâne evidența ei.`}</p><button class="btn primary block mt" id="pd-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`,
      (m, close) => { $('#pd-go', m).onclick = () => { close(); act('invoice_pay', { p_invoice: b.dataset.pay, p_paid_on: $('#pd', m).value || null }, tr('Plată înregistrată.')); }; }));
    $$('[data-rej]', box).forEach((b) => b.onclick = () => modal(`<h3>${tr`Respingi factura?`}</h3><label for="rj">${tr`De ce`}</label><input id="rj" maxlength="300">
      <button class="btn primary block mt" id="rj-go">${tr`Respinge`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`,
      (m, close) => { $('#rj-go', m).onclick = () => { close(); act('invoice_reject', { p_invoice: b.dataset.rej, p_note: $('#rj', m).value }, tr('Respinsă.')); }; }));
    $('#iv-csv', box).onclick = () => save(`de-platit-${slug}.csv`, [[tr('Furnizor'), tr('Factura sau plata'), tr('Comanda'), tr('Linie'), tr('Departament'), tr('Valoare'), tr('Scadentă'), tr('Stare')],
      ...due.map((x) => [x.supplier, x.kind === 'expected' ? x.label : x.number, x.po || '', x.line, x.dept, x.amount, x.due_on || '', DUE[x.status][0]]),
      ...done.map((x) => [x.supplier, x.number, x.po, x.line, x.dept, x.amount, '', DONE[x.status][0]])]);
  };
  draw();
  const want = new URLSearchParams((location.hash.split('?')[1]) || '').get('cap');
  if (want) { const c = I.captures.find((x) => x.id === want); if (c) captureSheet(s, slug, I, c, reload); }
}

function fileModal(s, id) {
  modal(`<div class="cap-prev solo" id="fm-p"><div class="small">${tr`Se încarcă…`}</div></div><button class="btn ghost block mt" data-close>${tr`Închide`}</button>`, (m) => { m.classList.add('wide'); preview($('#fm-p', m), s, id); });
}

// ---------------------------------------------------------------- contracts
function contractForm(s, slug, I, k, c, done) {
  const R = (c && c.read) || {};
  const val = k ? k.value : R.value ?? '';
  const pays = k ? k.payments.map((p) => ({ label: raw(p, 'label'), amount: p.amount, due_on: p.due_on || '' }))
    : (R.payments || []).map((p) => ({ label: p.label, amount: p.amount ?? (p.percent != null && R.value ? Math.round(R.value * p.percent) / 100 : ''), due_on: p.due_on || '' }));
  const lines = I.lines;
  modal(`<div class="${c ? 'capsheet' : ''}">${c ? '<div class="cap-prev" id="kf-p"><div class="small">…</div></div>' : ''}<div class="cap-form">
    <h3>${k ? tr`Contractul cu ${esc(k.supplier)}` : tr`Contract nou`}</h3>
    ${c ? `<p class="small cap-note">${tr`Citit de pe document: verifică datele, alege linia și salvează. Nimic nu se angajează până nu îl trimiți spre aprobare.`}</p>` : ''}
    <label for="kf-l">${tr`Linia de buget`}</label><select id="kf-l">${lines.map((l) => `<option value="${esc(l.id)}" ${k && k.line === l.id ? 'selected' : ''}>${esc(l.dept || '')} › ${esc(l.name)} · ${tr`rămân ${eur(l.left)}`}</option>`).join('')}</select>
    <div class="field-row"><div><label for="kf-s">${tr`Furnizor`}</label><input id="kf-s" maxlength="160" value="${esc(k ? raw(k, 'supplier') : (R.supplier && R.supplier.name) || '')}"></div>
      <div><label for="kf-t">${tr`Cod fiscal`}</label><input id="kf-t" maxlength="20" value="${esc(k ? k.tax_id || '' : (R.supplier && R.supplier.tax_id) || '')}"></div></div>
    <label for="kf-n">${tr`Obiectul contractului`}</label><input id="kf-n" maxlength="160" value="${esc(k ? raw(k, 'title') : R.title || '')}">
    <div class="field-row"><div><label for="kf-v">${tr`Valoare (€, fără TVA)`}</label><input id="kf-v" type="number" step="0.01" min="0" value="${esc(val)}"></div>
      <div><label for="kf-o">${tr`Termen de reziliere`}</label><input id="kf-o" type="date" value="${esc(k ? k.notice_on || '' : '')}"></div></div>
    ${R.notice ? `<p class="tiny">${tr`Pe document: „${esc(R.notice)}”`}</p>` : ''}
    <div class="field-row"><div><label for="kf-a">${tr`De la`}</label><input id="kf-a" type="date" value="${esc(k ? k.starts_on || '' : R.starts_on || '')}"></div>
      <div><label for="kf-b">${tr`Până la`}</label><input id="kf-b" type="date" value="${esc(k ? k.ends_on || '' : R.ends_on || '')}"></div></div>
    <label>${tr`Plățile`}</label><div id="kf-pays" class="kpays"></div><button type="button" class="linkbtn" id="kf-add">${tr`+ Plată`}</button>
    <p class="tiny" id="kf-sum"></p>
    <button class="btn primary block mt" id="kf-go">${tr`Salvează contractul`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button></div></div>`, (m, close) => {
    if (c) { m.classList.add('wide'); preview($('#kf-p', m), s, c.id); }
    const rows = $('#kf-pays', m);
    const total = () => [...rows.querySelectorAll('[data-a]')].reduce((a, x) => a + Number(x.value || 0), 0);
    const hint = () => { const t = total(), v = Number($('#kf-v', m).value || 0); $('#kf-sum', m).textContent = rows.children.length ? (Math.abs(t - v) <= 1 ? tr`Plățile fac ${eur(t)}, cât valoarea.` : tr`Plățile fac ${eur(t)}; valoarea e ${eur(v)}.`) : tr`Fără plăți, contractul se facturează pe comanda lui.`; };
    const add = (p = { label: '', amount: '', due_on: '' }) => {
      const r = document.createElement('div'); r.className = 'kpay';
      r.innerHTML = `<input data-l maxlength="120" placeholder="${tr`Ex: Avans 30% la semnare`}" value="${esc(p.label)}" aria-label="${tr`Plata`}"><input data-a type="number" step="0.01" min="0" value="${esc(p.amount)}" aria-label="${tr`Suma`}"><input data-d type="date" value="${esc(p.due_on)}" aria-label="${tr`Scadentă pe`}"><button type="button" class="x" aria-label="${tr`Scoate plata`}">×</button>`;
      r.querySelector('.x').onclick = () => { r.remove(); hint(); };
      r.querySelector('[data-a]').oninput = hint;
      rows.appendChild(r);
    };
    pays.forEach(add); hint();
    $('#kf-v', m).oninput = hint;
    $('#kf-add', m).onclick = () => { add(); hint(); };
    $('#kf-go', m).onclick = async () => {
      const payments = [...rows.children].map((r) => ({ label: r.querySelector('[data-l]').value, amount: r.querySelector('[data-a]').value, due_on: r.querySelector('[data-d]').value }));
      const x = await rpc('contract_save', { p_session: s.session, p_slug: slug, p: { id: k ? k.id : '', capture: c ? c.id : '', line: $('#kf-l', m).value, supplier: $('#kf-s', m).value, tax_id: $('#kf-t', m).value,
        title: $('#kf-n', m).value, value: $('#kf-v', m).value, notice_on: $('#kf-o', m).value, starts_on: $('#kf-a', m).value, ends_on: $('#kf-b', m).value, payments } });
      if (!x.ok) return toast(x.error === 'schedule_sum' ? tr`Plățile fac ${eur(x.sum)}, dar valoarea e ${eur(x.value)}.` : errText(x), 'bad');
      close(); toast(tr('Contract salvat. Trimite-l spre aprobare când e gata.'), 'ok'); done();
    };
  });
}

function contractSheet(s, slug, I, k, done) {
  const paid = k.paid, inv = k.invoiced;
  modal(`<h3>${esc(k.supplier)}</h3><p class="small" style="margin-top:0">${esc(k.title)}</p>
    <dl class="bf"><dt>${tr`Valoare`}</dt><dd><b>${eur(k.value)}</b> ${chip(KST, k.status)}</dd><dt>${tr`Linia`}</dt><dd>${esc(k.dept || '')} › ${esc(k.line_name)}</dd>
      ${k.po_label ? `<dt>${tr`Comanda`}</dt><dd>${esc(k.po_label)}${k.status === 'pending' && k.approver ? ` <span class="tiny">${tr`la ${esc(k.approver)}`}</span>` : ''}</dd>` : ''}
      ${k.tax_id ? `<dt>${tr`Cod fiscal`}</dt><dd>${esc(k.tax_id)}</dd>` : ''}
      ${k.starts_on || k.ends_on ? `<dt>${tr`Perioada`}</dt><dd>${esc([day(k.starts_on), day(k.ends_on)].filter(Boolean).join(' – '))}</dd>` : ''}
      ${k.signed_on ? `<dt>${tr`Semnat pe`}</dt><dd>${esc(day(k.signed_on))}</dd>` : ''}
      ${k.notice_on ? `<dt>${tr`Termen de reziliere`}</dt><dd>${esc(day(k.notice_on))}</dd>` : ''}
      <dt>${tr`Facturat`}</dt><dd>${tr`${eur(inv)} din ${eur(k.value)} · plătit ${eur(paid)}`}</dd>
      ${k.doc ? `<dt>${tr`Pagina`}</dt><dd><a class="xref" href="#/docs/${esc(k.doc.id)}">${esc(k.doc.title)}</a></dd>` : ''}</dl>
    ${k.payments.length ? `<h4 class="mt" style="margin-bottom:4px">${tr`Plățile`}</h4>${k.payments.map((p) => `<div class="orow ${p.late ? 'late' : ''}"><div class="grow"><b>${esc(p.label)}</b>
        <div class="tiny">${esc([p.due_on ? day(p.due_on) : tr('fără dată'), p.invoice_number ? tr`factura ${p.invoice_number}` : (p.late ? tr('fără factură, scadența a trecut') : tr('fără factură încă'))].join(' · '))}</div></div>
        <span class="num small">${eur(p.amount)}</span>${p.invoice_status ? chip({ received: DUE.received, confirmed: DUE.confirmed, ...DONE }, p.invoice_status) : ''}</div>`).join('')}` : ''}
    ${k.capture ? `<button class="btn ghost block mt" id="ks-f">${tr`Documentul`}</button>` : ''}
    ${k.status === 'draft' ? `<button class="btn primary block mt" id="ks-sub">${tr`Trimite spre aprobare`}</button><button class="btn ghost block" id="ks-ed" style="margin-top:6px">${tr`Schimbă`}</button>` : ''}
    ${k.status === 'pending' && k.po_request && I.can.pay ? `<div class="row mt" style="gap:6px"><button class="btn small dark" data-dec="1">${tr`Aprobă`}</button><button class="btn small" data-dec="0">${tr`Refuză`}</button></div>` : ''}
    ${k.status === 'approved' ? `<label for="ks-d" class="mt">${tr`Semnat pe`}</label><input id="ks-d" type="date" value="${today()}"><button class="btn primary block mt" id="ks-sign">${tr`Înregistrează semnarea`}</button>` : ''}
    ${['draft', 'pending', 'approved', 'signed'].includes(k.status) && !Number(inv) ? `<button class="btn ghost block" id="ks-x" style="margin-top:6px">${tr`Anulează contractul`}</button>` : ''}
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`, (m, close) => {
    const act = async (fn, args, msg) => { const x = await rpc(fn, { p_session: s.session, ...args }); if (!x.ok) return toast(errText(x), 'bad'); close(); toast(typeof msg === 'function' ? msg(x) : msg, 'ok'); done(); };
    const f = $('#ks-f', m); if (f) f.onclick = () => fileModal(s, k.capture);
    const sub = $('#ks-sub', m);
    if (sub) sub.onclick = () => act('contract_submit', { p_id: k.id }, (x) => (x.status === 'approved' ? tr`Aprobat: ${x.number}.` : tr`${x.number} trimisă lui ${first(x.approver)} spre aprobare.`));
    const ed = $('#ks-ed', m); if (ed) ed.onclick = () => { close(); contractForm(s, slug, I, k, null, done); };
    $$('[data-dec]', m).forEach((b) => b.onclick = () => act('console_request_decide', { p_id: k.po_request, p_approve: b.dataset.dec === '1', p_note: null }, tr('Decis.')));
    const sg = $('#ks-sign', m); if (sg) sg.onclick = () => act('contract_sign', { p_id: k.id, p_signed_on: $('#ks-d', m).value || null }, tr('Semnarea e înregistrată.'));
    const x = $('#ks-x', m); if (x) x.onclick = () => act('contract_cancel', { p_id: k.id }, tr('Anulat.'));
  });
}

export async function contractsSec(box, s, d) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const I = await load(box, s, d.event.slug); if (!I) return;
  const slug = d.event.slug, reload = () => contractsSec(box, s, d);
  const K = I.contracts, live = K.filter((k) => k.status !== 'cancelled');
  const deps = [...new Set(K.map((k) => k.dept || ''))];
  const next = (k) => k.payments.find((p) => !p.invoice);
  box.innerHTML = `
    <div class="kpis mt">
      <div class="kpi">${tr`<b>${eur(live.reduce((a, k) => a + Number(k.value), 0))}</b><span>în ${num(live.length)} contracte</span>`}</div>
      <div class="kpi">${tr`<b>${eur(live.reduce((a, k) => a + Number(k.invoiced), 0))}</b><span>facturat · ${eur(live.reduce((a, k) => a + Number(k.paid), 0))} plătit</span>`}</div>
      <div class="kpi ${K.some((k) => ['draft', 'pending', 'approved'].includes(k.status)) ? 'warn' : ''}">${tr`<b>${num(K.filter((k) => ['draft', 'pending', 'approved'].includes(k.status)).length)}</b><span>nesemnate încă</span>`}</div>
    </div>
    <div class="row between mt2" style="gap:8px;flex-wrap:wrap;align-items:center"><h2 style="margin:0">${tr`Contracte`}</h2>
      <div class="row" style="gap:6px"><button class="btn small dark" id="k-send">${tr`+ Din document`}</button><button class="btn small" id="k-new">${tr`+ Contract`}</button></div></div>
    ${deps.map((dp) => `<h3 class="phase">${esc(dp || tr('Fără departament'))}</h3><div class="card">${K.filter((k) => (k.dept || '') === dp).map((k) => { const nx = next(k);
      return `<button type="button" class="krow" data-k="${esc(k.id)}"><div class="grow"><b>${esc(k.supplier)}</b> <span class="small">· ${esc(k.title)}</span>
        <div class="tiny">${esc([k.line_name, k.po_label, nx ? (nx.due_on ? tr`următoarea plată: ${eur(nx.amount)}, ${day(nx.due_on)}` : tr`următoarea plată: ${eur(nx.amount)}`) : (k.payments.length ? tr('toate plățile facturate') : '')].filter(Boolean).join(' · '))}</div>
        <span class="advb sm"><i style="width:${Math.min(100, Math.round((Number(k.paid) / Number(k.value)) * 100))}%"></i></span></div>
        <span class="num">${eur(k.value)}</span>${chip(KST, k.status)}</button>`; }).join('')}</div>`).join('')
      || `<div class="card"><p class="small" style="margin:0">${tr`Niciun contract încă. Trimite unul din document: UAN îl citește și ți-l propune.`}</p></div>`}`;
  $$('[data-k]', box).forEach((b) => b.onclick = () => contractSheet(s, slug, I, K.find((k) => k.id === b.dataset.k), reload));
  $('#k-new', box).onclick = () => { if (!I.lines.length) return toast(tr('Nu ai linii de buget pe care să faci un contract.'), 'bad'); contractForm(s, slug, I, null, null, reload); };
  $('#k-send', box).onclick = () => sendDocModal(s, slug, { depts: I.depts, myDept: I.my_dept, reader: I.can.reader }, async (id, c) => {
    const x = await load(box, s, slug); if (!x) return;
    const cc = x.captures.find((y) => y.id === id);
    if (cc && cc.status === 'to_place') contractForm(s, slug, x, null, cc, reload); else { captureToast(c); reload(); }
  });
  const want = new URLSearchParams((location.hash.split('?')[1]) || '').get('k');
  if (want) { const k = K.find((x) => x.id === want); if (k) contractSheet(s, slug, I, k, reload); }
}
