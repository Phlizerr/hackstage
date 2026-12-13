// UAN's people: the organization chart of an edition (who leads, each department with its teams, who reports to whom), a search
// across names, posts and teams with each person's line up to the top, and a person's card with their work contact and a direct
// message on Telegram (uan_directory, tg_message, migration 041). Any name marked data-person opens that card, on every screen.
import { rpc, esc, toast, errText, modal, $, $$, tr, trd, ROLE_RO } from '../lib.js';

let cache = null;   // { slug, at, r }
const first = (n) => String(n || '').split(' ·')[0];
export const initials = (n) => first(n).split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
// a calm colour per person, the same everywhere
const HUES = [212, 152, 28, 268, 340, 188, 96, 8, 232, 48];
export const hue = (id) => HUES[[...String(id || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length];
export const av = (p, cls = '') => `<span class="pav ${cls}" style="--h:${hue(p.id)}" aria-hidden="true">${esc(initials(p.name))}</span>`;

async function directory(s, slug, fresh) {
  if (!fresh && cache && cache.slug === (slug || '') && Date.now() - cache.at < 60000) return cache.r;
  const r = await rpc('uan_directory', { p_session: s.session, p_slug: slug || null });
  if (r.ok) cache = { slug: slug || '', at: Date.now(), r };
  return r;
}

// the shape of an edition's organization: departments and their teams, each person's place, the reporting lines
function model(r) {
  const P = new Map(r.people.map((p) => [p.id, { ...p, teams: [] }]));
  const T = new Map(r.teams.map((t) => [t.id, { ...t, kids: [] }]));
  for (const t of T.values()) if (t.parent && T.has(t.parent)) T.get(t.parent).kids.push(t);
  const deptOf = (t) => { let x = t; while (x.parent && T.has(x.parent)) x = T.get(x.parent); return x; };
  for (const t of T.values()) for (const m of t.members) if (P.has(m.id)) P.get(m.id).teams.push({ team: t, dept: deptOf(t), lead: m.lead });
  const depts = [...T.values()].filter((t) => !t.parent || !T.has(t.parent)).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const kids = (id) => [...P.values()].filter((p) => p.reports_to === id && p.id !== id);
  const chain = (p) => { const out = []; const seen = new Set([p.id]); let x = p.reports_to && P.get(p.reports_to); while (x && !seen.has(x.id)) { out.unshift(x); seen.add(x.id); x = x.reports_to && P.get(x.reports_to); } return out; };
  const place = (p) => { const m = p.teams.slice().sort((a, b) => Number(b.lead) - Number(a.lead))[0]; return m ? (m.team === m.dept ? trd(m.dept.name) : `${trd(m.dept.name)} › ${trd(m.team.name)}`) : (ROLE_RO[p.role] || ''); };
  return { P, T, depts, kids, chain, place, deptOf };
}

const node = (p, extra = '') => `<button type="button" class="onode" data-person="${esc(p.id)}">${av(p)}<span class="grow"><b>${esc(p.name)}</b><span>${esc(p.title || ROLE_RO[p.role] || '')}</span></span>${extra}</button>`;

// ---------------------------------------------------------------- the chart
export async function orgChart(box, s, slug0) {
  let slug = slug0 || '', q = '';
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  let r = await directory(s, slug, true);
  if (!r.ok) { box.innerHTML = `<div class="card mt">${esc(errText(r))}</div>`; return; }
  const draw = () => {
    const M = model(r), me = r.me;
    const roots = [...M.P.values()].filter((p) => !p.reports_to || !M.P.has(p.reports_to));
    const placed = new Set();
    // the top of the chart: the owner, then the people who answer to the owner (or to no one): the general manager, finance…
    const leaders = (ps) => ps.sort((a, b) => ['owner', 'manager', 'finance', 'ops', 'gate'].indexOf(a.role) - ['owner', 'manager', 'finance', 'ops', 'gate'].indexOf(b.role) || a.name.localeCompare(b.name));
    const owners = roots.filter((p) => p.role === 'owner');
    const top = owners.length ? owners : roots;
    const lvl1 = leaders([...new Set(roots.filter((p) => !top.includes(p)).concat(top.flatMap((t) => M.kids(t.id))))]);
    leaders(top).concat(lvl1).forEach((p) => placed.add(p.id));
    const deptCol = (d) => {
      const heads = d.members.filter((m) => m.lead).map((m) => M.P.get(m.id)).filter(Boolean);
      const head = heads[0];
      const up = head && head.reports_to && M.P.get(head.reports_to);
      // each person once in their department: where they first appear; a team whose lead is already above names them
      const shown = new Set(heads.map((p) => p.id));
      const own = d.members.filter((m) => !m.lead).map((m) => M.P.get(m.id)).filter((p) => p && !shown.has(p.id));
      own.forEach((p) => shown.add(p.id));
      const sub = (t, depth) => {
        const leadAll = t.members.filter((m) => m.lead).map((m) => M.P.get(m.id)).filter(Boolean);
        const lead = leadAll.filter((p) => !shown.has(p.id));
        const rest = t.members.filter((m) => !m.lead).map((m) => M.P.get(m.id)).filter((p) => p && !shown.has(p.id) && !lead.includes(p));
        const all = [...lead, ...rest];
        all.forEach((p) => { shown.add(p.id); placed.add(p.id); });
        const more = t.kids.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)).map((k) => sub(k, depth + 1)).join('');
        if (!all.length && !more) return '';
        const ledBy = leadAll.filter((p) => !lead.includes(p)).map((p) => p.name.split(' ')[0]);
        return `<div class="osub ${depth > 1 ? 'deep' : ''}"><div class="osub-h">${esc(trd(t.name))}<span>${ledBy.length ? tr`lider: ${esc(ledBy.join(', '))}` : ''}</span></div>
          ${all.map((p) => node(p, lead.includes(p) ? `<em class="olead">${tr`lider`}</em>` : '')).join('')}${more}</div>`;
      };
      heads.concat(own).forEach((p) => placed.add(p.id));
      const n = new Set(); (function walk(t) { t.members.forEach((m) => n.add(m.id)); t.kids.forEach(walk); })(d);
      return `<section class="ocol" id="d-${esc(d.id)}">
        <header><h3>${esc(trd(d.name))}</h3><span class="tiny">${n.size === 1 ? tr`1 persoană` : tr`${n.size} persoane`}${up ? tr` · raportează lui ${esc(up.name.split(' ')[0])}` : ''}</span></header>
        ${heads.map((p) => node(p, `<em class="olead">${tr`șef`}</em>`).replace('class="onode"', 'class="onode ohead"')).join('') || `<p class="tiny" style="margin:6px 0">${tr`Fără șef numit.`}</p>`}
        ${own.length ? `<div class="osub first">${own.map((p) => node(p)).join('')}</div>` : ''}
        ${d.kids.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)).map((k) => sub(k, 1)).join('')}
      </section>`;
    };
    const cols = M.depts.map(deptCol).join('');
    const others = [...M.P.values()].filter((p) => !placed.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
    const ql = q.trim().toLowerCase();
    const hits = ql ? [...M.P.values()].filter((p) => `${p.name} ${p.title || ''} ${M.place(p)} ${p.email || ''} ${ROLE_RO[p.role] || ''}`.toLowerCase().includes(ql)).sort((a, b) => a.name.localeCompare(b.name)) : null;
    box.innerHTML = `
      <div class="otools mt">
        <div class="osearch"><input type="search" id="oq" value="${esc(q)}" placeholder="${tr`Caută un nume, un post, un departament`}" aria-label="${tr`Caută oameni`}" /></div>
        ${r.editions.length > 1 ? `<select id="oed" aria-label="${tr`Ediția`}">${r.editions.map((e) => `<option value="${esc(e.slug)}" ${r.event && r.event.slug === e.slug ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>` : ''}
        <span class="tiny">${r.people.length === 1 ? tr`1 persoană` : tr`${r.people.length} persoane`}${r.event ? ` · ${esc(r.event.name)}` : ''}</span>
      </div>
      ${hits ? `<div class="card ohits mt">${hits.map((p) => `<button type="button" class="ohit" data-person="${esc(p.id)}">${av(p)}
          <span class="grow"><b>${esc(p.name)}</b>${p.id === me ? ` <em class="olead">${tr`tu`}</em>` : ''}<span class="tiny">${esc([p.title, M.place(p)].filter(Boolean).join(' · '))}</span>
          <span class="ochain">${M.chain(p).map((c) => esc(c.name.split(' ')[0])).concat(`<b>${esc(p.name.split(' ')[0])}</b>`).join(' <i>›</i> ')}</span></span></button>`).join('')
          || `<p class="small" style="margin:0">${tr`Nimeni nu se potrivește.`}</p>`}</div>`
      : `<div class="otop mt">
          <div class="olvl">${leaders(top).map((p) => node(p)).join('')}</div>
          ${lvl1.length ? `<div class="olink"></div><div class="olvl wide">${lvl1.map((p) => node(p)).join('')}</div>` : ''}
        </div>
        ${M.depts.length ? `<nav class="ojump">${M.depts.map((d) => `<a href="#d-${esc(d.id)}" data-jump="${esc(d.id)}">${esc(trd(d.name))}</a>`).join('')}</nav>` : ''}
        <div class="ocols">${cols}</div>
        ${others.length ? `<section class="ocol oother"><header><h3>${tr`Alte roluri`}</h3><span class="tiny">${others.length === 1 ? tr`1 persoană` : tr`${others.length} persoane`}</span></header>
          <div class="osub first">${others.map((p) => node(p)).join('')}</div></section>` : ''}`}`;
    const qi = $('#oq', box);
    qi.oninput = () => { q = qi.value; const pos = qi.selectionStart; draw(); const n = $('#oq', box); n.focus(); n.setSelectionRange(pos, pos); };
    const ed = $('#oed', box);
    if (ed) ed.onchange = async () => { slug = ed.value; r = await directory(s, slug, true); if (r.ok) draw(); };
    $$('[data-jump]', box).forEach((a) => a.onclick = (e) => { e.preventDefault(); const el = $(`#d-${a.dataset.jump}`, box); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200); } });
  };
  draw();
}

// ---------------------------------------------------------------- a person's card: where they sit, who they report to, how to reach them
export async function personSheet(s, id) {
  let r = await directory(s, cache && cache.slug, false);
  if (r.ok && !r.people.some((p) => p.id === id)) r = await directory(s, '', true);
  if (!r.ok) { toast(errText(r), 'bad'); return; }
  const M = model(r), p = M.P.get(id);
  if (!p) { toast(tr('Persoana nu e în echipa ediției.'), 'bad'); return; }
  const up = p.reports_to && M.P.get(p.reports_to), down = M.kids(p.id).sort((a, b) => a.name.localeCompare(b.name));
  const me = p.id === r.me, tg = p.telegram;
  const mini = (x) => `<button type="button" class="pmini" data-person="${esc(x.id)}">${av(x, 'sm')}<span><b>${esc(x.name)}</b><span>${esc(x.title || ROLE_RO[x.role] || '')}</span></span></button>`;
  modal(`<div class="psheet">
      <div class="ps-head">${av(p, 'xl')}<div><h3>${esc(p.name)}${me ? ` <em class="olead">${tr`tu`}</em>` : ''}</h3><div class="small">${esc(p.title || ROLE_RO[p.role] || '')}</div>
        <div class="tiny">${esc(M.place(p))}${r.event ? ` · ${esc(r.event.name)}` : ''}</div></div></div>
      ${M.chain(p).length ? `<div class="ochain ps-chain">${M.chain(p).map((c) => `<button type="button" data-person="${esc(c.id)}">${esc(c.name.split(' ')[0])}</button>`).join(' <i>›</i> ')} <i>›</i> <b>${esc(p.name.split(' ')[0])}</b></div>` : ''}
      <div class="ps-contact">
        ${tg && tg.username ? `<a class="btn primary" href="https://t.me/${esc(tg.username)}" target="_blank" rel="noopener">${tr`Scrie pe Telegram`}</a>` : ''}
        ${p.email ? `<a class="btn" href="mailto:${esc(p.email)}">${tr`Email`}</a>` : ''}
        ${p.phone ? `<a class="btn" href="tel:${esc(p.phone.replace(/\s+/g, ''))}">${tr`Sună`}</a>` : ''}
      </div>
      <dl class="ps-dl">${p.email ? `<dt>${tr`Email`}</dt><dd>${esc(p.email)}</dd>` : ''}${p.phone ? `<dt>${tr`Telefon`}</dt><dd>${esc(p.phone)}</dd>` : ''}
        ${p.company ? `<dt>${tr`Firmă`}</dt><dd>${esc(p.company)}</dd>` : ''}<dt>Telegram</dt><dd>${tg ? (tg.username ? `@${esc(tg.username)}` : tr`legat`) : tr`nelegat încă`}</dd></dl>
      ${me ? (tg ? '' : `<p class="tiny">${tr`Leagă-ți Telegramul la Notificări și colegii îți pot scrie direct.`} <a href="#/notificari" data-close>${tr`Notificări`}</a></p>`)
        : tg ? `<label for="ps-msg">${tr`Mesaj pe Telegram, de la tine`}</label><textarea id="ps-msg" rows="3" maxlength="1000" placeholder="${tr`Ex: Poți confirma ora livrării de mâine?`}"></textarea>
          <button type="button" class="btn ${tg.username ? '' : 'primary'} block" id="ps-send">${tr`Trimite pe Telegram`}</button>
          <p class="tiny" style="margin:6px 0 0">${tr`Ajunge în conversația ${esc(p.name.split(' ')[0])} cu botul UAN, semnat cu numele tău.`}</p>`
        : `<p class="tiny">${tr`${esc(p.name.split(' ')[0])} nu și-a legat încă Telegramul în UAN; scrie-i pe email până atunci.`}</p>`}
      ${up ? `<h4>${tr`Raportează lui`}</h4>${mini(up)}` : ''}
      ${down.length ? `<h4>${tr`Îi raportează`} <span class="tiny">${down.length}</span></h4><div class="pminis">${down.map(mini).join('')}</div>` : ''}
      <button type="button" class="btn ghost block mt" data-close>${tr`Închide`}</button></div>`, (m, close) => {
    const send = $('#ps-send', m);
    if (send) send.onclick = async () => {
      const t = $('#ps-msg', m).value.trim();
      if (!t) { $('#ps-msg', m).focus(); return; }
      send.disabled = true;
      const x = await rpc('tg_message', { p_session: s.session, p_to: p.id, p_text: t });
      send.disabled = false;
      if (!x.ok) { toast(x.error === 'no_telegram' ? tr('Nu și-a legat Telegramul.') : x.error === 'rate_limited' ? tr('Ai trimis multe mesaje în ultima oră. Încearcă mai târziu.') : errText(x), 'bad'); return; }
      toast(tr`Trimis lui ${p.name.split(' ')[0]} pe Telegram.`, 'ok'); close();
    };
    $$('[data-person]', m).forEach((b) => b.onclick = (e) => { e.stopPropagation(); close(); personSheet(s, b.dataset.person); });
  });
}

// names marked data-person open the card, on any screen
let wired = false;
export function wirePeople(getSession) {
  if (wired) return;
  wired = true;
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-person]');
    if (!el || el.closest('.modal-bg')) return;
    const s = getSession();
    if (!s) return;
    e.preventDefault();
    personSheet(s, el.dataset.person);
  });
}
export const dropCache = () => { cache = null; };
