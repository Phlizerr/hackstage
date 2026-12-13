// UAN docs: the team's pages, databases and files in one place, organized the way a festival is: the organization, each edition,
// each team. The tree holds every page the person may see; a page is edited in place and saves itself, every save is a version
// to compare or restore, comments sit on blocks, a version can be sent for sign-off, and pages leave as PDF, Word, Markdown,
// HTML or, with their sub-pages and files, a ZIP. What a person may see is the database's (migrations 023–025).
import { rpc, esc, toast, errText, modal, $, $$, tr, fmtDate, ROLE_RO, num, ro, LOCALE, raw, trd } from '../lib.js';
import { mountEditor, diffHtml, uid, plainText } from './docs-editor.js';
import { exportPage, download } from './docs-export.js';
import { icon, ICON_NAMES, COVERS, coverColor } from './docs-icons.js';
import { TEMPLATES } from './docs-templates.js';
import { renderDatabase, rowProps, setPlan } from './docs-db.js';
import { uploadFile, pickFile, mountFile, mountLive } from './docs-embeds.js';
import { fromMarkdown, fromDocx, csvToDatabase, zipTree } from './docs-io.js';

const CLASS = { money: tr('Bani'), personal: tr('Date personale'), contracts: tr('Contracte'), safety: tr('Siguranță'), commercial: tr('Comercial') };
const ROLES = ['manager', 'finance', 'ops', 'gate'];
const OPEN_KEY = 'uan_docs_open';
const openSet = () => { try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY)) || []); } catch { return new Set(); } };
const saveOpen = (x) => { try { localStorage.setItem(OPEN_KEY, JSON.stringify([...x])); } catch { /* opens closed next time */ } };
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? tr('acum') : m < 60 ? tr`acum ${m} min` : m < 1440 ? tr`acum ${Math.round(m / 60)} h` : fmtDate(iso, { day: 'numeric', month: 'short', year: 'numeric' }); };
const first = (n) => String(n || '').split(' ·')[0];
const title = (p) => p.title || tr('Fără titlu');
const pIcon = (p, size = 16) => icon(p.icon || (p.kind === 'database' ? 'table' : 'doc'), size);
// a template's or another page's blocks, as new lines: none of them is a task or a decision of the original
const fresh = (blocks) => (blocks || []).map((b) => { const c = { ...JSON.parse(JSON.stringify(b)), id: uid() }; delete c.task; return c; });
const initials = (n) => first(n).split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const given = (n) => first(n).split(' ')[0];
const day = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }).replace('.', '');

// ---------------------------------------------------------------- places: the organization, each edition, each team
function placesOf(tree) {
  const out = [];
  if (tree.places.org || tree.pages.some((p) => !p.event)) out.push({ key: 'org', name: tr('Organizație'), place: {}, filter: (p) => !p.event && !p.team, can: tree.places.org });
  for (const e of tree.places.events) {
    out.push({ key: `e:${e.slug}`, name: e.name, accent: e.accent, ev: e, place: { event: e.slug }, teams: e.teams, filter: (p) => p.event === e.slug && !p.team, can: true });
    for (const t of e.teams) out.push({ key: `t:${t.id}`, sub: true, name: t.name, place: { event: e.slug, team: t.id }, filter: (p) => p.team === t.id, can: true });
  }
  return out;
}
const placeOptions = (tree) => placesOf(tree).filter((p) => p.can).map((p) => ({ value: JSON.stringify(p.place), label: p.sub ? `   ${p.name}` : p.name }));
function ancestors(tree, id) { const out = []; let p = tree.pages.find((x) => x.id === id); while (p && p.parent) { out.push(p.parent); p = tree.pages.find((x) => x.id === p.parent); } return out; }
function treeHtml(tree, current) {
  const open = openSet(), ids = new Set(tree.pages.map((p) => p.id));
  const kids = (pid) => tree.pages.filter((p) => (p.parent && ids.has(p.parent) ? p.parent : null) === pid && !p.template);
  const node = (p, d) => {
    const ch = kids(p.id), isOpen = open.has(p.id) || (current && ancestors(tree, current).includes(p.id));
    return `<div class="tn" style="--d:${d}">
      ${ch.length ? `<button type="button" class="tx ${isOpen ? 'open' : ''}" data-tx="${esc(p.id)}" aria-label="${tr`Deschide`}">▸</button>` : '<span class="tx"></span>'}
      <a href="#/docs/${esc(p.id)}" class="${p.id === current ? 'on' : ''}"><i class="ti">${pIcon(p, 15)}</i><span>${esc(title(p))}</span></a>
      ${p.class ? `<span class="cl" title="${esc(CLASS[p.class])}">${icon('shield', 12)}</span>` : p.private ? `<span class="cl" title="${tr`Privat`}">⊘</span>` : ''}</div>
      ${ch.length && isOpen ? ch.map((c) => node(c, d + 1)).join('') : ''}`;
  };
  return placesOf(tree).map((pl) => {
    const top = tree.pages.filter((p) => pl.filter(p) && !(p.parent && ids.has(p.parent)) && !p.template);
    const body = top.map((p) => node(p, 0)).join('');
    if (pl.sub && !body) return '';
    return `<div class="tp ${pl.sub ? 'sub' : ''}"><div class="tph"><span>${pl.accent ? `<i class="dot" style="background:${esc(pl.accent)}"></i>` : ''}${esc(pl.name)}</span>
      ${pl.can ? `<button type="button" class="tadd" data-new='${esc(JSON.stringify(pl.place))}' title="${tr`Pagină nouă în ${pl.name}`}" aria-label="${tr`Pagină nouă în ${pl.name}`}">+</button>` : ''}</div>
      ${body || (pl.sub ? '' : `<div class="tiny tn0">${tr`Nicio pagină.`}</div>`)}</div>`;
  }).join('');
}

// ---------------------------------------------------------------- creating: from a template, in a place
async function createPage(s, place, tpl) {
  const t = tpl || TEMPLATES[0];
  let blocks = t.blocks || [], schema = t.schema, views = t.views, ic = t.icon, cls = t.cls, ttl = t.title || '';
  if (t.page) { // one of the organization's own templates
    const d = await rpc('docs_page', { p_session: s.session, p_id: t.page });
    if (!d.ok) return toast(errText(d), 'bad');
    blocks = d.page.content; ic = d.page.icon; cls = d.page.class; ttl = raw(d.page, 'title');
    if (d.page.kind === 'database') { schema = d.page.schema; views = d.page.views; }
  }
  const r = await rpc('docs_create', { p_session: s.session, p_place: place, p_title: ttl, p_content: fresh(blocks) });
  if (!r.ok) return toast(errText(r), 'bad');
  if (schema) await rpc('docs_db_set', { p_session: s.session, p_id: r.id, p_schema: schema, p_views: views || [] });
  if (ic) await rpc('docs_style', { p_session: s.session, p_id: r.id, p_icon: ic, p_cover: place.event ? 'edition' : '', p_template: false });
  if (cls) await rpc('docs_share', { p_session: s.session, p_id: r.id, p_visibility: 'scope', p_members_edit: true, p_class: cls, p_shares: [] });
  location.hash = `#/docs/${r.id}?new`;
}
function gallery(s, tree, place) {
  const mine = tree.pages.filter((p) => p.template);
  const opts = placeOptions(tree);
  const cur = JSON.stringify(place || (tree.places.events[0] ? { event: tree.places.events[0].slug } : {}));
  modal(`<h3>${tr`Pagină nouă`}</h3>
    ${place && place.parent ? '' : `<label for="g-pl">${tr`Unde`}</label><select id="g-pl">${opts.map((o) => `<option value='${esc(o.value)}' ${o.value === cur ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`}
    <div class="tgal">${TEMPLATES.map((t, i) => `<button type="button" class="tcard" data-t="${i}"><i class="tci">${icon(t.icon, 22)}</i><b>${esc(t.name)}</b><span>${esc(t.sub)}</span>${t.db ? `<em>${tr`bază de date`}</em>` : ''}</button>`).join('')}
      ${mine.map((p) => `<button type="button" class="tcard own" data-own="${esc(p.id)}"><i class="tci">${pIcon(p, 22)}</i><b>${esc(title(p))}</b><span>${tr`Șablonul organizației`}</span></button>`).join('')}</div>
    <button type="button" class="btn ghost block mt" data-close>${tr`Anulează`}</button>`, (m, close) => {
    m.classList.add('wide');
    const where = () => (place && place.parent ? place : JSON.parse(($('#g-pl', m) || { value: cur }).value));
    $$('[data-t]', m).forEach((b) => b.onclick = () => { close(); createPage(s, where(), TEMPLATES[Number(b.dataset.t)]); });
    $$('[data-own]', m).forEach((b) => b.onclick = () => { close(); createPage(s, where(), { page: b.dataset.own }); });
  });
}
function importModal(s, tree) {
  const opts = placeOptions(tree);
  modal(`<h3>${tr`Importă`}</h3><p class="small" style="margin-top:0">${tr`Word (.docx), Markdown sau text devin pagini; un CSV devine bază de date.`}</p>
    <label for="im-pl">${tr`Unde`}</label><select id="im-pl">${opts.map((o) => `<option value='${esc(o.value)}'>${esc(o.label)}</option>`).join('')}</select>
    <button type="button" class="btn primary block mt" id="im-go">${tr`Alege fișierul`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#im-go', m).onclick = async () => {
      const f = await pickFile(); if (!f) return;
      const place = JSON.parse($('#im-pl', m).value), base = f.name.replace(/\.[^.]+$/, '');
      close();
      try {
        if (/\.csv$/i.test(f.name)) {
          const db = csvToDatabase(await f.text());
          const r = await rpc('docs_create', { p_session: s.session, p_place: place, p_title: base, p_content: [] }); if (!r.ok) return toast(errText(r), 'bad');
          await rpc('docs_db_set', { p_session: s.session, p_id: r.id, p_schema: db.schema, p_views: [{ id: 'v1', name: tr('Tabel'), type: 'table' }] });
          for (const row of db.rows) await rpc('docs_row_create', { p_session: s.session, p_db: r.id, p_title: row.title, p_props: row.props });
          await rpc('docs_style', { p_session: s.session, p_id: r.id, p_icon: 'table', p_cover: '', p_template: false });
          toast(tr`Importat: ${ro(db.rows.length, 'rând', 'rânduri')}.`, 'ok'); location.hash = `#/docs/${r.id}`; return;
        }
        const res = /\.docx$/i.test(f.name) ? await fromDocx(await f.arrayBuffer()) : fromMarkdown(await f.text());
        const r = await rpc('docs_create', { p_session: s.session, p_place: place, p_title: res.title || base, p_content: res.blocks });
        if (!r.ok) return toast(errText(r), 'bad');
        toast(tr`Importat: ${ro(res.blocks.length, 'bloc', 'blocuri')}.`, 'ok'); location.hash = `#/docs/${r.id}`;
      } catch (e) { console.error(e); toast(tr('Fișierul nu a putut fi citit.'), 'bad'); }
    };
  });
}

// ---------------------------------------------------------------- the docs area
export async function docsPage(main, s, home, pageId, ctx) {
  const [id, query] = (pageId || '').split('?'), qp = new URLSearchParams(query || ''), isNew = qp.has('new'), focusBlock = qp.get('b'), openSug = qp.get('sug');
  let tree = await rpc('docs_tree', { p_session: s.session });
  if (!tree.ok) { main.innerHTML = `<div class="card"><p class="small" style="margin:0">${esc(errText(tree))}</p></div>`; return; }
  main.innerHTML = `<div class="docs">
    <aside class="dtree" id="dtree">
      <div class="dt-top"><a href="#/docs" class="dt-home">${icon('book', 18)}<b>${tr`Documente`}</b></a>
        <button type="button" class="btn small ghost dt-tog" id="dt-tog" aria-expanded="false">${tr`Pagini`}</button></div>
      <div class="dt-body">
        <div class="dq"><input type="search" id="dq" placeholder="${tr`Caută în toate paginile`}" aria-label="${tr`Caută în toate paginile`}"></div>
        <button type="button" class="dt-new" id="dt-new">${icon('doc', 16)}<span>${tr`Pagină nouă`}</span></button>
        ${tree.inbox.length ? `<a class="dt-inbox" href="#/docs/${esc(tree.inbox[0].page)}">${icon('check', 16)}<span>${tr`De aprobat`}</span><b>${num(tree.inbox.length)}</b></a>` : ''}
        <div id="dtl" class="dtl"></div>
        <button type="button" class="dt-imp" id="dt-imp">${tr`Importă Word, Markdown sau CSV`}</button>
      </div></aside>
    <section class="dmain" id="dmain"></section></div>`;
  const drawTree = () => { $('#dtl', main).innerHTML = treeHtml(tree, id); };
  drawTree();
  let qT = null;
  $('#dq', main).oninput = () => {
    clearTimeout(qT);
    const q = $('#dq', main).value.trim();
    if (q.length < 2) { drawTree(); return; }
    qT = setTimeout(async () => {
      const r = await rpc('docs_search', { p_session: s.session, p_q: q });
      if (!r.ok || !ctx.alive) return;
      $('#dtl', main).innerHTML = `<div class="tp"><div class="tph"><span>${ro(r.hits.length, 'rezultat', 'rezultate')}</span></div>
        ${r.hits.map((h) => `<a class="hit" href="#/docs/${esc(h.id)}"><b>${pIcon(h, 14)} ${esc(title(h))}</b>${h.snippet ? `<span>${esc(h.snippet)}</span>` : ''}<em>${esc(h.event || tr('Organizație'))}</em></a>`).join('') || `<p class="tiny tn0">${tr`Nimic găsit.`}</p>`}</div>`;
    }, 250);
  };
  $('#dt-tog', main).onclick = () => { const t = $('#dtree', main); t.classList.toggle('open'); $('#dt-tog', main).setAttribute('aria-expanded', t.classList.contains('open')); };
  $('#dt-new', main).onclick = () => gallery(s, tree, null);
  $('#dt-imp', main).onclick = () => importModal(s, tree);
  $('#dtl', main).addEventListener('click', (e) => {
    const tx = e.target.closest('[data-tx]');
    if (tx) { const o = openSet(); o.has(tx.dataset.tx) ? o.delete(tx.dataset.tx) : o.add(tx.dataset.tx); saveOpen(o); drawTree(); return; }
    const nw = e.target.closest('[data-new]'); if (nw) gallery(s, tree, JSON.parse(nw.dataset.new));
  });
  const refreshTree = async () => { const t = await rpc('docs_tree', { p_session: s.session }); if (t.ok && ctx.alive) { tree = t; drawTree(); } };
  const box = $('#dmain', main);
  if (!id) return docsHome(box, s, tree, home.desk);
  await pageView(box, s, tree, id, isNew, ctx, refreshTree, home.me, focusBlock, openSug);
}

// ---------------------------------------------------------------- home: each edition's space, what waits, the templates
function docsHome(box, s, tree, desk) {
  const by = (pred) => tree.pages.filter((p) => pred(p) && !p.template).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const space = (name, accent, place, pages, sub, mine) => `<div class="space ${mine ? 'mine' : ''}">
    <div class="space-h" style="--acc:${esc(accent || '#111214')}"><div><b>${esc(name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>
      <button type="button" class="btn small" data-new='${esc(JSON.stringify(place))}'>${tr`+ Pagină`}</button></div>
    ${pages.slice(0, 5).map((p) => `<a class="space-row" href="#/docs/${esc(p.id)}"><i>${pIcon(p, 16)}</i><b>${esc(title(p))}</b><span>${esc(first(p.updated_by))} · ${esc(ago(p.updated_at))}</span></a>`).join('')
      || `<p class="tiny" style="padding:10px 14px;margin:0">${tr`Nicio pagină încă.`}</p>`}
    ${pages.length > 5 ? `<p class="tiny" style="padding:6px 14px 10px;margin:0">${tr`și încă ${num(pages.length - 5)} în lista din stânga`}</p>` : ''}</div>`;
  const evs = tree.places.events;
  box.innerHTML = `<div class="dhome">
    <h1>${tr`Documente`}</h1>
    <p class="lead2">${tr`Planurile, contractele, notele și fișierele fiecărei ediții, într-un singur loc. Fiecare pagină are o singură versiune: cea mai nouă, cu istoricul ei.`}</p>
    ${tree.inbox.length ? `<div class="card wait"><h3 style="margin:0">${tr`Te așteaptă`}</h3>${tree.inbox.map((x) => `<a class="space-row" href="#/docs/${esc(x.page)}"><i>${icon('check', 16)}</i><b>${esc(x.title)}</b><span>${tr`v${x.version} de aprobat · ${esc(first(x.by))} · ${esc(ago(x.at))}`}</span></a>`).join('')}</div>` : ''}
    <div class="spaces">
      ${((desk && desk.depts) || []).map((d) => { const ids = new Set(d.pages.map((p) => p.id)); return space(trd(d.name), d.event.accent, { event: d.event.slug, team: d.id }, by((p) => ids.has(p.id)), tr`departamentul tău · ${d.event.name}`, true); }).join('')}
      ${evs.map((e) => space(e.name, e.accent, { event: e.slug }, by((p) => p.event === e.slug), e.starts_at ? fmtDate(e.starts_at, { day: 'numeric', month: 'long', year: 'numeric' }) : '')).join('')}
      ${tree.places.org || tree.pages.some((p) => !p.event) ? space(tr('Organizație'), '#111214', {}, by((p) => !p.event), tr('pentru toate edițiile')) : ''}
    </div>
    <h2>${tr`Începe dintr-un șablon`}</h2>
    <div class="tgal">${TEMPLATES.slice(1).map((t, i) => `<button type="button" class="tcard" data-t="${i + 1}"><i class="tci">${icon(t.icon, 22)}</i><b>${esc(t.name)}</b><span>${esc(t.sub)}</span>${t.db ? `<em>${tr`bază de date`}</em>` : ''}</button>`).join('')}</div></div>`;
  $$('[data-new]', box).forEach((b) => b.onclick = () => gallery(s, tree, JSON.parse(b.dataset.new)));
  $$('[data-t]', box).forEach((b) => b.onclick = () => {
    const t = TEMPLATES[Number(b.dataset.t)], opts = placeOptions(tree);
    modal(`<h3>${esc(t.name)}</h3><label for="tp-pl">${tr`Unde`}</label><select id="tp-pl">${opts.map((o) => `<option value='${esc(o.value)}'>${esc(o.label)}</option>`).join('')}</select>
      <button type="button" class="btn primary block mt" id="tp-go">${tr`Creează`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#tp-go', m).onclick = () => { close(); createPage(s, JSON.parse($('#tp-pl', m).value), t); };
    });
  });
}

// ---------------------------------------------------------------- one page
async function pageView(box, s, tree, id, isNew, ctx, refreshTree, me, focusBlock, openSug) {
  let [d, links, prop] = await Promise.all([rpc('docs_page', { p_session: s.session, p_id: id }), rpc('docs_links', { p_session: s.session, p_id: id }), rpc('docs_proposals', { p_session: s.session, p_id: id })]);
  if (!prop.ok) prop = { can_propose: false, list: [] };
  if (!links.ok) links = { tasks: {}, decisions: {}, backlinks: [], edition: null };
  if (!d.ok) { box.innerHTML = `<div class="card"><h3>${tr`Pagina nu e disponibilă`}</h3><p class="small">${tr`A fost arhivată sau nu ai acces la ea.`}</p></div>`; return; }
  let base = d.page.version, dirty = false, saving = false, timer = null, panel = null, editor = null, proposing = false;
  const can = d.can, isDb = d.page.kind === 'database';
  const ev = d.page.event ? tree.places.events.find((e) => e.slug === d.page.event.slug) : null;
  const people = tree.people.map((p) => ({ id: p.id, name: first(p.name), title: p.title || ROLE_RO[p.role] || '' }));
  const place = () => [d.page.event ? d.page.event.name : tr('Organizație'), d.page.team && d.page.team.name].filter(Boolean).join(' › ');
  const crumbs = () => ancestors(tree, id).reverse().map((pid) => tree.pages.find((p) => p.id === pid)).filter(Boolean);
  // the place leads to its screens: the edition, the team's planning page
  const placeHtml = () => (d.page.event ? `<a href="#/e/${esc(d.page.event.slug)}">${esc(d.page.event.name)}</a>${d.page.team ? ` › <a href="#/e/${esc(d.page.event.slug)}/echipe/${esc(d.page.team.id)}">${esc(d.page.team.name)}</a>` : ''}` : esc(tr('Organizație')));
  const crumbHtml = () => `${placeHtml()}${d.db ? ` › <a href="#/docs/${esc(d.db.id)}">${esc(d.db.title)}</a>` : crumbs().map((p) => ` › <a href="#/docs/${esc(p.id)}">${esc(title(p))}</a>`).join('')}`;
  box.innerHTML = `
    <div class="dtop"><div class="dcrumbs">${crumbHtml()}</div>
      <div class="dacts"><span class="dsave" id="dstat"></span>
        <button type="button" class="ib" id="dcom">${tr`Comentarii`}<span class="badge" id="dcomn" hidden></span></button>
        <button type="button" class="ib" id="dhist">${tr`Istoric`}</button>
        ${prop.can_propose ? `<button type="button" class="ib" id="dpropose">${tr`Propune o modificare`}</button>` : ''}
        ${can.manage ? `<button type="button" class="ib" id="dshare">${tr`Acces`}</button>` : ''}
        <button type="button" class="ib more" id="dmore" aria-label="${tr`Mai multe`}">⋯</button></div></div>
    <div class="dcover" id="dcover" hidden></div>
    <div class="dhead">
      <button type="button" class="dicon" id="dicon" ${can.edit ? '' : 'disabled'} title="${tr`Iconița și coperta paginii`}">${pIcon(d.page, 30)}</button>
      <h1 class="dtitle" id="dtitle" ${can.edit ? 'contenteditable="true"' : ''} data-ph="${tr`Fără titlu`}">${esc(raw(d.page, 'title'))}</h1>
      <div class="dmeta" id="dmeta"></div><div id="drow"></div><div id="dsign"></div><div id="dprop"></div><div id="dconf"></div></div>
    <div class="dwrap"><div class="dcol"><div id="deditor" class="deditor ${isDb ? 'isdb' : ''}"></div><div class="dkids" id="dkids"></div><div id="dback"></div></div>
      <aside class="dside" id="dside" hidden></aside><nav class="doutline" id="doutline" aria-label="${tr`Cuprins`}"></nav></div>`;

  box.classList.toggle('dbpage', isDb);
  const stat = () => {
    const el = $('#dstat', box);
    el.className = `dsave ${saving ? 'busy' : dirty ? 'dirty' : 'ok'}`;
    el.textContent = saving ? tr('Se salvează…') : dirty ? tr('Nesalvat') : tr`Salvat · v${base}`;
  };
  const meta = () => {
    const p = d.page, so = d.signoff, items = [];
    items.push([icon('map', 14), place()]);
    items.push([icon('people', 14), p.visibility === 'private' ? tr('Privat') : p.team ? tr`echipa ${p.team.name}` : p.event ? tr('echipa ediției') : tr('toată organizația')]);
    if (p.class) items.push([icon('shield', 14), CLASS[p.class], 'warn']);
    if (so.approved) items.push([icon('check', 14), so.approved.version === base ? tr`Aprobat · ${first(so.approved.by)}` : tr`Aprobat v${so.approved.version} · acum e v${base}`, so.approved.version === base ? 'ok' : 'warn']);
    const tk = Object.values(links.tasks || {}), openT = tk.filter((x) => !x.done), lateN = openT.filter((x) => x.late).length;
    if (tk.length) items.push([icon('check', 14), openT.length ? `${ro(openT.length, 'sarcină în plan', 'sarcini în plan')}${lateN ? tr` · ${num(lateN)} întârziate` : ''}` : tr('sarcinile sunt gata'), lateN ? 'warn' : openT.length ? '' : 'ok']);
    const dn = Object.keys(links.decisions || {}).length;
    if (dn) items.push([icon('star', 14), ro(dn, 'decizie', 'decizii')]);
    if (p.template) items.push([icon('star', 14), tr('Șablon')]);
    if (!can.edit) items.push([icon('doc', 14), tr('Doar citire')]);
    items.push([icon('calendar', 14), tr`${first(p.updated_by || p.created_by)} · ${ago(p.updated_at)} · citit de ${num(d.reads.latest)}`]);
    $('#dmeta', box).innerHTML = items.map(([ic, t, k]) => `<span class="mi ${k || ''}">${ic}${esc(t)}</span>`).join('');
    const open = d.comments.filter((c) => !c.resolved).length, n = $('#dcomn', box);
    n.textContent = num(open); n.hidden = !open;
  };
  const cover = () => {
    const col = coverColor(d.page.cover, ev && ev.accent);
    const el = $('#dcover', box);
    el.hidden = !col; el.style.background = col ? `linear-gradient(120deg, ${col}, color-mix(in srgb, ${col} 70%, #000))` : '';
    box.classList.toggle('hascover', !!col);
  };
  const signBanner = () => {
    const so = d.signoff, el = $('#dsign', box);
    if (so.open && so.open.mine) {
      el.innerHTML = `<div class="sbanner mine"><div class="grow"><b>${tr`${esc(first(so.open.by))} îți cere aprobarea pentru v${so.open.version}`}</b>${so.open.note ? `<div class="small">„${esc(so.open.note)}”</div>` : ''}
        ${so.open.version !== base ? `<div class="tiny">${tr`Pagina s-a schimbat de atunci: aprobi versiunea trimisă, v${so.open.version}.`}</div>` : ''}</div>
        <button type="button" class="btn small dark" data-sd="1">${tr`Aprob`}</button><button type="button" class="btn small" data-sd="0">${tr`Nu aprob`}</button></div>`;
      $$('[data-sd]', el).forEach((b) => b.onclick = () => decide(b.dataset.sd === '1'));
    } else if (so.open) el.innerHTML = `<div class="sbanner"><span>${icon('check', 16)}</span><div class="grow small">${tr`v${so.open.version} așteaptă aprobarea lui ${esc(first(so.open.approver))}, cerută de ${esc(first(so.open.by))} ${esc(ago(so.open.at))}.`}</div></div>`;
    else if (so.last) el.innerHTML = `<div class="sbanner no"><div class="grow small">${tr`${esc(first(so.last.by))} nu a aprobat ultima versiune trimisă${so.last.note ? `: „${esc(so.last.note)}”` : '.'}`}</div></div>`;
    else el.innerHTML = '';
  };
  function decide(approve) {
    modal(`<h3>${approve ? tr`Aprobi v${d.signoff.open.version}?` : tr`Nu aprobi v${d.signoff.open.version}?`}</h3><label for="sd-n">${tr`Notă (opțional)`}</label><textarea id="sd-n" rows="3" maxlength="500"></textarea>
      <button type="button" class="btn primary block mt" id="sd-go">${approve ? tr`Aprob` : tr`Trimite răspunsul`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#sd-go', m).onclick = async () => { const r = await rpc('docs_signoff_decide', { p_session: s.session, p_signoff: d.signoff.open.id, p_approve: approve, p_note: $('#sd-n', m).value }); close(); if (!r.ok) return toast(errText(r), 'bad'); toast(approve ? tr('Aprobat.') : tr('Răspuns trimis.'), 'ok'); reload(); refreshTree(); };
    });
  }
  const kids = () => {
    if (isDb || d.db) { $('#dkids', box).innerHTML = ''; return; }
    $('#dkids', box).innerHTML = `${d.children.length ? `<div class="kgrid">${d.children.map((c) => `<a class="kcard" href="#/docs/${esc(c.id)}"><i>${pIcon(c, 18)}</i><b>${esc(title(c))}</b></a>`).join('')}</div>` : ''}
      ${can.edit ? `<button type="button" class="dsub" id="dsub">${tr`+ Sub-pagină`}</button>` : ''}`;
    const b = $('#dsub', box); if (b) b.onclick = () => gallery(s, tree, { parent: id });
  };
  const outline = () => {
    const el = $('#doutline', box);
    const hs = isDb ? [] : editor.get().filter((b) => /^h[12]$/.test(b.t) && b.x);
    el.innerHTML = hs.length >= 3 ? `<b>${tr`Pe pagină`}</b>${hs.map((b) => `<a href="#" data-to="${esc(b.id)}" class="o-${b.t}">${esc(b.x.replace(/<[^>]+>/g, ''))}</a>`).join('')}` : '';
    $$('[data-to]', el).forEach((a) => a.onclick = (e) => { e.preventDefault(); const t = box.querySelector(`.blk[data-id="${CSS.escape(a.dataset.to)}"]`); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  };

  // saving: by itself, a moment after the person stops; never over someone else's newer version
  const save = async (force) => {
    clearTimeout(timer);
    if (!dirty || saving || !can.edit) return;
    saving = true; stat();
    const r = await rpc('docs_save', { p_session: s.session, p_id: id, p_base: force || base, p_title: $('#dtitle', box).textContent.trim(), p_icon: d.page.icon || '', p_content: isDb ? d.page.content : editor.get() });
    saving = false;
    if (r.ok) {
      dirty = false;
      if (r.version !== base) { base = r.version; d.page.updated_at = new Date().toISOString(); d.page.updated_by = s.name; refreshTree(); }
      if (!isDb && editor.get().some((b) => (b.t === 'decision' && !links.decisions[b.id]) || (b.t !== 'decision' && links.decisions[b.id]) || b.task)) { await loadLinks(); paint(); }
      meta();
    }
    else if (r.error === 'changed_meanwhile') conflict(r);
    else toast(errText(r), 'bad');
    stat();
  };
  const changed = () => { dirty = true; stat(); clearTimeout(timer); timer = setTimeout(() => { save(); outline(); }, 1200); };
  function conflict(r) {
    $('#dconf', box).innerHTML = `<div class="sbanner warn"><div class="grow small">${tr`${esc(first(r.by))} a salvat versiunea ${r.version} cât lucrai. Versiunea aceea rămâne oricum în istoric.`}</div>
      <button type="button" class="btn small dark" id="cf-mine">${tr`Păstrează textul meu`}</button><button type="button" class="btn small" id="cf-theirs">${tr`Încarcă versiunea nouă`}</button></div>`;
    $('#cf-mine', box).onclick = () => { $('#dconf', box).innerHTML = ''; save(r.version); };
    $('#cf-theirs', box).onclick = () => { dirty = false; $('#dconf', box).innerHTML = ''; reload(); };
  }
  const reload = async () => {
    const x = await rpc('docs_page', { p_session: s.session, p_id: id });
    if (!x.ok || !ctx.alive) return;
    d = x; base = x.page.version;
    $('#dtitle', box).textContent = raw(x.page, 'title');
    await loadLinks();
    if (isDb) mountDb(); else { editor.set(x.page.content); editor.setComments(x.comments); }
    meta(); stat(); kids(); signBanner(); cover(); outline(); back();
    if (d.db) { setPlan(slug(), ed() ? ed().steps : []); rowProps($('#drow', box), { s, d, people, editable: can.edit }); }
    if (panel) panel();
  };

  // ---------------------------------------------------------------- what the page is connected to (027): tasks in the plan, decisions on record, links
  const ed = () => links.edition;
  const slug = () => (ed() ? ed().slug : '');
  const teamName = (tid) => ((ed() && ed().teams.find((t) => t.id === tid)) || {}).name || '';
  const personName = (pid) => (((ed() ? ed().people : tree.people) || []).find((x) => x.id === pid) || {}).name || '';
  const loadLinks = async () => {
    const x = await rpc('docs_links', { p_session: s.session, p_id: id });
    if (!x.ok || !ctx.alive) return false;
    const was = JSON.stringify(links); links = x;
    return was !== JSON.stringify(x);
  };
  const taskOf = (b) => { const t = b.task && links.tasks[b.id]; return t && t.key === `c-${b.task}` ? t : null; };
  const isDone = (b) => { const t = taskOf(b); return t ? t.done : !!b.c; };
  const taskChip = (b) => {
    const t = taskOf(b);
    if (t) return `<button type="button" class="tchip${t.late ? ' late' : ''}${t.done ? ' done' : ''}" data-task contenteditable="false" title="${tr`Sarcină în planul ediției`}"><span class="av">${esc(initials(t.assignee_name))}</span><span>${esc(given(t.assignee_name))}</span>${t.due_on ? `<em>${esc(day(t.due_on))}</em>` : ''}</button>`;
    return can.edit && ed() ? `<button type="button" class="tassign" data-task contenteditable="false" title="${tr`Dă sarcina cuiva, cu termen`}">${icon('people', 14)}<span>${tr`Dă cuiva`}</span></button>` : '';
  };
  const decisionLabel = (b) => {
    const dm = links.decisions[b.id];
    const team = b.team ? teamName(b.team) : dm ? dm.team_name : d.page.team ? d.page.team.name : '';
    const who = b.who ? personName(b.who) : dm ? dm.by : s.name;
    return [team || (d.page.event ? tr('toată ediția') : tr('toată organizația')), given(who), dm ? day(dm.at) : tr('se salvează')].filter(Boolean).join(' · ');
  };
  // redraw only the chips and labels: the caret stays where it is
  const paint = () => {
    if (isDb || !editor) return;
    const bl = editor.get();
    $$('.blk', box).forEach((row) => {
      const b = bl.find((x) => x.id === row.dataset.id); if (!b) return;
      if (b.t === 'decision') { const sp = row.querySelector('.dec-h span'); if (sp) sp.textContent = decisionLabel(b); }
      if (b.t === 'todo') {
        const old = row.querySelector('[data-task]'), html = taskChip(b);
        if (old) old.outerHTML = html; else if (html) row.querySelector('.bc').insertAdjacentHTML('afterend', html);
        const dn = isDone(b), cb = row.querySelector('.bk');
        if (cb) cb.checked = dn;
        row.classList.toggle('done', dn);
      }
    });
  };
  const back = () => {
    const bl = links.backlinks || [];
    $('#dback', box).innerHTML = bl.length ? `<div class="dback"><b>${tr`Legată din`}</b>${bl.map((p) => `<a href="#/docs/${esc(p.id)}">${pIcon(p, 14)}<span>${esc(title(p))}</span></a>`).join('')}</div>` : '';
  };
  function pop(anchor, html) {
    document.querySelectorAll('.dpop').forEach((x) => x.remove());
    const el = document.createElement('div'); el.className = 'dpop tpop';
    const r = anchor.getBoundingClientRect();
    el.style.top = `${Math.max(8, Math.min(innerHeight - 420, r.bottom + 6)) + scrollY}px`; el.style.left = `${Math.max(8, Math.min(innerWidth - 336, r.left - 120)) + scrollX}px`;
    el.innerHTML = html; document.body.appendChild(el);
    const close = () => { el.remove(); document.removeEventListener('mousedown', away, true); };
    const away = (e) => { if (!el.contains(e.target)) close(); };
    setTimeout(() => document.addEventListener('mousedown', away, true));
    return [el, close];
  }
  const under = (tid, top) => { const ts = ed().teams; let x = ts.find((q) => q.id === tid); while (x) { if (x.id === top) return true; x = ts.find((q) => q.id === x.parent); } return false; };
  const depth = (t) => { let n = 0, x = t; while (x && x.parent) { n++; x = ed().teams.find((q) => q.id === x.parent); } return n; };
  // a to-do given to someone: who, by when, for which team; it is then a step of the edition's plan
  function taskPop(b, anchor, commit) {
    const E = ed(); if (!E) return;
    const t = taskOf(b);
    if (!can.edit && t) { location.hash = `#/e/${E.slug}/plan?step=${t.key}`; return; }
    const allowed = E.people.filter((x) => E.run || x.id === me.id || x.teams.some((tid) => E.leads.some((l) => under(tid, l))));
    const pageTeam = d.page.team && d.page.team.id;
    const curTeam = t ? t.team : b.team || pageTeam || '';
    const [el, close] = pop(anchor, `<b class="tp-h">${t ? tr`Sarcină în planul ediției` : tr`Dă sarcina cuiva`}</b>
      <label for="tk-who">${tr`Cine`}</label><select id="tk-who"><option value="">${tr`Alege…`}</option>${allowed.map((x) => `<option value="${esc(x.id)}" ${t && x.id === t.assignee ? 'selected' : ''} ${x.sees ? '' : 'disabled'}>${esc(first(x.name))}${x.sees ? '' : ` · ${tr`nu vede pagina`}`}</option>`).join('')}</select>
      <div class="field-row"><div><label for="tk-due">${tr`Până pe`}</label><input type="date" id="tk-due" value="${esc(t && t.due_on ? t.due_on : '')}"></div>
        <div><label for="tk-team">${tr`Echipa`}</label><select id="tk-team"><option value="">${tr`fără echipă`}</option>${E.teams.map((x) => `<option value="${esc(x.id)}" ${x.id === curTeam ? 'selected' : ''}>${'\u00a0\u00a0'.repeat(depth(x))}${esc(x.name)}</option>`).join('')}</select></div></div>
      <p class="tiny" style="margin:8px 0 0">${tr`Apare pe Acasă la cel care o primește, în planul ediției și la echipă. Bifată oriunde, e bifată peste tot.`}</p>
      ${d.page.visibility === 'private' || d.page.class ? `<p class="tiny warn-ink" style="margin:6px 0 0">${tr`Pagina nu e a tuturor, dar titlul sarcinii se vede în planul ediției.`}</p>` : ''}
      <div class="row" style="gap:6px;margin-top:10px"><button type="button" class="btn small dark" id="tk-go">${t ? tr`Salvează` : tr`Pune în plan`}</button>
        ${t ? `<a class="btn small ghost" href="#/e/${esc(E.slug)}/plan?step=${esc(t.key)}">${tr`În plan`}</a><button type="button" class="btn small ghost" id="tk-rm">${tr`Scoate din plan`}</button>` : ''}</div>`);
    // the person's team, when the page's team isn't theirs and they are in just one
    $('#tk-who', el).onchange = () => {
      const x = E.people.find((q) => q.id === $('#tk-who', el).value); if (!x) return;
      const sel = $('#tk-team', el);
      if (pageTeam && x.teams.includes(pageTeam)) sel.value = pageTeam; else if (x.teams.length === 1) sel.value = x.teams[0];
    };
    $('#tk-go', el).onclick = async () => {
      const who = $('#tk-who', el).value;
      if (!who) return toast(tr('Alege cui îi dai sarcina.'), 'bad');
      if (plainText(b.x).trim().length < 3) return toast(tr('Scrie mai întâi sarcina.'), 'bad');
      const r = await rpc('docs_task_set', { p_session: s.session, p_id: id, p_block: b.id, p_title: b.x, p_assignee: who, p_due: $('#tk-due', el).value || null, p_team: $('#tk-team', el).value || null });
      if (!r.ok) return toast(errText(r), 'bad');
      close(); b.task = r.key.slice(2); await loadLinks(); commit(); meta();
      toast(t ? tr('Salvat.') : tr`În plan, la ${given(personName(who))}.`, 'ok');
    };
    const rm = $('#tk-rm', el);
    if (rm) rm.onclick = async () => {
      const r = await rpc('docs_task_drop', { p_session: s.session, p_id: id, p_block: b.id });
      if (!r.ok) return toast(errText(r), 'bad');
      close(); delete b.task; await loadLinks(); commit(); meta(); toast(tr('Scoasă din plan.'), 'ok');
    };
  }
  async function onTick(b, done, revert) {
    const t = taskOf(b); if (!t) return;
    const r = await rpc('console_task', { p_session: s.session, p_slug: slug(), p_key: t.key, p_done: done, p_assignee: null });
    if (!r.ok) { toast(errText(r), 'bad'); revert(); return; }
    await loadLinks(); paint(); meta();
  }
  // a decision: for the edition or a team, and who took it
  function decisionPop(b, anchor, commit) {
    const people2 = ed() ? ed().people : tree.people;
    const dm = links.decisions[b.id];
    const [el, close] = pop(anchor, `<b class="tp-h">${tr`Decizie`}</b>
      ${ed() ? `<label for="dc-t">${tr`Pentru`}</label><select id="dc-t"><option value="">${esc(d.page.team ? d.page.team.name : tr('Toată ediția'))}</option>${ed().teams.filter((x) => !d.page.team || x.id !== d.page.team.id).map((x) => `<option value="${esc(x.id)}" ${x.id === b.team ? 'selected' : ''}>${'\u00a0\u00a0'.repeat(depth(x))}${esc(x.name)}</option>`).join('')}</select>` : ''}
      <label for="dc-w">${tr`A hotărât`}</label><select id="dc-w"><option value="">${esc(first(dm ? dm.by : s.name))}</option>${people2.map((x) => `<option value="${esc(x.id)}" ${x.id === b.who ? 'selected' : ''}>${esc(first(x.name))}</option>`).join('')}</select>
      <p class="tiny" style="margin:8px 0 0">${tr`Rămâne în evidența ediției și pe pagina echipei. Dacă scoți blocul, decizia iese din evidență.`}</p>
      <button type="button" class="btn small dark" id="dc-go" style="margin-top:10px">${tr`Gata`}</button>`);
    $('#dc-go', el).onclick = () => {
      const tv = $('#dc-t', el) ? $('#dc-t', el).value : '', wv = $('#dc-w', el).value;
      if (tv) b.team = tv; else delete b.team;
      if (wv) b.who = wv; else delete b.who;
      close(); commit();
    };
  }
  // a link to a screen of the edition, a team, a plan step or another page
  function linkPicker(done) {
    const E = ed(), items = [];
    if (E) {
      [['plan', tr('Plan')], ['echipe', tr('Echipe')], ['bilete', tr('Bilete')], ['harta', tr('Hartă')], ['acreditari', tr('Acreditări')], ['ture', tr('Ture')], ['live', 'Live'], ['poarta', tr('Scanare')], ['bani', tr('Bani')]]
        .forEach(([k, l]) => items.push({ g: tr`Ecranele ediției`, href: `#/e/${E.slug}/${k}`, label: l, ic: 'map' }));
      E.teams.forEach((x) => items.push({ g: tr('Echipe'), href: `#/e/${E.slug}/echipe/${x.id}`, label: x.name, ic: 'people' }));
      E.steps.filter((x) => !x.done).forEach((x) => items.push({ g: tr('Pași din plan'), href: `#/e/${E.slug}/plan?step=${x.key}`, label: x.title, ic: 'check' }));
    }
    tree.pages.filter((x) => x.id !== id && !x.template).forEach((x) => items.push({ g: tr('Pagini'), href: `#/docs/${x.id}`, label: title(x), ic: x.icon || (x.kind === 'database' ? 'table' : 'doc') }));
    modal(`<h3>${tr`Link spre…`}</h3><input type="search" id="lk-q" placeholder="${tr`Caută un ecran, o echipă, un pas sau o pagină`}" aria-label="${tr`Caută`}">
      <div class="lkl" id="lk-l"></div><button type="button" class="btn ghost block mt" data-close>${tr`Anulează`}</button>`, (m, close) => {
      m.classList.add('wide');
      const draw = () => {
        const q = $('#lk-q', m).value.trim().toLowerCase(); let g = null;
        const list = items.filter((x) => !q || x.label.toLowerCase().includes(q)).slice(0, 80);
        $('#lk-l', m).innerHTML = list.map((x, i) => { const h = x.g !== g ? `<div class="lkg">${esc(x.g)}</div>` : ''; g = x.g; return `${h}<button type="button" data-lk="${i}">${icon(x.ic, 16)}<span>${esc(x.label)}</span></button>`; }).join('') || `<p class="tiny">${tr`Nimic găsit.`}</p>`;
        $$('[data-lk]', m).forEach((bt) => bt.onclick = () => { const x = list[Number(bt.dataset.lk)]; close(); done(x.href, x.label); });
      };
      $('#lk-q', m).oninput = draw; draw(); $('#lk-q', m).focus();
    });
  };

  // the content: a database, or the block editor
  const mountDb = () => { setPlan(slug(), ed() ? ed().steps : []); renderDatabase($('#deditor', box), { s, d, people, editable: can.edit, reload }); };
  if (isDb) { mountDb(); editor = { get: () => d.page.content, set: () => {}, setComments: () => {}, busy: () => !!document.querySelector('.dpop'), focusEnd: () => {}, destroy: () => {} }; }
  else editor = mountEd(can.edit, changed);
  function mountEd(editable, onChange) {
    return mountEditor($('#deditor', box), { blocks: d.page.content, editable, people, comments: d.comments, live: !!d.page.event,
      onChange, onComment: (blockId) => showComments(blockId),
      taskChip, isDone, canTick: (b) => !!taskOf(b), onTask: taskPop, onTick, decisionLabel, onDecision: can.edit ? decisionPop : null, onLink: can.edit ? linkPicker : null,
      onFile: (b, done) => pickFile().then(async (f) => { if (!f) return; const r = await uploadFile(s, id, f); if (r) done(r.id); }),
      onDropFiles: async (files, done) => { const ids = []; for (const f of files) { const r = await uploadFile(s, id, f); if (r) ids.push(r.id); } if (ids.length) done(ids); },
      onEmbeds: (root) => {
        $$('[data-embed="file"]', root).forEach((el) => { el.dataset.page = id; if (el.dataset.ref) mountFile(el, s, el.dataset.ref, can.edit); });
        $$('[data-embed="live"]', root).forEach((el) => mountLive(el, s, el.dataset.ref, d.page.event && d.page.event.slug));
      } });
  }
  if (d.db) { setPlan(slug(), ed() ? ed().steps : []); rowProps($('#drow', box), { s, d, people, editable: can.edit }); }
  const t = $('#dtitle', box);
  t.addEventListener('input', changed);
  t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editor.focusEnd(); } });
  if (isNew && can.edit) { t.focus(); history.replaceState(null, '', `#/docs/${id}`); }
  meta(); stat(); kids(); signBanner(); cover(); outline(); back();
  // opened from a notification or the plan: the line it is about
  if (focusBlock) setTimeout(() => {
    const row = box.querySelector(`.blk[data-id="${CSS.escape(focusBlock)}"]`);
    if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 2600); }
    history.replaceState(null, '', `#/docs/${id}`);
  }, 80);
  ctx.onCleanup(() => { if (dirty) save(); if (editor.destroy) editor.destroy(); document.querySelectorAll('.dmenu, .dpop, .fbar').forEach((m) => m.remove()); });
  ctx.interval(async () => {
    if (dirty || saving || proposing || editor.busy() || document.activeElement === t) return;
    loadProps();
    const x = await rpc('docs_page', { p_session: s.session, p_id: id });
    if (x.ok && ctx.alive && (x.page.version !== base || JSON.stringify(x.comments) !== JSON.stringify(d.comments) || JSON.stringify(x.signoff) !== JSON.stringify(d.signoff) || (isDb && JSON.stringify(x.rows) !== JSON.stringify(d.rows)))) reload();
  }, 20000);
  // ticked in the plan or on Home, given to someone else: the page shows it
  ctx.interval(async () => { if (!saving && await loadLinks()) { paint(); meta(); back(); } }, 15000);

  // ---------------------------------------------------------------- icon and cover
  $('#dicon', box).onclick = (e) => {
    document.querySelectorAll('.dpop').forEach((x) => x.remove());
    const pop = document.createElement('div'); pop.className = 'dpop ipick';
    const r = e.currentTarget.getBoundingClientRect(); pop.style.top = `${r.bottom + 6 + scrollY}px`; pop.style.left = `${r.left + scrollX}px`;
    pop.innerHTML = `<div class="igrid">${Object.entries(ICON_NAMES).map(([k, l]) => `<button type="button" data-ic="${k}" title="${esc(l)}" class="${d.page.icon === k ? 'on' : ''}">${icon(k, 20)}</button>`).join('')}</div>
      <div class="tiny" style="margin:8px 0 4px">${tr`Copertă`}</div><div class="cgrid">${Object.entries(COVERS).map(([k, l]) => `<button type="button" data-cv="${k}" class="${(d.page.cover || 'none') === k ? 'on' : ''}"><i style="background:${coverColor(k, ev && ev.accent) || 'transparent'}"></i>${esc(l)}</button>`).join('')}</div>`;
    document.body.appendChild(pop);
    const away = (ev2) => { if (!pop.contains(ev2.target)) { pop.remove(); document.removeEventListener('mousedown', away, true); } };
    setTimeout(() => document.addEventListener('mousedown', away, true));
    const set = async (ic, cv) => { d.page.icon = ic; d.page.cover = cv; $('#dicon', box).innerHTML = pIcon(d.page, 30); cover();
      const x = await rpc('docs_style', { p_session: s.session, p_id: id, p_icon: ic || '', p_cover: cv && cv !== 'none' ? cv : '', p_template: d.page.template }); if (!x.ok) toast(errText(x), 'bad'); else refreshTree(); };
    $$('[data-ic]', pop).forEach((b) => b.onclick = () => { set(b.dataset.ic, d.page.cover); pop.remove(); });
    $$('[data-cv]', pop).forEach((b) => b.onclick = () => { set(d.page.icon, b.dataset.cv); pop.remove(); });
  };

  // ---------------------------------------------------------------- side panels: history, comments
  const side = $('#dside', box);
  const closeSide = () => { side.hidden = true; panel = null; box.classList.remove('withside'); };
  function openSide(html, redraw) { side.hidden = false; side.innerHTML = html; panel = redraw; box.classList.add('withside'); $('[data-close-side]', side).onclick = closeSide; }
  async function showHistory() {
    const so = d.signoff;
    openSide(`<div class="row between"><h3 style="margin:0">${tr`Istoric`}</h3><button type="button" class="btn small ghost" data-close-side>✕</button></div>
      <p class="tiny">${tr`Fiecare salvare e o versiune; salvările aceluiași om în 10 minute sunt una.`}</p>
      <div class="vlist">${d.versions.map((v) => `<button type="button" class="vrow ${v.v === base ? 'on' : ''}" data-v="${v.v}"><b>v${v.v}</b> ${esc(first(v.by))}${so.approved && so.approved.version === v.v ? ` <span class="chip ok">${tr`aprobată`}</span>` : ''}
        <span class="tiny">${esc(ago(v.at))}${v.note ? ` · ${esc(v.note === 'creat' ? tr('creată') : v.note.replace('restaurat din', tr('restaurată din')))}` : ''}</span></button>`).join('')}</div>
      <div id="vdiff"></div>`, showHistory);
    $$('[data-v]', side).forEach((b) => b.onclick = async () => {
      const v = Number(b.dataset.v);
      const x = await rpc('docs_version', { p_session: s.session, p_id: id, p_version: v });
      if (!x.ok) return toast(errText(x), 'bad');
      $('#vdiff', side).innerHTML = `<h4>${tr`v${v} față de acum`}</h4><p class="tiny">${tr`Tăiat: era în v${v}, nu mai e. Marcat: e acum, nu era.`}</p>
        <div class="ddiff">${diffHtml(x.content, editor.get())}</div>
        ${can.edit && v !== base && !isDb ? `<button type="button" class="btn small dark mt" id="vrest">${tr`Restaurează v${v}`}</button>` : ''}`;
      const rb = $('#vrest', side);
      if (rb) rb.onclick = async () => { if (dirty) await save(); const r = await rpc('docs_restore', { p_session: s.session, p_id: id, p_version: v }); if (!r.ok) return toast(errText(r), 'bad'); toast(tr`Restaurată ca v${r.version}.`, 'ok'); await reload(); showHistory(); };
    });
  }
  // who a comment may mention: those who may open the page
  const mentionable = () => (ed() ? ed().people.filter((x) => x.sees) : tree.people);
  function showComments(blockId = null) {
    const list = d.comments.filter((c) => !c.resolved);
    const label = (bid) => { const i = editor.get().findIndex((b) => b.id === bid); return i < 0 ? tr('pagină') : tr`blocul ${i + 1}`; };
    openSide(`<div class="row between"><h3 style="margin:0">${tr`Comentarii`}</h3><button type="button" class="btn small ghost" data-close-side>✕</button></div>
      ${list.map((c) => `<div class="cmt ${c.block === blockId ? 'on' : ''}"><div class="tiny"><b>${esc(first(c.by))}</b> · ${esc(c.block ? label(c.block) : tr('pagină'))} · ${esc(ago(c.at))}</div>
        <div class="small">${esc(c.body)}</div><button type="button" class="linkbtn" data-res="${esc(c.id)}">${tr`Rezolvat`}</button></div>`).join('') || `<p class="small">${tr`Niciun comentariu deschis.`}</p>`}
      <label for="cbody">${blockId ? tr`Comentariu la ${label(blockId)}` : tr`Comentariu la pagină`}</label><textarea id="cbody" rows="3" maxlength="2000"></textarea>
      <div class="row" style="gap:6px;margin-top:8px;align-items:center"><select id="cmen" class="cmen" aria-label="${tr`Menționează pe cineva`}"><option value="">${tr`@ Menționează…`}</option>${mentionable().map((x) => `<option value="${esc(x.id)}">${esc(first(x.name))}</option>`).join('')}</select>
        <button type="button" class="btn small dark" id="csend">${tr`Trimite`}</button></div>`, () => showComments(blockId));
    const said = [];
    $('#cmen', side).onchange = (e) => {
      const x = mentionable().find((q) => q.id === e.target.value); e.target.value = ''; if (!x) return;
      const ta = $('#cbody', side), at = ta.selectionStart ?? ta.value.length, put = `@${first(x.name)} `;
      ta.value = ta.value.slice(0, at) + put + ta.value.slice(at); ta.focus(); ta.setSelectionRange(at + put.length, at + put.length);
      if (!said.includes(x.id)) said.push(x.id);
    };
    $$('.blk.hl', box).forEach((x) => x.classList.remove('hl'));
    if (blockId) { const row = box.querySelector(`.blk[data-id="${CSS.escape(blockId)}"]`); if (row) row.classList.add('hl'); $('#cbody', side).focus(); }
    $('#csend', side).onclick = async () => {
      const body = $('#cbody', side).value.trim(); if (!body) return;
      const r = await rpc('docs_comment', { p_session: s.session, p_id: id, p_block: blockId, p_body: body, p_mentions: { ids: said.filter((pid) => body.includes(`@${first(personName(pid))}`)) } });
      if (!r.ok) return toast(errText(r), 'bad');
      await reload(); showComments(blockId);
    };
    $$('[data-res]', side).forEach((b) => b.onclick = async () => { const r = await rpc('docs_comment_resolve', { p_session: s.session, p_comment: b.dataset.res }); if (!r.ok) return toast(errText(r), 'bad'); await reload(); showComments(blockId); });
  }
  $('#dhist', box).onclick = () => (panel === showHistory ? closeSide() : showHistory());

  // ---------------------------------------------------------------- proposals (035): who can't edit proposes; the page's approver accepts or not
  async function loadProps() { const x = await rpc('docs_proposals', { p_session: s.session, p_id: id }); if (x.ok && ctx.alive) { prop = x; props(); } }
  function props() {
    const el = $('#dprop', box), L = (prop.list || []).filter((x) => x.status === 'pending');
    el.innerHTML = L.map((x) => `<div class="sbanner ${x.request ? 'mine' : ''}"><div class="grow"><b>${x.mine ? tr`Propunerea ta așteaptă decizia lui ${esc(x.approver)}` : tr`${esc(x.by)} propune o modificare`}</b>
        ${x.note ? `<div class="small">„${esc(x.note)}”</div>` : ''}${x.base !== base ? `<div class="tiny">${tr`Pagina s-a schimbat de la propunere: acum e v${base}.`}</div>` : ''}</div>
      <button type="button" class="btn small" data-psee="${esc(x.id)}">${tr`Vezi`}</button>${x.mine ? `<button type="button" class="btn small ghost" data-pwd="${esc(x.id)}">${tr`Retrage`}</button>` : ''}</div>`).join('');
    $$('[data-psee]', el).forEach((b) => b.onclick = () => showProposal(prop.list.find((x) => x.id === b.dataset.psee)));
    $$('[data-pwd]', el).forEach((b) => b.onclick = async () => { const r = await rpc('docs_suggest_withdraw', { p_session: s.session, p_id: b.dataset.pwd }); if (!r.ok) return toast(errText(r), 'bad'); toast(tr('Retrasă.'), 'ok'); loadProps(); });
  }
  async function showProposal(x) {
    if (!x) return;
    const g = await rpc('docs_suggestion', { p_session: s.session, p_id: x.id });
    if (!g.ok) return toast(errText(g), 'bad');
    openSide(`<div class="row between"><h3 style="margin:0">${x.mine ? tr`Propunerea ta` : tr`Propunerea lui ${esc(x.by)}`}</h3><button type="button" class="btn small ghost" data-close-side>✕</button></div>
      ${x.note ? `<p class="small">„${esc(x.note)}”</p>` : ''}${raw(g, 'title') !== raw(d.page, 'title') ? `<p class="small">${tr`Titlu nou: „${esc(raw(g, 'title'))}”`}</p>` : ''}
      <p class="tiny">${tr`Tăiat: e acum pe pagină și propunerea îl scoate. Marcat: îl adaugă propunerea.`}</p>
      <div class="ddiff">${diffHtml(editor.get(), g.content)}</div>
      ${x.request ? `<label for="pd-n">${tr`Notă (opțional)`}</label><textarea id="pd-n" rows="2" maxlength="300"></textarea>
        <div class="row mt" style="gap:6px"><button type="button" class="btn small dark" id="pd-y">${tr`Acceptă`}</button><button type="button" class="btn small" id="pd-no">${tr`Nu accept`}</button></div>`
        : x.status === 'pending' ? `<p class="tiny">${tr`Decide ${esc(x.approver)}.`}</p>` : ''}`, () => showProposal(x));
    const dec = async (yes) => {
      const r = await rpc('console_request_decide', { p_session: s.session, p_id: x.request, p_approve: yes, p_note: $('#pd-n', side).value || null });
      if (!r.ok) { toast(r.error === 'changed_meanwhile' ? tr('Pagina s-a schimbat de la propunere: autorul o poate propune din nou.') : errText(r), 'bad'); loadProps(); return; }
      closeSide(); toast(yes ? tr('Acceptată: e versiunea nouă a paginii.') : tr('Răspuns trimis.'), 'ok'); await reload(); loadProps(); refreshTree();
    };
    const y = $('#pd-y', side); if (y) y.onclick = () => dec(true);
    const n = $('#pd-no', side); if (n) n.onclick = () => dec(false);
  }
  // the page becomes editable for the proposal; nothing is saved until it is sent
  function startPropose() {
    if (proposing || isDb) return;
    proposing = true;
    if (editor.destroy) editor.destroy();
    editor = mountEd(true, () => {});
    t.setAttribute('contenteditable', 'true');
    $('#dconf', box).innerHTML = `<div class="sbanner prop"><div class="grow small">${tr`Scrie modificarea direct în pagină. ${esc(prop.approver || '')} o vede ca diferență și o acceptă sau nu; până atunci pagina rămâne cum e.`}</div>
      <button type="button" class="btn small dark" id="pp-send">${tr`Trimite propunerea`}</button><button type="button" class="btn small" id="pp-x">${tr`Renunță`}</button></div>`;
    $('#pp-x', box).onclick = stopPropose;
    $('#pp-send', box).onclick = () => modal(`<h3>${tr`Trimiți propunerea lui ${esc(prop.approver || '')}?`}</h3><label for="pp-n">${tr`De ce (opțional)`}</label><textarea id="pp-n" rows="3" maxlength="500"></textarea>
      <button type="button" class="btn primary block mt" id="pp-go">${tr`Trimite`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#pp-go', m).onclick = async () => {
        const r = await rpc('docs_suggest', { p_session: s.session, p_id: id, p_base: base, p_title: t.textContent.trim(), p_content: editor.get(), p_note: $('#pp-n', m).value });
        if (!r.ok) return toast(r.error === 'unchanged' ? tr('Nu ai schimbat nimic.') : r.error === 'changed_meanwhile' ? tr('Pagina s-a schimbat între timp: renunță, apoi propune pe versiunea nouă.') : errText(r), 'bad');
        close(); toast(tr`Trimisă lui ${r.approver}.`, 'ok'); stopPropose(); loadProps();
      };
    });
    t.focus();
  }
  function stopPropose() {
    proposing = false;
    if (editor.destroy) editor.destroy();
    editor = mountEd(false, changed);
    t.removeAttribute('contenteditable'); t.textContent = raw(d.page, 'title'); dirty = false; stat();
    $('#dconf', box).innerHTML = '';
  }
  const pb = $('#dpropose', box); if (pb) pb.onclick = () => (proposing ? null : startPropose());
  props();
  if (openSug) setTimeout(() => { showProposal((prop.list || []).find((x) => x.id === openSug)); history.replaceState(null, '', `#/docs/${id}`); }, 120);
  $('#dcom', box).onclick = () => showComments();
  const sh = $('#dshare', box);
  if (sh) sh.onclick = () => shareModal(s, tree, d, reload);

  // ---------------------------------------------------------------- ⋯: sign-off, template, export, archive
  $('#dmore', box).onclick = (e) => {
    document.querySelectorAll('.dpop').forEach((x) => x.remove());
    const pop = document.createElement('div'); pop.className = 'dpop dmenu2';
    const r = e.currentTarget.getBoundingClientRect(); pop.style.top = `${r.bottom + 6 + scrollY}px`; pop.style.left = `${Math.max(8, r.right - 260) + scrollX}px`;
    const items = [
      can.edit && d.signoff.approvers.length && ['sign', icon('check', 16), tr('Trimite spre aprobare')],
      can.manage && ['tpl', icon('star', 16), d.page.template ? tr('Nu mai e șablon') : tr('Fă din ea un șablon')],
      ['pdf', icon('file', 16), tr('Export PDF')], !isDb && ['docx', icon('doc', 16), tr('Export Word (.docx)')], !isDb && ['md', icon('doc', 16), tr('Export Markdown')], !isDb && ['html', icon('doc', 16), tr('Export HTML')],
      ['zip', icon('book', 16), tr('Tot, cu sub-paginile și fișierele (ZIP)')],
      can.manage && ['arch', icon('doc', 16), tr('Arhivează')],
    ].filter(Boolean);
    pop.innerHTML = items.map(([k, ic, l]) => `<button type="button" data-mx="${k}">${ic}<span>${esc(l)}</span></button>`).join('');
    document.body.appendChild(pop);
    const away = (ev2) => { if (!pop.contains(ev2.target)) { pop.remove(); document.removeEventListener('mousedown', away, true); } };
    setTimeout(() => document.addEventListener('mousedown', away, true));
    $$('[data-mx]', pop).forEach((b) => b.onclick = async () => { pop.remove(); await more(b.dataset.mx); });
  };
  async function more(k) {
    if (k === 'sign') return modal(`<h3>${tr`Trimite v${base} spre aprobare`}</h3><label for="so-a">${tr`Cui`}</label><select id="so-a">${d.signoff.approvers.map((a) => `<option value="${esc(a.id)}">${esc(first(a.name))}</option>`).join('')}</select>
      <label for="so-n">${tr`Notă (opțional)`}</label><textarea id="so-n" rows="3" maxlength="500"></textarea>
      <button type="button" class="btn primary block mt" id="so-go">${tr`Trimite`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#so-go', m).onclick = async () => { if (dirty) await save(); const r = await rpc('docs_signoff_request', { p_session: s.session, p_id: id, p_approver: $('#so-a', m).value, p_note: $('#so-n', m).value }); close(); if (!r.ok) return toast(errText(r), 'bad'); toast(tr('Trimisă.'), 'ok'); reload(); };
    });
    if (k === 'tpl') { const r = await rpc('docs_style', { p_session: s.session, p_id: id, p_icon: d.page.icon || '', p_cover: d.page.cover || '', p_template: !d.page.template }); if (!r.ok) return toast(errText(r), 'bad'); toast(d.page.template ? tr('Nu mai e șablon.') : tr('E șablon: apare la „Pagină nouă”.'), 'ok'); reload(); refreshTree(); return; }
    if (k === 'arch') return modal(`<h3>${tr`Arhivezi pagina?`}</h3><p class="small">${tr`Pagina și sub-paginile ei ies din listă. Versiunile rămân păstrate.`}</p>
      <button type="button" class="btn primary block mt" id="ar-go">${tr`Arhivează`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#ar-go', m).onclick = async () => { const r = await rpc('docs_archive', { p_session: s.session, p_id: id }); close(); if (!r.ok) return toast(errText(r), 'bad'); toast(tr('Arhivată.'), 'ok'); location.hash = '#/docs'; };
    });
    if (dirty) await save();
    const log = await rpc('docs_export_log', { p_session: s.session, p_id: id, p_format: k });
    if (!log.ok) return toast(errText(log), 'bad');
    if (k === 'zip') { toast(tr('Se pregătește arhiva…')); const blob = await zipTree(s, id); download(`${(d.page.title || 'documente').replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.zip`, blob); return; }
    const cols = (d.page.schema || []).filter((p) => d.money || p.type !== 'money');
    const blocks = isDb ? [{ t: 'table', rows: [[tr('Nume'), ...cols.map((p) => esc(p.name))], ...(d.rows || []).map((r) => [esc(r.title), ...cols.map((p) => esc(Array.isArray(r.props[p.id]) ? r.props[p.id].join(', ') : r.props[p.id] ?? ''))])] }] : editor.get();
    exportPage(k, blocks, { title: $('#dtitle', box).textContent.trim(), version: base, updated_at: d.page.updated_at, by: first(s.name), place: place(), url: `${location.origin}/uan/#/docs/${id}` });
  }
}

// ---------------------------------------------------------------- access: who sees the page, who edits it, its class
function shareModal(s, tree, d, reload) {
  const p = d.page, ev = tree.places.events.find((e) => p.event && e.slug === p.event.slug);
  const shares = d.shares.map((x) => ({ staff: x.staff && x.staff.id, staffName: x.staff && x.staff.name, team: x.team && x.team.id, teamName: x.team && x.team.name, role: x.role, edit: x.can_edit, blocked: x.blocked }));
  const where = p.team ? tr`echipa ${p.team.name}` : p.event ? tr`echipa ediției ${p.event.name}` : tr('toată organizația');
  modal(`<h3>${tr`Cine vede pagina`}</h3>
    <div class="seg mt" id="sh-vis"><button type="button" data-vis="scope" class="${p.visibility === 'scope' ? 'on' : ''}"><b>${tr`Tot locul`}</b><span>${esc(where)}</span></button>
      <button type="button" data-vis="private" class="${p.visibility === 'private' ? 'on' : ''}"><b>${tr`Privat`}</b><span>${tr`Doar tu și cei de mai jos`}</span></button></div>
    <label class="row" style="gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="sh-me" ${p.members_edit ? 'checked' : ''}> <span class="small">${tr`Cei care o văd în locul ei o pot și edita`}</span></label>
    <label for="sh-cls">${tr`Conține`}</label><select id="sh-cls"><option value="">${tr`nimic sensibil`}</option>${Object.entries(CLASS).map(([k, l]) => `<option value="${k}" ${p.class === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <p class="tiny" style="margin:4px 0 0">${tr`O pagină marcată rămâne ascunsă celor fără acest drept, chiar dacă le-o dai.`}</p>
    <h4 style="margin:14px 0 4px">${tr`Dată și lui`}</h4><div id="sh-list"></div>
    <div class="field-row"><select id="sh-add" aria-label="${tr`Adaugă`}"><option value="">${tr`Adaugă om, echipă sau rol…`}</option>
      <optgroup label="${tr`Oameni`}">${tree.people.map((x) => `<option value="staff:${esc(x.id)}">${esc(first(x.name))}</option>`).join('')}</optgroup>
      ${ev && ev.teams.length ? `<optgroup label="${tr`Echipe`}">${ev.teams.map((t) => `<option value="team:${esc(t.id)}">${esc(t.name)}</option>`).join('')}</optgroup>` : ''}
      <optgroup label="${tr`Roluri`}">${ROLES.map((r) => `<option value="role:${r}">${esc(ROLE_RO[r] || r)}</option>`).join('')}</optgroup></select></div>
    <button type="button" class="btn primary block mt" id="sh-go">${tr`Salvează`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    let vis = p.visibility;
    const draw = () => {
      $('#sh-list', m).innerHTML = shares.map((x, k) => `<div class="evrow"><div class="grow small">${esc(x.staffName ? first(x.staffName) : x.teamName || ROLE_RO[x.role] || x.role)}
        ${x.blocked ? `<div class="tiny warn-ink">${tr`nu are dreptul pentru conținutul marcat: nu o va vedea`}</div>` : ''}</div>
        <label class="tiny"><input type="checkbox" data-ed="${k}" ${x.edit ? 'checked' : ''}> ${tr`editează`}</label><button type="button" class="linkbtn" data-rm="${k}">${tr`Scoate`}</button></div>`).join('') || `<p class="tiny">${tr`Nimănui în plus.`}</p>`;
      $$('[data-ed]', m).forEach((c) => c.onchange = () => { shares[Number(c.dataset.ed)].edit = c.checked; });
      $$('[data-rm]', m).forEach((b) => b.onclick = () => { shares.splice(Number(b.dataset.rm), 1); draw(); });
    };
    draw();
    $$('[data-vis]', m).forEach((b) => b.onclick = () => { vis = b.dataset.vis; $$('[data-vis]', m).forEach((x) => x.classList.toggle('on', x === b)); });
    $('#sh-add', m).onchange = (e) => {
      const [k, v] = e.target.value.split(':'); e.target.value = '';
      if (!k || shares.some((x) => x[k] === v)) return;
      const o = e.target.querySelector(`option[value="${k}:${v}"]`);
      shares.push({ [k]: v, [`${k}Name`]: o ? o.textContent : v, edit: false }); draw();
    };
    $('#sh-go', m).onclick = async () => {
      const r = await rpc('docs_share', { p_session: s.session, p_id: p.id, p_visibility: vis, p_members_edit: $('#sh-me', m).checked, p_class: $('#sh-cls', m).value,
        p_shares: shares.map((x) => ({ staff: x.staff || null, team: x.team || null, role: x.role || null, edit: !!x.edit })) });
      if (!r.ok) return toast(errText(r), 'bad');
      close(); toast(tr('Salvat.'), 'ok'); reload();
    };
  });
}

// a new page in a place, from another screen (a team's page)
export async function newDocIn(s, place) {
  const tree = await rpc('docs_tree', { p_session: s.session });
  if (!tree.ok) return toast(errText(tree), 'bad');
  gallery(s, tree, place);
}

// ---------------------------------------------------------------- an edition's Documente tab: its space
export async function eventDocs(box, s, slug) {
  const tree = await rpc('docs_tree', { p_session: s.session });
  if (!tree.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(tree))}</p></div>`; return; }
  const mine = { ...tree, places: { ...tree.places, org: false, events: tree.places.events.filter((e) => e.slug === slug) }, pages: tree.pages.filter((p) => p.event === slug) };
  const n = mine.pages.filter((p) => !p.template).length;
  box.innerHTML = `<div class="card mt"><div class="row between" style="gap:8px;flex-wrap:wrap"><h3 style="margin:0">${tr`Documente`}</h3>
    <div class="row" style="gap:6px;align-items:center"><span class="tiny">${ro(n, 'pagină', 'pagini')}</span><a class="btn small" href="#/docs">${tr`Toate documentele`}</a></div></div>
    <div class="dtl mt">${treeHtml(mine, null)}</div></div>`;
  if (box.dataset.wired) return;
  box.dataset.wired = '1';
  box.addEventListener('click', (e) => {
    const tx = e.target.closest('[data-tx]');
    if (tx) { const o = openSet(); o.has(tx.dataset.tx) ? o.delete(tx.dataset.tx) : o.add(tx.dataset.tx); saveOpen(o); eventDocs(box, s, slug); return; }
    const nw = e.target.closest('[data-new]'); if (nw) gallery(s, tree, JSON.parse(nw.dataset.new));
  });
}
