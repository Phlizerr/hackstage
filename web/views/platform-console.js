// Console pages beyond a single event's basics (migrations 014–018): people and rights, the organization and its brands,
// approval policies and rule breaks, notifications, the dashboard, integrations, the audit log; and, per event, its state,
// the site map, teams, credentials, shifts, the live board, incidents and the settlement. console.js routes here; every
// action goes through the database's own checks. Also the small bar chart used on the overview and the live board.
import { rpc, esc, eur, eurc, num, ro, fmtDate, fmtTime, toast, errText, modal, ROLE_RO, $, $$, tr, LOCALE, raw, trd, uanLink } from '../lib.js';
import { telegramCard } from './telegram.js';
import * as people from './people.js';

const TZ = 'Europe/Bucharest';
const first = (n) => String(n || '').split(' ·')[0];
const initials = (n) => first(n).split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }) : '');
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? tr('acum') : m < 60 ? tr`acum ${m} min` : m < 1440 ? tr`acum ${Math.round(m / 60)} h` : day(iso); };
const KIND = { staff: tr('Angajat'), contractor: tr('Colaborator'), vendor: tr('Furnizor'), volunteer: tr('Voluntar'), artist: tr('Echipa artistului'), press: tr('Presă') };
const ROLE_SHORT = { owner: tr('Proprietar'), manager: 'Manager', finance: tr('Finanțe'), ops: tr('Coordonator'), gate: tr('Poartă') };
const roleChip = (r) => `<span class="chip role-${esc(r)}">${esc(ROLE_SHORT[r] || r)}</span>`;
const LC = [['draft', tr('Ciornă')], ['announced', tr('Anunțat')], ['on_sale', tr('În vânzare')], ['show', tr('În desfășurare')], ['closed', tr('Încheiat')], ['settled', tr('Decontat')]];
const head = (title, right = '') => `<div class="row between mt" style="gap:8px;align-items:center;flex-wrap:wrap"><h1 style="margin:0">${esc(title)}</h1>${right}</div>`;
const csv = (name, rows) => {
  const out = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + out], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
};
const loading = (el) => { el.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`; };
const fail = (el, r) => { el.innerHTML = `<div class="card mt"><h3 style="margin:0">${tr`Nu se poate deschide`}</h3><p class="small">${esc(errText(r))}</p></div>`; };
const say = (r, text) => toast(r.ok ? text : errText(r), r.ok ? 'ok' : 'bad');

// ================================================================ a single-series bar chart (HTML, so the bars stay crisp at any width)
// items: [{ label, value, tip }]; one hue, thin bars with a 2px gap, rounded tops on the baseline, one recessive max line,
// the first and last labels only, a tooltip per bar on hover or focus, and the numbers as a table for screen readers.
export function barChart(items, name) {
  if (!items.length) return `<p class="small">${tr`Nicio dată încă.`}</p>`;
  const max = Math.max(1, ...items.map((x) => x.value));
  return `<div class="vchart">
    <div class="vmax tiny">${num(max)}</div>
    <div class="vbars" role="img" aria-label="${esc(name)}">${items.map((x) => `<i tabindex="0" data-tip="${esc(x.tip || `${x.label}: ${x.value}`)}" style="height:${x.value ? Math.max(2, (x.value / max) * 100) : 0}%"></i>`).join('')}</div>
    <div class="vaxis tiny"><span>${esc(items[0].label)}</span><span>${esc(items[items.length - 1].label)}</span></div>
    <div class="vtip" hidden></div>
    <table class="sr-only"><caption>${esc(name)}</caption>${items.map((x) => `<tr><td>${esc(x.label)}</td><td>${num(x.value)}</td></tr>`).join('')}</table>
  </div>`;
}
export function wireCharts(root) {
  $$('.vchart', root).forEach((c) => {
    const tip = $('.vtip', c);
    const show = (bar) => {
      tip.textContent = bar.dataset.tip; tip.hidden = false;
      const cb = c.getBoundingClientRect(), bb = bar.getBoundingClientRect();
      const x = Math.min(cb.width - tip.offsetWidth, Math.max(0, bb.left - cb.left + bb.width / 2 - tip.offsetWidth / 2));
      tip.style.left = `${x}px`;
      $$('.vbars i.on', c).forEach((i) => i.classList.remove('on')); bar.classList.add('on');
    };
    const hide = () => { tip.hidden = true; $$('.vbars i.on', c).forEach((i) => i.classList.remove('on')); };
    $$('.vbars i', c).forEach((bar) => { bar.onmouseenter = () => show(bar); bar.onfocus = () => show(bar); bar.onclick = () => show(bar); });
    $('.vbars', c).onmouseleave = hide;
  });
}

// ================================================================ notifications (bell, page)
export const bellHtml = (n) => `<a class="btn small ghost bell" href="#/notificari" title="${tr`Notificări`}" aria-label="${tr`Notificări`}">
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
  <span class="badge" id="notif-n" ${n ? '' : 'hidden'}>${num(n || 0)}</span></a>`;
export async function pollNotifs(s) {
  const r = await rpc('console_notifications', { p_session: s.session });
  if (!r.ok) return;
  const b = $('#notif-n');
  if (b) { b.textContent = num(r.unread); b.hidden = !r.unread; }
  const crit = r.items.find((x) => x.critical && !x.ack_at && !x.read);
  if (crit && !seenCrit.has(crit.id)) { seenCrit.add(crit.id); toast(tr`Alertă: ${crit.title}`, 'bad'); }
}
const seenCrit = new Set();
const NK = { approval: tr('Aprobare'), decided: tr('Decizie'), alert: tr('Alertă'), assignment: tr('Sarcină'), membership: tr('Echipă'), credential: tr('Acreditări'), broadcast: tr('Mesaj'), escalation: tr('Escaladare'), deadline: tr('Termen'), mention: tr('Mențiune'), comment: tr('Comentariu') };

export async function notificationsPage(main, s) {
  loading(main);
  const draw = async () => {
    const r = await rpc('console_notifications', { p_session: s.session });
    if (!r.ok) return fail(main, r);
    main.innerHTML = `${head(tr('Notificări'), `<button class="btn small" id="nr-all" ${r.unread ? '' : 'disabled'}>${tr`Marchează tot ca citit`}</button>`)}
      <div class="card mt nlist2">${r.items.length ? r.items.map((n) => `<div class="nitem ${n.read ? '' : 'unread'} ${n.critical ? 'crit' : ''}">
          <div class="row between" style="gap:8px"><span class="tiny"><b>${esc(NK[n.kind] || n.kind)}</b>${n.critical ? tr(' · critică') : ''}</span><span class="tiny">${esc(ago(n.at))}</span></div>
          <b>${esc(n.title)}</b>${n.body ? `<div class="small">${esc(n.body)}</div>` : ''}
          <div class="tmeta"><span class="tiny">${n.escalated_at ? tr('escaladată') : ''}</span>
            ${n.critical && !n.ack_at ? `<button class="btn small dark" data-ack="${n.id}">${tr`Am preluat`}</button>` : n.ack_at ? `<span class="tiny ok-ink">${tr`preluată ${esc(ago(n.ack_at))}`}</span>` : ''}
            ${!n.read ? `<button class="linkbtn" data-read="${n.id}">${tr`Marchează citit`}</button>` : ''}
            ${n.link && uanLink(n.link) !== '#/notificari' ? `<a class="linkbtn" href="${esc(uanLink(n.link))}">${tr`Deschide`}</a>` : ''}</div></div>`).join('') : `<p class="small">${tr`Nicio notificare.`}</p>`}</div>`;
    // the same, on Telegram: everyone links their own here (scanners too)
    main.insertAdjacentHTML('beforeend', `<div id="tgc"></div><div class="card mt"><div class="row between" style="gap:10px;flex-wrap:wrap"><div class="grow"><h3 style="margin:0">Calendar</h3>
        <p class="small" style="margin:4px 0 0">${tr`Evenimentele tale, termenele din plan și turele, pentru Google Calendar, Apple sau Outlook.`}</p></div>
      <button class="btn small dark" id="cal">${tr`Descarcă .ics`}</button></div></div>`);
    telegramCard($('#tgc', main), s);
    $('#cal', main).onclick = () => downloadCalendar(s);
    $('#nr-all', main).onclick = async () => { await rpc('console_notif_read', { p_session: s.session, p_id: null }); draw(); pollNotifs(s); };
    $$('[data-read]', main).forEach((b) => b.onclick = async () => { await rpc('console_notif_read', { p_session: s.session, p_id: b.dataset.read }); draw(); pollNotifs(s); });
    $$('[data-ack]', main).forEach((b) => b.onclick = async () => { const x = await rpc('console_notif_ack', { p_session: s.session, p_id: b.dataset.ack }); say(x, tr('Preluată.')); draw(); pollNotifs(s); });
  };
  await draw();
}

// ================================================================ people, the organization chart, rights, import
const licWarn = (l) => l.expires && Date.parse(l.expires) < Date.now() + 60 * 86400000;
export async function peoplePage(main, s, tab = '', invite = null) {
  // the organization chart is for everyone; the list with profiles, and the import, for who manages people
  const admin = ['owner', 'manager'].includes(s.role);
  const tabs = [['', tr('Organigramă')], admin && ['lista', tr('Toți oamenii')], admin && ['import', tr('Import')]].filter(Boolean);
  if (!tabs.some(([k]) => k === tab)) tab = '';
  main.innerHTML = `${head(tr('Oameni'))}
    ${tabs.length > 1 ? `<nav class="tabs c-sec">${tabs.map(([k, l]) => `<a href="#/oameni${k ? `/${k}` : ''}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav>` : ''}<div id="pp"></div>`;
  const box = $('#pp', main);
  if (!tab) return people.orgChart(box, s);
  loading(box);
  const r = await rpc('console_people', { p_session: s.session });
  if (!r.ok) return fail(box, r);
  if (tab === 'drepturi') return rightsTab(box, s, r);
  if (tab === 'import') return importTab(box, s, r);
  let f = { q: '', ev: '', role: '', kind: '', st: 'active' };
  const list = () => r.people.filter((p) => (f.st === 'active' ? p.active : f.st === 'off' ? !p.active : f.st === 'free' ? p.active && !p.memberships.some((m) => m.now) && !['owner', 'finance'].includes(p.role) : true)
    && (!f.q || `${p.name} ${p.title || ''} ${p.company || ''} ${p.email || ''}`.toLowerCase().includes(f.q.toLowerCase()))
    && (!f.ev || p.memberships.some((m) => m.slug === f.ev)) && (!f.role || p.role === f.role) && (!f.kind || p.kind === f.kind));
  const card = (p) => `<button class="pcard ${p.active ? '' : 'off'}" data-p="${p.id}">
      <span class="avatar sm">${esc(initials(p.name))}</span>
      <div class="grow"><div><b>${esc(first(p.name))}</b> ${roleChip(p.role)}${p.active ? '' : ` <span class="tiny bad-ink">${tr`dezactivat`}</span>`}</div>
        <div class="tiny">${esc([p.title, p.company].filter(Boolean).join(' · '))}</div>
        <div class="tiny">${esc(p.memberships.filter((m) => m.now).map((m) => m.name).join(', '))}${p.licences.some(licWarn) ? tr` · <span class="warn-ink">licență care expiră</span>` : ''}</div></div>
    </button>`;
  const draw = () => {
    const L = list();
    box.innerHTML = `<div class="filters mt">
        <input id="pf-q" placeholder="${tr`Caută după nume, firmă, email`}" value="${esc(f.q)}" />
        <select id="pf-ev"><option value="">${tr`Toate evenimentele`}</option>${r.events.map((e) => `<option value="${esc(e.slug)}" ${f.ev === e.slug ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
        <select id="pf-role"><option value="">${tr`Toate rolurile`}</option>${Object.entries(ROLE_SHORT).map(([k, l]) => `<option value="${k}" ${f.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select id="pf-kind"><option value="">${tr`Toate tipurile`}</option>${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select id="pf-st"><option value="active" ${f.st === 'active' ? 'selected' : ''}>${tr`Activi`}</option><option value="free" ${f.st === 'free' ? 'selected' : ''}>${tr`Fără eveniment acum`}</option>
          <option value="off" ${f.st === 'off' ? 'selected' : ''}>${tr`Dezactivați`}</option><option value="all" ${f.st === 'all' ? 'selected' : ''}>${tr`Toți`}</option></select></div>
      <div class="tiny mt">${ro(L.length, 'persoană', 'persoane')}</div>
      <div class="pgrid mt">${L.map(card).join('') || `<p class="small">${tr`Nimeni nu se potrivește filtrelor.`}</p>`}</div><div id="pp-inv"></div>`;
    const bind = (id, k) => { const el = $(id, box); el.oninput = el.onchange = () => { f[k] = el.value; const pos = el.selectionStart; draw(); const n = $(id, box); n.focus(); if (pos != null && n.setSelectionRange) n.setSelectionRange(pos, pos); }; };
    bind('#pf-q', 'q'); bind('#pf-ev', 'ev'); bind('#pf-role', 'role'); bind('#pf-kind', 'kind'); bind('#pf-st', 'st');
    if (invite) invite($('#pp-inv', box));
    $$('[data-p]', box).forEach((b) => b.onclick = () => personModal(s, r, r.people.find((p) => p.id === b.dataset.p), () => peoplePage(main, s, tab, invite)));
  };
  draw();
}

function personModal(s, r, p, reload) {
  const ed = p.can_edit;
  const dis = ed ? '' : 'disabled';
  modal(`<div class="row" style="gap:10px"><span class="avatar">${esc(initials(p.name))}</span><div><h3 style="margin:0">${esc(first(p.name))}</h3><div class="tiny">${esc(ROLE_RO[p.role] || p.role)}${p.reports_to ? tr` · raportează lui ${esc(first(p.reports_to))}` : ''}</div></div></div>
    ${p.active ? '' : `<p class="small warn-ink">${tr`Dezactivat ${esc(day(p.deactivated_at))}${p.deactivated_by ? tr` de ${esc(first(p.deactivated_by))}` : ''}.`}</p>`}
    <div class="field-row"><div><label for="pm-title">${tr`Post`}</label><input id="pm-title" value="${esc(raw(p, 'title') || '')}" ${dis} /></div>
      <div><label for="pm-role">${tr`Rol`}</label><select id="pm-role" ${ed && r.wide && p.role !== 'owner' ? '' : 'disabled'}>${['manager', 'finance', 'ops', 'gate', 'owner'].filter((x) => x !== 'owner' || p.role === 'owner').map((x) => `<option value="${x}" ${p.role === x ? 'selected' : ''}>${esc(ROLE_RO[x])}</option>`).join('')}</select></div></div>
    <div class="field-row"><div><label for="pm-kind">${tr`Tip`}</label><select id="pm-kind" ${dis}>${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${p.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div><label for="pm-co">${tr`Firmă`}</label><input id="pm-co" value="${esc(p.company || '')}" ${dis} /></div></div>
    ${p.phone != null || p.email != null || ed ? `<div class="field-row"><div><label for="pm-ph">${tr`Telefon`}</label><input id="pm-ph" value="${esc(p.phone || '')}" ${dis} /></div>
      <div><label for="pm-em">Email</label><input id="pm-em" value="${esc(p.email || '')}" ${dis} /></div></div>
    <label for="pm-emg">${tr`Contact de urgență`}</label><input id="pm-emg" value="${esc(p.emergency || '')}" ${dis} />` : ''}
    <label for="pm-lang">${tr`Limbi`}</label><input id="pm-lang" value="${esc(p.languages.join(', '))}" placeholder="${tr`ro, en`}" ${dis} />
    <label for="pm-lic">${tr`Licențe (una pe rând: nume | expiră AAAA-LL-ZZ)`}</label><textarea id="pm-lic" rows="2" ${dis}>${esc(p.licences.map((l) => `${l.name}${l.expires ? ` | ${l.expires}` : ''}`).join('\n'))}</textarea>
    <h4 class="mt" style="margin-bottom:4px">${tr`Evenimente`}</h4>
    ${p.memberships.length ? p.memberships.map((m) => `<div class="mrow"><div class="grow"><b>${esc(m.name)}</b><div class="tiny">${m.now ? tr('acces acum') : tr('fără acces acum')}${m.brand ? ` · ${esc(m.brand)}` : ''}</div></div>
        <input type="date" data-ms="${esc(m.slug)}" value="${esc(m.starts_on || '')}" aria-label="${tr`De la`}" ${dis} /><input type="date" data-me="${esc(m.slug)}" value="${esc(m.ends_on || '')}" aria-label="${tr`Până la`}" ${dis} /></div>`).join('')
      : `<p class="small">${tr`Niciun eveniment acum.`}</p>`}
    <div class="tiny">${ro(p.sessions, 'sesiune deschisă', 'sesiuni deschise')}</div>
    ${ed ? `<button class="btn primary block mt" id="pm-save">${tr`Salvează`}</button>
      <div class="row mt" style="gap:6px;flex-wrap:wrap"><button class="btn small" id="pm-ses" ${p.sessions ? '' : 'disabled'}>${tr`Închide sesiunile`}</button>
        <button class="btn small ${p.active ? 'danger' : ''}" id="pm-act">${p.active ? tr('Dezactivează') : tr('Reactivează')}</button>
        <a class="btn small ghost" href="#/oameni/drepturi" data-close>${tr`Drepturi`}</a></div>` : ''}
    <button class="btn ghost block" data-close style="margin-top:8px">${tr`Închide`}</button>`, (m, close) => {
    if (!ed) return;
    $('#pm-save', m).onclick = async () => {
      const lic = $('#pm-lic', m).value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]).map(([name, expires]) => ({ name, expires: expires || '' }));
      const patch = { title: $('#pm-title', m).value, kind: $('#pm-kind', m).value, company: $('#pm-co', m).value, languages: $('#pm-lang', m).value.split(/[,\s]+/).filter(Boolean), licences: lic };
      if ($('#pm-ph', m)) Object.assign(patch, { phone: $('#pm-ph', m).value, email: $('#pm-em', m).value, emergency: $('#pm-emg', m).value });
      if (!$('#pm-role', m).disabled) patch.role = $('#pm-role', m).value;
      const x = await rpc('console_person_save', { p_session: s.session, p_staff: p.id, p_patch: patch });
      if (!x.ok) { toast(errText(x), 'bad'); return; }
      for (const ms of p.memberships) {
        const a = $(`[data-ms="${ms.slug}"]`, m).value || null, b = $(`[data-me="${ms.slug}"]`, m).value || null;
        if (a !== (ms.starts_on || null) || b !== (ms.ends_on || null)) {
          const y = await rpc('console_membership', { p_session: s.session, p_staff: p.id, p_slug: ms.slug, p_starts: a, p_ends: b });
          if (!y.ok) toast(`${ms.name}: ${errText(y)}`, 'bad');
        }
      }
      close(); toast(x.changed ? tr('Salvat.') : tr('Nicio schimbare.'), 'ok'); reload();
    };
    $('#pm-ses', m).onclick = async () => { const x = await rpc('console_sessions_end', { p_session: s.session, p_staff: p.id }); say(x, `${ro(x.sessions, 'sesiune închisă', 'sesiuni închise')}.`); close(); reload(); };
    $('#pm-act', m).onclick = () => {
      if (!p.active) { rpc('console_person_active', { p_session: s.session, p_staff: p.id, p_on: true }).then((x) => { say(x, tr('Reactivat.')); close(); reload(); }); return; }
      close();
      modal(`<h3>${tr`Dezactivezi pe ${esc(first(p.name))}?`}</h3><p class="small">${tr`Accesul la toate evenimentele se încheie azi, sesiunile se închid și acreditările se retrag. Istoricul rămâne.`}</p>
        <button class="btn primary block" id="dc-go">${tr`Dezactivează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m2, c2) => {
        $('#dc-go', m2).onclick = async () => { const x = await rpc('console_person_active', { p_session: s.session, p_staff: p.id, p_on: false }); c2();
          say(x, `Dezactivat: ${ro(x.memberships, 'acces încheiat', 'accese încheiate')}, ${ro(x.sessions, 'sesiune închisă', 'sesiuni închise')}.`); reload(); };
      });
    };
  });
}

async function rightsTab(box, s, people) {
  const ev = people.events;
  const [who, org] = await Promise.all([rpc('console_perm_who', { p_session: s.session, p_action: 'tickets.price', p_slug: (ev[0] || {}).slug }), rpc('console_org', { p_session: s.session })]);
  const cat = who.ok ? who.catalog : [];
  const brands = org.ok ? org.brands : [];
  // the gate groups of each event, from its own site map
  const sites = await Promise.all(ev.map((e) => rpc('console_site', { p_session: s.session, p_slug: e.slug }).then((x) => ({ e, x }))));
  const groups = sites.flatMap(({ e, x }) => (x.ok ? [...new Map(x.gates.map((g) => [g.group, g.group_name])).entries()].filter(() => x.gates.length > 2)
    .map(([k, n]) => ({ ref: `${e.slug}:${k}`, label: `${e.name} · ${n}`, event: e.name, name: n })) : []));
  box.innerHTML = `<div class="grid2 mt">
    <div class="card"><h3 style="margin:0">${tr`Cine poate`}</h3>
      <label for="rw-a">${tr`Acțiunea`}</label><select id="rw-a">${[...new Set(cat.map((c) => c.group))].map((g) => `<optgroup label="${esc(g)}">${cat.filter((c) => c.group === g).map((c) => `<option value="${esc(c.key)}" ${c.key === 'tickets.price' ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</optgroup>`).join('')}</select>
      <label for="rw-e">${tr`Evenimentul`}</label><select id="rw-e">${ev.map((e) => `<option value="${esc(e.slug)}">${esc(e.name)}</option>`).join('')}</select>
      <div id="rw-out" class="mt"></div></div>
    <div class="card"><h3 style="margin:0">${tr`Ce poate`}</h3>
      <label for="rp-p">${tr`Persoana`}</label><select id="rp-p">${people.people.filter((p) => p.active).map((p) => `<option value="${p.id}">${esc(first(p.name))} · ${esc(ROLE_SHORT[p.role])}</option>`).join('')}</select>
      <div id="rp-out" class="mt"></div></div></div>`;
  const showWho = async () => {
    const x = await rpc('console_perm_who', { p_session: s.session, p_action: $('#rw-a', box).value, p_slug: $('#rw-e', box).value });
    $('#rw-out', box).innerHTML = !x.ok ? `<p class="small">${esc(errText(x))}</p>` : x.people.length ? x.people.map((p) => `<div class="grow-row"><b>${esc(first(p.name))}</b> ${roleChip(p.role)}
        <div class="tiny">${esc(p.grant)} · ${esc(p.scope)}${p.part ? tr` · <span class="warn-ink">doar o parte a evenimentului</span>` : ''}</div></div>`).join('') : `<p class="small">${tr`Nimeni.`}</p>`;
  };
  const scopeRef = (g) => {
    if (g.scope_type === 'group') return 'grup';
    if (g.scope_type === 'brand') return (brands.find((b) => g.scope.includes(b.name)) || {}).slug;
    if (g.scope_type === 'event') return (ev.find((e) => g.scope.includes(e.name)) || {}).slug;
    return (groups.find((x) => g.scope.includes(x.name) && g.scope.includes(x.event)) || {}).ref;
  };
  const showWhat = async () => {
    const x = await rpc('console_perm_what', { p_session: s.session, p_staff: $('#rp-p', box).value });
    if (!x.ok) { $('#rp-out', box).innerHTML = `<p class="small">${esc(errText(x))}</p>`; return; }
    const lbl = Object.fromEntries(x.catalog.map((c) => [c.key, c.label]));
    $('#rp-out', box).innerHTML = (x.grants.length ? x.grants.map((g) => `<div class="grant"><div class="row between"><b>${esc(g.label)}</b>${x.can_grant ? `<button class="linkbtn" data-rm="${esc(g.id)}">${tr`Retrage`}</button>` : ''}</div>
        <div class="tiny">${esc(g.scope)}${g.by ? tr` · dat de ${esc(first(g.by))}` : ''}</div><div class="tiny">${g.actions.map((a) => esc(lbl[a] || a)).join(' · ')}</div></div>`).join('') : `<p class="small">${tr`Niciun drept.`}</p>`)
      + (x.can_grant ? `<details class="mt"><summary class="small"><b>${tr`Acordă un rol`}</b></summary>
        <label for="gr-r">${tr`Rolul`}</label><select id="gr-r">${Object.entries(x.roles).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select>
        <label for="gr-s">${tr`Domeniul`}</label><select id="gr-s">
          ${brands.length ? `<optgroup label="${tr`Branduri`}">${brands.map((b) => `<option value="brand|${esc(b.slug)}">${esc(b.name)}</option>`).join('')}</optgroup>` : ''}
          <optgroup label="${tr`Evenimente`}">${ev.map((e) => `<option value="event|${esc(e.slug)}">${esc(e.name)}</option>`).join('')}</optgroup>
          ${groups.length ? `<optgroup label="${tr`Grupuri de porți`}">${groups.map((g) => `<option value="gate_group|${esc(g.ref)}">${esc(g.label)}</option>`).join('')}</optgroup>` : ''}</select>
        <button class="btn small mt" id="gr-go">${tr`Acordă`}</button></details>` : '');
    $$('[data-rm]', box).forEach((b) => b.onclick = async () => {
      const g = x.grants.find((y) => y.id === b.dataset.rm);
      const y = await rpc('console_perm_grant', { p_session: s.session, p_staff: $('#rp-p', box).value, p_role: g.role, p_scope_type: g.scope_type, p_scope_ref: scopeRef(g), p_on: false });
      say(y, tr('Drept retras.')); showWhat();
    });
    const go = $('#gr-go', box);
    if (go) go.onclick = async () => {
      const [t, ref] = $('#gr-s', box).value.split('|');
      const y = await rpc('console_perm_grant', { p_session: s.session, p_staff: $('#rp-p', box).value, p_role: $('#gr-r', box).value, p_scope_type: t, p_scope_ref: ref, p_on: true });
      say(y, tr('Rol acordat.')); showWhat();
    };
  };
  $('#rw-a', box).onchange = showWho; $('#rw-e', box).onchange = showWho; $('#rp-p', box).onchange = showWhat;
  showWho(); showWhat();
}

function importTab(box, s, people) {
  if (!people.can_import) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${tr`Importul îl fac proprietarul, managerii și coordonatorii.`}</p></div>`; return; }
  const ev = people.events;
  box.innerHTML = `<div class="card mt"><h3 style="margin:0">${tr`Import dintr-un tabel`}</h3>
      <p class="small">${tr`Lipește rânduri din Excel sau Google Sheets, câte o persoană pe rând: <span class="kbd">nume; rol; eveniment; telefon; email; firmă</span>.
        Rol: <b>gate</b> (scanare) sau <b>ops</b> (coordonator). Eveniment: ${ev.map((e) => `<span class="kbd">${esc(e.slug)}</span>`).join(' ')}`}</p>
      <textarea id="im-t" rows="6" placeholder="${tr`Maria Ionescu; gate; ${esc((ev[0] || {}).slug || 'eveniment')}; 0700 000 301; maria@firma.ro; SecurPro SRL`}"></textarea>
      <button class="btn mt" id="im-pre">${tr`Previzualizează`}</button><div id="im-out" class="mt"></div></div>`;
  const rows = () => $('#im-t', box).value.split('\n').map((l) => l.split(/[;\t]/).map((x) => x.trim())).filter((x) => x[0])
    .map(([name, role, slug, phone, email, company]) => ({ name, role, slug, phone, email, company }));
  $('#im-pre', box).onclick = async () => {
    if (!rows().length) { toast(tr('Lipește cel puțin un rând.'), 'bad'); return; }
    const x = await rpc('console_people_import', { p_session: s.session, p_rows: rows(), p_apply: false });
    if (!x.ok) { toast(errText(x), 'bad'); return; }
    $('#im-out', box).innerHTML = `<div class="scroll"><table><tr><th>${tr`Nume`}</th><th>${tr`Rol`}</th><th>${tr`Eveniment`}</th><th></th></tr>${x.rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(ROLE_SHORT[r.role] || r.role)}</td><td>${esc(r.event || '—')}</td>
      <td>${r.error ? `<span class="bad-ink tiny">${esc(r.error)}</span>` : `<span class="ok-ink tiny">${tr`gata de adăugat`}</span>`}</td></tr>`).join('')}</table></div>
      <button class="btn primary block mt" id="im-go" ${x.valid ? '' : 'disabled'}>${tr`Adaugă ${ro(x.valid, 'persoană', 'persoane')}`}</button>`;
    const go = $('#im-go', box);
    if (go) go.onclick = async () => {
      const y = await rpc('console_people_import', { p_session: s.session, p_rows: rows(), p_apply: true });
      if (!y.ok) { toast(errText(y), 'bad'); return; }
      $('#im-out', box).innerHTML = `<div class="card ok-soft"><b>${ro(y.created.length, 'persoană adăugată', 'persoane adăugate')}</b>
        <p class="tiny">${tr`PIN-urile se văd o singură dată. Trimite-le pe un canal sigur.`}</p>
        ${y.created.map((c) => `<div class="row between"><span>${esc(c.name)}</span><span class="mono">${esc(c.pin)}</span></div>`).join('')}</div>`;
    };
  };
}

// ================================================================ the organization: group and brands
export async function orgPage(main, s) {
  loading(main);
  const r = await rpc('console_org', { p_session: s.session });
  if (!r.ok) return fail(main, r);
  const g = r.group;
  main.innerHTML = `${head(tr('Organizație'), r.can_add ? `<button class="btn small dark" id="br-add">${tr`+ Brand nou`}</button>` : '')}
    <div class="card mt org-group"><div class="og-row">
      <div><span class="eyebrow">${tr`Grup`}</span><h2 style="margin:2px 0 4px">${esc(g.name)}</h2><div class="tiny">${tr`Admini: ${g.admins.map((a) => esc(first(a.name))).join(', ') || '—'}`}</div></div>
      <div class="og-stats"><div>${tr`<b>${num(r.brands.length)}</b><span>branduri</span>`}</div><div>${tr`<b>${num(r.brands.reduce((n, b) => n + b.events.length, 0))}</b><span>evenimente</span>`}</div>
        <div>${tr`<b>${num(g.rules.resale_cap_max)}%</b><span>revânzare, cel mult</span>`}</div><div>${tr`<b>${num(g.rules.max_per_person_max)}</b><span>bilete de persoană, cel mult</span>`}</div></div>
    </div></div>
    <div class="brands">${r.brands.map((b) => `<div class="card brandcard">
      <div class="row between" style="gap:8px"><h3 style="margin:0">${esc(b.name)}</h3>${b.can_edit ? `<button class="btn small" data-rules="${esc(b.slug)}">${tr`Reguli`}</button>` : ''}</div>
      <dl class="bf mt"><dt>${tr`Admini`}</dt><dd>${b.admins.map((a) => `${esc(first(a.name))}${a.deputy ? ` <span class="tiny">${tr`· adjunct ${esc(first(a.deputy))}${a.deputy_until ? tr` până pe ${esc(day(a.deputy_until))}` : ''}`}</span>` : ''}`).join('<br>') || '—'}
          ${r.can_add ? ` <button class="linkbtn" data-admin="${esc(b.slug)}">${tr`Schimbă`}</button>` : ''}</dd>
        <dt>${tr`Aprobă acum`}</dt><dd>${esc(first(b.approver))}</dd>
        <dt>${tr`Revânzare`}</dt><dd>${tr`cel mult ${num(b.rules.resale_cap_max)}%`}</dd>
        <dt>${tr`Bilete de persoană`}</dt><dd>${tr`cel mult ${num(b.rules.max_per_person_max)}`}</dd>
        ${(b.own_rules.principles || []).length ? `<dt>${tr`Principii`}</dt><dd>${(b.own_rules.principles || []).map(esc).join('<br>')}</dd>` : ''}</dl>
      <h4 class="mt" style="margin-bottom:4px">${tr`Evenimente`}</h4>
      ${b.events.map((e) => `<${e.sees ? `a href="#/e/${esc(e.slug)}"` : 'div'} class="evlink"><div class="grow"><b>${esc(e.name)}</b><div class="tiny">${tr`${num(e.sold)} din ${num(e.capacity)} bilete · revânzare ${num(e.resale_cap_pct)}%`}</div></div>
        ${e.resale_cap_pct > b.rules.resale_cap_max ? `<span class="tiny bad-ink">${tr`peste regula brandului`}</span>` : ''}${e.sees ? '<span class="chev">›</span>' : ''}</${e.sees ? 'a' : 'div'}>`).join('') || `<p class="small">${tr`Niciun eveniment.`}</p>`}
    </div>`).join('')}</div>`;
  const add = $('#br-add', main);
  if (add) add.onclick = () => modal(`<h3>${tr`Brand nou`}</h3>
    <label for="bn">${tr`Nume`}</label><input id="bn" placeholder="${tr`Ex: Neversea`}" /><button class="btn primary block mt" id="bn-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#bn-go', m).onclick = async () => { const x = await rpc('console_brand_add', { p_session: s.session, p_name: $('#bn', m).value }); close(); say(x, tr('Brand adăugat.')); orgPage(main, s); };
  });
  $$('[data-rules]', main).forEach((btn) => btn.onclick = () => {
    const b = r.brands.find((x) => x.slug === btn.dataset.rules);
    const pr = (raw(b.own_rules, 'principles') || []).slice();
    modal(`<h3>${tr`Regulile ${esc(b.name)}`}</h3><p class="tiny" style="margin-top:0">${tr`Pot fi doar mai stricte decât ale grupului (revânzare ≤ ${num(g.rules.resale_cap_max)}%, ≤ ${num(g.rules.max_per_person_max)} bilete).`}</p>
      <div class="field-row"><div><label for="brc">${tr`Revânzare: cel mult`}</label><select id="brc"><option value="">${tr`ca grupul`}</option>${[100, 110, 120, 130, 140, 150].filter((v) => v <= g.rules.resale_cap_max).map((v) => `<option value="${v}" ${Number(b.own_rules.resale_cap_max) === v ? 'selected' : ''}>${v}%</option>`).join('')}</select></div>
        <div><label for="brm">${tr`Bilete de persoană`}</label><input id="brm" type="number" min="1" max="${g.rules.max_per_person_max}" value="${esc(b.own_rules.max_per_person_max || '')}" placeholder="${tr`ca grupul`}" /></div></div>
      <label for="brp">${tr`Principii (unul pe rând)`}</label><textarea id="brp" rows="3">${esc(pr.join('\n'))}</textarea>
      <button class="btn primary block mt" id="br-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#br-go', m).onclick = async () => {
        const x = await rpc('console_brand_save', { p_session: s.session, p_slug: b.slug, p_patch: { resale_cap_max: $('#brc', m).value, max_per_person_max: $('#brm', m).value, principles: $('#brp', m).value.split('\n') } });
        if (!x.ok) { toast(errText(x), 'bad'); return; }
        close(); toast(tr('Reguli salvate.'), 'ok'); orgPage(main, s);
      };
    });
  });
  $$('[data-admin]', main).forEach((btn) => btn.onclick = () => {
    const b = r.brands.find((x) => x.slug === btn.dataset.admin), a = b.admins[0] || {};
    const opts = (sel) => r.staff.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(first(p.name))} · ${esc(ROLE_SHORT[p.role])}</option>`).join('');
    modal(`<h3>${tr`Adminul ${esc(b.name)}`}</h3><p class="tiny" style="margin-top:0">${tr`Adminul aprobă cererile brandului. Până la data aleasă, aprobările merg la adjunct.`}</p>
      <label for="ad-a">Admin</label><select id="ad-a">${opts(a.id)}</select>
      <div class="field-row"><div><label for="ad-d">${tr`Adjunct`}</label><select id="ad-d"><option value="">—</option>${opts(a.deputy_id)}</select></div>
        <div><label for="ad-u">${tr`Până pe`}</label><input id="ad-u" type="date" value="${esc((a.deputy_until || '').slice(0, 10))}" /></div></div>
      <button class="btn primary block mt" id="ad-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#ad-go', m).onclick = async () => {
        const until = $('#ad-u', m).value ? new Date(`${$('#ad-u', m).value}T23:59:00+02:00`).toISOString() : null;
        const x = await rpc('console_brand_admin', { p_session: s.session, p_slug: b.slug, p_staff: $('#ad-a', m).value, p_on: true, p_deputy: $('#ad-d', m).value || null, p_deputy_until: until });
        close(); say(x, tr('Salvat.')); orgPage(main, s);
      };
    });
  });
}

// ================================================================ rules: the group's (console.js), the brands' approval policies, rule breaks
export async function rulesHub(main, s, groupRules) {
  main.innerHTML = '<div id="rg"></div><div id="rx"></div>';
  await groupRules($('#rg', main));
  const box = $('#rx', main);
  const [p, b] = await Promise.all([rpc('console_policies', { p_session: s.session }), rpc('console_rule_breaks', { p_session: s.session })]);
  if (!p.ok) return;
  box.innerHTML = `<h2 class="mt2">${tr`Aprobări`}</h2>
    ${p.brands.map((br) => { const pol = br.policies.filter((x) => x.enforced); return `<div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${esc(br.name)}</h3><span class="tiny">${tr`aprobă ${esc(first(br.approver) || '—')}`}</span></div>
      ${pol.length ? `<div class="scroll mt"><table><tr><th>${tr`Schimbare`}</th><th>${tr`Prag`}</th><th>${tr`Termen`}</th>${br.can_edit ? '<th></th>' : ''}</tr>${pol.map((x) => `<tr><td>${esc(x.label)}</td>
        <td>${x.threshold ? tr`peste ${num(x.threshold)}%` : tr('orice schimbare')}</td><td>${num(x.deadline_hours)} h</td>${br.can_edit ? `<td><button class="linkbtn" data-pol="${esc(br.slug)}|${esc(x.action)}">${tr`Modifică`}</button></td>` : ''}</tr>`).join('')}</table></div>`
        : `<p class="small">${tr`Schimbările se aplică direct, după drepturi și reguli.`}</p>`}
      ${br.can_edit && !pol.some((x) => x.action === 'set_price') ? `<button class="btn small mt" data-pol="${esc(br.slug)}|set_price">${tr`+ Aprobare pentru prețuri`}</button>` : ''}
      ${br.open.length ? `<h4 class="mt" style="margin-bottom:4px">${tr`Cereri deschise`}</h4>${br.open.map((o) => `<div class="evrow"><div class="grow"><b>${esc(o.title)}</b><div class="tiny">${esc(o.event)} · ${esc(first(o.from))} → ${esc(first(o.to))}</div></div>
        <span class="tiny ${o.late || o.escalated ? 'bad-ink' : ''}">${o.late ? tr('termen depășit') : tr`până ${esc(fmtDate(o.deadline, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}`}${o.escalated ? tr(' · escaladată') : ''}</span></div>`).join('')}` : ''}
    </div>`; }).join('')}
    <h2 class="mt2">${tr`Evenimente peste reguli`}</h2>
    <div class="card">${b.ok && b.items.length ? b.items.map((x) => `<div class="evrow"><div class="grow"><b>${esc(x.name)}</b> <span class="tiny">${esc(x.brand || '')}</span>
        <div class="small">${x.rule === 'resale_cap' ? tr`Revânzare ${num(x.value)}%; regula: cel mult ${num(x.max)}%` : tr`${num(x.value)} bilete de persoană; regula: cel mult ${num(x.max)}`}</div>
        ${x.exception ? `<div class="tiny ok-ink">${tr`Excepție aprobată de ${esc(first(x.exception.by))}: ${esc(x.exception.reason)}`}</div>` : ''}</div>
        ${x.exception ? '' : `${x.can_align ? `<button class="btn small" data-align="${esc(x.slug)}|${x.max}">${tr`Aliniază la ${num(x.max)}%`}</button>` : ''}
        ${x.can_except ? `<button class="btn small ghost" data-exc="${esc(x.slug)}|${esc(x.rule)}">${tr`Excepție`}</button>` : ''}`}</div>`).join('')
      : `<p class="small" style="margin:0">${tr`Toate evenimentele respectă regulile brandului lor.`}</p>`}</div>`;
  $$('[data-pol]', box).forEach((btn) => btn.onclick = () => {
    const [slug, action] = btn.dataset.pol.split('|');
    const br = p.brands.find((x) => x.slug === slug), cur = br.policies.find((x) => x.action === action) || { threshold: 10, deadline_hours: 24, label: tr('Schimbare de preț') };
    modal(`<h3>${esc(cur.label || tr('Schimbare de preț'))} · ${esc(br.name)}</h3>
      <div class="field-row"><div><label for="pt">${tr`Peste (%)`}</label><input id="pt" type="number" min="0" max="100" value="${esc(cur.threshold)}" /></div>
        <div><label for="ph">${tr`Termen (ore)`}</label><input id="ph" type="number" min="1" max="168" value="${esc(cur.deadline_hours)}" /></div></div>
      <button class="btn primary block mt" id="pg">${tr`Salvează`}</button>${br.policies.some((x) => x.action === action) ? `<button class="btn ghost block" id="prm" style="margin-top:6px">${tr`Scoate aprobarea`}</button>` : ''}
      <button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      const save = async (remove) => {
        const x = await rpc('console_policy_save', { p_session: s.session, p_policy: { brand: slug, action, threshold: $('#pt', m).value, deadline_hours: $('#ph', m).value, remove } });
        close(); say(x, tr('Salvat.')); rulesHub(main, s, groupRules);
      };
      $('#pg', m).onclick = () => save(false);
      const rm = $('#prm', m); if (rm) rm.onclick = () => save(true);
    });
  });
  $$('[data-align]', box).forEach((btn) => btn.onclick = async () => {
    const [slug, max] = btn.dataset.align.split('|');
    const x = await rpc('console_resale_settings', { p_session: s.session, p_slug: slug, p_enabled: true, p_cap_pct: Number(max) });
    say(x, tr`Aliniat la ${max}%.${x.withdrawn_listings ? ` ${ro(x.withdrawn_listings, 'anunț retras', 'anunțuri retrase')}.` : ''}`); rulesHub(main, s, groupRules);
  });
  $$('[data-exc]', box).forEach((btn) => btn.onclick = () => {
    const [slug, rule] = btn.dataset.exc.split('|');
    modal(`<h3>${tr`Excepție de la regulă`}</h3>
      <label for="ex-r">${tr`Motivul`}</label><input id="ex-r" placeholder="${tr`Ex: contract semnat înainte de regulă`}" />
      <button class="btn primary block mt" id="ex-go">${tr`Aprobă excepția`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#ex-go', m).onclick = async () => { const x = await rpc('console_rule_exception', { p_session: s.session, p_slug: slug, p_rule: rule, p_reason: $('#ex-r', m).value });
        if (!x.ok) { toast(errText(x), 'bad'); return; } close(); toast(tr('Excepție aprobată.'), 'ok'); rulesHub(main, s, groupRules); };
    });
  });
}

// ================================================================ the audit log: filters, search, CSV
const ROUTE = { ecran: tr('consolă'), asistent: 'asistent', scanner: 'scanner', import: 'import', sistem: 'sistem' };
export async function auditPage(main, s) {
  let f = { slug: '', actor: '', outcome: '', from: '', to: '', q: '' };
  main.innerHTML = `${head(tr('Jurnal de audit'))}<div id="au"></div>`;
  const box = $('#au', main);
  const load = async (exp = false) => {
    const r = await rpc('console_audit_search', { p_session: s.session, p_f: { ...f, export: exp } });
    if (!r.ok) return fail(box, r);
    if (exp) { csv('jurnal-audit.csv', [[tr('Ora'), tr('Cine'), tr('Rol'), tr('Acțiune'), tr('Detalii'), tr('Eveniment'), tr('Sursa'), tr('Rezultat')], ...r.rows.map((a) => [a.at, a.actor, a.role, a.action, a.detail, a.event, a.route, a.outcome])]); toast(tr('Export descărcat.'), 'ok'); }
    box.innerHTML = `<div class="filters mt">
        <select id="af-e"><option value="">${tr`Toate evenimentele`}</option>${r.events.map((e) => `<option value="${esc(e.slug)}" ${f.slug === e.slug ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
        <input id="af-a" placeholder="${tr`Persoana`}" value="${esc(f.actor)}" />
        <select id="af-o"><option value="">${tr`Permis și refuzat`}</option><option value="allowed" ${f.outcome === 'allowed' ? 'selected' : ''}>${tr`Permis`}</option><option value="denied" ${f.outcome === 'denied' ? 'selected' : ''}>${tr`Refuzat`}</option></select>
        <input id="af-f" type="date" value="${esc(f.from)}" aria-label="${tr`De la`}" /><input id="af-t" type="date" value="${esc(f.to)}" aria-label="${tr`Până la`}" />
        <input id="af-q" placeholder="${tr`Caută`}" value="${esc(f.q)}" />
        <button class="btn small" id="af-go">${tr`Filtrează`}</button><button class="btn small ghost" id="af-x">Export CSV</button></div>
      <div class="tiny mt">${ro(r.rows.length, 'rând', 'rânduri')}${r.rows.length === 500 ? ' (primele 500)' : ''}</div>
      <div class="card mt"><div class="scroll"><table><tr><th>${tr`Ora`}</th><th>${tr`Cine`}</th><th>${tr`Acțiune`}</th><th>${tr`Detalii`}</th><th>${tr`Sursa`}</th><th>${tr`Rezultat`}</th></tr>
      ${r.rows.map((a) => `<tr><td class="tiny">${esc(fmtDate(a.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</td><td>${esc(first(a.actor))}<div class="tiny">${esc(ROLE_RO[a.role] || a.role)}</div></td>
        <td>${esc(a.action)}${a.event ? `<div class="tiny">${esc(a.event)}</div>` : ''}</td><td class="small">${esc(a.detail || '')}</td><td class="tiny">${esc(ROUTE[a.route] || a.route || '')}</td>
        <td>${a.outcome === 'denied' ? `<span class="chip bad">${tr`Refuzat`}</span>` : `<span class="tiny ok-ink">${tr`Permis`}</span>`}</td></tr>`).join('')}</table></div></div>`;
    const read = () => { f = { slug: $('#af-e', box).value, actor: $('#af-a', box).value, outcome: $('#af-o', box).value, from: $('#af-f', box).value, to: $('#af-t', box).value, q: $('#af-q', box).value }; };
    $('#af-go', box).onclick = () => { read(); load(); };
    $('#af-x', box).onclick = () => { read(); load(true); };
    $$('#af-e, #af-o', box).forEach((x) => x.onchange = () => { read(); load(); });
  };
  loading(box); load();
}

// ================================================================ the dashboard
export async function dashboardPage(main, s) {
  loading(main);
  const r = await rpc('console_dashboard', { p_session: s.session });
  if (!r.ok) return fail(main, r);
  let brand = '';
  const draw = () => {
    const E = r.events.filter((e) => !brand || e.brand_slug === brand);
    const sum = (k) => E.reduce((a, e) => a + Number(e[k] || 0), 0);
    const money = E.every((e) => e.money);
    const brands = [...new Map(r.events.map((e) => [e.brand_slug, e.brand])).entries()];
    main.innerHTML = `${head(tr('Panou'), '<button class="btn small ghost" id="dx">Export CSV</button>')}
      <div class="row mt" style="gap:6px;flex-wrap:wrap"><button class="chipbtn ${brand ? '' : 'on'}" data-b="">${r.company ? tr('Tot grupul') : tr('Toate')}</button>
        ${brands.map(([k, n]) => `<button class="chipbtn ${brand === k ? 'on' : ''}" data-b="${esc(k)}">${esc(n)}</button>`).join('')}</div>
      <div class="kpis mt">
        <div class="kpi">${tr`<b>${num(sum('sold'))}</b><span>bilete vândute din ${num(sum('capacity'))}</span>`}</div>
        ${money ? `<div class="kpi">${tr`<b>${eur(sum('revenue'))}</b><span>încasări</span>`}</div><div class="kpi">${tr`<b>${eur(sum('resale_volume'))}</b><span>volum revânzare</span>`}</div>` : ''}
        <div class="kpi">${tr`<b>${num(sum('entries'))}</b><span>intrați</span>`}</div>
        <div class="kpi ${sum('late_steps') ? 'bad' : ''}">${tr`<b>${num(sum('late_steps'))}</b><span>pași întârziați</span>`}</div>
        <div class="kpi ${sum('approvals') ? 'warn' : ''}">${tr`<b>${num(sum('approvals'))}</b><span>aprobări deschise</span>`}</div>
        <div class="kpi ${sum('team_gap') ? 'warn' : ''}">${tr`<b>${num(sum('team_gap'))}</b><span>oameni care lipsesc din echipe</span>`}</div>
        <div class="kpi">${tr`<b>${num(sum('creds_waiting'))}</b><span>acreditări de aprobat</span>`}</div></div>
      <div class="dlist mt">${E.map((e) => {
        const pctSold = e.capacity ? Math.round((e.sold / e.capacity) * 100) : 0;
        const tgt = e.target && e.target.revenue && e.revenue != null ? Math.round((e.revenue / e.target.revenue) * 100) : null;
        const warn = [e.late_steps && ro(e.late_steps, 'pas întârziat', 'pași întârziați'), e.approvals && ro(e.approvals, 'aprobare deschisă', 'aprobări deschise'),
          e.alerts && ro(e.alerts, 'alertă deschisă', 'alerte deschise'), e.rule_breaks && tr('peste regula brandului'), e.team_gap && `lipsesc ${ro(e.team_gap, 'om', 'oameni')}`,
          e.shift_gap && ro(e.shift_gap, 'post liber în ture', 'posturi libere în ture'), e.creds_waiting && ro(e.creds_waiting, 'acreditare de aprobat', 'acreditări de aprobat')].filter(Boolean);
        return `<a class="card drow" href="#/e/${esc(e.slug)}">
          <div class="row between" style="gap:8px"><b>${esc(e.name)}</b><span class="tiny">${esc(e.brand || '')}</span></div>
          <div class="bar mt"><i style="width:${Math.min(100, pctSold)}%"></i></div>
          <div class="tiny">${tr`${num(e.sold)} din ${num(e.capacity)} · ${pctSold}%${e.sold_7d ? tr` · ${num(e.sold_7d)} în ultimele 7 zile` : ''}${e.revenue != null ? ` · ${eur(e.revenue)}` : ''}${tgt != null ? tr` · ${tgt}% din țintă` : ''}`}</div>
          ${warn.length ? `<div class="tiny warn-ink" style="margin-top:4px">${warn.join(' · ')}</div>` : ''}</a>`;
      }).join('')}</div>`;
    $$('[data-b]', main).forEach((b) => b.onclick = () => { brand = b.dataset.b; draw(); });
    $('#dx', main).onclick = () => csv('panou.csv', [[tr('Eveniment'), 'Brand', tr('Vândute'), tr('Capacitate'), tr('Încasări'), tr('Revânzare'), tr('Intrați'), tr('Goluri echipă'), tr('Posturi libere'), tr('Pași întârziați'), tr('Aprobări'), tr('Încălcări')],
      ...E.map((e) => [e.name, e.brand, e.sold, e.capacity, e.revenue ?? '', e.resale_volume ?? '', e.entries, e.team_gap, e.shift_gap, e.late_steps, e.approvals, e.rule_breaks])]);
  };
  draw();
}

// ================================================================ integrations
// matches the audit action as stored (Romanian)
export async function integrationsPage(main, s) {
  main.innerHTML = `${head(tr('Integrări'))}
    <div id="tgc"></div>
    <div class="card mt"><div class="row between" style="gap:10px;flex-wrap:wrap"><div class="grow"><h3 style="margin:0">Calendar</h3>
        <p class="small" style="margin:4px 0 0">${tr`Evenimentele tale, termenele din plan și turele, pentru Google Calendar, Apple sau Outlook.`}</p></div>
      <button class="btn small dark" id="cal">${tr`Descarcă .ics`}</button></div></div>`;
  $('#cal', main).onclick = () => downloadCalendar(s);
  telegramCard($('#tgc', main), s);
}

async function downloadCalendar(s) {
  const r = await rpc('console_calendar', { p_session: s.session });
  if (!r.ok) { toast(errText(r), 'bad'); return; }
  const z = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dd = (d) => String(d).slice(0, 10).replace(/-/g, '');
  const escI = (t) => String(t || '').replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UAN//RO', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:UAN · ${escI(first(r.name))}`];
  const ev = (uid, start, end, title, where, allDay) => L.push('BEGIN:VEVENT', `UID:${uid}@uan`, `DTSTAMP:${z(new Date())}`,
    allDay ? `DTSTART;VALUE=DATE:${start}` : `DTSTART:${start}`, allDay ? `DTEND;VALUE=DATE:${end}` : `DTEND:${end}`, `SUMMARY:${escI(title)}`, where ? `LOCATION:${escI(where)}` : '', 'END:VEVENT');
  for (const e of r.events) {
    for (const d of e.days) { const s0 = new Date(`${d.day}T${d.opens}:00+03:00`); let s1 = new Date(`${d.day}T${d.closes}:00+03:00`); if (s1 <= s0) s1 = new Date(s1.getTime() + 86400000);
      ev(`${e.slug}-d${d.no}`, z(s0), z(s1), `${e.name} · ziua ${d.no}${e.draft ? tr(' (ciornă)') : ''}`, e.venue, false); }
    if (e.golive_at) ev(`${e.slug}-onsale`, z(new Date(e.golive_at)), z(new Date(Date.parse(e.golive_at) + 3600000)), tr`Start vânzare: ${e.name}`, '', false);
    e.steps.forEach((t, i) => ev(`${e.slug}-step${i}`, dd(t.due_on), dd(new Date(Date.parse(t.due_on) + 86400000).toISOString()), `Termen: ${t.title} (${e.name})`, '', true));
  }
  r.shifts.forEach((x, i) => { const s0 = new Date(`${x.day}T${x.starts}:00+03:00`); let s1 = new Date(`${x.day}T${x.ends}:00+03:00`); if (s1 <= s0) s1 = new Date(s1.getTime() + 86400000);
    ev(`shift-${i}-${x.day}`, z(s0), z(s1), tr`Tură: ${x.gate} · ${x.event}`, x.gate, false); });
  L.push('END:VCALENDAR');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([L.filter(Boolean).join('\r\n')], { type: 'text/calendar' }));
  a.download = 'uan.ics'; document.body.appendChild(a); a.click(); a.remove();
  toast(tr`Calendar descărcat: ${ro(r.events.length, 'eveniment', 'evenimente')}, ${ro(r.shifts.length, 'tură', 'ture')}.`, 'ok');
}

// ================================================================ per event: its state (Setări)
export function lifecycleCard(d) {
  const e = d.event, cur = e.lifecycle || 'on_sale', i = LC.findIndex((x) => x[0] === cur);
  const can = d.can.run || d.can.brand_admin;
  return `<div class="card lc"><h3 style="margin:0">${tr`Stare`}</h3>
    <ol class="lcs mt">${LC.map(([k, l], j) => `<li class="${j < i ? 'done' : j === i ? 'on' : ''}">${l}</li>`).join('')}</ol>
    ${can ? `<div class="row" style="gap:6px;flex-wrap:wrap">${cur === 'draft' ? `<button class="btn small dark" data-lc="announce">${tr`Publică`}</button>` : ''}
      <button class="btn small" data-lc="copy">${tr`Copiază pentru ediția următoare`}</button></div>` : ''}
    ${cur === 'draft' ? `<p class="tiny" style="margin:8px 0 0">${tr`Ciorna nu e vizibilă pentru public.`}</p>` : ''}</div>`;
}
export function wireLifecycle(box, s, d, reload) {
  $$('[data-lc]', box).forEach((b) => b.onclick = async () => {
    if (b.dataset.lc === 'announce') { const x = await rpc('console_event_state', { p_session: s.session, p_slug: d.event.slug, p_action: 'announce' }); say(x, tr('Publicat.')); reload(); return; }
    modal(`<h3>${tr`Ediția următoare`}</h3><p class="small" style="margin-top:0">${tr`Se creează o ciornă cu harta, biletele (fără vânzări), regulile, brief-ul, pașii și echipele. Echipa e invitată din nou.`}</p>
      <label for="cp-n">${tr`Nume`}</label><input id="cp-n" value="${esc(/\d{4}/.test(raw(d.event, 'name')) ? raw(d.event, 'name').replace(/\d{4}/, (y) => Number(y) + 1) : `${raw(d.event, 'name')} ${new Date(d.event.starts_at).getFullYear() + 1}`)}" />
      <button class="btn primary block mt" id="cp-go">${tr`Creează ciorna`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#cp-go', m).onclick = async () => {
        const x = await rpc('console_event_copy', { p_session: s.session, p_slug: d.event.slug, p_name: $('#cp-n', m).value });
        close();
        if (!x.ok) { toast(errText(x), 'bad'); return; }
        toast(`Ciorna ${x.name} e gata.`, 'ok');
        location.hash = `#/e/${x.slug}/detalii`;
      };
    });
  });
}

// ================================================================ per event: the site map
const GK = { fans: 'public', staff: 'staff', vip: 'VIP', vehicles: 'vehicule' };
export async function siteSec(box, s, d) {
  loading(box);
  const r = await rpc('console_site', { p_session: s.session, p_slug: d.event.slug });
  if (!r.ok) return fail(box, r);
  const groups = [...new Map(r.gates.map((g) => [g.group, g.group_name])).entries()];
  box.innerHTML = `<div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${tr`Zile`}</h3>
      ${r.can_edit ? `<span class="row" style="gap:6px"><button class="btn small" data-site="day|add">${tr`+ Zi`}</button><button class="btn small ghost" data-site="day|rm">${tr`− Ultima zi`}</button></span>` : ''}</div>
      <div class="tiny mt">${r.days.map((x) => `Ziua ${x.no} · ${esc(day(x.day))} · ${esc(x.opens)}–${esc(x.closes)}`).join('<br>')}</div></div>
    <div class="row between mt2" style="gap:8px"><h3 style="margin:0">${tr`Zone și porți`}</h3>
      ${r.can_edit ? `<span class="row" style="gap:6px"><button class="btn small" data-site="area|add">${tr`+ Zonă`}</button><button class="btn small" data-site="gate|add">${tr`+ Poartă`}</button></span>` : ''}</div>
    <div class="sitemap mt">${r.areas.map((a) => `<div class="area k-${esc(a.kind)}"><div class="row between"><b>${esc(a.name)}</b>${a.capacity ? `<span class="tiny">${tr`${num(a.capacity)} locuri`}</span>` : ''}</div>
      <div class="mchips">${r.gates.filter((g) => g.area === a.key).map((g) => `<span class="gate g-${esc(g.kind)}" title="${esc(g.group_name)} · ${esc(g.opens || '')}–${esc(g.closes || '')}">${esc(g.name)}</span>`).join('') || `<span class="tiny">${tr`fără porți`}</span>`}</div></div>`).join('')}</div>
    <p class="tiny">${ro(r.gates.length, 'poartă', 'porți')} · ${groups.map(([, n]) => esc(n)).join(', ')}</p>
    <div class="card mt"><h3 style="margin:0">${tr`Acces pe tip de bilet`}</h3><div class="scroll mt"><table><tr><th>${tr`Tip`}</th><th>${tr`Zile`}</th><th>${tr`Zone`}</th>${r.can_edit ? '<th></th>' : ''}</tr>
      ${r.types.map((t) => `<tr><td>${esc(t.name)}${t.addon ? ' <span class="tiny">· extra</span>' : ''}</td><td>${t.days ? t.days.map((x) => tr`ziua ${x}`).join(', ') : tr('toate')}</td>
        <td>${t.areas.map((k) => esc((r.areas.find((a) => a.key === k) || { name: k }).name)).join(', ')}</td>${r.can_edit ? `<td><button class="linkbtn" data-tg="${t.id}">${tr`Modifică`}</button></td>` : ''}</tr>`).join('')}</table></div></div>`;
  $$('[data-site]', box).forEach((b) => b.onclick = async () => {
    const [kind, op] = b.dataset.site.split('|');
    if (kind === 'day') { const x = await rpc('console_site_save', { p_session: s.session, p_slug: d.event.slug, p_kind: 'day', p_item: { remove: op === 'rm' } }); say(x, tr('Salvat.')); siteSec(box, s, d); return; }
    modal(kind === 'area' ? `<h3>${tr`Zonă nouă`}</h3><label for="sa-n">${tr`Nume`}</label><input id="sa-n" placeholder="${tr`Ex: Food court`}" />
        <div class="field-row"><div><label for="sa-k">${tr`Tip`}</label><select id="sa-k"><option value="public">${tr`public`}</option><option value="premium">${tr`premium`}</option><option value="camping">${tr`camping`}</option><option value="restricted">${tr`restricționată`}</option></select></div>
        <div><label for="sa-c">${tr`Capacitate`}</label><input id="sa-c" type="number" min="0" /></div></div>`
      : `<h3>${tr`Poartă nouă`}</h3><label for="sg-n">${tr`Nume`}</label><input id="sg-n" placeholder="${tr`Ex: Nord 5`}" />
        <div class="field-row"><div><label for="sg-a">${tr`Zona`}</label><select id="sg-a">${r.areas.map((a) => `<option value="${esc(a.key)}">${esc(a.name)}</option>`).join('')}</select></div>
        <div><label for="sg-k">${tr`Tip`}</label><select id="sg-k">${Object.entries(GK).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div></div>
        <label for="sg-g">${tr`Grupul de porți`}</label><input id="sg-g" placeholder="${tr`Ex: Porțile Nord`}" />`
      + `<button class="btn primary block mt" id="s-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#s-go', m).onclick = async () => {
        const item = kind === 'area' ? { name: $('#sa-n', m).value, kind: $('#sa-k', m).value, capacity: $('#sa-c', m).value } : { name: $('#sg-n', m).value, area: $('#sg-a', m).value, kind: $('#sg-k', m).value, group_name: $('#sg-g', m).value };
        const x = await rpc('console_site_save', { p_session: s.session, p_slug: d.event.slug, p_kind: kind, p_item: item });
        if (!x.ok) { toast(errText(x), 'bad'); return; } close(); toast(tr('Adăugat.'), 'ok'); siteSec(box, s, d);
      };
    });
  });
  $$('[data-tg]', box).forEach((b) => b.onclick = () => {
    const t = r.types.find((x) => x.id === b.dataset.tg);
    modal(`<h3>${esc(t.name)}</h3><h4 style="margin-bottom:4px">${tr`Zile`}</h4>
      <label class="check"><input type="checkbox" id="tg-all" ${t.days ? '' : 'checked'}/> ${tr`Toate zilele`}</label>
      <div class="mchips">${r.days.map((x) => `<label class="check" style="margin:4px 8px 0 0"><input type="checkbox" data-dn="${x.no}" ${t.days && t.days.includes(x.no) ? 'checked' : ''}/> ${tr`Ziua ${x.no}`}</label>`).join('')}</div>
      <h4 class="mt" style="margin-bottom:4px">${tr`Zone`}</h4>${r.areas.map((a) => `<label class="check"><input type="checkbox" data-ar="${esc(a.key)}" ${t.areas.includes(a.key) ? 'checked' : ''}/> ${esc(a.name)}</label>`).join('')}
      <button class="btn primary block mt" id="tg-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#tg-go', m).onclick = async () => {
        const days = $('#tg-all', m).checked ? [] : $$('[data-dn]', m).filter((x) => x.checked).map((x) => Number(x.dataset.dn));
        const x = await rpc('console_type_grants', { p_session: s.session, p_type: t.id, p_days: days, p_areas: $$('[data-ar]', m).filter((y) => y.checked).map((y) => y.dataset.ar) });
        if (!x.ok) { toast(errText(x), 'bad'); return; } close(); toast(tr('Salvat.'), 'ok'); siteSec(box, s, d);
      };
    });
  });
}

// ================================================================ per event: teams, under Echipă
export async function teamsCard(box, s, d) {
  const el = document.createElement('div'); box.appendChild(el);
  const r = await rpc('console_teams', { p_session: s.session, p_slug: d.event.slug });
  if (!r.ok) return;
  const kids = (pid) => r.teams.filter((t) => (t.parent || null) === pid);
  const inTeam = new Set(r.teams.flatMap((t) => t.members.map((m) => m.id)));
  const gname = (k) => (r.gates.find((g) => g.key === k) || { name: k }).name;
  const node = (t, depth) => `<div class="tnode" style="margin-left:${depth * 14}px"><div class="row between" style="gap:6px;flex-wrap:wrap"><b>${esc(t.name)}</b>
      <span class="row" style="gap:6px">${t.can_manage ? `<button class="linkbtn" data-tadd="${t.id}">${tr`+ Membru`}</button><button class="linkbtn" data-tmsg="${t.id}">${tr`Mesaj`}</button>` : ''}${r.can_edit ? `<button class="linkbtn" data-tsub="${t.id}">${tr`+ Subechipă`}</button>` : ''}</span></div>
    ${t.gates.length ? `<div class="tiny">${tr`Porți: ${t.gates.map(gname).map(esc).join(', ')}`}</div>` : ''}
    <div class="tiny">${t.members.map((m) => `${m.lead ? '★ ' : ''}${esc(first(m.name))}${t.can_manage && !m.lead ? ` <button class="x" data-trm="${t.id}|${m.id}" aria-label="${tr`Scoate pe ${esc(first(m.name))}`}">×</button>` : ''}`).join(', ') || `<span class="warn-ink">${tr`fără oameni`}</span>`}
      ${!t.members.some((m) => m.lead) && depth === 0 && t.members.length ? tr` · <span class="warn-ink">fără lider</span>` : ''}</div>
    ${t.broadcasts.length ? `<div class="tiny">${tr`Ultimul mesaj: „${esc(t.broadcasts[0].body)}” · citit de ${num(t.broadcasts[0].read)} din ${num(t.broadcasts[0].sent)}`}</div>` : ''}</div>
    ${kids(t.id).map((k) => node(k, depth + 1)).join('')}`;
  const free = r.pool.filter((p) => !inTeam.has(p.id));
  el.innerHTML = `<div class="tstr"><div class="row between" style="gap:8px"><span class="tiny">${tr`Departamentele și echipele lor, cu oamenii`}</span>${r.can_edit ? `<button class="btn small" data-tsub="">${tr`+ Departament`}</button>` : ''}</div>
    ${kids(null).map((t) => node(t, 0)).join('') || `<p class="small">${tr`Nicio echipă.`}</p>`}
    <div class="tiny mt">${tr`★ lider${free.length ? tr` · fără echipă: ${free.map((p) => esc(first(p.name))).join(', ')}` : ''}`}</div></div>`;
  const reload = () => { el.remove(); teamsCard(box, s, d); };
  $$('[data-tadd]', el).forEach((b) => b.onclick = () => {
    const t = r.teams.find((x) => x.id === b.dataset.tadd);
    modal(`<h3>${esc(t.name)}</h3><div class="passes mt">${r.pool.filter((p) => !t.members.some((m) => m.id === p.id)).map((p) => `<button class="pass" data-who="${p.id}"><span class="avatar sm">${esc(initials(p.name))}</span>
      <div class="grow"><div class="n">${esc(first(p.name))}</div><div class="d">${esc(ROLE_SHORT[p.role])} · ${ro(p.teams, 'echipă', 'echipe')}</div></div></button>`).join('') || `<p class="small">${tr`Toată lumea de la eveniment e deja aici.`}</p>`}</div>
      ${r.can_edit ? `<label class="check"><input type="checkbox" id="tl"/> ${tr`Ca lider`}</label>` : ''}<button class="btn ghost block mt" data-close>${tr`Anulează`}</button>`, (m, close) => {
      $$('[data-who]', m).forEach((p) => p.onclick = async () => { const x = await rpc('console_team_member', { p_session: s.session, p_team: t.id, p_staff: p.dataset.who, p_on: true, p_lead: !!($('#tl', m) && $('#tl', m).checked) }); close(); say(x, tr('Adăugat în echipă.')); reload(); });
    });
  });
  $$('[data-trm]', el).forEach((b) => b.onclick = async () => { const [t, p] = b.dataset.trm.split('|'); const x = await rpc('console_team_member', { p_session: s.session, p_team: t, p_staff: p, p_on: false, p_lead: false }); say(x, tr('Scos din echipă.')); reload(); });
  $$('[data-tmsg]', el).forEach((b) => b.onclick = () => {
    const t = r.teams.find((x) => x.id === b.dataset.tmsg);
    modal(`<h3>${tr`Mesaj pentru ${esc(t.name)}`}</h3><p class="tiny" style="margin-top:0">${tr`Ajunge la toți membrii, inclusiv din subechipe.`}</p>
      <textarea id="bm" rows="3" placeholder="${tr`Ex: Deschidem la 16:00. Fiți la post la 15:30.`}"></textarea><button class="btn primary block mt" id="bm-go">${tr`Trimite`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#bm-go', m).onclick = async () => { const x = await rpc('console_broadcast', { p_session: s.session, p_team: t.id, p_body: $('#bm', m).value }); close(); say(x, tr`Trimis la ${ro(x.sent, 'om', 'oameni')}.`); reload(); };
    });
  });
  $$('[data-tsub]', el).forEach((b) => b.onclick = () => modal(`<h3>${b.dataset.tsub ? tr('Subechipă nouă') : tr('Echipă nouă')}</h3><label for="tn">${tr`Nume`}</label><input id="tn" placeholder="${tr`Ex: Tura C (02–08)`}" />
    <h4 class="mt" style="margin-bottom:4px">${tr`Porți`}</h4><div class="mchips">${r.gates.map((g) => `<label class="check" style="margin:4px 10px 0 0"><input type="checkbox" data-g="${esc(g.key)}"/> ${esc(g.name)}</label>`).join('')}</div>
    <button class="btn primary block mt" id="tn-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#tn-go', m).onclick = async () => { const x = await rpc('console_team_save', { p_session: s.session, p_slug: d.event.slug, p_team: { parent: b.dataset.tsub || null, name: $('#tn', m).value, gates: $$('[data-g]', m).filter((y) => y.checked).map((y) => y.dataset.g) } });
      if (!x.ok) { toast(errText(x), 'bad'); return; } close(); toast(tr('Echipă adăugată.'), 'ok'); reload(); };
  }));
}

// ================================================================ per event: credentials
const CST = { requested: [tr('de aprobat'), 'warn'], issued: [tr('emisă'), 'ok'], declined: [tr('refuzată'), 'bad'], revoked: [tr('retrasă'), 'bad'] };
export async function credSec(box, s, d) {
  loading(box);
  const r = await rpc('console_credentials', { p_session: s.session, p_slug: d.event.slug });
  if (!r.ok) return fail(box, r);
  const areaN = (k) => r.areas[k] || k;
  const pend = r.items.filter((x) => x.status === 'requested');
  const done = r.items.filter((x) => x.status !== 'requested');
  box.innerHTML = `<div class="row between mt" style="gap:8px"><h3 style="margin:0">${tr`Tipuri`}</h3><span class="tiny">${tr`aprobă ${esc(first(r.approver) || '—')}`}</span></div>
    <div class="ctypes mt">${r.types.map((t) => `<div class="ctype"><span class="dot" style="background:${esc(t.color)}"></span><div class="grow"><b>${esc(t.name)}</b>
      <div class="tiny">${t.days ? t.days.map((x) => tr`ziua ${x}`).join(', ') : tr('toate zilele')} · ${t.areas.map(areaN).map(trd).map(esc).join(', ')}</div>
      <div class="tiny">${tr`${num(t.issued)} emise${t.requested ? tr` · ${num(t.requested)} de aprobat` : ''}${t.quota ? tr` · ${num(t.quota)} pe firmă` : ''}`}</div></div></div>`).join('')}</div>
    ${pend.length ? `<div class="card mt"><div class="row between" style="gap:8px;flex-wrap:wrap"><h3 style="margin:0">${tr`De aprobat · ${num(pend.length)}`}</h3>${r.can_approve ? `<span class="row" style="gap:6px"><button class="btn small dark" id="ca-yes">${tr`Aprobă selectate`}</button><button class="btn small ghost" id="ca-no">${tr`Refuză`}</button></span>` : ''}</div>
      ${pend.map((c) => `<label class="crow">${r.can_approve && c.requested_by_id !== r.me ? `<input type="checkbox" data-ca="${c.id}" checked/>` : ''}<span class="dot" style="background:${esc(c.color)}"></span>
        <div class="grow"><b>${esc(c.holder)}</b> <span class="tiny">${esc(c.type_name)}${c.company ? ` · ${esc(c.company)}` : ''}</span><div class="tiny">${tr`cerută de ${esc(first(c.requested_by))}${c.note ? ` · ${esc(c.note)}` : ''}${c.requested_by_id === r.me ? tr(' · o aprobă altcineva') : ''}`}</div></div></label>`).join('')}</div>` : ''}
    ${r.can_request ? `<details class="card mt"><summary><b>${tr`+ Cere acreditări`}</b></summary>
      <div class="field-row"><div><label for="cr-t">${tr`Tipul`}</label><select id="cr-t">${r.types.map((t) => `<option value="${esc(t.key)}">${esc(t.name)}</option>`).join('')}</select></div>
        <div><label for="cr-c">${tr`Firma`}</label><input id="cr-c" placeholder="${tr`Ex: Stage Vendor SRL`}" /></div></div>
      <label for="cr-n">${tr`Oamenii (unul pe rând)`}</label><textarea id="cr-n" rows="3" placeholder="${tr`Nume Prenume`}"></textarea>
      <label for="cr-o">${tr`Notă`}</label><input id="cr-o" placeholder="${tr`Ex: echipa de montaj`}" />
      <button class="btn block mt" id="cr-go">${tr`Trimite cererea`}</button></details>` : ''}
    <div class="card mt"><div class="row between"><h3 style="margin:0">${tr`Acreditări`}</h3><span class="tiny">${num(done.length)}</span></div>
      ${done.map((c) => `<div class="crow"><span class="dot" style="background:${esc(c.color)}"></span>
      <div class="grow"><b>${esc(c.holder)}</b> <span class="tiny">${esc(c.type_name)}${c.company ? ` · ${esc(c.company)}` : ''}</span><div class="tiny">${CST[c.status][0]}${c.decided_by ? ` · ${esc(first(c.decided_by))}` : ''}</div></div>
      ${c.token ? `<a class="btn small ghost" href="#/acreditare/${esc(c.token)}">${tr`Deschide`}</a>` : ''}${c.status === 'issued' && (r.can_approve || d.can.run) ? `<button class="linkbtn" data-rv="${c.id}">${tr`Retrage`}</button>` : ''}</div>`).join('') || `<p class="small">${tr`Niciuna încă.`}</p>`}</div>`;
  const go = $('#cr-go', box);
  if (go) go.onclick = async () => {
    const names = $('#cr-n', box).value.split('\n').map((x) => x.trim()).filter(Boolean);
    const x = await rpc('console_cred_request', { p_session: s.session, p_slug: d.event.slug, p_type: $('#cr-t', box).value, p_company: $('#cr-c', box).value, p_names: names, p_note: $('#cr-o', box).value });
    say(x, tr`Cerere trimisă: ${ro(x.requested, 'acreditare', 'acreditări')}, către ${first(x.approver)}.`); if (x.ok) credSec(box, s, d);
  };
  const dec = async (yes) => {
    const ids = $$('[data-ca]', box).filter((x) => x.checked).map((x) => x.dataset.ca);
    if (!ids.length) { toast(tr('Alege cel puțin o acreditare.'), 'bad'); return; }
    const x = await rpc('console_cred_decide', { p_session: s.session, p_ids: ids, p_approve: yes, p_note: null });
    say(x, `${yes ? tr('Emise') : tr('Refuzate')}: ${num(x.decided)}.`); credSec(box, s, d);
  };
  const y = $('#ca-yes', box); if (y) { y.onclick = () => dec(true); $('#ca-no', box).onclick = () => dec(false); }
  $$('[data-rv]', box).forEach((b) => b.onclick = async () => { const x = await rpc('console_cred_revoke', { p_session: s.session, p_id: b.dataset.rv }); say(x, tr('Acreditare retrasă.')); credSec(box, s, d); });
}

// ================================================================ per event: shifts
export async function shiftSec(box, s, d, dayNo = 1) {
  loading(box);
  const r = await rpc('console_shifts', { p_session: s.session, p_slug: d.event.slug, p_day: dayNo });
  if (!r.ok) return fail(box, r);
  box.innerHTML = `<div class="row mt" style="gap:6px;flex-wrap:wrap">${r.days.map((x) => `<button class="chipbtn ${x.no === r.day ? 'on' : ''}" data-day="${x.no}">${tr`Ziua ${x.no} · ${esc(day(x.day))}`}</button>`).join('')}</div>
    <div class="shifts mt">${r.gates.map((g) => `<div class="srow"><div class="sg"><b>${esc(g.name)}</b><div class="tiny">${esc(g.group)}</div></div>
      <div class="sblocks">${g.shifts.map((x) => { const short = x.posts.length < x.need; return `<button class="sblock ${short ? 'short' : 'full'}" data-sh="${x.id}" ${r.can_place ? '' : 'disabled'}>
        <div class="row between"><span class="tiny">${esc(x.starts)}–${esc(x.ends)}</span><span class="tiny ${short ? 'warn-ink' : 'ok-ink'}"><b>${num(x.posts.length)}</b>/${num(x.need)}</span></div>
        <div class="small">${x.posts.map((p) => `${p.overlaps.length ? '⚠ ' : ''}${esc(first(p.name))}${p.checked_in ? ' ✓' : ''}`).join(', ') || `<span class="tiny">${tr`liber`}</span>`}</div></button>`; }).join('')}</div></div>`).join('')}</div>
    <p class="tiny">${tr`✓ pontat la post · ⚠ în altă tură în același timp`}</p>
    ${(() => { const mine = r.gates.flatMap((g) => g.shifts.filter((x) => x.posts.some((p) => p.id === r.me && !p.checked_in)).map((x) => ({ g, x })));
      return mine.length ? `<div class="card mt">${tr`<b>Turele tale</b>${mine.map(({ g, x }) => `<div class="evrow"><span class="grow">${esc(g.name)} · ${esc(x.starts)}–${esc(x.ends)}</span><button class="btn small dark" data-ci="${x.id}">${tr`Pontează-mă`}</button></div>`).join('')}`}</div>` : ''; })()}`;
  $$('[data-day]', box).forEach((b) => b.onclick = () => shiftSec(box, s, d, Number(b.dataset.day)));
  $$('[data-ci]', box).forEach((b) => b.onclick = async () => { const x = await rpc('console_shift_checkin', { p_session: s.session, p_shift: b.dataset.ci }); say(x, tr('Pontat.')); shiftSec(box, s, d, r.day); });
  $$('[data-sh]', box).forEach((b) => b.onclick = () => {
    const g = r.gates.find((y) => y.shifts.some((x) => x.id === b.dataset.sh)), sh = g.shifts.find((x) => x.id === b.dataset.sh);
    modal(`<h3>${esc(g.name)} · ${esc(sh.starts)}–${esc(sh.ends)}</h3><p class="tiny" style="margin-top:0">${tr`Ziua ${r.day} · ${ro(sh.need, 'om necesar', 'oameni necesari')}`}</p>
      <div class="passes">${r.pool.map((p) => { const on = sh.posts.some((x) => x.id === p.id); return `<button class="pass ${on ? 'sel' : ''}" data-pp="${p.id}" data-on="${on ? 1 : 0}"><span class="avatar sm">${esc(initials(p.name))}</span>
        <div class="grow"><div class="n">${esc(first(p.name))}</div><div class="d">${esc(ROLE_SHORT[p.role])}${on ? tr(' · pe această tură') : ''}</div></div></button>`; }).join('')}</div>
      <button class="btn ghost block mt" data-close>${tr`Gata`}</button>`, (m, close) => {
      $$('[data-pp]', m).forEach((p) => p.onclick = async () => {
        const x = await rpc('console_shift_place', { p_session: s.session, p_shift: sh.id, p_staff: p.dataset.pp, p_on: p.dataset.on !== '1' });
        close();
        if (!x.ok) toast(errText(x), 'bad');
        else if (x.overlaps.length) toast(tr`Pus pe tură. E și pe ${x.overlaps.map((o) => `${o.gate} ${o.starts}–${o.ends}`).join(', ')} în același timp.`, 'bad');
        else toast(p.dataset.on === '1' ? tr('Scos de pe tură.') : tr('Pus pe tură.'), 'ok');
        shiftSec(box, s, d, r.day);
      });
    });
  });
}

// ================================================================ per event: the live board and incidents
const INK = { fake_ticket: tr('Bilet fals'), crowd: tr('Aglomerație'), refused: tr('Intrare refuzată'), medical: tr('Medical'), security: tr('Securitate'), other: tr('Altceva') };
const IST = { open: ['deschis', 'warn'], assigned: ['atribuit', 'sun'], escalated: ['escaladat', 'bad'], resolved: ['rezolvat', 'ok'] };
const spark = (xs) => { const mx = Math.max(...xs, 1);
  return `<svg class="spark" viewBox="0 0 120 28" preserveAspectRatio="none" aria-hidden="true"><polyline points="${xs.map((v, i) => `${xs.length > 1 ? (i / (xs.length - 1)) * 120 : 60},${26 - (v / mx) * 23}`).join(' ')}"/></svg>`; };
export async function liveSec(box, s, d, ctx) {
  box.innerHTML = '<div id="lv"></div><div id="lv-al"></div><div id="lv-in"></div>';
  let r = null;
  const board = () => {
    if (!r) return;
    // a person on two shifts at the same gate is one name on the card
    const G = r.gates.map((g) => ({ ...g, people: [...g.posts.reduce((m, p) => m.set(p.name, (m.get(p.name) || false) || p.in), new Map())].map(([name, inn]) => ({ name, in: inn })) }));
    const placed = G.reduce((a, g) => a + g.posts.length, 0), need = G.reduce((a, g) => a + g.need, 0);
    const onPost = G.reduce((a, g) => a + g.posts.filter((p) => p.in).length, 0);
    const dayTxt = `ziua ${r.day}${r.day_date ? ` · ${day(r.day_date)}` : ''}`;
    if (r.mode === 'before') {
      $('#lv', box).innerHTML = `<div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${tr`Porțile se deschid`}</h3><span class="tiny">${esc(dayTxt)}${r.opens ? ` · ${esc(r.opens)}` : ''}</span></div>
        <div class="kpis mt"><div class="kpi">${tr`<b>${num(G.length)}</b><span>porți</span>`}</div>
          <div class="kpi ${placed < need ? 'warn' : ''}">${tr`<b>${num(placed)}/${num(need)}</b><span>posturi ocupate în ture</span>`}</div>
          <div class="kpi">${tr`<b>${num(r.sold)}</b><span>bilete vândute</span>`}</div></div></div>
        <div class="gates mt">${G.map((g) => `<div class="gcard"><div class="row between"><b>${esc(g.name)}</b><span class="tiny">${esc(GK[g.kind] || g.kind)}</span></div>
          <div class="tiny">${g.people.length ? g.people.map((p) => esc(p.name)).join(', ') : `<span class="warn-ink">${tr`nimeni în ture`}</span>`}${g.need ? ` · ${num(g.posts.length)}/${num(g.need)}` : ''}</div>
          ${g.cover ? `<div class="tiny">${tr`Răspunde: ${esc(g.cover)}`}</div>` : ''}</div>`).join('')}</div>`;
      return;
    }
    const totals = r.buckets.map((_, i) => G.reduce((a, g) => a + (g.series[i] || 0), 0));
    const peak = Math.max(0, ...totals);
    $('#lv', box).innerHTML = `<div class="kpis mt"><div class="kpi">${tr`<b>${num(r.inside)}</b><span>intrați · ${esc(dayTxt)}</span>`}</div>
        ${r.mode === 'live' ? `<div class="kpi">${tr`<b>${num(Math.round(r.last5 / 5))}</b><span>intrări pe minut acum</span>`}</div>` : `<div class="kpi">${tr`<b>${num(peak)}</b><span>intrări în cea mai aglomerată jumătate de oră</span>`}</div>`}
        <div class="kpi">${tr`<b>${num(onPost)}/${num(need)}</b><span>scanere pontate</span>`}</div>
        <div class="kpi">${tr`<b>${num(r.sold ? Math.round((r.inside / r.sold) * 100) : 0)}%</b><span>din biletele vândute</span>`}</div></div>
      <div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${r.mode === 'live' ? tr('Ultima oră') : tr('Intrări')}</h3><span class="tiny">${r.mode === 'live' ? tr('la 5 minute') : tr('la 30 de minute')}</span></div>
        ${barChart(r.buckets.map((t, i) => ({ label: t, value: totals[i], tip: `${t} · ${ro(totals[i], 'intrare', 'intrări')}` })), tr('Intrări pe intervale'))}</div>
      <div class="gates mt">${G.filter((g) => g.entries || g.posts.length || r.mode === 'live').map((g) => `<div class="gcard"><div class="row between"><b>${esc(g.name)}</b><span class="tiny">${esc(GK[g.kind] || g.kind)}</span></div>
        ${spark(g.series)}<div class="small">${tr`<b>${num(g.entries)}</b> intrați`}</div>
        <div class="tiny">${g.people.length ? g.people.map((p) => `${esc(p.name)}${p.in ? ' ✓' : ''}`).join(', ') : tr('nimeni în ture')}</div>
        ${r.can_alert && r.mode === 'live' ? `<button class="btn small mt" data-al="${esc(g.key)}">${tr`Alertă de coadă`}</button>` : ''}</div>`).join('')}</div>
      ${r.unknown_gate ? `<p class="tiny">${tr`${ro(r.unknown_gate, 'intrare scanată', 'intrări scanate')} fără poartă`}</p>` : ''}`;
    wireCharts(box);
    $$('[data-al]', box).forEach((b) => b.onclick = async () => {
      const x = await rpc('console_live_alert', { p_session: s.session, p_slug: d.event.slug, p_gate: b.dataset.al, p_kind: 'queue', p_note: tr('din panoul live') });
      say(x, tr`Alertă trimisă lui ${first(x.to)}.`); load();
    });
  };
  const alerts = () => {
    if (!r.alerts.length) { $('#lv-al', box).innerHTML = ''; return; }
    $('#lv-al', box).innerHTML = `<div class="card mt"><h3 style="margin:0">${tr`Alerte`}</h3>${r.alerts.map((a) => `<div class="evrow"><div class="grow"><b>${esc(a.title)}</b>${a.note ? ` <span class="tiny">${esc(a.note)}</span>` : ''}
        <div class="tiny">${esc(first(a.from))} → ${esc(first(a.to))} · ${esc(ago(a.at))}${a.acked_at ? tr` · preluată de ${esc(first(a.acked_by))}` : ''}${a.escalated ? tr(' · escaladată') : ''}</div></div>
        <span class="chip ${a.state === 'deschisă' ? 'bad' : a.state === 'preluată' ? 'warn' : 'ok'}">${esc(trd(a.state))}</span>${'' /* i18n-ok: states as stored */}
        ${r.can_incident && a.state !== 'rezolvată' /* i18n-ok */ ? `<button class="linkbtn" data-toinc="${a.id}" data-t="${esc(a.title)}">Incident</button>` : ''}</div>`).join('')}</div>`;
    $$('[data-toinc]', box).forEach((b) => b.onclick = () => incidentModal(s, d, { title: b.dataset.t, alert: b.dataset.toinc, kind: 'crowd' }, r, () => incidents()));
  };
  const incidents = async () => {
    const x = await rpc('console_incidents', { p_session: s.session, p_slug: d.event.slug });
    if (!x.ok) { $('#lv-in', box).innerHTML = ''; return; }
    $('#lv-in', box).innerHTML = `<div class="card mt"><div class="row between" style="gap:8px;flex-wrap:wrap"><h3 style="margin:0">${tr`Incidente`}</h3><span class="row" style="gap:6px">
        ${x.can_edit ? `<button class="btn small dark" id="in-new">${tr`Incident nou`}</button>` : ''}${x.items.length ? '<button class="btn small ghost" id="in-x">Export CSV</button>' : ''}</span></div>
      ${x.items.map((i) => `<details class="inc"><summary><span class="chip ${IST[i.state][1]}">${IST[i.state][0]}</span> <b>${esc(i.title)}</b> <span class="tiny">${esc(INK[i.kind])}${i.gate ? ` · ${esc(i.gate)}` : ''} · ${esc(ago(i.at))}</span></summary>
        ${i.notes ? `<p class="small">${esc(i.notes)}</p>` : ''}<ol class="tl">${i.timeline.map((t) => `<li><b>${esc(t.what)}</b> <span class="tiny">${esc(first(t.by))} · ${esc(fmtDate(t.at, { hour: '2-digit', minute: '2-digit' }))}</span></li>`).join('')}</ol>
        ${x.can_edit && i.state !== 'resolved' ? `<div class="row" style="gap:6px;flex-wrap:wrap"><select data-asg="${i.id}"><option value="">${tr`Atribuie…`}</option>${x.people.map((p) => `<option value="${p.id}">${esc(first(p.name))} · ${esc(ROLE_SHORT[p.role])}</option>`).join('')}</select>
          ${i.state !== 'escalated' ? `<button class="btn small" data-ist="${i.id}|escalated">${tr`Escaladează`}</button>` : ''}<button class="btn small dark" data-ist="${i.id}|resolved">${tr`Rezolvat`}</button></div>` : ''}</details>`).join('') || `<p class="small">${tr`Niciun incident.`}</p>`}</div>`;
    const nw = $('#in-new', box); if (nw) nw.onclick = () => incidentModal(s, d, {}, r, () => incidents());
    const ix = $('#in-x', box);
    if (ix) ix.onclick = () => csv('incidente.csv', [[tr('Deschis'), tr('Tip'), tr('Gravitate'), tr('Poartă'), tr('Titlu'), tr('Stare'), tr('Responsabil'), tr('Cronologie')], ...x.items.map((i) => [i.at, INK[i.kind], i.severity, i.gate || '', i.title, i.state, first(i.assignee || ''), i.timeline.map((t) => `${t.what} (${t.by})`).join(' → ')])]);
    $$('[data-asg]', box).forEach((sel) => sel.onchange = async () => { if (!sel.value) return; const y = await rpc('console_incident_save', { p_session: s.session, p_slug: d.event.slug, p_inc: { id: sel.dataset.asg, assignee: sel.value } }); say(y, tr('Atribuit.')); incidents(); });
    $$('[data-ist]', box).forEach((b) => b.onclick = async () => { const [id, st] = b.dataset.ist.split('|'); const y = await rpc('console_incident_save', { p_session: s.session, p_slug: d.event.slug, p_inc: { id, state: st } }); say(y, st === 'resolved' ? tr('Rezolvat.') : tr('Escaladat.')); incidents(); });
  };
  const load = async () => { const x = await rpc('console_live', { p_session: s.session, p_slug: d.event.slug }); if (!x.ok) return fail($('#lv', box), x); r = x; board(); alerts(); };
  await load(); incidents();
  if (ctx) ctx.interval(async () => { if (!document.querySelector('.modal-bg') && ctx.alive) await load(); }, r && r.mode === 'live' ? 15000 : 30000);
}
function incidentModal(s, d, pre, r, done) {
  modal(`<h3>${tr`Incident nou`}</h3>
    <div class="field-row"><div><label for="ik">${tr`Tip`}</label><select id="ik">${Object.entries(INK).map(([k, l]) => `<option value="${k}" ${pre.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div><label for="iv">${tr`Gravitate`}</label><select id="iv"><option value="low">${tr`mică`}</option><option value="medium" selected>${tr`medie`}</option><option value="high">${tr`mare`}</option></select></div></div>
    <label for="ig">${tr`Poarta`}</label><select id="ig"><option value="">—</option>${r.gates.map((g) => `<option value="${esc(g.key)}">${esc(g.name)}</option>`).join('')}</select>
    <label for="it">${tr`Ce s-a întâmplat`}</label><input id="it" value="${esc(pre.title || '')}" placeholder="${tr`Ex: Bilet fals la Nord 3`}" />
    <label for="in">${tr`Detalii`}</label><textarea id="in" rows="2"></textarea>
    <button class="btn primary block mt" id="i-go">${tr`Deschide incidentul`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#i-go', m).onclick = async () => {
      const x = await rpc('console_incident_save', { p_session: s.session, p_slug: d.event.slug, p_inc: { kind: $('#ik', m).value, severity: $('#iv', m).value, gate: $('#ig', m).value, title: $('#it', m).value, notes: $('#in', m).value, alert: pre.alert || '' } });
      if (!x.ok) { toast(errText(x), 'bad'); return; } close(); toast(tr('Incident deschis.'), 'ok'); done();
    };
  });
}

// ================================================================ per event: the settlement, under Bani
export async function statementCard(box, s, d) {
  const el = document.createElement('div'); box.appendChild(el);
  const r = await rpc('console_statement', { p_session: s.session, p_slug: d.event.slug });
  if (!r.ok) return;
  const st = r.statement;
  el.innerHTML = `<div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${tr`Decont`}</h3>
      ${r.frozen ? `<span class="tiny">${tr`înghețat de ${esc(first(r.frozen.by))} pe ${esc(day(r.frozen.at))}`}</span>` : `<span class="tiny">${tr`provizoriu`}</span>`}</div>
    <div class="scroll mt"><table class="stl">
      <tr><td>${tr`Vânzări brute · ${ro(st.orders, 'comandă', 'comenzi')}, ${ro(st.tickets, 'bilet', 'bilete')}`}</td><td class="num">${eur(st.gross)}</td></tr>
      <tr><td>${tr`Rambursări`}</td><td class="num">− ${eur(st.refunds)}</td></tr>
      ${st.resale_trades || !(d.ticketing && d.ticketing.ticketing === 'eps') ? `<tr><td>${tr`Revânzare · ${ro(st.resale_trades, 'tranzacție', 'tranzacții')}`}</td><td class="num">${eurc(st.resale_volume)}</td></tr>
      <tr><td class="sub">${tr`plăți către vânzători`}</td><td class="num">${eurc(st.seller_payouts)}</td></tr>
      <tr><td class="sub">${tr`comisionul organizatorului`}</td><td class="num">${eurc(st.fee_org)}</td></tr>
      <tr><td class="sub">${tr`comisionul platformei`}</td><td class="num">${eurc(st.fee_platform)}</td></tr>` : ''}
      <tr class="tot"><td>${tr`Net organizator`}</td><td class="num">${eurc(st.organizer_net)}</td></tr></table></div>
    <div class="checks">${st.checks.map((c) => `<div class="${c.ok ? 'ok-ink' : 'bad-ink'}">${c.ok ? '✓' : '✕'} ${esc(c.label)} <span class="tiny">(${esc(c.detail)})</span></div>`).join('')}</div>
    <div class="row mt" style="gap:6px;flex-wrap:wrap"><button class="btn small" id="stl-x">${tr`Export pentru contabilitate`}</button>
      ${r.frozen ? '' : `<button class="btn small dark" id="stl-f" ${r.can_freeze ? '' : 'disabled'}>${tr`Îngheață decontul`}</button>`}</div>
    ${r.can_freeze || r.frozen ? '' : `<p class="tiny" style="margin:6px 0 0">${tr`Se poate îngheța după ${esc(day(r.ends_at))}.`}</p>`}</div>`;
  $('#stl-x', el).onclick = () => csv(`decont-${d.event.slug}.csv`, [[tr('Cont'), tr('Descriere'), tr('Suma (EUR)')],
    ['704', tr`Vânzări bilete · ${r.event}`, st.gross], ['709', tr('Rambursări'), -st.refunds], ['706', tr('Comision organizator din revânzare'), st.fee_org],
    ['462', tr('Datorii către vânzători (revânzare)'), st.seller_payouts], ['401', tr('Comision platformă (revânzare)'), st.fee_platform], ['', tr('Net organizator'), st.organizer_net]]);
  const fz = $('#stl-f', el);
  if (fz) fz.onclick = async () => { const x = await rpc('console_statement_freeze', { p_session: s.session, p_slug: d.event.slug }); say(x, tr('Decont înghețat.')); el.remove(); statementCard(box, s, d); };
}

// ================================================================ per event: testing a ticket against the access rules, under Acces › Scanare
