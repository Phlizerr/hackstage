// Databases in UAN docs: a page whose rows are pages, with typed properties and saved views (table, board, calendar, list),
// each with its filter, sort, grouping and visible columns. Money values reach only people with the money right (the database
// leaves them out); everything else is edited in place and saved at once (docs_props_set, docs_db_set; migration 025).
import { rpc, esc, eur, num, toast, errText, modal, $, $$, tr, fmtDate, LOCALE, ro } from '../lib.js';
import { icon } from './docs-icons.js';
import { download, zip } from './docs-export.js';

export const PTYPES = { text: tr('Text'), number: tr('Număr'), money: tr('Bani'), select: tr('Opțiune'), multi: tr('Mai multe opțiuni'), date: tr('Dată'), person: tr('Persoană'), checkbox: tr('Bifă'), url: tr('Link'), step: tr('Pas din plan') };
// a "Pas din plan" property points at a step of the edition's plan (a contract's delivery, an artist's arrival): the page lends the steps
let PLAN = { slug: '', steps: [] };
export const setPlan = (slug, steps) => { PLAN = { slug: slug || '', steps: steps || [] }; };
const VTYPES = { table: tr('Tabel'), board: tr('Tablou'), calendar: tr('Calendar'), list: tr('Listă') };
const COLORS = ['sand', 'sun', 'ok', 'sea', 'ink', 'bad'];
const first = (n) => String(n || '').split(' ·')[0];
const uid = () => Math.random().toString(36).slice(2, 8);
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (v) => (v ? new Date(`${v}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// ---------------------------------------------------------------- a property's value: shown, and edited
export function valueHtml(p, v, people) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (p.type === 'select') { const o = (p.options || []).find((x) => x.id === v); return o ? `<span class="opt c-${esc(o.color || 'sand')}">${esc(o.name)}</span>` : ''; }
  if (p.type === 'multi') return (Array.isArray(v) ? v : []).map((id) => (p.options || []).find((x) => x.id === id)).filter(Boolean).map((o) => `<span class="opt c-${esc(o.color || 'sand')}">${esc(o.name)}</span>`).join(' ');
  if (p.type === 'money') return esc(eur(v));
  if (p.type === 'number') return esc(num(v));
  if (p.type === 'date') return esc(fmtDay(v));
  if (p.type === 'checkbox') return v ? '✓' : '';
  if (p.type === 'person') { const x = (people || []).find((y) => y.id === v); return x ? `<span class="who">${esc(first(x.name))}</span>` : ''; }
  if (p.type === 'url') return `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(String(v).replace(/^https?:\/\//, '').slice(0, 40))}</a>`;
  if (p.type === 'step') {
    const st = PLAN.steps.find((x) => x.key === v);
    return st ? `<a class="xref step ${st.done ? 'done' : ''}" href="#/e/${esc(PLAN.slug)}/plan?step=${esc(st.key)}">${st.done ? '✓ ' : ''}${esc(st.title)}</a>` : '';
  }
  return esc(v);
}
// one editor per type; done(value) saves; `null` clears
export function editValue(anchor, p, v, people, done, onSchema) {
  document.querySelectorAll('.dpop').forEach((x) => x.remove());
  const pop = document.createElement('div'); pop.className = 'dpop';
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${Math.min(innerHeight - 300, r.bottom + 4) + scrollY}px`; pop.style.left = `${Math.min(innerWidth - 280, r.left) + scrollX}px`;
  document.body.appendChild(pop);
  const close = () => { pop.remove(); document.removeEventListener('mousedown', away, true); };
  const away = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', away, true));
  if (p.type === 'select' || p.type === 'multi') {
    const multi = p.type === 'multi'; let cur = multi ? (Array.isArray(v) ? [...v] : []) : v;
    const draw = (q = '') => {
      const list = (p.options || []).filter((o) => !q || o.name.toLowerCase().includes(q.toLowerCase()));
      pop.innerHTML = `<input class="dpop-q" placeholder="${tr`Caută sau creează…`}" value="${esc(q)}">
        ${list.map((o) => `<button type="button" data-o="${esc(o.id)}" class="${(multi ? cur.includes(o.id) : cur === o.id) ? 'on' : ''}"><span class="opt c-${esc(o.color || 'sand')}">${esc(o.name)}</span></button>`).join('')}
        ${q && !list.some((o) => o.name.toLowerCase() === q.toLowerCase()) && onSchema ? `<button type="button" data-new>${tr`Creează „${esc(q)}”`}</button>` : ''}
        <button type="button" data-clear class="tiny">${tr`Golește`}</button>`;
      const inp = $('.dpop-q', pop); inp.focus(); inp.setSelectionRange(q.length, q.length);
      inp.oninput = () => draw(inp.value);
      inp.onkeydown = (e) => { if (e.key === 'Escape') close(); if (e.key === 'Enter') { const b0 = pop.querySelector('[data-o], [data-new]'); if (b0) b0.click(); } };
      $$('[data-o]', pop).forEach((b0) => b0.onclick = () => {
        if (multi) { cur = cur.includes(b0.dataset.o) ? cur.filter((x) => x !== b0.dataset.o) : [...cur, b0.dataset.o]; done(cur); draw(inp.value); } else { done(b0.dataset.o); close(); }
      });
      const nb = $('[data-new]', pop);
      if (nb) nb.onclick = async () => {
        const o = { id: uid(), name: q.trim(), color: COLORS[(p.options || []).length % COLORS.length] };
        p.options = [...(p.options || []), o]; await onSchema();
        if (multi) { cur = [...cur, o.id]; done(cur); draw(''); } else { done(o.id); close(); }
      };
      $('[data-clear]', pop).onclick = () => { done(multi ? [] : null); close(); };
    };
    draw(); return;
  }
  if (p.type === 'step') {
    const draw = (q = '') => {
      const list = PLAN.steps.filter((x) => !q || x.title.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
      pop.innerHTML = `<input class="dpop-q" placeholder="${tr`Caută un pas din plan`}" value="${esc(q)}">
        ${list.map((x) => `<button type="button" data-s="${esc(x.key)}" class="${x.key === v ? 'on' : ''}"><span>${x.done ? '✓ ' : ''}${esc(x.title)}</span></button>`).join('') || `<p class="tiny" style="padding:6px">${tr`Niciun pas.`}</p>`}
        <button type="button" data-clear class="tiny">${tr`Golește`}</button>`;
      const inp = $('.dpop-q', pop); inp.focus(); inp.setSelectionRange(q.length, q.length);
      inp.oninput = () => draw(inp.value);
      $$('[data-s]', pop).forEach((b0) => b0.onclick = () => { done(b0.dataset.s); close(); });
      $('[data-clear]', pop).onclick = () => { done(null); close(); };
    };
    draw(); return;
  }
  if (p.type === 'person') {
    pop.innerHTML = `${people.map((x) => `<button type="button" data-p="${esc(x.id)}" class="${x.id === v ? 'on' : ''}"><span class="who">${esc(first(x.name))}</span><span class="tiny">${esc(x.title || '')}</span></button>`).join('')}
      <button type="button" data-clear class="tiny">${tr`Golește`}</button>`;
    $$('[data-p]', pop).forEach((b0) => b0.onclick = () => { done(b0.dataset.p); close(); });
    $('[data-clear]', pop).onclick = () => { done(null); close(); };
    return;
  }
  const kind = { date: 'date', number: 'number', money: 'number', url: 'url' }[p.type] || 'text';
  pop.innerHTML = `<input class="dpop-q" type="${kind}" ${kind === 'number' ? 'step="any"' : ''} value="${esc(v ?? '')}" placeholder="${esc(p.name)}">
    <div class="row" style="gap:6px"><button type="button" class="btn small dark" data-ok>${tr`Gata`}</button><button type="button" class="btn small ghost" data-clear>${tr`Golește`}</button></div>`;
  const inp = $('.dpop-q', pop); inp.focus();
  const ok = () => { const x = inp.value.trim(); done(x === '' ? null : kind === 'number' ? Number(x) : x); close(); };
  $('[data-ok]', pop).onclick = ok;
  inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') close(); };
  $('[data-clear]', pop).onclick = () => { done(null); close(); };
}

// ---------------------------------------------------------------- filter and sort
const OPS = { contains: tr('conține'), is: tr('este'), is_not: tr('nu este'), empty: tr('e gol'), not_empty: tr('nu e gol'), before: tr('înainte de'), after: tr('după'), checked: tr('bifat'), unchecked: tr('nebifat'), gt: tr('mai mare decât'), lt: tr('mai mic decât') };
const opsFor = (t) => ({ text: ['contains', 'empty', 'not_empty'], url: ['contains', 'empty', 'not_empty'], select: ['is', 'is_not', 'empty', 'not_empty'], multi: ['is', 'empty', 'not_empty'],
  person: ['is', 'empty', 'not_empty'], date: ['before', 'after', 'empty', 'not_empty'], number: ['gt', 'lt', 'empty', 'not_empty'], money: ['gt', 'lt', 'empty', 'not_empty'], checkbox: ['checked', 'unchecked'] }[t] || ['contains']);
function passes(row, f, schema) {
  const p = schema.find((x) => x.id === f.prop); if (!p && f.prop !== '_title') return true;
  const v = f.prop === '_title' ? row.title : row.props[f.prop];
  const empty = v == null || v === '' || (Array.isArray(v) && !v.length);
  switch (f.op) {
    case 'empty': return empty; case 'not_empty': return !empty;
    case 'checked': return !!v; case 'unchecked': return !v;
    case 'is': return Array.isArray(v) ? v.includes(f.value) : v === f.value;
    case 'is_not': return v !== f.value;
    case 'before': return !empty && v < f.value; case 'after': return !empty && v > f.value;
    case 'gt': return !empty && Number(v) > Number(f.value); case 'lt': return !empty && Number(v) < Number(f.value);
    default: return String(v ?? '').toLowerCase().includes(String(f.value || '').toLowerCase());
  }
}
export function viewRows(rows, view, schema) {
  let out = rows.filter((r) => (view.filter || []).every((f) => passes(r, f, schema)));
  const s = view.sort;
  if (s && s.prop) {
    const p = schema.find((x) => x.id === s.prop);
    const key = (r) => { const v = s.prop === '_title' ? r.title : r.props[s.prop]; if (p && p.type === 'select') { const i = (p.options || []).findIndex((o) => o.id === v); return i < 0 ? 999 : i; } return v ?? ''; };
    out = [...out].sort((a, b) => { const x = key(a), y = key(b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), LOCALE, { numeric: true }); return s.dir === 'desc' ? -c : c; });
  }
  return out;
}

// ---------------------------------------------------------------- the database page
export function renderDatabase(box, c) {
  // c: { s, d, people, reload, editable }
  const d = c.d, dbId = d.page.id;
  let schema = JSON.parse(JSON.stringify(d.page.schema || [])), views = JSON.parse(JSON.stringify(d.page.views || []));
  let rows = d.rows || [];
  if (!views.length) views = [{ id: 'v1', name: tr('Tabel'), type: 'table' }];
  const VKEY = `uan_db_view:${dbId}`;
  let vid = (() => { try { return localStorage.getItem(VKEY); } catch { return null; } })();
  if (!views.some((v) => v.id === vid)) vid = views[0].id;
  const view = () => views.find((v) => v.id === vid) || views[0];
  const hiddenMoney = !d.money && schema.some((p) => p.type === 'money');
  const visibleSchema = () => schema.filter((p) => (d.money || p.type !== 'money'));
  let month = (() => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), 1); })();
  let saveT = null;
  const saveSchema = async () => {
    const r = await rpc('docs_db_set', { p_session: c.s.session, p_id: dbId, p_schema: schema, p_views: views });
    if (!r.ok) toast(errText(r), 'bad');
    return r.ok;
  };
  const saveViews = () => { clearTimeout(saveT); saveT = setTimeout(saveSchema, 600); };
  const setProp = async (row, key, value) => {
    row.props = { ...row.props, [key]: value }; if (value == null || (Array.isArray(value) && !value.length)) delete row.props[key];
    draw();
    const r = await rpc('docs_props_set', { p_session: c.s.session, p_id: row.id, p_props: { [key]: value } });
    if (!r.ok) toast(errText(r), 'bad');
  };
  const setTitle = async (row, t) => {
    if (row.title === t) return; row.title = t;
    const r = await rpc('docs_props_set', { p_session: c.s.session, p_id: row.id, p_props: { _title: t } });
    if (!r.ok) toast(errText(r), 'bad');
  };
  const newRow = async (props = {}) => {
    // a new row gets what the view's filters ask for, so it stays in sight
    for (const f of view().filter || []) if (f.op === 'is' && !(f.prop in props)) props[f.prop] = f.value;
    const r = await rpc('docs_row_create', { p_session: c.s.session, p_db: dbId, p_title: '', p_props: props });
    if (!r.ok) return toast(errText(r), 'bad');
    rows = [...rows, { id: r.id, title: '', props: { ...props }, updated_at: new Date().toISOString() }];
    draw(r.id);
  };

  function draw(focusRow) {
    const v = view(), list = viewRows(rows, v, schema), cols = visibleSchema().filter((p) => !(v.hidden || []).includes(p.id));
    box.innerHTML = `<div class="dbv">
      <div class="dbtabs">${views.map((x) => `<button type="button" data-view="${esc(x.id)}" class="${x.id === v.id ? 'on' : ''}">${icon({ table: 'table', board: 'check', calendar: 'calendar', list: 'doc' }[x.type], 16)}${esc(x.name)}</button>`).join('')}
        ${c.editable ? `<button type="button" class="dbadd" data-addview title="${tr`Vedere nouă`}">+</button>` : ''}</div>
      <div class="dbtools">
        <button type="button" class="chipbtn ${(v.filter || []).length ? 'on' : ''}" data-filter>${tr`Filtru`}${(v.filter || []).length ? ` · ${num(v.filter.length)}` : ''}</button>
        <button type="button" class="chipbtn ${v.sort && v.sort.prop ? 'on' : ''}" data-sort>${tr`Ordine`}</button>
        ${v.type === 'board' ? `<button type="button" class="chipbtn" data-group>${tr`Grupare`}</button>` : ''}
        ${v.type === 'calendar' ? `<button type="button" class="chipbtn" data-datep>${tr`După dată`}</button>` : ''}
        <button type="button" class="chipbtn" data-props>${tr`Proprietăți`}</button>
        <span class="grow"></span>
        <span class="tiny">${ro(list.length, 'rând', 'rânduri')}${hiddenMoney ? ` · ${tr`valorile în bani sunt ascunse`}` : ''}</span>
        <button type="button" class="chipbtn" data-exp>${tr`Export`}</button>
        ${c.editable ? `<button type="button" class="btn small dark" data-new>${tr`+ Nou`}</button>` : ''}
      </div>
      <div class="dbbody">${({ table: tableHtml, board: boardHtml, calendar: calHtml, list: listHtml }[v.type] || tableHtml)(list, cols, v)}</div></div>`;
    wire(list, cols, v);
    if (focusRow) { const t = box.querySelector(`[data-title="${CSS.escape(focusRow)}"]`); if (t) { t.focus(); } }
  }
  const titleCell = (r) => `<span class="dbt-title" data-title="${esc(r.id)}" ${c.editable ? 'contenteditable="true"' : ''} data-ph="${tr`Fără titlu`}">${esc(r.title)}</span>`;
  const openBtn = (r) => `<a class="dbopen" href="#/docs/${esc(r.id)}" title="${tr`Deschide ca pagină`}">${tr`Deschide`}</a>`;
  function tableHtml(list, cols) {
    return `<div class="dbtable-wrap"><table class="dbtable"><thead><tr><th class="tcol">${tr`Nume`}</th>${cols.map((p) => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>
      ${list.map((r) => `<tr><td class="tcol">${titleCell(r)}${openBtn(r)}</td>${cols.map((p) => `<td class="dbc t-${p.type}" data-r="${esc(r.id)}" data-p="${esc(p.id)}">${p.type === 'checkbox'
        ? `<input type="checkbox" ${r.props[p.id] ? 'checked' : ''} ${c.editable ? '' : 'disabled'} data-cb>` : valueHtml(p, r.props[p.id], c.people)}</td>`).join('')}</tr>`).join('')}
      </tbody></table>${c.editable ? `<button type="button" class="dbnewrow" data-new>${tr`+ Rând nou`}</button>` : ''}</div>`;
  }
  function cardHtml(r, cols, skip) {
    const meta = cols.filter((p) => p.id !== skip && r.props[p.id] != null && r.props[p.id] !== '' && p.type !== 'checkbox').slice(0, 4);
    return `<div class="dbcard" draggable="${c.editable}" data-card="${esc(r.id)}"><div class="row between" style="gap:6px">${titleCell(r)}${openBtn(r)}</div>
      ${meta.map((p) => `<div class="dbcm">${valueHtml(p, r.props[p.id], c.people)}</div>`).join('')}</div>`;
  }
  function boardHtml(list, cols, v) {
    const g = schema.find((p) => p.id === v.group && (p.type === 'select' || p.type === 'person'));
    if (!g) return `<p class="small">${tr`Alege după ce proprietate se grupează (o opțiune).`}</p>`;
    const groups = g.type === 'select' ? [...(g.options || []).map((o) => ({ id: o.id, label: `<span class="opt c-${esc(o.color || 'sand')}">${esc(o.name)}</span>` })), { id: '', label: `<span class="tiny">${tr`Fără`}</span>` }]
      : [...c.people.filter((x) => list.some((r) => r.props[g.id] === x.id)).map((x) => ({ id: x.id, label: `<span class="who">${esc(first(x.name))}</span>` })), { id: '', label: `<span class="tiny">${tr`Nimeni`}</span>` }];
    return `<div class="dbboard">${groups.map((gr) => { const items = list.filter((r) => (r.props[g.id] || '') === gr.id);
      return `<div class="dbcol" data-col="${esc(gr.id)}"><div class="dbcolh">${gr.label}<span class="tiny">${num(items.length)}</span></div>
        ${items.map((r) => cardHtml(r, cols, g.id)).join('')}
        ${c.editable ? `<button type="button" class="dbnewrow" data-newin="${esc(gr.id)}">${tr`+ Nou`}</button>` : ''}</div>`; }).join('')}</div>`;
  }
  function calHtml(list, cols, v) {
    const dp = schema.find((p) => p.id === v.date && p.type === 'date');
    if (!dp) return `<p class="small">${tr`Alege proprietatea cu data.`}</p>`;
    const start = new Date(month); const lead = (start.getDay() + 6) % 7; start.setDate(1 - lead);
    const days = Array.from({ length: 42 }, (_, i) => { const x = new Date(start); x.setDate(start.getDate() + i); return x; });
    const wd = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(LOCALE, { weekday: 'short' }));
    const today = dayKey(new Date());
    return `<div class="dbcal"><div class="row between" style="gap:8px;margin-bottom:8px"><b>${esc(month.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' }))}</b>
      <div class="row" style="gap:4px"><button type="button" class="chipbtn" data-mon="-1">‹</button><button type="button" class="chipbtn" data-mon="0">${tr`Azi`}</button><button type="button" class="chipbtn" data-mon="1">›</button></div></div>
      <div class="dbcalg">${wd.map((x) => `<div class="cwd">${esc(x)}</div>`).join('')}
      ${days.map((x) => { const k = dayKey(x), items = list.filter((r) => r.props[dp.id] === k);
        return `<div class="cday ${x.getMonth() !== month.getMonth() ? 'out' : ''} ${k === today ? 'today' : ''}" data-day="${k}"><span class="cdn">${x.getDate()}</span>
          ${items.map((r) => `<a class="cev" href="#/docs/${esc(r.id)}">${esc(r.title || tr('Fără titlu'))}</a>`).join('')}
          ${c.editable ? `<button type="button" class="cadd" data-newday="${k}" aria-label="${tr`Nou pe ${fmtDay(k)}`}">+</button>` : ''}</div>`; }).join('')}</div></div>`;
  }
  function listHtml(list, cols) {
    return `<div class="dblist">${list.map((r) => `<div class="dbli">${titleCell(r)}<div class="dbcm-row">${cols.filter((p) => r.props[p.id] != null && r.props[p.id] !== '').map((p) => `<span>${valueHtml(p, r.props[p.id], c.people)}</span>`).join('')}</div>${openBtn(r)}</div>`).join('')
      || `<p class="small">${tr`Niciun rând.`}</p>`}${c.editable ? `<button type="button" class="dbnewrow" data-new>${tr`+ Rând nou`}</button>` : ''}</div>`;
  }

  function wire(list, cols, v) {
    $$('[data-view]', box).forEach((b) => b.onclick = () => { vid = b.dataset.view; try { localStorage.setItem(VKEY, vid); } catch { /* remembered next time otherwise */ } draw(); });
    $$('[data-new]', box).forEach((b) => b.onclick = () => newRow());
    $$('[data-newin]', box).forEach((b) => b.onclick = () => newRow(b.dataset.newin ? { [v.group]: b.dataset.newin } : {}));
    $$('[data-newday]', box).forEach((b) => b.onclick = () => newRow({ [v.date]: b.dataset.newday }));
    $$('[data-mon]', box).forEach((b) => b.onclick = () => { const k = Number(b.dataset.mon); month = k ? new Date(month.getFullYear(), month.getMonth() + k, 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1); draw(); });
    $$('[data-title]', box).forEach((t) => {
      t.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } };
      t.onblur = () => { const r = rows.find((x) => x.id === t.dataset.title); if (r) setTitle(r, t.textContent.trim()); };
    });
    $$('.dbc', box).forEach((td) => {
      const r = rows.find((x) => x.id === td.dataset.r), p = schema.find((x) => x.id === td.dataset.p);
      const cb = $('[data-cb]', td);
      if (cb) { cb.onchange = () => setProp(r, p.id, cb.checked || null); return; }
      if (!c.editable) return;
      td.onclick = (e) => { if (e.target.closest('a')) return; editValue(td, p, r.props[p.id], c.people, (val) => setProp(r, p.id, val), async () => { await saveSchema(); }); };
    });
    // board: drag a card to another column
    let dragId = null;
    $$('[data-card]', box).forEach((card) => { card.ondragstart = (e) => { dragId = card.dataset.card; e.dataTransfer.effectAllowed = 'move'; }; });
    $$('[data-col]', box).forEach((col) => {
      col.ondragover = (e) => { if (dragId) { e.preventDefault(); col.classList.add('over'); } };
      col.ondragleave = () => col.classList.remove('over');
      col.ondrop = (e) => { e.preventDefault(); col.classList.remove('over'); const r = rows.find((x) => x.id === dragId); dragId = null; if (r) setProp(r, v.group, col.dataset.col || null); };
    });
    const q = (sel, fn) => { const b = $(sel, box); if (b) b.onclick = fn; };
    q('[data-filter]', () => filterModal(v));
    q('[data-sort]', () => sortModal(v));
    q('[data-group]', () => pickProp(v, 'group', schema.filter((p) => p.type === 'select' || p.type === 'person'), tr('Grupează după')));
    q('[data-datep]', () => pickProp(v, 'date', schema.filter((p) => p.type === 'date'), tr('Calendar după')));
    q('[data-props]', () => propsModal(v));
    q('[data-addview]', () => viewModal());
    q('[data-exp]', () => exportModal(list, cols, v));
  }

  // ---------------------------------------------------------------- the view's settings
  function pickProp(v, key, options, title) {
    modal(`<h3>${esc(title)}</h3>${options.map((p) => `<button type="button" class="btn block mt" data-pp="${esc(p.id)}">${esc(p.name)}</button>`).join('') || `<p class="small">${tr`Nicio proprietate potrivită. Adaugă una din Proprietăți.`}</p>`}
      <button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $$('[data-pp]', m).forEach((b) => b.onclick = () => { v[key] = b.dataset.pp; close(); saveViews(); draw(); });
    });
  }
  function filterModal(v) {
    const fs = (v.filter || []).map((f) => ({ ...f }));
    const all = [{ id: '_title', name: tr('Nume'), type: 'text' }, ...visibleSchema()];
    modal(`<h3>${tr`Filtru`}</h3><div id="fl"></div><button type="button" class="btn small mt" id="fadd">${tr`+ Condiție`}</button>
      <button type="button" class="btn primary block mt" id="fok">${tr`Aplică`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      const drawF = () => {
        $('#fl', m).innerHTML = fs.map((f, i) => { const p = all.find((x) => x.id === f.prop) || all[0]; const needs = !['empty', 'not_empty', 'checked', 'unchecked'].includes(f.op);
          const valIn = !needs ? '' : p.type === 'select' || p.type === 'multi' ? `<select data-fv="${i}">${(p.options || []).map((o) => `<option value="${esc(o.id)}" ${o.id === f.value ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`
            : p.type === 'person' ? `<select data-fv="${i}">${c.people.map((x) => `<option value="${esc(x.id)}" ${x.id === f.value ? 'selected' : ''}>${esc(first(x.name))}</option>`).join('')}</select>`
            : `<input data-fv="${i}" type="${p.type === 'date' ? 'date' : ['number', 'money'].includes(p.type) ? 'number' : 'text'}" value="${esc(f.value ?? '')}">`;
          return `<div class="frow"><select data-fp="${i}">${all.map((x) => `<option value="${esc(x.id)}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
            <select data-fo="${i}">${opsFor(p.type).map((o) => `<option value="${o}" ${o === f.op ? 'selected' : ''}>${OPS[o]}</option>`).join('')}</select>${valIn}
            <button type="button" class="linkbtn" data-fx="${i}">${tr`Scoate`}</button></div>`; }).join('') || `<p class="tiny">${tr`Nicio condiție: se văd toate rândurile.`}</p>`;
        $$('[data-fp]', m).forEach((s0) => s0.onchange = () => { const f = fs[Number(s0.dataset.fp)]; f.prop = s0.value; const p = all.find((x) => x.id === f.prop); f.op = opsFor(p.type)[0]; f.value = (p.options && p.options[0] && p.options[0].id) || ''; drawF(); });
        $$('[data-fo]', m).forEach((s0) => s0.onchange = () => { fs[Number(s0.dataset.fo)].op = s0.value; drawF(); });
        $$('[data-fv]', m).forEach((s0) => s0.onchange = () => { fs[Number(s0.dataset.fv)].value = s0.value; });
        $$('[data-fx]', m).forEach((b) => b.onclick = () => { fs.splice(Number(b.dataset.fx), 1); drawF(); });
      };
      drawF();
      $('#fadd', m).onclick = () => { const p = all[1] || all[0]; fs.push({ prop: p.id, op: opsFor(p.type)[0], value: (p.options && p.options[0] && p.options[0].id) || '' }); drawF(); };
      $('#fok', m).onclick = () => { v.filter = fs; close(); saveViews(); draw(); };
    });
  }
  function sortModal(v) {
    const all = [{ id: '_title', name: tr('Nume') }, ...visibleSchema()];
    modal(`<h3>${tr`Ordine`}</h3><label for="so-p">${tr`După`}</label><select id="so-p"><option value="">${tr`ordinea în care au fost adăugate`}</option>${all.map((p) => `<option value="${esc(p.id)}" ${v.sort && v.sort.prop === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      <div class="seg mt" id="so-d"><button type="button" data-d="asc" class="${!v.sort || v.sort.dir !== 'desc' ? 'on' : ''}"><b>${tr`Crescător`}</b></button><button type="button" data-d="desc" class="${v.sort && v.sort.dir === 'desc' ? 'on' : ''}"><b>${tr`Descrescător`}</b></button></div>
      <button type="button" class="btn primary block mt" id="so-ok">${tr`Aplică`}</button>`, (m, close) => {
      let dir = v.sort && v.sort.dir === 'desc' ? 'desc' : 'asc';
      $$('[data-d]', m).forEach((b) => b.onclick = () => { dir = b.dataset.d; $$('[data-d]', m).forEach((x) => x.classList.toggle('on', x === b)); });
      $('#so-ok', m).onclick = () => { const p = $('#so-p', m).value; v.sort = p ? { prop: p, dir } : null; close(); saveViews(); draw(); };
    });
  }
  function viewModal() {
    modal(`<h3>${tr`Vedere nouă`}</h3><label for="vn">${tr`Nume`}</label><input id="vn" value="">
      <div class="seg mt" id="vt">${Object.entries(VTYPES).map(([k, l], i) => `<button type="button" data-vt="${k}" class="${i ? '' : 'on'}"><b>${l}</b></button>`).join('')}</div>
      <button type="button" class="btn primary block mt" id="vok">${tr`Creează`}</button>
      ${views.length > 1 ? `<h4 style="margin:16px 0 4px">${tr`Vederile acestei baze`}</h4>${views.map((x) => `<div class="evrow"><span class="grow">${esc(x.name)} <span class="tiny">${VTYPES[x.type]}</span></span><button type="button" class="linkbtn" data-vx="${esc(x.id)}">${tr`Șterge`}</button></div>`).join('')}` : ''}`, (m, close) => {
      let t = 'table';
      $$('[data-vt]', m).forEach((b) => b.onclick = () => { t = b.dataset.vt; $$('[data-vt]', m).forEach((x) => x.classList.toggle('on', x === b)); });
      $('#vok', m).onclick = () => {
        const nv = { id: uid(), name: $('#vn', m).value.trim() || VTYPES[t], type: t };
        if (t === 'board') nv.group = (schema.find((p) => p.type === 'select') || {}).id;
        if (t === 'calendar') nv.date = (schema.find((p) => p.type === 'date') || {}).id;
        views.push(nv); vid = nv.id; close(); saveViews(); draw();
      };
      $$('[data-vx]', m).forEach((b) => b.onclick = () => { views = views.filter((x) => x.id !== b.dataset.vx); vid = views[0].id; close(); saveViews(); draw(); });
    });
  }
  function propsModal(v) {
    const ps = JSON.parse(JSON.stringify(schema));
    modal(`<h3>${tr`Proprietăți`}</h3><div id="pl"></div>${c.editable ? `<button type="button" class="btn small mt" id="padd">${tr`+ Proprietate`}</button>` : ''}
      <p class="tiny">${tr`Bifa arată coloana în vederea „${esc(v.name)}”.`}</p>
      ${c.editable ? `<button type="button" class="btn primary block mt" id="pok">${tr`Salvează`}</button>` : ''}<button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`, (m, close) => {
      const hidden = new Set(v.hidden || []);
      const drawP = () => {
        $('#pl', m).innerHTML = ps.map((p, i) => (p.type === 'money' && !d.money ? '' : `<div class="prow">
          <input type="checkbox" data-ph="${i}" ${hidden.has(p.id) ? '' : 'checked'} aria-label="${tr`Arată în vedere`}">
          <input data-pn="${i}" value="${esc(p.name)}" ${c.editable ? '' : 'disabled'} aria-label="${tr`Numele proprietății`}">
          <select data-pt="${i}" ${c.editable ? '' : 'disabled'}>${Object.entries(PTYPES).filter(([k]) => k !== 'money' || d.money).map(([k, l]) => `<option value="${k}" ${k === p.type ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ${c.editable ? `<button type="button" class="linkbtn" data-px="${i}">${tr`Șterge`}</button>` : ''}
          ${(p.type === 'select' || p.type === 'multi') ? `<div class="popts">${(p.options || []).map((o, j) => `<span class="opt c-${esc(o.color || 'sand')}">${esc(o.name)}${c.editable ? ` <button type="button" data-ox="${i}:${j}" aria-label="${tr`Scoate opțiunea`}">×</button>` : ''}</span>`).join(' ')}
            ${c.editable ? `<input data-on="${i}" placeholder="${tr`Opțiune nouă + Enter`}">` : ''}</div>` : ''}</div>`)).join('');
        $$('[data-ph]', m).forEach((x) => x.onchange = () => { const id = ps[Number(x.dataset.ph)].id; if (x.checked) hidden.delete(id); else hidden.add(id); });
        $$('[data-pn]', m).forEach((x) => x.oninput = () => { ps[Number(x.dataset.pn)].name = x.value; });
        $$('[data-pt]', m).forEach((x) => x.onchange = () => { const p = ps[Number(x.dataset.pt)]; p.type = x.value; if ((p.type === 'select' || p.type === 'multi') && !p.options) p.options = []; drawP(); });
        $$('[data-px]', m).forEach((x) => x.onclick = () => { ps.splice(Number(x.dataset.px), 1); drawP(); });
        $$('[data-ox]', m).forEach((x) => x.onclick = () => { const [i, j] = x.dataset.ox.split(':').map(Number); ps[i].options.splice(j, 1); drawP(); });
        $$('[data-on]', m).forEach((x) => x.onkeydown = (e) => { if (e.key === 'Enter' && x.value.trim()) { const p = ps[Number(x.dataset.on)]; p.options = [...(p.options || []), { id: uid(), name: x.value.trim(), color: COLORS[(p.options || []).length % COLORS.length] }]; drawP(); $(`[data-on="${x.dataset.on}"]`, m).focus(); } });
      };
      drawP();
      const add = $('#padd', m); if (add) add.onclick = () => { ps.push({ id: uid(), name: tr('Proprietate nouă'), type: 'text' }); drawP(); };
      const ok = $('#pok', m);
      if (ok) ok.onclick = async () => { const keep = schema.filter((p) => p.type === 'money' && !d.money); schema = [...ps.filter((p) => p.name.trim()), ...keep]; v.hidden = [...hidden]; if (await saveSchema()) { close(); draw(); } };
      else $('[data-close]', m).addEventListener('click', () => { v.hidden = [...hidden]; draw(); });
    });
  }
  function exportModal(list, cols, v) {
    modal(`<h3>${tr`Export „${esc(v.name)}”`}</h3><p class="small" style="margin-top:0">${tr`${ro(list.length, 'rând', 'rânduri')}, cu filtrul și ordinea vederii.`}</p>
      <button type="button" class="btn block mt" data-x="xlsx"><b>Excel</b> <span class="tiny">${tr`.xlsx, cu date și sume ca numere`}</span></button>
      <button type="button" class="btn block mt" data-x="csv"><b>CSV</b> <span class="tiny">${tr`pentru orice program de tabele`}</span></button>
      <button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $$('[data-x]', m).forEach((b) => b.onclick = async () => {
        await rpc('docs_export_log', { p_session: c.s.session, p_id: dbId, p_format: b.dataset.x });
        const name = (d.page.title || 'baza').replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase();
        if (b.dataset.x === 'csv') download(`${name}.csv`, new Blob(['﻿' + toCsv(list, cols, c.people)], { type: 'text/csv' }));
        else download(`${name}.xlsx`, toXlsx(list, cols, c.people, v.name));
        close();
      });
    });
  }
  draw();
}

// ---------------------------------------------------------------- a row opened as a page: its properties above its text
export function rowProps(box, c) {
  const d = c.d, schema = (d.db.schema || []).filter((p) => d.money || p.type !== 'money');
  const props = { ...d.page.props };
  const draw = () => {
    box.innerHTML = `<div class="rprops">${schema.map((p) => `<div class="rp"><span class="rpl">${esc(p.name)}</span>
      <span class="rpv dbc t-${p.type}" data-p="${esc(p.id)}">${p.type === 'checkbox' ? `<input type="checkbox" ${props[p.id] ? 'checked' : ''} ${c.editable ? '' : 'disabled'} data-cb>` : valueHtml(p, props[p.id], c.people) || `<span class="tiny">${c.editable ? tr('gol') : ''}</span>`}</span></div>`).join('')}
      <a class="tiny" href="#/docs/${esc(d.db.id)}">${tr`← ${esc(d.db.title)}`}</a></div>`;
    $$('.rpv', box).forEach((el) => {
      const p = schema.find((x) => x.id === el.dataset.p);
      const save = async (val) => { props[p.id] = val; if (val == null) delete props[p.id]; draw(); const r = await rpc('docs_props_set', { p_session: c.s.session, p_id: d.page.id, p_props: { [p.id]: val } }); if (!r.ok) toast(errText(r), 'bad'); };
      const cb = $('[data-cb]', el); if (cb) { cb.onchange = () => save(cb.checked || null); return; }
      if (c.editable) el.onclick = (e) => { if (!e.target.closest('a')) editValue(el, p, props[p.id], c.people, save, null); };
    });
  };
  draw();
}

// ---------------------------------------------------------------- exports of a view: CSV and Excel
const cellText = (p, v, people) => { if (v == null) return ''; const h = valueHtml(p, v, people); const t = document.createElement('div'); t.innerHTML = h; return p.type === 'checkbox' ? (v ? tr('da') : '') : t.textContent; };
function toCsv(list, cols, people) {
  const q = (x) => `"${String(x ?? '').replace(/"/g, '""')}"`;
  return [[tr('Nume'), ...cols.map((p) => p.name)].map(q).join(';'), ...list.map((r) => [r.title, ...cols.map((p) => (['number', 'money'].includes(p.type) ? String(r.props[p.id] ?? '').replace('.', ',') : p.type === 'date' ? r.props[p.id] || '' : cellText(p, r.props[p.id], people)))].map(q).join(';'))].join('\r\n');
}
function toXlsx(list, cols, people, sheetName) {
  const xe = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const col = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const excelDay = (iso) => Math.round((Date.UTC(...iso.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0))) - Date.UTC(1899, 11, 30)) / 86400000);
  const cell = (ref, v, style) => (typeof v === 'number' ? `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${v}</v></c>` : v ? `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${xe(v)}</t></is></c>` : '');
  const head = [tr('Nume'), ...cols.map((p) => p.name)].map((h, i) => cell(`${col(i)}1`, h, 1)).join('');
  const body = list.map((r, ri) => `<row r="${ri + 2}">${cell(`A${ri + 2}`, r.title)}${cols.map((p, ci) => { const v = r.props[p.id], ref = `${col(ci + 1)}${ri + 2}`;
    if (v == null || v === '') return '';
    if (p.type === 'number') return cell(ref, Number(v));
    if (p.type === 'money') return cell(ref, Number(v), 3);
    if (p.type === 'date') return cell(ref, excelDay(v), 2);
    return cell(ref, cellText(p, v, people)); }).join('')}</row>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
    <cols><col min="1" max="1" width="34" customWidth="1"/><col min="2" max="${cols.length + 1}" width="18" customWidth="1"/></cols><sheetData><row r="1">${head}</row>${body}</sheetData></worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00 &quot;€&quot;"/></numFmts>
    <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
    <borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xe(String(sheetName || tr('Foaie')).slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet,
    'xl/styles.xml': styles,
  };
  return new Blob([zip(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
export { toCsv, toXlsx, fmtDate };
