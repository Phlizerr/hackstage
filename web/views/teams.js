// The departments of an edition, and each team's page to plan its work from (migration 027): its tasks (from the plan, from the
// team's page or from a line of a document, ticked anywhere), the way to the festival on a timeline, its money (033), its open
// requests and history (035), its decisions, documents and people, and the tools its work needs (039). The edition's Departamente
// tab lists the departments with their money and work, then their structure. Also here: the departments on the edition's
// overview, the person's teams on Home, the edition's decisions, and the documents that link to a screen.
import { rpc, esc, num, eur, ro, toast, errText, modal, $, $$, tr, trd, LOCALE, evStyle, ROLE_RO, ICON } from '../lib.js';
import { icon } from './docs-icons.js';
import { av } from './people.js';
import * as pc from './platform-console.js';
import { newDocIn } from './docs.js';
import { teamTelegramHtml, wireTeamTelegram } from './telegram.js';
import { moveFrom, moveTo } from './budget.js';
import { sendDocModal, captureToast } from './papers.js';

const TZ = 'Europe/Bucharest';
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const dayOf = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ });
const first = (n) => String(n || '').split(' ·')[0];
const given = (n) => first(n).split(' ')[0];
const initials = (n) => first(n).split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const day = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', timeZone: TZ }).replace('.', '');
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ROLE_SHORT = { owner: tr('Proprietar'), manager: 'Manager', finance: tr('Finanțe'), ops: tr('Coordonator'), gate: tr('Poartă') };

// ---------------------------------------------------------------- the documents that link to a screen
export function linkedStrip(links, target) {
  const seen = new Set();
  const list = ((links && links.refs) || []).filter((x) => x.target === target && !seen.has(x.id) && seen.add(x.id));
  return list.length ? `<div class="seclinks">${icon('book', 15)}<span>${tr`Documente legate`}</span>${list.map((x) => `<a href="#/docs/${esc(x.id)}">${esc(x.title || tr('Fără titlu'))}</a>`).join('')}</div>` : '';
}

// ---------------------------------------------------------------- the edition's decisions, on its overview
// a decision opens its line in its page; one taken in a team's group on Telegram has no page
const decRow = (x) => `<${x.page ? `a href="#/docs/${esc(x.page)}?b=${esc(x.block)}"` : 'div'} class="decrow"><span class="dq">${icon('check', 14)}</span>
  <div class="grow"><div class="t">${esc(x.body)}</div><div class="tiny">${esc([x.team_name || tr('toată ediția'), given(x.by), day(x.at), x.page_title || (x.source === 'telegram' ? tr('în grupul de Telegram') : null)].filter(Boolean).join(' · '))}</div></div></${x.page ? 'a' : 'div'}>`;
export function decisionsCard(links) {
  const ds = (links && links.decisions) || [];
  if (!ds.length) return '';
  return `<div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${tr`Decizii`}</h3><span class="tiny">${tr`ultimele, din documente`}</span></div>
    <div class="declist">${ds.slice(0, 5).map(decRow).join('')}</div></div>`;
}

// ---------------------------------------------------------------- the person's teams, on Home
export async function myTeams(box, s) {
  const r = await rpc('console_my_teams', { p_session: s.session });
  if (!r.ok || !r.teams.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h2 class="mt2">${tr`Echipele tale`}</h2><div class="card todo">${r.teams.map((t) => `<div class="todo-row" style="${evStyle(t.event)}">
    <a class="todo-link" href="#/e/${esc(t.event.slug)}/echipe/${esc(t.id)}"><span class="dot-ev"></span>
      <div class="grow"><div class="t">${esc(t.name)}${t.lead ? ` <span class="chip">${tr`lider`}</span>` : ''}</div>
        <div class="tiny">${esc(t.event.name)} · ${t.open ? esc(ro(t.open, 'sarcină deschisă', 'sarcini deschise')) : tr`nicio sarcină deschisă`}${t.late ? ` · <span class="warn-ink">${tr`${num(t.late)} întârziate`}</span>` : ''}${t.mine ? tr` · ${num(t.mine)} ale tale` : ''}</div></div>${ICON.arrow}</a></div>`).join('')}</div>`;
}

// ---------------------------------------------------------------- the edition's departments
// the tools a department's work holds (console_modules.depts), as the sections they open
export const TOOLS = {
  management: [['buget', tr('Bugetul ediției')], ['control', tr('Camera de control')]],
  organizer: [['contracte', tr('Contracte')], ['harta', tr('Hartă')]],
  sales: [['bilete', tr('Bilete')], ['vanzare', tr('Cum cumpără fanii')], ['revanzare', tr('Revânzare')]],
  press: [['acreditari', tr('Acreditări')]],
  lineup: [['artisti', tr('Artiști')], ['program', tr('Program')], ['advancing', tr('Advancing')], ['calatorii', tr('Călătorii')]],
  production: [['montaj', tr('Montaj')], ['livrari', tr('Livrări')], ['echipamente', tr('Echipamente')]],
  vendors: [['comercianti', tr('Comercianți')]], partners: [['sponsori', tr('Sponsori')]],
  crew: [['personal', tr('Personal')], ['rote', tr('Ture')]],
  access: [['harta', tr('Hartă')], ['acreditari', tr('Acreditări')], ['ture', tr('Porți')], ['control', tr('Control')]],
};
const tlOf = (d) => (d.links && d.links.teams) || [];
// a team's department: the top of its branch
export function deptIdOf(d, teamId) {
  if (!teamId) return null;
  const tl = tlOf(d);
  let t = tl.find((x) => x.id === teamId);
  while (t && t.parent) t = tl.find((x) => x.id === t.parent);
  return t ? t.id : null;
}
export function deptNameOf(d, teamId) { const id = deptIdOf(d, teamId); const t = id && tlOf(d).find((x) => x.id === id); return t ? t.name : ''; }
// each department with its people, its work (its whole branch) and, for who reads the budget, its money
export function deptSummary(d, B) {
  const tl = tlOf(d);
  const money = new Map(((B && B.departments) || []).map((x) => [x.id, x]));
  const order = (B && B.departments ? B.departments.map((x) => x.id) : []);
  const tops = tl.filter((t) => !t.parent).sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99));
  return tops.map((t) => {
    const branch = tl.filter((x) => deptIdOf(d, x.id) === t.id);
    const due = branch.map((x) => x.next_due).filter(Boolean).sort()[0] || null;
    return { id: t.id, name: t.name, heads: t.leads || [], members: branch.reduce((a, x) => a + (x.members || 0), 0), open: branch.reduce((a, x) => a + (x.open || 0), 0),
      late: branch.reduce((a, x) => a + (x.late || 0), 0), next_due: due, mine: branch.some((x) => x.mine), telegram: t.telegram, subs: tl.filter((x) => x.parent === t.id).map((x) => x.name),
      money: money.get(t.id) || null };
  });
}
const E = (x) => eur(Math.round(Number(x) || 0));
const moneyBar = (m) => { const pc = (a) => (m.envelope > 0 ? Math.min(100, Math.round((a / m.envelope) * 100)) : 0);
  return `<div class="bbar ${m.committed > m.envelope ? 'over' : ''}"><i class="c" style="width:${pc(m.committed)}%"></i><i class="p" style="width:${pc(m.paid)}%"></i></div>`; };
// one department as a row (the edition's overview)
export function deptRow(slug, x) {
  const m = x.money;
  return `<a class="drow" href="#/e/${esc(slug)}/echipe/${esc(x.id)}"><div class="grow">
      <div class="row between" style="gap:8px;align-items:baseline"><b>${esc(x.name)}</b>${m && m.envelope ? `<span class="tiny">${tr`${E(m.committed)} din ${E(m.envelope)}`}</span>` : ''}</div>
      ${m && m.envelope ? moneyBar(m) : ''}
      <div class="tiny">${esc([x.heads.map(first).join(', ') || tr('fără șef'), x.open ? ro(x.open, 'pas deschis', 'pași deschiși') : tr('nimic deschis')].join(' · '))}${x.late ? ` · <span class="warn-ink">${tr`${num(x.late)} întârziați`}</span>` : ''}</div>
    </div>${ICON.arrow}</a>`;
}
// one department as a card (the Departamente tab)
function deptCard(slug, x) {
  const m = x.money, left = m ? m.envelope - m.committed : 0;
  return `<a class="dcard" href="#/e/${esc(slug)}/echipe/${esc(x.id)}">
    <div class="row between" style="gap:8px;align-items:baseline"><h3>${esc(x.name)}</h3>${x.mine ? `<span class="chip">${tr`al tău`}</span>` : ''}</div>
    <div class="tiny">${esc(x.heads.length ? tr`șef: ${x.heads.map(first).join(', ')}` : tr('fără șef'))}${x.telegram ? ' · Telegram' : ''}</div>
    ${m && m.envelope ? `<div class="dmoney"><b class="${left < 0 ? 'warn-ink' : ''}">${E(left)}</b><span class="tiny">${tr`rămân de angajat din ${E(m.envelope)}`}</span></div>${moneyBar(m)}
      <div class="tiny">${tr`plătit ${E(m.paid)}`}${m.unpaid ? tr` · de plătit ${E(m.unpaid)}` : ''}</div>` : ''}
    <div class="dnums"><span>${tr`<b>${num(x.open)}</b> pași deschiși`}</span>${x.late ? `<span class="warn-ink">${tr`<b>${num(x.late)}</b> întârziați`}</span>` : ''}${x.next_due ? `<span>${tr`următorul termen ${esc(day(x.next_due))}`}</span>` : ''}</div>
    ${x.subs.length ? `<div class="tiny dsubs">${esc(x.subs.join(' · '))}</div>` : ''}
  </a>`;
}
export async function teamsSec(box, s, d, ctx) {
  const slug = d.event.slug;
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const B = d.modules && d.modules.budget ? await rpc('console_budget', { p_session: s.session, p_slug: slug }) : null;
  if (!box.isConnected) return;
  const D = deptSummary(d, B && B.ok ? B : null);
  box.innerHTML = `<div class="dcards mt">${D.map((x) => deptCard(slug, x)).join('') || `<div class="card"><p class="small" style="margin:0">${tr`Niciun departament încă.`}</p></div>`}</div>
    ${d.can.team ? `<details class="card mt tstruct"><summary><b>${tr`Organizează departamentele și echipele`}</b></summary><div id="tstruct"></div></details>` : ''}`;
  const st = $('details.tstruct', box);
  if (st) st.addEventListener('toggle', () => { if (st.open && !$('#tstruct', box).childElementCount) pc.teamsCard($('#tstruct', box), s, d); });
}

// ---------------------------------------------------------------- one team's page
// the department's history (migration 035): every change to its pages, plan, money, contracts, invoices and decisions
const HK = { page: tr('Pagină'), plan: tr('Plan'), budget: tr('Bani'), contract: tr('Contract'), invoice: tr('Factură'), decision: tr('Decizie'), proposal: tr('Propunere') };
const when = (iso) => new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ });
const histRow = (x) => `<div class="hrow"><span class="hk k-${esc(x.kind)}">${esc(HK[x.kind] || x.kind)}</span><div class="grow">
    ${x.link ? `<a href="${esc(x.link)}"><b>${esc(x.title)}</b></a>` : `<b>${esc(x.title)}</b>`}${x.detail ? ` <span class="small">${esc(x.detail)}</span>` : ''}
    <div class="tiny">${esc([x.by, x.approved ? tr`aprobat de ${x.approved}` : '', x.team && trd(x.team), when(x.at)].filter(Boolean).join(' · '))}</div></div></div>`;
function historyModal(s, teamId, name) {
  modal(`<div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Istoricul departamentului ${esc(name)}`}</h3><button class="btn small ghost" id="hx-csv">${tr`Export CSV`}</button></div>
    <div class="row mt" style="gap:6px;flex-wrap:wrap" id="hx-k">${[['', tr('Tot')], ...Object.entries(HK)].map(([k, l]) => `<button class="chipbtn ${k ? '' : 'on'}" data-k="${k}">${esc(l)}</button>`).join('')}</div>
    <div class="hlist mt" id="hx-l"><div class="small">${tr`Se încarcă…`}</div></div><button class="btn ghost block mt" data-close>${tr`Închide`}</button>`, (m) => {
    m.classList.add('wide');
    let items = [];
    const go = async (k) => {
      const r = await rpc('dept_history', { p_session: s.session, p_team: teamId, p_kind: k || null, p_limit: 1000 });
      items = r.ok ? r.items : [];
      $('#hx-l', m).innerHTML = items.map(histRow).join('') || `<p class="small">${tr`Nimic încă.`}</p>`;
    };
    $$('[data-k]', m).forEach((b) => b.onclick = () => { $$('[data-k]', m).forEach((x) => x.classList.toggle('on', x === b)); go(b.dataset.k); });
    $('#hx-csv', m).onclick = () => {
      const rows = [[tr('Când'), tr('Ce'), tr('Despre'), tr('Schimbarea'), tr('Cine'), tr('Aprobat de'), tr('Echipa')], ...items.map((x) => [x.at, HK[x.kind] || x.kind, x.title, x.detail || '', x.by || '', x.approved || '', x.team || ''])];
      const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' })); a.download = `istoric-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`; a.click();
    };
    go('');
  });
}
// a proposal for a team's step: a new date, someone else, or taking it out
function proposeStep(s, slug, t, mem, done) {
  modal(`<h3>${tr`Propune o schimbare`}</h3><p class="small" style="margin-top:0">${esc(t.title)}</p>
    <div class="field-row"><div><label for="ps-d">${tr`Termen nou`}</label><input id="ps-d" type="date" value="${esc(t.due_on || '')}"></div>
      <div><label for="ps-w">${tr`Să o facă`}</label><select id="ps-w"><option value="">${tr`la fel`}</option>${mem.map((m2) => `<option value="${esc(m2.id)}">${esc(first(m2.name))}</option>`).join('')}</select></div></div>
    <label class="row" style="gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="ps-x" style="width:auto;min-height:0"> ${tr`Să fie scoasă din plan`}</label>
    <label for="ps-n">${tr`De ce`}</label><input id="ps-n" maxlength="300">
    <p class="tiny">${tr`Liderul echipei acceptă sau nu; până atunci sarcina rămâne cum e.`}</p>
    <button class="btn primary block mt" id="ps-go">${tr`Trimite propunerea`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#ps-go', m).onclick = async () => {
      const due = $('#ps-d', m).value;
      const p = { due_on: due && due !== t.due_on ? due : '', assignee: $('#ps-w', m).value, remove: $('#ps-x', m).checked, note: $('#ps-n', m).value };
      const x = await rpc('step_propose', { p_session: s.session, p_slug: slug, p_key: t.key, p });
      if (!x.ok) return toast(x.error === 'bad_request' ? tr('Schimbă ceva: termenul, omul sau scoaterea.') : errText(x), 'bad');
      close(); toast(tr`Trimisă lui ${x.approver}.`, 'ok'); done();
    };
  });
}
function proposeTask(s, teamId, mem, done) {
  modal(`<h3>${tr`Propune o sarcină echipei`}</h3>
    <label for="pt-t">${tr`Sarcina`}</label><input id="pt-t" maxlength="200">
    <div class="field-row"><div><label for="pt-w">${tr`Cine`}</label><select id="pt-w"><option value="">${tr`decide liderul`}</option>${mem.map((m2) => `<option value="${esc(m2.id)}">${esc(first(m2.name))}</option>`).join('')}</select></div>
      <div><label for="pt-d">${tr`Până pe`}</label><input id="pt-d" type="date"></div></div>
    <label for="pt-n">${tr`De ce`}</label><input id="pt-n" maxlength="300">
    <button class="btn primary block mt" id="pt-go">${tr`Trimite propunerea`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#pt-go', m).onclick = async () => {
      const x = await rpc('task_propose', { p_session: s.session, p_team: teamId, p: { title: $('#pt-t', m).value, assignee: $('#pt-w', m).value, due_on: $('#pt-d', m).value, note: $('#pt-n', m).value } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr`Trimisă lui ${x.approver}.`, 'ok'); done();
    };
  });
}

// the team's money (migration 033): its department's envelope and what is left, its own lines, invoices waiting, the latest moves
function budgetCard(slug, B) {
  if (!B || !B.ok || !B.dept) return '';
  const x = B.dept, left = x.envelope - x.committed, pc = (a) => (x.envelope > 0 ? Math.min(100, Math.round((a / x.envelope) * 100)) : 0);
  const dueSum = B.due.reduce((a, i) => a + Number(i.amount), 0);
  return `<div class="card tbud"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Bani`}</h3><a class="tiny" href="#/e/${esc(slug)}/buget">${tr`Bugetul ediției`}</a></div>
    ${B.here ? '' : `<div class="tiny">${tr`Departamentul ${esc(x.name)}`}</div>`}
    <div class="tb-big"><b class="${left < 0 ? 'warn-ink' : ''}">${E(left)}</b><span class="tiny">${tr`rămân de angajat din ${E(x.envelope)}`}</span></div>
    <div class="bbar ${left < 0 ? 'over' : ''}"><i class="c" style="width:${pc(x.committed)}%"></i><i class="p" style="width:${pc(x.paid)}%"></i></div>
    <div class="tiny">${tr`angajat ${E(x.committed)} · facturat ${E(x.invoiced)} · plătit ${E(x.paid)}`}</div>
    ${B.lines.length ? `<div class="blines">${B.lines.map((l) => `<div class="bline"><div class="grow"><b>${esc(l.name)}</b></div><div class="bnums"><span>${E(l.committed)} <em>/ ${E(l.amount)}</em></span></div></div>`).join('')}</div>` : ''}
    ${B.due.length ? `<div class="tb-h tiny">${tr`De plătit · ${E(dueSum)}`}</div>${B.due.slice(0, 5).map((i) => `<a class="tb-row" href="#/e/${esc(slug)}/facturi"><span class="grow">${esc(i.supplier)} <span class="tiny">${esc(i.number)}</span></span>
      <span class="tiny ${i.late ? 'warn-ink' : ''}">${esc(day(i.due_on))}</span><span class="num small">${E(i.amount)}</span></a>`).join('')}` : ''}
    ${B.moves && B.moves.length ? `<div class="tb-h tiny">${tr`Mutări recente`}</div>${B.moves.slice(0, 4).map((m) => `<div class="tb-row"><span class="num small ${m.out ? 'warn-ink' : m.in ? 'ok-ink' : ''}">${m.out ? '−' : m.in ? '+' : ''}${E(m.amount)}</span>
      <span class="grow tiny">${esc(m.out ? moveTo(m) : m.in ? moveFrom(m) : `${moveFrom(m)} → ${moveTo(m)}`)}${m.status === 'pending' ? ` · ${tr`așteaptă aprobarea`}` : ''}</span></div>`).join('')}` : ''}
    <button class="btn small block mt" id="tb-send">${tr`Trimite o factură sau un contract`}</button></div>`;
}

export async function teamPage(box, s, d, teamId, ctx) {
  let sig = '';
  const draw = (r, B, H) => {
    const slug = r.event.slug, T = today();
    const money = budgetCard(slug, B);
    const pend = H && H.ok ? H.pending : [];
    const open = r.tasks.filter((t) => !t.done), done = r.tasks.filter((t) => t.done);
    const isLate = (t) => t.due_on && t.due_on < T;
    const late = open.filter(isLate), soon = open.filter((t) => t.due_on && t.due_on >= T && t.due_on <= addDays(T, 14));
    const later = open.filter((t) => t.due_on && t.due_on > addDays(T, 14)), undated = open.filter((t) => !t.due_on);
    // the tools of the department's work, and its part of the plan and of the invoices
    const deptId = r.path.length ? r.path[0].id : teamId, deptName = r.path.length ? r.path[0].name : r.team.name;
    const dp = ((d.modules && d.modules.depts) || []).find((x) => x.id === deptId) || { tools: [] };
    const secs = d.secs || [];
    const links = [['plan', `plan?dept=${deptId}`, tr('Planul departamentului')], ['facturi', `facturi?dep=${encodeURIComponent(deptName)}`, tr('Facturi')],
      ...dp.tools.flatMap((k) => TOOLS[k].map(([sec, label]) => [sec, sec, label]))].filter(([sec], i, a) => secs.includes(sec) && a.findIndex((y) => y[0] === sec) === i);
    const tools = links.length > 1 ? `<nav class="dtools mt">${links.map(([, href, label]) => `<a href="#/e/${esc(slug)}/${esc(href)}">${esc(label)}</a>`).join('')}</nav>` : '';
    const mayTick = (t) => r.can.manage || t.assignee === r.me || t.created_by_id === r.me;
    const taskRow = (t) => `<div class="task ${t.done ? 'done' : ''}">
        <button class="tick" data-tick="${esc(t.key)}" data-done="${t.done ? 1 : 0}" ${mayTick(t) ? '' : 'disabled'} aria-label="${t.done ? tr('Debifează') : tr('Bifează')}: ${esc(t.title)}">${t.done ? ICON.check : ''}</button>
        <div class="grow"><div class="tt">${esc(t.title)}${!r.can.manage && !t.done && !mayTick(t) ? ` <button type="button" class="linkbtn tprop" data-prop="${esc(t.key)}">${tr`Propune`}</button>` : ''}${!t.done && t.state === 'blocked' ? ` <span class="chip bad">${tr`blocat`}</span>` : !t.done && t.state === 'doing' ? ` <span class="chip sun">${tr`în lucru`}</span>` : ''}</div>
          <div class="tmeta">${t.assignee ? `<button type="button" class="plink2" data-person="${esc(t.assignee)}">` : '<span>'}<span class="av2" aria-hidden="true">${esc(initials(t.assignee_name))}</span><span class="tiny">${esc([first(t.assignee_name), t.team !== r.team.id ? t.team_name : null].filter(Boolean).join(' · '))}</span>${t.assignee ? '</button>' : '</span>'}
            ${t.doc ? `<a class="doclink" href="#/docs/${esc(t.doc.id)}?b=${esc(t.doc.block)}">${icon('doc', 13)}<span>${esc(t.doc.title)}</span></a>` : ''}
            ${t.due_on && !t.done ? `<span class="due ${isLate(t) ? 'late' : ''}">${isLate(t) ? tr('întârziat · ') : ''}${esc(day(t.due_on))}</span>` : ''}</div></div></div>`;
    const group = (label, list, cls = '') => (list.length ? `<h4 class="tgh ${cls}">${label}<span>${num(list.length)}</span></h4>${list.map(taskRow).join('')}` : '');
    const mem = r.members;
    box.innerHTML = `
      <div class="thead mt">
        <a class="tiny tback" href="#/e/${esc(slug)}/echipe">${tr`← Departamente`}</a>
        ${r.path.length ? `<div class="tiny tpath">${r.path.map((p) => `<a href="#/e/${esc(slug)}/echipe/${esc(p.id)}">${esc(p.name)}</a>`).join(' › ')} ›</div>` : ''}
        <h2>${esc(r.team.name)}</h2>
        <div class="tiny">${[mem.filter((m) => m.lead).length ? tr`lider: ${esc(mem.filter((m) => m.lead).map((m) => first(m.name)).join(', '))}` : tr`fără lider`,
          esc(ro(mem.length, 'om', 'oameni')), r.team.gate_names.length ? tr`porți: ${esc(r.team.gate_names.join(', '))}` : ''].filter(Boolean).join(' · ')}</div>
      </div>
      ${tools}
      <div class="tgrid mt">
        <div class="tmain">
          <div class="card tasks"><h3 style="margin:0">${tr`Sarcini`}</h3>
            ${r.can.manage ? `<form class="tform" id="tadd"><input id="ta-t" placeholder="${tr`O sarcină nouă pentru echipă`}" maxlength="120" aria-label="${tr`Sarcina`}">
              <select id="ta-w" aria-label="${tr`Cine`}">${mem.map((m) => `<option value="${esc(m.id)}" ${m.id === r.me ? 'selected' : ''}>${esc(first(m.name))}</option>`).join('')}</select>
              <input type="date" id="ta-d" aria-label="${tr`Până pe`}"><button class="btn small dark">${tr`Adaugă`}</button></form>` : `<button type="button" class="btn small mt" id="tprop-new">${tr`Propune o sarcină echipei`}</button>`}
            ${group(tr('Întârziate'), late, 'late')}${group(tr('În următoarele două săptămâni'), soon)}${group(tr('Mai târziu'), later)}${group(tr('Fără termen'), undated)}
            ${!open.length ? `<p class="small" style="margin:12px 0 0">${tr`Nicio sarcină deschisă.`}</p>` : ''}
            ${done.length ? `<details class="tdone"><summary>${tr`Gata`} <span>${num(done.length)}</span></summary>${done.map(taskRow).join('')}</details>` : ''}</div>
          ${H && H.ok ? `<div class="card mt"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${H.here ? tr`Istoric` : tr`Istoricul departamentului ${esc(H.dept)}`}</h3><button type="button" class="btn small ghost" id="thist">${tr`Tot istoricul`}</button></div>
            <div class="hlist">${H.items.slice(0, 5).map(histRow).join('') || `<p class="small" style="margin:8px 0 0">${tr`Nimic încă.`}</p>`}</div></div>` : ''}
        </div>
        <div class="tside">
          ${pend.length ? `<div class="card tpend"><h3 style="margin:0">${tr`Cereri deschise`}</h3>${pend.map((x) => `<div class="preq"><div class="grow"><b>${esc(x.title)}</b>${x.link ? ` <a class="tiny" href="${esc(x.link)}">${tr`Vezi`}</a>` : ''}
              ${x.change && x.change.after ? `<div class="delta">${x.change.before ? `<span class="was">${esc(x.change.before)}</span><span class="arr">→</span>` : ''}<span class="now">${esc(x.change.after)}</span></div>` : ''}
              <div class="tiny">${esc([first(x.from && x.from.name), x.can_decide ? '' : tr`decide ${first(x.to && x.to.name)}`].filter(Boolean).join(' · '))}${x.note ? ` · „${esc(x.note)}”` : ''}</div></div>
              ${x.can_decide ? `<div class="row" style="gap:4px"><button class="btn small dark" data-pd="${esc(x.id)}|1">${tr`Aprobă`}</button><button class="btn small" data-pd="${esc(x.id)}|0">${tr`Refuză`}</button></div>` : ''}</div>`).join('')}</div>` : ''}
          ${money ? `<div class="${pend.length ? 'mt' : ''}">${money}</div>` : ''}
          <div class="card ${money || pend.length ? 'mt' : ''}"><h3 style="margin:0">${tr`Decizii`}</h3>
            <div class="declist">${r.decisions.map(decRow).join('') || `<p class="small" style="margin:8px 0 0">${tr`Nicio decizie încă. O decizie scrisă într-un document, cu blocul „Decizie”, apare aici.`}</p>`}</div></div>
          <div class="card mt"><div class="row between" style="gap:8px"><h3 style="margin:0">${tr`Documente`}</h3>${r.can.member || r.can.manage ? `<button class="btn small" id="tdoc">${tr`+ Pagină`}</button>` : ''}</div>
            <div class="tdocs">${r.docs.map((x) => `<a href="#/docs/${esc(x.id)}">${icon(x.icon || (x.kind === 'database' ? 'table' : 'doc'), 16)}<span class="grow">${esc(x.title || tr('Fără titlu'))}</span><span class="tiny">${esc(day(x.updated_at))}</span></a>`).join('')
              || `<p class="small" style="margin:8px 0 0">${tr`Nicio pagină a echipei.`}</p>`}
            ${r.linked.length ? `<div class="tiny" style="margin:10px 0 4px">${tr`Pagini care trimit aici`}</div>${r.linked.map((x) => `<a href="#/docs/${esc(x.id)}">${icon(x.icon || 'doc', 16)}<span class="grow">${esc(x.title || tr('Fără titlu'))}</span></a>`).join('')}` : ''}</div></div>
          <div class="card mt"><h3 style="margin:0">${tr`Oameni`}</h3>
            <div class="tpeople">${mem.map((m) => `<button type="button" class="tp-r" data-person="${esc(m.id)}">${av({ id: m.id, name: m.name }, 'sm')}<div class="grow"><b>${esc(first(m.name))}</b>${m.lead ? ` <span class="chip">${tr`lider`}</span>` : ''}
                <div class="tiny">${esc([m.title || ROLE_SHORT[m.role] || ROLE_RO[m.role], !m.here ? m.team : null, m.telegram ? 'Telegram' : null].filter(Boolean).join(' · '))}</div></div>
                <span class="tiny ${m.late ? 'warn-ink' : ''}">${m.open ? esc(ro(m.open, 'deschisă', 'deschise')) : '—'}</span></button>`).join('')}</div></div>
          ${teamTelegramHtml(r)}
          ${r.subteams.length ? `<div class="card mt"><h3 style="margin:0">${tr`Sub-echipe`}</h3><div class="tdocs">${r.subteams.map((x) => `<a href="#/e/${esc(slug)}/echipe/${esc(x.id)}">${icon('people', 16)}<span class="grow">${esc(x.name)}</span><span class="tiny">${esc(ro(x.open, 'deschisă', 'deschise'))}</span></a>`).join('')}</div></div>` : ''}
        </div>
      </div>`;
    $$('[data-tick]', box).forEach((b) => b.onclick = async () => {
      b.disabled = true;
      const x = await rpc('console_task', { p_session: s.session, p_slug: slug, p_key: b.dataset.tick, p_done: b.dataset.done !== '1', p_assignee: null });
      if (!x.ok) toast(errText(x), 'bad');
      load(true);
    });
    const f = $('#tadd', box);
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const t = $('#ta-t', box).value.trim();
      if (t.length < 3) { toast(tr('Scrie sarcina.'), 'bad'); $('#ta-t', box).focus(); return; }
      const x = await rpc('console_team_task_add', { p_session: s.session, p_team: teamId, p_title: t, p_assignee: $('#ta-w', box).value, p_due: $('#ta-d', box).value || null });
      if (!x.ok) { toast(errText(x), 'bad'); return; }
      toast(tr('Adăugată.'), 'ok'); load(true);
    };
    const nd = $('#tdoc', box);
    if (nd) nd.onclick = () => newDocIn(s, { event: slug, team: teamId });
    wireTeamTelegram(box, s, teamId, () => load(true));
    $$('[data-prop]', box).forEach((b) => b.onclick = () => proposeStep(s, slug, r.tasks.find((t) => t.key === b.dataset.prop), mem, () => load(true)));
    const tpn = $('#tprop-new', box); if (tpn) tpn.onclick = () => proposeTask(s, teamId, mem, () => load(true));
    const th = $('#thist', box); if (th) th.onclick = () => historyModal(s, teamId, H.dept);
    $$('[data-pd]', box).forEach((b) => b.onclick = async () => {
      const [rid, yes] = b.dataset.pd.split('|');
      const x = await rpc('console_request_decide', { p_session: s.session, p_id: rid, p_approve: yes === '1', p_note: null });
      if (!x.ok) return toast(x.error === 'changed_meanwhile' ? tr('Pagina s-a schimbat de la propunere: autorul o poate propune din nou.') : errText(x), 'bad');
      toast(x.status === 'approved' ? tr('Aprobată.') : tr('Refuzată.'), 'ok'); load(true);
    });
    const ts = $('#tb-send', box);
    if (ts) ts.onclick = () => sendDocModal(s, slug, { team: teamId }, (id, c) => { captureToast(c); load(true); });
  };
  const load = async (force) => {
    const [r, B, H] = await Promise.all([rpc('console_team', { p_session: s.session, p_team: teamId }), rpc('console_team_budget', { p_session: s.session, p_team: teamId }),
      rpc('dept_history', { p_session: s.session, p_team: teamId, p_kind: null, p_limit: 12 })]);
    if (!ctx.alive || !box.isConnected) return;
    if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return; }
    const ns = JSON.stringify([r, B, H]);
    if (!force && (ns === sig || (document.activeElement && box.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)))) return;
    sig = ns; draw(r, B, H);
  };
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  await load(true);
  ctx.interval(() => load(false), 15000);
}
