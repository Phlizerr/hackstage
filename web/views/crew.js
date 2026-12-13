// UAN's workforce for an edition (migration 030): the crew of every team as records (volunteers who applied, contractors'
// staff, the festival's own), with their status and papers; the ready ones get an accreditation request. The rota: what each
// team needs per day against who is placed, with the gate posts beside; placing people (never twice at once), checking them in
// and out at the post, their hours. A team's lead manages their team; who runs the edition, all of them.
import { rpc, esc, num, toast, errText, modal, $, $$, tr, LOCALE } from '../lib.js';
import { download } from './docs-export.js';
import { parseCsv } from './docs-io.js';

const ST = { applied: [tr('A aplicat'), ''], screened: [tr('Selectat'), ''], offered: [tr('Ofertă trimisă'), 'sun'], confirmed: [tr('Confirmat'), 'ok'], declined: [tr('Refuzat'), 'bad'], withdrawn: [tr('S-a retras'), 'bad'] };
const KIND = { volunteer: tr('Voluntar'), contractor: tr('Colaborator'), staff: tr('Angajat') };
const PAPERS = [['contract_ok', tr('Contract')], ['training_ok', tr('Instruire')], ['photo_ok', tr('Fotografie')]];
const day = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
const csv = (rows) => rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
const save = (name, rows) => download(name, new Blob([`﻿${csv(rows)}`], { type: 'text/csv;charset=utf-8' }));
const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

async function load(box, s, slug) {
  const r = await rpc('console_crew', { p_session: s.session, p_slug: slug });
  if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return null; }
  return r;
}
const manages = (C, team) => C.can.teams.includes(team);

// ---------------------------------------------------------------- the crew: applications, papers, accreditation
export async function crewSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  let C = await load(box, s, d.event.slug); if (!C) return;
  // the teams that have crew; the others (that the person manages) wait in a list, for the first person added
  const teamsWith = () => C.teams.filter((t) => C.crew.some((c) => c.team === t.id) || t.id === team);
  const others = () => C.teams.filter((t) => t.manage && !teamsWith().some((x) => x.id === t.id));
  let team = '';
  team = (teamsWith().find((t) => t.manage) || teamsWith()[0] || C.teams.find((t) => t.manage) || {}).id || '';
  let st = '', q = '', sel = new Set();
  const draw = () => {
    const mine = C.crew.filter((c) => !team || c.team === team);
    const list = mine.filter((c) => (!st || (st === 'ready' ? c.ready : c.status === st)) && (!q || fold(`${c.name} ${c.company || ''} ${c.phone || ''}`).includes(q)));
    const n = (k) => mine.filter((c) => c.status === k).length;
    const can = manages(C, team);
    box.innerHTML = `
      <div class="row mt" style="gap:6px;flex-wrap:wrap;align-items:center">${teamsWith().map((t) => `<button class="chipbtn ${team === t.id ? 'on' : ''}" data-team="${esc(t.id)}">${esc(t.name)} <span class="tiny">${num(C.crew.filter((c) => c.team === t.id).length)}</span></button>`).join('')}
        ${others().length ? `<select id="cw-ot" class="cw-ot" aria-label="${tr`Altă echipă`}"><option value="">${tr`Altă echipă…`}</option>${others().map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select>` : ''}</div>
      <div class="funnel mt">${[['applied', tr('Au aplicat')], ['screened', tr('Selectați')], ['offered', tr('Cu ofertă')], ['confirmed', tr('Confirmați')], ['ready', tr('Gata: cu toate actele')]]
        .map(([k, l]) => `<button class="fstep ${st === k ? 'on' : ''}" data-st="${k}"><b>${num(k === 'ready' ? mine.filter((c) => c.ready).length : n(k))}</b><span>${l}</span></button>`).join('')}</div>
      <div class="row between mt" style="gap:8px;flex-wrap:wrap;align-items:center">
        <input type="search" id="cw-q" placeholder="${tr`Caută nume, firmă, telefon`}" value="${esc(q)}" aria-label="${tr`Caută`}" style="max-width:320px">
        <div class="row" style="gap:6px">${can ? `<button class="btn small dark" id="cw-add">${tr`+ Om`}</button><button class="btn small" id="cw-imp">${tr`Importă CSV`}</button>` : ''}<button class="btn small ghost" id="cw-csv">${tr`Ore, CSV`}</button></div></div>
      ${sel.size ? `<div class="bulk mt"><b>${tr`${num(sel.size)} selectați`}</b>
        <select id="cw-bst" aria-label="${tr`Stare`}"><option value="">${tr`Schimbă starea…`}</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select>
        ${C.can.credentials && C.cred_types.length ? `<select id="cw-cred" aria-label="${tr`Acreditare`}"><option value="">${tr`Cere acreditare…`}</option>${C.cred_types.map((t) => `<option value="${esc(t.key)}">${esc(t.name)}</option>`).join('')}</select>` : ''}
        <button class="linkbtn" id="cw-none">${tr`Deselectează`}</button></div>` : ''}
      <div class="card mt crl">${list.slice(0, 300).map((c) => `<div class="crrow">
          ${can ? `<input type="checkbox" data-sel="${esc(c.id)}" ${sel.has(c.id) ? 'checked' : ''} aria-label="${tr`Selectează`}">` : ''}
          <button type="button" class="grow crname" data-cr="${esc(c.id)}"><b>${esc(c.name)}</b><span class="tiny">${esc([KIND[c.kind], c.company].filter(Boolean).join(' · '))}${c.shifts ? ` · ${esc(tr`${num(c.shifts)} ture`)}` : ''}</span></button>
          <div class="papers">${PAPERS.map(([k, l]) => `<button type="button" class="pp ${c[k] ? 'on' : ''}" ${can ? `data-pp="${esc(c.id)}|${k}"` : 'disabled'} title="${l}">${l[0]}</button>`).join('')}</div>
          <span class="chip ${ST[c.status][1]}">${ST[c.status][0]}</span>${c.credential ? `<span class="tiny">${tr`acreditare`}</span>` : ''}</div>`).join('')
        || `<p class="small" style="margin:0">${tr`Nimeni aici.`}</p>`}
        ${list.length > 300 ? `<p class="tiny" style="margin:10px 0 0">${tr`Primii 300 din ${num(list.length)}: caută ca să-i găsești pe ceilalți.`}</p>` : ''}</div>
      <p class="tiny">${tr`Actele: contract, instruire, fotografie. Doar cine e confirmat și le are pe toate trei primește acreditare.`}</p>`;
    $$('[data-team]', box).forEach((b) => b.onclick = () => { team = b.dataset.team; sel = new Set(); draw(); });
    const ot = $('#cw-ot', box); if (ot) ot.onchange = () => { if (ot.value) { team = ot.value; sel = new Set(); draw(); } };
    $$('[data-st]', box).forEach((b) => b.onclick = () => { st = st === b.dataset.st ? '' : b.dataset.st; draw(); });
    $('#cw-q', box).oninput = (e) => { q = fold(e.target.value.trim()); const p = e.target.selectionStart; draw(); const i = $('#cw-q', box); i.focus(); i.setSelectionRange(p, p); };
    $$('[data-sel]', box).forEach((b) => b.onchange = () => { b.checked ? sel.add(b.dataset.sel) : sel.delete(b.dataset.sel); draw(); });
    $$('[data-pp]', box).forEach((b) => b.onclick = async () => {
      const [id, k] = b.dataset.pp.split('|'); const c = C.crew.find((x) => x.id === id);
      const x = await rpc('crew_set', { p_session: s.session, p_ids: [id], p_patch: { [k]: !c[k] } });
      if (!x.ok) return toast(errText(x), 'bad');
      reload();
    });
    $$('[data-cr]', box).forEach((b) => b.onclick = () => personSheet(s, d, C, C.crew.find((c) => c.id === b.dataset.cr), reload));
    const bst = $('#cw-bst', box);
    if (bst) bst.onchange = async () => { if (!bst.value) return; const x = await rpc('crew_set', { p_session: s.session, p_ids: [...sel], p_patch: { status: bst.value } }); if (!x.ok) return toast(errText(x), 'bad'); toast(tr`${num(x.changed)} schimbați.`, 'ok'); sel = new Set(); reload(); };
    const cred = $('#cw-cred', box);
    if (cred) cred.onchange = async () => {
      if (!cred.value) return;
      const x = await rpc('crew_credential', { p_session: s.session, p_ids: [...sel], p_type: cred.value });
      if (!x.ok) return toast(x.error === 'not_ready' ? tr('Niciunul din cei selectați nu e gata: confirmat, cu contract, instruire și fotografie.') : errText(x), 'bad');
      toast(tr`Acreditări cerute: ${num(x.requested)}${x.not_ready ? tr`; ${num(x.not_ready)} nu sunt gata` : ''}.`, 'ok'); sel = new Set(); reload();
    };
    const none = $('#cw-none', box); if (none) none.onclick = () => { sel = new Set(); draw(); };
    const add = $('#cw-add', box); if (add) add.onclick = () => addPerson(s, d, team, reload);
    const imp = $('#cw-imp', box); if (imp) imp.onclick = () => importCrew(s, d, C, team, reload);
    $('#cw-csv', box).onclick = () => save(`ore-${d.event.slug}.csv`, [[tr('Nume'), tr('Echipa'), tr('Firma'), tr('Tip'), tr('Stare'), tr('Ture'), tr('Ore planificate'), tr('Ore lucrate')],
      ...C.crew.filter((c) => c.shifts).map((c) => [c.name, (C.teams.find((t) => t.id === c.team) || {}).name || '', c.company || '', KIND[c.kind], ST[c.status][0], c.shifts, String(c.hours).replace('.', ','), String(c.worked).replace('.', ',')])]);
  };
  const reload = async () => { const x = await load(box, s, d.event.slug); if (x && ctx.alive) { C = x; draw(); } };
  draw();
}

function personSheet(s, d, C, c, done) {
  const can = manages(C, c.team);
  modal(`<h3>${esc(c.name)}</h3><p class="small" style="margin-top:0">${esc([KIND[c.kind], c.company, (C.teams.find((t) => t.id === c.team) || {}).name].filter(Boolean).join(' · '))}</p>
    ${c.phone || c.email ? `<p class="small">${[c.phone && `<a href="tel:${esc(c.phone.replace(/\s/g, ''))}">${esc(c.phone)}</a>`, c.email && `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`].filter(Boolean).join(' · ')}</p>` : ''}
    <label for="ps-s">${tr`Stare`}</label><select id="ps-s" ${can ? '' : 'disabled'}>${Object.entries(ST).map(([k, v]) => `<option value="${k}" ${c.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
    <div class="row mt" style="gap:12px;flex-wrap:wrap">${PAPERS.map(([k, l]) => `<label class="row tiny" style="gap:6px;align-items:center"><input type="checkbox" data-p="${k}" ${c[k] ? 'checked' : ''} ${can ? '' : 'disabled'}> ${l}</label>`).join('')}</div>
    <label for="ps-n">${tr`Notă`}</label><input id="ps-n" value="${esc(c.note || '')}" maxlength="300" ${can ? '' : 'disabled'}>
    <p class="tiny">${c.ready ? (c.credential ? tr`Gata · acreditarea e cerută.` : tr`Gata: poate primi acreditare.`) : tr`Nu e gata: trebuie confirmat, cu contract, instruire și fotografie.`}${c.shifts ? tr` · ${num(c.shifts)} ture, ${String(c.hours).replace('.', ',')} ore` : ''}</p>
    ${can ? `<button class="btn primary block mt" id="ps-go">${tr`Salvează`}</button>` : ''}<button class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`, (m, close) => {
    const go = $('#ps-go', m);
    if (go) go.onclick = async () => {
      const patch = { status: $('#ps-s', m).value, note: $('#ps-n', m).value };
      $$('[data-p]', m).forEach((x) => { patch[x.dataset.p] = x.checked; });
      const x = await rpc('crew_set', { p_session: s.session, p_ids: [c.id], p_patch: patch });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr('Salvat.'), 'ok'); done();
    };
  });
}

function addPerson(s, d, team, done) {
  modal(`<h3>${tr`Om nou`}</h3>
    <label for="ap-n">${tr`Nume`}</label><input id="ap-n" maxlength="80">
    <div class="field-row"><div><label for="ap-p">${tr`Telefon`}</label><input id="ap-p" maxlength="30"></div><div><label for="ap-k">${tr`Tip`}</label><select id="ap-k">${Object.entries(KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div></div>
    <label for="ap-c">${tr`Firma (pentru colaboratori)`}</label><input id="ap-c" maxlength="80">
    <button class="btn primary block mt" id="ap-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#ap-go', m).onclick = async () => {
      const x = await rpc('crew_add', { p_session: s.session, p_slug: d.event.slug, p_team: team, p_rows: [{ name: $('#ap-n', m).value, phone: $('#ap-p', m).value, kind: $('#ap-k', m).value, company: $('#ap-c', m).value }] });
      if (!x.ok || !x.added) return toast(x.ok ? tr('Scrie numele întreg.') : errText(x), 'bad');
      close(); toast(tr('Adăugat.'), 'ok'); done();
    };
  });
}

// a CSV from the application form or a contractor's list; columns found by their names
const COLS = { name: ['nume', 'name', 'nume complet', 'full name', 'nume si prenume', 'numele'], phone: ['telefon', 'phone', 'mobil', 'tel'], email: ['email', 'e-mail', 'mail'],
  company: ['firma', 'company', 'companie', 'societate'], ext_ref: ['id', 'nr', 'numar', 'submission id', 'response id'] };
function importCrew(s, d, C, team, done) {
  const tname = (C.teams.find((t) => t.id === team) || {}).name || '';
  modal(`<h3>${tr`Importă în ${esc(tname)}`}</h3><p class="small" style="margin-top:0">${tr`Un CSV din formularul de înscriere sau lista unei firme: coloanele nume, telefon, email, firmă și un id (ca un import repetat să nu dubleze oamenii).`}</p>
    <div class="field-row"><div><label for="ci-k">${tr`Tip`}</label><select id="ci-k">${Object.entries(KIND).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
      <div><label for="ci-c">${tr`Firma, dacă lipsește din fișier`}</label><input id="ci-c" maxlength="80"></div></div>
    <input type="file" id="ci-f" accept=".csv,text/csv" class="mt"><div id="ci-p" class="tiny mt"></div>
    <button class="btn primary block mt" id="ci-go" disabled>${tr`Importă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    let rows = [];
    $('#ci-f', m).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const t = parseCsv(await f.text());
      if (t.length < 2) { $('#ci-p', m).textContent = tr('Fișierul nu are rânduri.'); return; }
      const head = t[0].map(fold), at = {};
      for (const [k, names] of Object.entries(COLS)) at[k] = head.findIndex((h) => names.includes(h.trim()));
      if (at.name < 0) { $('#ci-p', m).textContent = tr('Nu găsesc coloana cu numele.'); return; }
      rows = t.slice(1).filter((r) => r.some((x) => x && x.trim())).map((r) => Object.fromEntries(Object.entries(at).filter(([, i]) => i >= 0).map(([k, i]) => [k, (r[i] || '').trim()])));
      $('#ci-p', m).textContent = tr`${num(rows.length)} rânduri · coloane găsite: ${Object.entries(at).filter(([, i]) => i >= 0).map(([k]) => k).join(', ')}`;
      $('#ci-go', m).disabled = !rows.length;
    };
    $('#ci-go', m).onclick = async () => {
      const kind = $('#ci-k', m).value, co = $('#ci-c', m).value.trim();
      let added = 0, updated = 0, refused = 0;
      for (let i = 0; i < rows.length; i += 1000) {
        const x = await rpc('crew_add', { p_session: s.session, p_slug: d.event.slug, p_team: team, p_rows: rows.slice(i, i + 1000).map((r) => ({ ...r, kind, company: r.company || co })) });
        if (!x.ok) return toast(errText(x), 'bad');
        added += x.added; updated += x.updated; refused += x.refused.length;
      }
      close(); toast(tr`Importat: ${num(added)} noi, ${num(updated)} actualizați${refused ? tr`, ${num(refused)} rânduri fără nume` : ''}.`, 'ok'); done();
    };
  });
}

// ---------------------------------------------------------------- the rota: coverage, then a day's shifts
export async function rotaSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  let C = await load(box, s, d.event.slug); if (!C) return;
  let sel = { day: (C.days[0] || {}).no || 1, team: '' };
  const draw = () => {
    // the teams that plan shifts (a new team's first shift comes from "+ Tură")
    const teams = C.teams.filter((t) => C.shifts.some((x) => x.team === t.id));
    const cell = (team, dn) => { const xs = C.shifts.filter((x) => x.team === team && x.day === dn); return { need: xs.reduce((a, x) => a + x.need, 0), have: xs.reduce((a, x) => a + x.people.length, 0) }; };
    const cls = (c) => (!c.need ? '' : c.have >= c.need ? 'ok' : c.have >= c.need / 2 ? 'warn' : 'bad');
    const meals = (dn) => C.shifts.filter((x) => x.day === dn && x.hours >= 5).reduce((a, x) => a + x.people.length, 0);
    const gates = (dn) => (C.gates || []).filter((g) => g.day === dn).reduce((a, g) => ({ need: a.need + g.need, have: a.have + g.placed }), { need: 0, have: 0 });
    const dayShifts = C.shifts.filter((x) => x.day === sel.day && (!sel.team || x.team === sel.team));
    const byId = Object.fromEntries(C.crew.map((c) => [c.id, c]));
    box.innerHTML = `
      <div class="card mt cov"><div class="row between" style="gap:8px;flex-wrap:wrap"><h3 style="margin:0">${tr`Acoperire`}</h3><span class="tiny">${tr`oameni puși pe ture din câți trebuie, pe zile`}</span></div>
        <div class="covt"><table><thead><tr><th></th>${C.days.map((x) => `<th>${esc(day(x.day))}</th>`).join('')}</tr></thead><tbody>
          ${teams.map((t) => `<tr><th>${esc(t.name)}</th>${C.days.map((x) => { const c = cell(t.id, x.no); return `<td><button type="button" class="cv ${cls(c)} ${sel.day === x.no && sel.team === t.id ? 'on' : ''}" data-cell="${esc(t.id)}|${x.no}">${c.need ? `${num(c.have)}<em>/${num(c.need)}</em>` : '—'}</button></td>`; }).join('')}</tr>`).join('')}
          ${C.gates && C.gates.length ? `<tr class="gr"><th>${tr`Porți (posturi)`}</th>${C.days.map((x) => { const c = gates(x.no); return `<td><a class="cv ${cls(c)}" href="#/e/${esc(d.event.slug)}/ture">${c.need ? `${num(c.have)}<em>/${num(c.need)}</em>` : '—'}</a></td>`; }).join('')}</tr>` : ''}
          <tr class="ml"><th>${tr`Mese (ture de 5 ore sau mai mult)`}</th>${C.days.map((x) => `<td>${num(meals(x.no))}</td>`).join('')}</tr>
        </tbody></table></div></div>
      <div class="row between mt2" style="gap:8px;flex-wrap:wrap;align-items:center">
        <div class="row" style="gap:6px;flex-wrap:wrap">${C.days.map((x) => `<button class="chipbtn ${sel.day === x.no ? 'on' : ''}" data-day="${x.no}">${esc(day(x.day))}</button>`).join('')}
          ${sel.team ? `<button class="chipbtn on" data-allteams>${esc((C.teams.find((t) => t.id === sel.team) || {}).name)} ✕</button>` : ''}</div>
        ${C.can.teams.length ? `<button class="btn small dark" id="sh-new">${tr`+ Tură`}</button>` : ''}</div>
      <div class="rshifts mt">${dayShifts.map((x) => { const t = C.teams.find((y) => y.id === x.team) || {}; const can = manages(C, x.team);
        return `<div class="card shc"><div class="row between" style="gap:8px;align-items:baseline"><div><b>${esc(x.starts)}–${esc(x.ends)}</b> · ${esc(t.name)}${x.place ? ` <span class="tiny">· ${esc(x.place)}</span>` : ''}</div>
            <span class="tiny ${x.people.length < x.need ? 'warn-ink' : ''}">${tr`${num(x.people.length)} din ${num(x.need)}`}</span></div>
          <div class="bbar"><i class="c" style="width:${Math.min(100, Math.round((x.people.length / x.need) * 100))}%"></i></div>
          <div class="shp">${x.people.map((p) => { const c = byId[p.id] || { name: '?' }; return `<span class="shpp ${p.out ? 'out' : p.in ? 'in' : ''}">${esc(c.name)}
              ${can ? `${!p.in ? `<button type="button" data-ck="${esc(x.id)}|${esc(p.id)}|in" title="${tr`A venit`}">${tr`intrat`}</button>` : !p.out ? `<button type="button" data-ck="${esc(x.id)}|${esc(p.id)}|out" title="${tr`A plecat`}">${tr`ieșit`}</button>` : ''}
              <button type="button" data-rm="${esc(x.id)}|${esc(p.id)}" aria-label="${tr`Scoate de pe tură`}">×</button>` : ''}</span>`; }).join('') || `<span class="tiny">${tr`Nimeni încă.`}</span>`}</div>
          ${can ? `<div class="row mt" style="gap:6px;flex-wrap:wrap"><select data-add="${esc(x.id)}" aria-label="${tr`Pune pe tură`}"><option value="">${tr`Pune pe tură…`}</option>
              ${C.crew.filter((c) => c.team === x.team && c.status === 'confirmed' && !x.people.some((p) => p.id === c.id)).map((c) => `<option value="${esc(c.id)}">${esc(c.name)}${c.ready ? '' : ` · ${tr`fără toate actele`}`}</option>`).join('')}</select>
            <button class="linkbtn" data-shx="${esc(x.id)}">${tr`Scoate tura`}</button></div>` : ''}</div>`; }).join('')
        || `<div class="card"><p class="small" style="margin:0">${sel.team ? tr`Nicio tură în ziua asta pentru echipa aleasă.` : tr`Nicio tură în ziua asta.`}</p></div>`}</div>`;
    $$('[data-cell]', box).forEach((b) => b.onclick = () => { const [t, dn] = b.dataset.cell.split('|'); sel = { day: Number(dn), team: t }; draw(); });
    $$('[data-day]', box).forEach((b) => b.onclick = () => { sel.day = Number(b.dataset.day); draw(); });
    const all = $('[data-allteams]', box); if (all) all.onclick = () => { sel.team = ''; draw(); };
    const act = async (fn, args, msg) => { const x = await rpc(fn, { p_session: s.session, ...args }); if (!x.ok) { toast(x.error === 'overlap' ? tr`E deja pe o tură în același timp: ${x.with}.` : errText(x), 'bad'); return; } if (msg) toast(msg, 'ok'); reload(); };
    $$('[data-add]', box).forEach((el) => el.onchange = () => { if (el.value) act('crew_assign', { p_shift: el.dataset.add, p_crew: el.value, p_on: true }); });
    $$('[data-rm]', box).forEach((b) => b.onclick = () => { const [sh, c] = b.dataset.rm.split('|'); act('crew_assign', { p_shift: sh, p_crew: c, p_on: false }); });
    $$('[data-ck]', box).forEach((b) => b.onclick = () => { const [sh, c, w] = b.dataset.ck.split('|'); act('crew_check', { p_shift: sh, p_crew: c, p_what: w }); });
    $$('[data-shx]', box).forEach((b) => b.onclick = () => act('crew_shift_remove', { p_shift: b.dataset.shx }, tr('Tura a fost scoasă.')));
    const nw = $('#sh-new', box); if (nw) nw.onclick = () => shiftModal(s, d, C, sel, reload);
  };
  const reload = async () => { const x = await load(box, s, d.event.slug); if (x && ctx.alive) { C = x; draw(); } };
  draw();
}

function shiftModal(s, d, C, sel, done) {
  const mine = C.teams.filter((t) => t.manage);
  modal(`<h3>${tr`Tură nouă`}</h3>
    <div class="field-row"><div><label for="sf-t">${tr`Echipa`}</label><select id="sf-t">${mine.map((t) => `<option value="${esc(t.id)}" ${t.id === sel.team ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
      <div><label for="sf-d">${tr`Ziua`}</label><select id="sf-d">${C.days.map((x) => `<option value="${x.no}" ${x.no === sel.day ? 'selected' : ''}>${esc(day(x.day))}</option>`).join('')}</select></div></div>
    <div class="field-row"><div><label for="sf-a">${tr`De la`}</label><input id="sf-a" type="time" value="14:00"></div><div><label for="sf-b">${tr`Până la`}</label><input id="sf-b" type="time" value="22:00"></div></div>
    <div class="field-row"><div><label for="sf-p">${tr`Unde`}</label><input id="sf-p" maxlength="60" placeholder="${tr`Ex: Bar Main Stage`}"></div><div><label for="sf-n">${tr`Câți oameni`}</label><input id="sf-n" type="number" min="1" max="500" value="10"></div></div>
    <p class="tiny">${tr`O tură care trece de miezul nopții se termină a doua zi.`}</p>
    <button class="btn primary block mt" id="sf-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#sf-go', m).onclick = async () => {
      const x = await rpc('crew_shift_set', { p_session: s.session, p_slug: d.event.slug, p_shift: { team: $('#sf-t', m).value, day: $('#sf-d', m).value, starts: $('#sf-a', m).value, ends: $('#sf-b', m).value, place: $('#sf-p', m).value, need: $('#sf-n', m).value } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr('Adăugată.'), 'ok'); done();
    };
  });
}
