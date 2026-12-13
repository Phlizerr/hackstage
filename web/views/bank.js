// UAN's bank statements for an edition (migration 038), for finance and the owner: the account's CSV goes in (columns matched
// by their names, as each bank names them), the database matches outgoing payments to the invoices they pay and incoming money
// to traders and sponsors, and what stays unmatched waits here: link it, or set it aside with a note.
import { rpc, esc, num, toast, errText, modal, $, $$, tr, LOCALE } from '../lib.js';
import { parseCsv } from './docs-io.js';

const day = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
const amt = (v, cur) => `${Number(v) < 0 ? '−' : '+'}${Number(Math.abs(v)).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur === 'EUR' ? '€' : cur}`;
const fold = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
// "99.704,00", "99,704.00", "99704.00", "-15" → a number
export function parseAmount(v) {
  let t = String(v ?? '').replace(/[\s €]|RON|EUR|lei/gi, '');
  if (!t) return null;
  const neg = /^-|^\(.*\)$|-$/.test(t); t = t.replace(/[()\-+]/g, '');
  const c = t.lastIndexOf(','), d = t.lastIndexOf('.');
  if (c >= 0 && d >= 0) t = c > d ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (c >= 0) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
// "08.12.2026", "08/12/2026", "2026-12-08 10:15" → "2026-12-08"
export function parseDay(v) {
  const t = String(v || '').trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
// which column is which, from the names banks give them
const GUESS = { date: /^(data|date|booking)(?!.*valut)/, amount: /^(suma|amount|valoare)/, debit: /debit/, credit: /credit/, details: /(descriere|detalii|details|description|explicat)/,
  counterparty: /(beneficiar|platitor|contrapart|partener|counterparty|payee|payer)/, ref: /(referint|reference|^ref)/ };

export async function bankSec(box, s, d) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const B = await rpc('console_bank', { p_session: s.session, p_slug: d.event.slug });
  if (!B.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(B))}</p></div>`; return; }
  const reload = () => bankSec(box, s, d);
  const open = B.lines.filter((l) => l.state === 'open'), done = B.lines.filter((l) => l.state !== 'open');
  const label = (g) => { if (!g) return '';
    if (g.kind === 'invoice') { const i = B.invoices.find((x) => x.id === g.id); return i ? `${i.supplier} · ${i.number}` : ''; }
    const x = (g.kind === 'trader' ? B.traders : B.sponsors).find((y) => y.id === g.id); return x ? x.name : ''; };
  box.innerHTML = `
    <div class="row between mt" style="gap:8px;align-items:center"><h2 style="margin:0">${tr`Bancă`}</h2><button class="btn small dark" id="bk-imp">${tr`Importă extrasul (CSV)`}</button></div>
    <p class="small" style="margin:6px 0 0">${tr`Plățile se potrivesc cu facturile pe care le plătesc, încasările cu comercianții și sponsorii. Ce nu se potrivește rămâne aici.`}</p>
    <h3 class="phase">${tr`De lămurit`} <span class="tiny">${num(open.length)}</span></h3>
    <div class="card">${open.map((l) => `<div class="bkrow"><span class="bkd">${esc(day(l.on))}</span>
        <div class="grow"><b class="${l.amount < 0 ? '' : 'ok-ink'}">${esc(amt(l.amount, l.currency))}</b><div class="small">${esc([l.counterparty, l.details].filter(Boolean).join(' · '))}</div>
          ${l.guess ? `<div class="tiny">${tr`pare: ${esc(label(l.guess))}`}</div>` : ''}</div>
        <div class="row bkact" style="gap:4px;flex-wrap:wrap;justify-content:flex-end">${l.guess ? `<button class="btn small dark" data-ok="${l.id}">${tr`Leagă`}</button>` : ''}
          <button class="btn small ghost" data-ln="${l.id}">${l.guess ? tr`Altceva` : tr`Leagă de…`}</button><button class="btn small ghost" data-ig="${l.id}">${tr`Pune deoparte`}</button></div></div>`).join('')
      || `<p class="small" style="margin:0">${B.lines.length ? tr`Totul e lămurit.` : tr`Niciun extras încă. Exportă extrasul contului din banca ta, în CSV, și importă-l aici.`}</p>`}</div>
    ${done.length ? `<h3 class="phase">${tr`Lămurite`}</h3><div class="card">${done.slice(0, 60).map((l) => `<div class="bkrow"><span class="bkd">${esc(day(l.on))}</span>
        <div class="grow"><b class="${l.amount < 0 ? '' : 'ok-ink'}">${esc(amt(l.amount, l.currency))}</b> <span class="small">${esc(l.state === 'ignored' ? l.note || '' : l.label || '')}</span>
          <div class="tiny">${esc([l.counterparty || l.details, l.by].filter(Boolean).join(' · '))}</div></div>
        ${l.state === 'ignored' ? `<button class="linkbtn" data-ro="${l.id}">${tr`Readu`}</button>` : `<span class="chip ok">${tr`Potrivită`}</span>`}</div>`).join('')}</div>` : ''}
    ${B.imports.length ? `<h3 class="phase">${tr`Extrase importate`}</h3><div class="card">${B.imports.map((i) => `<div class="bkrow"><div class="grow"><b>${esc(i.file || '')}</b>
        <div class="tiny">${esc([i.account, i.currency, i.by, new Date(i.at).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' })].filter(Boolean).join(' · '))}</div></div>
        <span class="tiny">${tr`${num(i.new)} noi · ${num(i.matched)} potrivite`}</span></div>`).join('')}</div>` : ''}`;
  $('#bk-imp', box).onclick = () => importModal(s, d, reload);
  $$('[data-ok]', box).forEach((b) => b.onclick = async () => {
    const l = open.find((x) => String(x.id) === b.dataset.ok);
    const x = await rpc('bank_line_set', { p_session: s.session, p_line: l.id, p: { kind: l.guess.kind, id: l.guess.id } });
    if (!x.ok) return toast(errText(x), 'bad');
    toast(x.unconfirmed ? tr('Plătită înainte de confirmarea livrării.') : tr('Legată.'), 'ok'); reload();
  });
  $$('[data-ln]', box).forEach((b) => b.onclick = () => linkModal(s, B, open.find((x) => String(x.id) === b.dataset.ln), reload));
  $$('[data-ig]', box).forEach((b) => b.onclick = () => modal(`<h3>${tr`Pune deoparte`}</h3><p class="small" style="margin-top:0">${tr`Pentru ce nu plătește o factură și nu e o încasare: un comision, un transfer între conturi.`}</p>
    <label for="ig-n">${tr`Ce e`}</label><input id="ig-n" maxlength="200" placeholder="${tr`Comision bancar`}">
    <button class="btn primary block mt" id="ig-go">${tr`Pune deoparte`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#ig-go', m).onclick = async () => {
      const x = await rpc('bank_line_set', { p_session: s.session, p_line: Number(b.dataset.ig), p: { action: 'ignore', note: $('#ig-n', m).value } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); reload();
    };
    $('#ig-n', m).focus();
  }));
  $$('[data-ro]', box).forEach((b) => b.onclick = async () => { const x = await rpc('bank_line_set', { p_session: s.session, p_line: Number(b.dataset.ro), p: { action: 'reopen' } }); if (!x.ok) return toast(errText(x), 'bad'); reload(); });
}

function linkModal(s, B, l, reload) {
  const out = l.amount < 0;
  // a payment: the unpaid invoices of exactly its total come first
  const inv = B.invoices.filter((i) => i.currency === l.currency).sort((a, b) => (Math.abs(a.gross + l.amount) < 0.01 ? 0 : 1) - (Math.abs(b.gross + l.amount) < 0.01 ? 0 : 1));
  modal(`<h3>${esc(amt(l.amount, l.currency))}</h3><p class="small" style="margin-top:0">${esc([day(l.on), l.counterparty, l.details].filter(Boolean).join(' · '))}</p>
    <label for="lk-t">${out ? tr`Plătește factura` : tr`Încasare de la`}</label>
    <select id="lk-t">${out ? inv.map((i) => `<option value="invoice|${esc(i.id)}">${esc(i.supplier)} · ${esc(i.number)} · ${esc(amt(-i.gross, i.currency))}${Math.abs(i.gross + l.amount) < 0.01 ? ' ✓' : ''}</option>`).join('')
      : `<optgroup label="${tr`Comercianți`}">${B.traders.map((t) => `<option value="trader|${esc(t.id)}">${esc(t.name)}</option>`).join('')}</optgroup><optgroup label="${tr`Sponsori`}">${B.sponsors.map((x) => `<option value="sponsor|${esc(x.id)}">${esc(x.name)}</option>`).join('')}</optgroup>`}</select>
    ${out ? `<p class="tiny">${tr`O plată se leagă de o factură cu exact totalul ei, cu TVA.`}</p>` : ''}
    <button class="btn primary block mt" id="lk-go">${tr`Leagă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#lk-go', m).onclick = async () => {
      const [kind, id] = ($('#lk-t', m).value || '|').split('|');
      if (!id) return toast(tr('Alege ce plătește.'), 'bad');
      const x = await rpc('bank_line_set', { p_session: s.session, p_line: l.id, p: { kind, id } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(x.unconfirmed ? tr('Plătită înainte de confirmarea livrării.') : tr('Legată.'), 'ok'); reload();
    };
  });
}

function importModal(s, d, reload) {
  modal(`<h3>${tr`Importă extrasul de cont`}</h3><p class="small" style="margin-top:0">${tr`Fișierul CSV exportat din banca ta. Liniile deja importate nu se dublează.`}</p>
    <label class="filedrop" for="bi-f"><input id="bi-f" type="file" accept=".csv,text/csv"><span id="bi-fn">${tr`Alege fișierul CSV`}</span></label>
    <div id="bi-map"></div>
    <button class="btn primary block mt" id="bi-go" disabled>${tr`Importă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    let rows = [], head = [], file = '';
    const sel = (k, label, opt) => `<div><label for="bi-${k}">${label}</label><select id="bi-${k}">${opt ? `<option value="">—</option>` : ''}${head.map((h, i) => `<option value="${i}" ${pick[k] === i ? 'selected' : ''}>${esc(h || `#${i + 1}`)}</option>`).join('')}</select></div>`;
    let pick = {};
    const read = () => {
      const g = (k) => { const v = $(`#bi-${k}`, m); return v && v.value !== '' ? Number(v.value) : null; };
      const c = { date: g('date'), amount: g('amount'), debit: g('debit'), credit: g('credit'), details: g('details'), counterparty: g('counterparty'), ref: g('ref') };
      return rows.map((r) => {
        let a = c.amount != null ? parseAmount(r[c.amount]) : null;
        if (a == null && (c.debit != null || c.credit != null)) { const de = parseAmount(r[c.debit]) || 0, cr = parseAmount(r[c.credit]) || 0; a = cr - Math.abs(de); }
        return { date: parseDay(r[c.date]), amount: a, details: c.details != null ? r[c.details] : '', counterparty: c.counterparty != null ? r[c.counterparty] : '', ref: c.ref != null ? r[c.ref] : '' };
      });
    };
    const count = () => { const x = read(); const ok = x.filter((r) => r.date && r.amount); $('#bi-n', m).textContent = tr`${num(ok.length)} linii de importat din ${num(x.length)}.`; $('#bi-go', m).disabled = !ok.length; };
    $('#bi-f', m).onchange = async () => {
      const f = $('#bi-f', m).files[0]; if (!f) return;
      file = f.name; $('#bi-fn', m).textContent = f.name;
      const all = parseCsv(await f.text());
      // the header is the first row that names a date
      const hi = all.findIndex((r) => r.some((c) => GUESS.date.test(fold(c))));
      if (hi < 0) { $('#bi-map', m).innerHTML = `<p class="small bad-ink">${tr`Nu găsesc coloana cu data. Exportă extrasul în CSV, cu capul de tabel.`}</p>`; return; }
      head = all[hi].map((h) => String(h).trim()); rows = all.slice(hi + 1).filter((r) => r.some((c) => String(c).trim()));
      pick = {};
      for (const [k, re] of Object.entries(GUESS)) { const i = head.findIndex((h) => re.test(fold(h))); if (i >= 0) pick[k] = i; }
      $('#bi-map', m).innerHTML = `<div class="field-row">${sel('date', tr('Data'))}<div><label for="bi-cur">${tr`Moneda contului`}</label><select id="bi-cur"><option>EUR</option><option>RON</option></select></div></div>
        <div class="field-row">${sel('debit', tr('Debit (plăți)'), true)}${sel('credit', tr('Credit (încasări)'), true)}</div>
        <div class="field-row">${sel('amount', tr('Sau suma cu semn'), true)}${sel('counterparty', tr('Partener'), true)}</div>
        <div class="field-row">${sel('details', tr('Detalii'), true)}${sel('ref', tr('Referință'), true)}</div>
        <label for="bi-acc">${tr`Contul (opțional)`}</label><input id="bi-acc" maxlength="40" placeholder="RO..BTRL..">
        <p class="tiny" id="bi-n"></p>`;
      $$('select', $('#bi-map', m)).forEach((x) => x.onchange = count);
      if (/RON|LEI/i.test(all.slice(0, hi + 1).flat().join(' '))) $('#bi-cur', m).value = 'RON';
      count();
    };
    $('#bi-go', m).onclick = async () => {
      const go = $('#bi-go', m); go.disabled = true; go.textContent = tr('Se importă…');
      const x = await rpc('bank_import', { p_session: s.session, p_slug: d.event.slug, p: { file, currency: $('#bi-cur', m).value, account: $('#bi-acc', m).value, rows: read().filter((r) => r.date || r.amount) } });
      if (!x.ok) { go.disabled = false; go.textContent = tr('Importă'); return toast(errText(x), 'bad'); }
      close();
      modal(`<h3>${tr`Extras importat`}</h3>
        <div class="sumline"><span>${tr`Linii noi`}</span><b>${num(x.new)}</b></div>
        <div class="sumline"><span>${tr`Potrivite singure`}</span><b>${num(x.matched)}</b></div>
        <div class="sumline"><span>${tr`De lămurit`}</span><b>${num(x.open)}</b></div>
        ${x.lines - x.new - x.skipped.length > 0 ? `<div class="sumline"><span>${tr`Deja importate`}</span><b>${num(x.lines - x.new - x.skipped.length)}</b></div>` : ''}
        ${x.skipped.length ? `<p class="small warn-ink">${tr`Rânduri fără dată sau sumă: ${esc(x.skipped.map((k) => k.row).join(', '))}.`}</p>` : ''}
        ${x.unconfirmed.length ? `<p class="small warn-ink">${tr`Plătite înainte de confirmarea livrării: ${esc(x.unconfirmed.map((k) => k.label).join(', '))}.`}</p>` : ''}
        <button class="btn primary block mt" data-close>${tr`Gata`}</button>`, () => {});
      reload();
    };
  });
}
