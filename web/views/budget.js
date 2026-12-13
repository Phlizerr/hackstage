// UAN's budget and purchasing for an edition (migrations 029 and 033): departments (the top-level teams) with the envelope
// finance gave them, split by their heads into lines, approved once as a baseline and changed after that only by moves with a
// reason; the lines against what orders commit and invoices bill and what is paid, with the ticket income; orders (approved at once when small and within their line, else sent to
// finance through the requests Home and Telegram show); invoices matched to orders (finance records them, the department
// confirms the delivery, finance records the payment made from the bank). The database decides who sees and does what.
import { rpc, esc, eur, num, toast, errText, modal, $, $$, tr, fmtDate, LOCALE, raw } from '../lib.js';
import { download } from './docs-export.js';

const first = (n) => String(n || '').split(' ·')[0];
const day = (v) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Bucharest' }) : '');
const E = (x) => eur(Math.round(Number(x) || 0));   // the overview speaks in whole euros
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const PO = { pending: [tr('Așteaptă aprobarea'), 'warn'], approved: [tr('Aprobată'), 'ok'], declined: [tr('Refuzată'), 'bad'], cancelled: [tr('Anulată'), ''] };
const INV = { received: [tr('De confirmat'), 'warn'], confirmed: [tr('De plătit'), 'sun'], paid: [tr('Plătită'), 'ok'], rejected: [tr('Respinsă'), 'bad'] };
const chip = (m, k) => `<span class="chip ${m[k][1]}">${m[k][0]}</span>`;
const csv = (rows) => rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
const save = (name, rows) => download(name, new Blob([`﻿${csv(rows)}`], { type: 'text/csv;charset=utf-8' }));

async function load(box, s, slug) {
  const r = await rpc('console_budget', { p_session: s.session, p_slug: slug });
  if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return null; }
  return r;
}
const lineOf = (B, id) => B.lines.find((l) => l.id === id) || {};
const leftOf = (l) => Number(l.amount) - Number(l.committed);

// ---------------------------------------------------------------- the overview: the approval, departments with their envelopes and lines, the moves, income
const MV = { done: [tr('Făcută'), 'ok'], pending: [tr('Așteaptă'), 'warn'], declined: [tr('Refuzată'), 'bad'], failed: [tr('Nereușită'), 'bad'] };
const side = (name, dept, none) => (dept ? `${name ? `„${name}”` : tr('Neîmpărțit')} · ${dept}` : none);
export const moveFrom = (m) => side(m.from_name, m.from_dept, tr('Bani noi'));
export const moveTo = (m) => side(m.to_name, m.to_dept, tr('Scos din buget'));
// how far an amount moved from the approved budget
const delta = (now, base) => { if (base == null) return ''; const x = Math.round(Number(now) - Number(base)); return x ? `${x > 0 ? '+' : '−'}${E(Math.abs(x))}` : ''; };

function lineRow(B, x, l) {
  const moved = delta(l.amount, l.baseline);
  const meta = [l.team !== x.id ? l.team_name : '', Number(l.pending) ? tr`${E(l.pending)} așteaptă aprobarea` : '',
    moved ? tr`${moved} față de aprobat` : (B.plan && l.baseline == null ? tr`linie nouă` : '')].filter(Boolean);
  return `<div class="bline ${leftOf(l) < 0 ? 'over' : ''}" ${x.edit ? `data-line="${esc(l.id)}" role="button" tabindex="0"` : ''}>
    <div class="grow"><b>${esc(l.name)}</b>${meta.length ? `<div class="tiny">${meta.map(esc).join(' · ')}</div>` : ''}</div>
    <div class="bnums"><span>${E(l.committed)} <em>/ ${E(l.amount)}</em></span><span class="tiny ${leftOf(l) < 0 ? 'warn-ink' : ''}">${leftOf(l) < 0 ? tr`depășit cu ${E(-leftOf(l))}` : tr`rămân ${E(leftOf(l))}`}</span></div></div>`;
}
function deptCard(B, slug, x) {
  const ls = B.lines.filter((l) => l.dept === x.id);
  const left = x.envelope - x.committed, reserve = x.envelope - x.allocated, moved = delta(x.envelope, x.baseline);
  return `<div class="card bdep"><div class="row between" style="gap:8px;align-items:baseline">
      <h3 style="margin:0"><a class="bdl" href="#/e/${esc(slug)}/echipe/${esc(x.id)}">${esc(x.name)}</a></h3><span class="tiny">${tr`${E(x.committed)} din ${E(x.envelope)}`}</span></div>
    ${x.heads.length ? `<div class="tiny">${esc(x.heads.join(', '))}</div>` : ''}
    <div class="bbar ${x.committed > x.envelope ? 'over' : ''}" title="${tr`angajat ${pct(x.committed, x.envelope)}%, plătit ${pct(x.paid, x.envelope)}%`}"><i class="c" style="width:${Math.min(100, pct(x.committed, x.envelope))}%"></i><i class="p" style="width:${Math.min(100, pct(x.paid, x.envelope))}%"></i></div>
    <div class="bstats"><span>${tr`Plafon`}<b>${E(x.envelope)}</b>${moved ? `<em>${tr`${moved} față de aprobat`}</em>` : ''}</span>
      <span>${tr`Neîmpărțit`}<b>${E(reserve)}</b></span><span>${tr`Rămân de angajat`}<b class="${left < 0 ? 'warn-ink' : ''}">${E(left)}</b></span></div>
    ${ls.length ? `<div class="blines">${ls.map((l) => lineRow(B, x, l)).join('')}</div>` : ''}
    ${x.edit && !B.plan && B.can.all ? `<button class="linkbtn mt" data-env="${esc(x.id)}">${tr`Plafonul departamentului`}</button>` : ''}</div>`;
}
function movesCard(B) {
  if (!B.moves.length) return '';
  const by = (m) => (m.status === 'done' && m.decided_by && m.decided_by !== m.by ? tr`aprobată de ${m.decided_by}` : m.status === 'declined' && m.decided_by ? tr`refuzată de ${m.decided_by}` : '');
  return `<div class="card mt"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Mutări de bani`}</h3><span class="tiny">${num(B.moves.length)}</span></div>
    ${B.moves.slice(0, 15).map((m) => `<div class="mvrow"><div class="grow"><div><b>${E(m.amount)}</b> <span class="small">${esc(moveFrom(m))} → ${esc(moveTo(m))}</span></div>
        <div class="tiny">${esc([m.reason, m.by, day(m.at), m.status === 'pending' && m.approver ? tr`la ${m.approver}` : by(m)].filter(Boolean).join(' · '))}</div></div>
      ${chip(MV, m.status)}${m.request ? `<div class="row" style="gap:4px"><button class="btn small dark" data-mv="${esc(m.request)}|1">${tr`Aprobă`}</button><button class="btn small" data-mv="${esc(m.request)}|0">${tr`Refuză`}</button></div>` : ''}</div>`).join('')}</div>`;
}

export async function budgetSec(box, s, d) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const B = await load(box, s, d.event.slug); if (!B) return;
  const D = B.departments, P = B.plan, I = B.income;
  const sum = (k) => D.reduce((a, x) => a + Number(x[k]), 0);
  const T = { envelope: sum('envelope'), committed: sum('committed'), invoiced: sum('invoiced'), paid: sum('paid'), pending: sum('pending') };
  const waiting = B.orders.filter((o) => o.status === 'pending');
  const canMove = B.can.move_any || D.some((x) => x.move), canLine = D.some((x) => x.edit);
  box.innerHTML = `
    <div class="bplan mt">${P
      ? `<span class="chip ok">${tr`Aprobat`}</span><span class="grow">${tr`de ${esc(P.by)} pe ${day(P.approved_at)}: ${E(P.total)}`}${Math.round(T.envelope) !== Math.round(P.total) ? ` · ${tr`acum ${E(T.envelope)}`}` : ''}</span>`
      : `<span class="chip warn">${tr`Ciornă`}</span><span class="grow">${tr`Finanțele dau fiecărui departament un plafon, iar șeful lui îl împarte pe linii. După aprobare, sumele se schimbă doar prin mutări.`}</span>${B.can.approve ? `<button class="btn small dark" id="bp-ok">${tr`Aprobă bugetul`}</button>` : ''}`}</div>
    <div class="kpis mt">
      <div class="kpi">${tr`<b>${E(T.envelope)}</b><span>bugetul ediției</span>`}</div>
      <div class="kpi">${tr`<b>${E(T.committed)}</b><span>angajat prin comenzi · ${pct(T.committed, T.envelope)}%</span>`}</div>
      <div class="kpi">${tr`<b>${E(T.invoiced)}</b><span>facturat · ${E(T.paid)} plătit</span>`}</div>
      ${I ? `<div class="kpi">${tr`<b>${E(I.net)}</b><span>încasări nete din bilete · prognoză ${E(I.forecast)}</span>`}</div>` : `<div class="kpi ${T.pending ? 'warn' : ''}">${tr`<b>${E(T.pending)}</b><span>în comenzi care așteaptă aprobarea</span>`}</div>`}
    </div>
    ${waiting.length ? `<div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${tr`Comenzi care așteaptă aprobarea`}</h3><a class="btn small" href="#/e/${esc(d.event.slug)}/comenzi">${tr`Comenzi`}</a></div>
      ${waiting.map((o) => `<div class="orow"><div class="grow"><b>${esc(o.number)} · ${esc(o.supplier)}</b><div class="tiny">${esc(lineOf(B, o.line).name || '')} · ${tr`la ${esc(first(o.approver || '—'))}`}${leftOf(lineOf(B, o.line)) < o.amount ? ` · <span class="warn-ink">${tr`peste linie cu ${E(o.amount - leftOf(lineOf(B, o.line)))}`}</span>` : ''}</div></div><span class="num">${E(o.amount)}</span></div>`).join('')}</div>` : ''}
    <div class="row between mt2" style="gap:8px;flex-wrap:wrap;align-items:center"><h2 style="margin:0">${tr`Departamente`}</h2>
      <div class="row" style="gap:6px">${canMove ? `<button class="btn small dark" id="bm-new">${tr`Mută bani`}</button>` : ''}${canLine ? `<button class="btn small" id="bl-new">${tr`+ Linie`}</button>` : ''}<button class="btn small ghost" id="bl-csv">${tr`Export CSV`}</button></div></div>
    <div class="bdeps">${D.map((x) => deptCard(B, d.event.slug, x)).join('') || `<div class="card"><p class="small" style="margin:0">${tr`Niciun buget încă.`}</p></div>`}</div>
    ${B.can.all && (B.unbudgeted || []).length ? `<p class="tiny mt">${tr`Fără buget:`} ${B.unbudgeted.map((t) => (P ? esc(t.name) : `<button class="linkbtn" data-env="${esc(t.id)}">${esc(t.name)}</button>`)).join(', ')}</p>` : ''}
    ${movesCard(B)}
    ${I ? `<div class="card mt"><h3 style="margin:0">${tr`Încasări din bilete`}</h3>
      <dl class="bf mt"><dt>${tr`Vânzări brute`}</dt><dd>${E(I.gross)}</dd><dt>${tr`Rambursări`}</dt><dd>${E(I.refunds)}</dd>
        <dt>${tr`Comision din revânzare`}</dt><dd>${E(I.fee_org)}</dd><dt>${tr`Net`}</dt><dd><b>${E(I.net)}</b></dd>
        <dt>${tr`Bilete`}</dt><dd>${tr`${num(I.tickets)} din ${num(I.capacity)}`}</dd>
        <dt>${tr`La ritmul de acum`}</dt><dd>${tr`${E(I.per_day)} pe zi · ${E(I.forecast)} până la ediție, în ${num(I.days_left)} zile`}</dd></dl>
      <p class="tiny" style="margin:8px 0 0">${I.ticketing === 'eps' ? tr`Din datele EPS importate.` : tr`Din vânzările ediției.`} ${tr`Prognoza ține ritmul ultimelor 14 zile; nu e o promisiune.`}</p></div>` : ''}`;
  const reload = () => budgetSec(box, s, d);
  const ok = $('#bp-ok', box); if (ok) ok.onclick = () => approveModal(s, d, B, reload);
  const nb = $('#bl-new', box); if (nb) nb.onclick = () => lineModal(s, d, B, null, reload);
  const nm = $('#bm-new', box); if (nm) nm.onclick = () => moveModal(s, d, B, reload);
  $$('[data-env]', box).forEach((b) => b.onclick = () => envelopeModal(s, d, B, b.dataset.env, reload));
  $$('[data-line]', box).forEach((el) => { el.onclick = () => lineModal(s, d, B, B.lines.find((l) => l.id === el.dataset.line), reload); el.onkeydown = (e) => { if (e.key === 'Enter') el.click(); }; });
  $$('[data-mv]', box).forEach((b) => b.onclick = async () => {
    const [id, yes] = b.dataset.mv.split('|');
    const x = await rpc('console_request_decide', { p_session: s.session, p_id: id, p_approve: yes === '1', p_note: null });
    if (!x.ok) return toast(x.error === 'not_enough' ? tr`Acolo mai sunt doar ${E(x.left)}.` : errText(x), 'bad');
    toast(x.status === 'approved' ? tr('Aprobată.') : x.status === 'failed' ? tr('Nu s-a putut face: banii nu mai sunt acolo.') : tr('Refuzată.'), x.status === 'failed' ? 'bad' : 'ok'); reload();
  });
  $('#bl-csv', box).onclick = () => save(`buget-${d.event.slug}.csv`, [[tr('Departament'), tr('Linie'), tr('Echipa'), tr('Aprobat'), tr('Buget'), tr('Angajat'), tr('Facturat'), tr('Plătit'), tr('Rămâne')],
    ...B.lines.map((l) => [l.department, l.name, l.team_name || '', l.baseline ?? '', l.amount, l.committed, l.invoiced, l.paid, leftOf(l)])]);
}

function approveModal(s, d, B, done) {
  const D = B.departments;
  modal(`<h3>${tr`Aprobi bugetul ediției?`}</h3>
    <dl class="bf">${D.map((x) => `<dt>${esc(x.name)}</dt><dd>${E(x.envelope)}</dd>`).join('')}<dt><b>${tr`Total`}</b></dt><dd><b>${E(D.reduce((a, x) => a + Number(x.envelope), 0))}</b></dd></dl>
    <p class="tiny">${tr`Plafoanele și liniile de acum rămân bugetul aprobat. După aceea, orice sumă se schimbă printr-o mutare cu motiv: în departament o face șeful lui, între departamente o aprobă finanțele.`}</p>
    <button class="btn primary block mt" id="ap-go">${tr`Aprobă bugetul`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#ap-go', m).onclick = async () => {
      const r = await rpc('budget_approve', { p_session: s.session, p_slug: d.event.slug });
      if (!r.ok) return toast(errText(r), 'bad');
      close(); toast(tr('Bugetul e aprobat.'), 'ok'); done();
    };
  });
}

function envelopeModal(s, d, B, id, done) {
  const x = B.departments.find((y) => y.id === id) || { name: ((B.unbudgeted || []).find((t) => t.id === id) || {}).name || '', allocated: 0, set: false };
  modal(`<h3>${esc(x.name)}</h3>
    <label for="en-a">${tr`Plafonul departamentului (€)`}</label><input id="en-a" type="number" min="0" step="1000" value="${x.set ? esc(Math.round(x.envelope)) : ''}">
    <p class="tiny">${tr`Liniile lui au acum ${E(x.allocated)}. Șeful departamentului împarte plafonul pe linii.`}</p>
    <button class="btn primary block mt" id="en-go">${tr`Salvează`}</button>
    ${x.set ? `<button class="btn ghost block" id="en-rm" style="margin-top:6px">${tr`Fără plafon`}</button>` : ''}
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    const go = async (amount) => {
      const r = await rpc('budget_dept_set', { p_session: s.session, p_slug: d.event.slug, p_team: id, p_amount: amount });
      if (!r.ok) return toast(r.error === 'below_lines' ? tr`Liniile departamentului au deja ${E(r.lines)}.` : errText(r), 'bad');
      close(); toast(tr('Salvat.'), 'ok'); done();
    };
    $('#en-go', m).onclick = () => go($('#en-a', m).value === '' ? null : Number($('#en-a', m).value));
    const rm = $('#en-rm', m); if (rm) rm.onclick = () => go(null);
  });
}

function lineModal(s, d, B, l, done) {
  const D = B.departments.filter((x) => x.edit);
  const after = !!B.plan;
  // the teams of the departments the person keeps, each department first
  const opts = D.map((x) => `<optgroup label="${esc(x.name)}">${B.teams.filter((t) => t.dept === x.id).sort((a, b) => Number(b.top) - Number(a.top))
    .map((t) => `<option value="${esc(t.id)}" ${l && l.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('');
  modal(`<h3>${l ? esc(l.name) : tr`Linie de buget nouă`}</h3>
    <label for="bl-t">${tr`Echipa care o cheltuie`}</label><select id="bl-t">${opts}</select>
    <label for="bl-n">${tr`Linie`}</label><input id="bl-n" value="${esc(l ? raw(l, 'name') : '')}" maxlength="120" placeholder="${tr`Ex: Scene și structuri`}">
    <label for="bl-a">${after && !l ? tr`Din ce nu e împărțit (€)` : tr`Buget (€)`}</label><input id="bl-a" type="number" min="0" step="100" value="${esc(l ? Math.round(l.amount) : '')}" ${after && l ? 'disabled' : ''}>
    <p class="tiny" id="bl-h"></p>
    ${after && !l ? `<label for="bl-r">${tr`De ce`}</label><input id="bl-r" maxlength="300">` : ''}
    ${l ? `<p class="tiny">${tr`Angajat ${eur(l.committed)} · facturat ${eur(l.invoiced)} · plătit ${eur(l.paid)}`}</p>` : ''}
    <button class="btn primary block mt" id="bl-go">${tr`Salvează`}</button>
    ${l && !Number(l.committed) && !Number(l.pending) ? `<button class="btn ghost block" id="bl-rm" style="margin-top:6px">${tr`Scoate linia`}</button>` : ''}
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    const hint = () => {
      const t = B.teams.find((y) => y.id === $('#bl-t', m).value) || {}, x = B.departments.find((y) => y.id === t.dept) || {};
      $('#bl-h', m).textContent = after && l ? tr`Suma se schimbă printr-o mutare de bani.`
        : x.set || after ? tr`Neîmpărțit în departament: ${E(Number(x.envelope) - Number(x.allocated))}` : tr`Departamentul nu are încă un plafon.`;
    };
    hint(); $('#bl-t', m).onchange = hint;
    $('#bl-go', m).onclick = async () => {
      const x = await rpc('budget_line_set', { p_session: s.session, p_slug: d.event.slug, p_line: { id: l ? l.id : '', team: $('#bl-t', m).value, name: $('#bl-n', m).value,
        amount: $('#bl-a', m).value, note: l ? raw(l, 'note') || '' : '', reason: $('#bl-r', m) ? $('#bl-r', m).value : '' } });
      if (!x.ok) return toast(['not_enough', 'over_envelope'].includes(x.error) ? `${errText(x)} ${tr`Mai sunt ${E(x.left)}.`}` : errText(x), 'bad');
      close(); toast(tr('Salvat.'), 'ok'); done();
    };
    const rm = $('#bl-rm', m);
    if (rm) rm.onclick = async () => { const x = await rpc('budget_line_remove', { p_session: s.session, p_line: l.id }); if (!x.ok) return toast(errText(x), 'bad'); close(); done(); };
  });
}

// moves money: inside a department at once for its head, otherwise as a request (the hint says which)
function moveModal(s, d, B, done) {
  const D = B.departments;
  const all = [...D, ...(B.can.move_any ? (B.unbudgeted || []).map((t) => ({ ...t, envelope: 0, allocated: 0, edit: true })) : [])];
  const group = (x, from) => `<optgroup label="${esc(x.name)}"><option value="d:${esc(x.id)}">${from ? tr`${esc(x.name)} · neîmpărțit · ${E(x.envelope - x.allocated)}` : tr`${esc(x.name)} · neîmpărțit`}</option>${
    B.lines.filter((l) => l.dept === x.id).map((l) => `<option value="l:${esc(l.id)}">${esc(l.name)}${from ? ` · ${E(leftOf(l))}` : ''}</option>`).join('')}</optgroup>`;
  modal(`<h3>${tr`Mută bani`}</h3>
    <label for="mv-f">${tr`De unde`}</label><select id="mv-f">${B.can.move_any ? `<option value="new">${tr`Bani noi în buget`}</option>` : ''}${D.map((x) => group(x, true)).join('')}</select>
    <label for="mv-t">${tr`Unde`}</label><select id="mv-t">${all.map((x) => group(x, false)).join('')}${B.can.move_any ? `<option value="out">${tr`Scoate din buget`}</option>` : ''}</select>
    <div class="field-row"><div><label for="mv-a">${tr`Suma (€)`}</label><input id="mv-a" type="number" min="1" step="100"></div><div></div></div>
    <label for="mv-r">${tr`De ce`}</label><input id="mv-r" maxlength="300" placeholder="${tr`Ex: al doilea generator pentru Main Stage`}">
    <p class="tiny" id="mv-h"></p>
    <button class="btn primary block mt" id="mv-go">${tr`Mută`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    const deptOf = (v) => (v.startsWith('d:') ? v.slice(2) : v.startsWith('l:') ? lineOf(B, v.slice(2)).dept : null);
    const hint = () => {
      const f = deptOf($('#mv-f', m).value), t = deptOf($('#mv-t', m).value), fx = all.find((x) => x.id === f);
      $('#mv-h', m).textContent = !f || !t ? tr`Se face pe loc; șeful departamentului află.`
        : f === t ? (fx && fx.edit ? tr`Se face pe loc, cu motivul tău în istoric.` : tr`Ajunge la șeful departamentului spre aprobare.`)
        : B.can.move_any ? tr`Se face pe loc; șefii celor două departamente află.` : tr`Între departamente, ajunge la finanțe spre aprobare.`;
    };
    hint(); $('#mv-f', m).onchange = hint; $('#mv-t', m).onchange = hint;
    $('#mv-go', m).onclick = async () => {
      const f = $('#mv-f', m).value, t = $('#mv-t', m).value, p = { amount: $('#mv-a', m).value, reason: $('#mv-r', m).value };
      if (f.startsWith('d:')) p.from_dept = f.slice(2); else if (f.startsWith('l:')) p.from_line = f.slice(2);
      if (t.startsWith('d:')) p.to_dept = t.slice(2); else if (t.startsWith('l:')) p.to_line = t.slice(2);
      if (!p.reason.trim()) { toast(tr('Scrie de ce.'), 'bad'); $('#mv-r', m).focus(); return; }
      const x = await rpc('budget_move', { p_session: s.session, p_slug: d.event.slug, p_move: p });
      if (!x.ok) return toast(x.error === 'not_enough' ? tr`Acolo mai sunt doar ${E(x.left)}.` : errText(x), 'bad');
      close(); toast(x.status === 'done' ? tr('Mutat.') : tr`Trimisă lui ${x.approver} spre aprobare.`, 'ok'); done();
    };
  });
}

// ---------------------------------------------------------------- orders
export async function ordersSec(box, s, d) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const B = await load(box, s, d.event.slug); if (!B) return;
  let f = 'all', q = '';
  const draw = () => {
    const list = B.orders.filter((o) => (f === 'all' || (f === 'closed' ? ['declined', 'cancelled'].includes(o.status) : o.status === f))
      && (!q || `${o.number} ${o.supplier} ${o.description} ${lineOf(B, o.line).name}`.toLowerCase().includes(q)));
    const billed = (o) => o.invoices.filter((i) => i.status !== 'rejected').reduce((a, i) => a + Number(i.amount), 0);
    const counts = { pending: B.orders.filter((o) => o.status === 'pending').length };
    box.innerHTML = `
      <div class="row between mt" style="gap:8px;flex-wrap:wrap;align-items:center">
        <div class="row" style="gap:6px;flex-wrap:wrap">${[['all', tr('Toate')], ['pending', tr('Așteaptă')], ['approved', tr('Aprobate')], ['closed', tr('Refuzate sau anulate')]]
          .map(([k, l]) => `<button class="chipbtn ${f === k ? 'on' : ''}" data-f="${k}">${l}${k === 'pending' && counts.pending ? ` <span class="tiny">${num(counts.pending)}</span>` : ''}</button>`).join('')}</div>
        <div class="row" style="gap:6px"><button class="btn small dark" id="po-new">${tr`+ Comandă`}</button><button class="btn small ghost" id="po-csv">${tr`Export CSV`}</button></div></div>
      <input type="search" id="po-q" class="mt" placeholder="${tr`Caută furnizor, număr sau linie`}" value="${esc(q)}" aria-label="${tr`Caută`}">
      <div class="card mt pol">${list.map((o) => { const b = billed(o); return `<button type="button" class="porow" data-po="${esc(o.id)}">
          <div class="grow"><div><b>${esc(o.number)}</b> · ${esc(o.supplier)}</div><div class="small">${esc(o.description)}</div>
            <div class="tiny">${esc([lineOf(B, o.line).name, first(o.requested_name), day(o.created_at), o.doc ? o.doc.title : ''].filter(Boolean).join(' · '))}</div></div>
          <div class="pon"><span class="num">${eur(o.amount)}</span>${chip(PO, o.status)}${o.status === 'approved' && b ? `<span class="tiny">${tr`facturat ${pct(b, o.amount)}%`}</span>` : ''}</div></button>`; }).join('')
        || `<p class="small" style="margin:0">${tr`Nicio comandă.`}</p>`}</div>`;
    $$('[data-f]', box).forEach((b) => b.onclick = () => { f = b.dataset.f; draw(); });
    $('#po-q', box).oninput = (e) => { q = e.target.value.trim().toLowerCase(); const pos = e.target.selectionStart; draw(); const i = $('#po-q', box); i.focus(); i.setSelectionRange(pos, pos); };
    $('#po-new', box).onclick = () => newOrder(s, d, B, () => ordersSec(box, s, d));
    $('#po-csv', box).onclick = () => save(`comenzi-${d.event.slug}.csv`, [[tr('Număr'), tr('Furnizor'), tr('Descriere'), tr('Linie'), tr('Valoare'), tr('Stare'), tr('Facturat'), tr('Cerută de'), tr('Data')],
      ...B.orders.map((o) => [o.number, o.supplier, o.description, lineOf(B, o.line).name, o.amount, PO[o.status][0], billed(o), first(o.requested_name), String(o.created_at).slice(0, 10)])]);
    $$('[data-po]', box).forEach((b) => b.onclick = () => orderSheet(s, d, B, B.orders.find((o) => o.id === b.dataset.po), () => ordersSec(box, s, d)));
  };
  draw();
  const want = new URLSearchParams((location.hash.split('?')[1]) || '').get('po');
  if (want) { const o = B.orders.find((x) => x.id === want); if (o) orderSheet(s, d, B, o, () => ordersSec(box, s, d)); }
}

function newOrder(s, d, B, done) {
  const mine = B.lines.filter((l) => l.detail);
  if (!mine.length) return toast(tr('Nu ai linii de buget pe care să comanzi.'), 'bad');
  const deps = [...new Set(mine.map((l) => l.department))];
  const contracts = B.docs.filter((x) => x.db);
  modal(`<h3>${tr`Comandă nouă`}</h3>
    <label for="po-l">${tr`Linia de buget`}</label><select id="po-l">${deps.map((dep) => `<optgroup label="${esc(dep)}">${mine.filter((l) => l.department === dep).map((l) => `<option value="${esc(l.id)}">${esc(l.name)} · ${tr`rămân ${eur(leftOf(l))}`}</option>`).join('')}</optgroup>`).join('')}</select>
    <label for="po-s">${tr`Furnizor`}</label><input id="po-s" maxlength="120" placeholder="${tr`Ex: Electro Event SRL`}">
    <label for="po-d">${tr`Ce se comandă`}</label><input id="po-d" maxlength="300">
    <div class="field-row"><div><label for="po-a">${tr`Valoare (€, fără TVA)`}</label><input id="po-a" type="number" min="1" step="1"></div>
      <div><label for="po-n">${tr`Necesar până pe`}</label><input id="po-n" type="date"></div></div>
    ${contracts.length ? `<label for="po-c">${tr`Contractul`}</label><select id="po-c"><option value="">${tr`fără`}</option>${contracts.map((x) => `<option value="${esc(x.id)}">${esc(x.db)} › ${esc(x.title)}</option>`).join('')}</select>` : ''}
    <p class="tiny" id="po-why">${tr`Sub ${eur(B.auto_limit)} și în limita liniei, comanda e aprobată pe loc; altfel ajunge la finanțe.`}</p>
    <button class="btn primary block mt" id="po-go">${tr`Trimite comanda`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    const hint = () => {
      const l = lineOf(B, $('#po-l', m).value), a = Number($('#po-a', m).value || 0);
      $('#po-why', m).textContent = !a ? tr`Sub ${eur(B.auto_limit)} și în limita liniei, comanda e aprobată pe loc; altfel ajunge la finanțe.`
        : a > leftOf(l) ? tr`Depășește linia cu ${eur(a - leftOf(l))}: ajunge la finanțe spre aprobare.`
        : a > B.auto_limit && !B.can.pay ? tr`Peste ${eur(B.auto_limit)}: ajunge la finanțe spre aprobare.` : tr`Se aprobă pe loc.`;
    };
    $('#po-l', m).onchange = hint; $('#po-a', m).oninput = hint;
    $('#po-go', m).onclick = async () => {
      const x = await rpc('po_create', { p_session: s.session, p_slug: d.event.slug, p_po: { line: $('#po-l', m).value, supplier: $('#po-s', m).value, description: $('#po-d', m).value,
        amount: $('#po-a', m).value, needed_by: $('#po-n', m).value, doc: $('#po-c', m) ? $('#po-c', m).value : '' } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(x.status === 'approved' ? tr`${x.number} aprobată.` : tr`${x.number} trimisă lui ${first(x.approver)} spre aprobare.`, 'ok'); done();
    };
  });
}

function orderSheet(s, d, B, o, done) {
  const l = lineOf(B, o.line);
  const billed = o.invoices.filter((i) => i.status !== 'rejected').reduce((a, i) => a + Number(i.amount), 0);
  modal(`<h3>${esc(o.number)} · ${esc(o.supplier)}</h3>
    <p class="small" style="margin-top:0">${esc(o.description)}</p>
    <dl class="bf"><dt>${tr`Valoare`}</dt><dd><b>${eur(o.amount)}</b></dd><dt>${tr`Linia`}</dt><dd>${esc(l.department || '')} › ${esc(l.name || '')}</dd>
      <dt>${tr`Stare`}</dt><dd>${chip(PO, o.status)}${o.status === 'pending' && o.approver ? ` <span class="tiny">${tr`la ${esc(first(o.approver))}`}</span>` : ''}${o.decided_by && o.status !== 'pending' ? ` <span class="tiny">${esc(first(o.decided_by))} · ${esc(day(o.decided_at))}</span>` : ''}</dd>
      <dt>${tr`Cerută de`}</dt><dd>${esc(first(o.requested_name))} · ${esc(day(o.created_at))}</dd>
      ${o.needed_by ? `<dt>${tr`Necesar până pe`}</dt><dd>${esc(day(o.needed_by))}</dd>` : ''}
      ${o.doc ? `<dt>${tr`Contractul`}</dt><dd><a class="xref" href="#/docs/${esc(o.doc.id)}">${esc(o.doc.title)}</a></dd>` : ''}
      <dt>${tr`Facturat`}</dt><dd>${tr`${eur(billed)} din ${eur(o.amount)}`}${billed > o.amount ? ` <span class="warn-ink">${tr`peste comandă`}</span>` : ''}</dd></dl>
    ${o.invoices.length ? `<h4 class="mt" style="margin-bottom:4px">${tr`Facturi`}</h4>${o.invoices.map((i) => `<div class="orow"><div class="grow"><b>${esc(i.number)}</b> <span class="tiny">· ${esc(day(i.issued_on))}</span>
        <div class="tiny">${esc([i.received_name && tr`primită de ${first(i.received_name)}`, i.confirmed_name && tr`confirmată de ${first(i.confirmed_name)}`, i.paid_on && tr`plătită pe ${day(i.paid_on)}`].filter(Boolean).join(' · '))}</div></div>
        <span class="num small">${eur(i.amount)}</span>${chip(INV, i.status)}</div>`).join('')}` : ''}
    ${o.request && o.status === 'pending' ? `<div class="row mt" style="gap:6px"><button class="btn small dark" data-dec="1">${tr`Aprobă`}</button><button class="btn small" data-dec="0">${tr`Refuză`}</button></div>` : ''}
    ${o.status === 'approved' ? `<button class="btn block mt" id="po-inv">${tr`+ Factură`}</button>` : ''}
    ${['pending', 'approved'].includes(o.status) && !billed && (o.requested_by === B.can.me || B.can.all) ? `<button class="btn ghost block" id="po-x" style="margin-top:6px">${tr`Anulează comanda`}</button>` : ''}
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`, (m, close) => {
    $$('[data-dec]', m).forEach((b) => b.onclick = async () => {
      const x = await rpc('console_request_decide', { p_session: s.session, p_id: o.request, p_approve: b.dataset.dec === '1', p_note: null });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(x.status === 'approved' ? tr('Aprobată.') : tr('Refuzată.'), 'ok'); done();
    });
    const inv = $('#po-inv', m);
    if (inv) inv.onclick = () => { close(); invoiceModal(s, o, done); };
    const cx = $('#po-x', m);
    if (cx) cx.onclick = async () => { const x = await rpc('po_cancel', { p_session: s.session, p_po: o.id }); if (!x.ok) return toast(errText(x), 'bad'); close(); toast(tr('Anulată.'), 'ok'); done(); };
  });
}

function invoiceModal(s, o, done) {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' });
  modal(`<h3>${tr`Factură pentru ${esc(o.number)}`}</h3><p class="small" style="margin-top:0">${esc(o.supplier)} · ${eur(o.amount)}</p>
    <div class="field-row"><div><label for="iv-n">${tr`Numărul facturii`}</label><input id="iv-n" maxlength="40"></div><div><label for="iv-a">${tr`Valoare (€, fără TVA)`}</label><input id="iv-a" type="number" min="1" step="0.01"></div></div>
    <div class="field-row"><div><label for="iv-i">${tr`Emisă pe`}</label><input id="iv-i" type="date" value="${today}"></div><div><label for="iv-d">${tr`Scadentă pe`}</label><input id="iv-d" type="date"></div></div>
    <p class="tiny">${tr`Fără scadență, plata e la 30 de zile. Departamentul confirmă livrarea, apoi finanțele plătesc.`}</p>
    <button class="btn primary block mt" id="iv-go">${tr`Înregistrează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#iv-go', m).onclick = async () => {
      const x = await rpc('invoice_add', { p_session: s.session, p_po: o.id, p_inv: { number: $('#iv-n', m).value, amount: $('#iv-a', m).value, issued_on: $('#iv-i', m).value, due_on: $('#iv-d', m).value } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(x.over ? tr`Înregistrată, dar trece peste comandă cu ${eur(x.over)}.` : tr('Înregistrată.'), x.over ? 'bad' : 'ok'); done();
    };
  });
}
