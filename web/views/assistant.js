// The assistant: an AI planner beside every page of the organizer console, for the owner, the event manager, finance and
// the access coordinator (gate staff have a guide in the scanner instead). It knows where you are (the event, the section,
// the step you asked about), writes its answer as it thinks, and ends with proposals you apply in one tap with your own
// rights. What is beyond your role becomes an approval request for the person above you. Nothing changes on its own: the
// database checks every action and writes it to the audit log (migration 011, Edge Function `agent`).
import { rpc, agentStream, esc, num, ro, fmtDate, toast, errText, ICON, $, $$, tr, LOCALE } from '../lib.js';

const ROLE_SHORT = { owner: tr('Proprietar'), manager: 'Manager', finance: tr('Finanțe'), ops: tr('Coordonator'), gate: tr('Poartă') };
const SECTION = { prezentare: tr('Prezentare'), plan: tr('Plan'), bilete: tr('Bilete'), vanzare: tr('Vânzare'), revanzare: tr('Revânzare'), echipa: tr('Echipă'), ture: tr('Ture'), harta: tr('Hartă'),
  acreditari: tr('Acreditări'), poarta: tr('Scanare'), live: 'Live', bani: tr('Bani'), detalii: tr('Setări') };
const first = (n) => String(n || '').split(' ·')[0];
export const SPARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
// the planner may write **bold** or a "## heading": shown as bold, everything else stays escaped plain text
export const rich = (t) => esc(t).replace(/^#{1,4}\s+(.+)$/gm, '<strong>$1</strong>').replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');

// what to ask first: by section on an event, by role at home
const STARTERS = {
  prezentare: [tr('Cum stăm cu vânzarea?'), tr('Ce urmează?')],
  plan: [tr('Ce urmează?'), tr('Cine îmi lipsește din echipă?'), tr('Cum stăm cu vânzarea?')],
  bilete: [tr('E bun prețul la categoria cea mai cerută?'), tr('Ce categorii se vând greu?')],
  vanzare: [tr('Ce mod de vânzare se potrivește?'), tr('Câte invitații să trimit?')],
  revanzare: [tr('Ce plafon de revânzare recomanzi?'), tr('Cum stă revânzarea?')],
  echipa: [tr('Cine îmi lipsește din echipă?'), tr('Unde pun oamenii de la poartă?')],
  poarta: [tr('Câți oameni pe fiecare poartă?'), tr('Cum împart turele?')],
  bani: [tr('Explică-mi încasările'), tr('Cât primesc vânzătorii și când?')],
};
const HOME_STARTERS = {
  owner: [tr('Ce eveniment are nevoie de mine?'), tr('Ce aprobări am?'), tr('Cum stăm cu banii?')],
  manager: [tr('Ce am de făcut azi?'), tr('Care eveniment e în urmă?')],
  finance: [tr('Cum stau încasările pe evenimente?'), tr('Cât plătim vânzătorilor după evenimente?')],
  ops: [tr('Ce am de făcut la intrări?'), tr('Câți oameni îmi lipsesc la poartă?')],
};
const KNOWS = {
  owner: tr('Văd toate evenimentele, aprobările și banii'),
  manager: tr('Știu planul, biletele, vânzarea și echipa'),
  finance: tr('Știu încasările, comisioanele și banii vânzătorilor'),
  ops: tr('Știu intrările, scanerele și posturile'),
};
const TYPE_RO = {
  set_price: tr('Preț'), resale_rules: tr('Revânzare'), sale_mode: tr('Vânzare'), invite_budget: tr('Invitații'), draw_now: tr('Tragere la sorți'),
  step_done: tr('Plan'), step_assign: tr('Plan'), invite_member: tr('Echipă'),
  assign_member: tr('Echipă'), set_post: tr('Post la intrare'), download_report: tr('Raport'),
  set_brief: tr('Brief'), add_step: tr('Plan · pas nou'), set_due: 'Calendar', add_ticket_type: tr('Bilete'), set_waves: tr('Valuri de preț'),
};
const NO_EDIT = ['step_done', 'draw_now', 'download_report'];
const PRIORITY_RO = { fairness: tr('Corectitudine pentru fani'), revenue: tr('Venit'), speed: tr('Vânzare rapidă'), experience: tr('Experiența oamenilor') };
const PHASE_RO = { pregatire: tr('Pregătire'), vanzare: tr('Vânzare'), echipa: tr('Echipa'), ziua: tr('Ziua evenimentului'), dupa: tr('După eveniment') };

// ---------------------------------------------------------------- state: one conversation per event (and one at home)
const st = { s: null, me: null, sid: null, ctx: null, open: false, view: null, inbox: 0, pending: null, threads: new Map() };
const thread = (key) => { if (!st.threads.has(key)) st.threads.set(key, { items: [], options: [], sending: false }); return st.threads.get(key); };

// the person signed in (once per console page); a different login starts with empty conversations
export function assistantAttach(s, me, inbox, ctx) {
  if (st.sid !== s.session) { st.threads.clear(); st.pending = null; }
  st.s = s; st.me = me; st.sid = s.session; st.inbox = inbox || 0;
  ensurePanel();
  $('#asst-fab').hidden = st.open;
  // leaving the console (fan pages, the scanner) puts the assistant away; moving inside the console keeps it open
  ctx.onCleanup(() => { if (location.hash.startsWith('#/gate')) assistantHide(); });
}
export function assistantHide() {
  const p = $('#asst'), f = $('#asst-fab');
  if (p) p.hidden = true;
  if (f) f.hidden = true;
  document.body.classList.remove('asst-on');
}
export function assistantReset() { st.threads.clear(); st.pending = null; st.open = false; st.sid = null; assistantHide(); }

// where the person is: an event (and its section), or home. Called on every page draw; the conversation stays.
export function assistantContext(c) {
  if (!st.me) return;
  const me = st.me;
  c.greeting = c.slug
    ? tr`${KNOWS[me.role] || tr('Știu evenimentul')} la ${c.name}. Întreabă-mă orice: îți pregătesc schimbările, gata de aplicat.`
    : tr`Bună, ${first(me.name)}. ${KNOWS[me.role] || tr('Văd evenimentele tale')}. Te ajut să vezi ce are nevoie de tine.`;
  c.starters = c.slug ? STARTERS[c.section] || STARTERS.plan : HOME_STARTERS[me.role] || [];
  const changed = !st.ctx || st.ctx.key !== c.key || st.ctx.section !== c.section;
  st.ctx = c;
  if (!st.view) return;
  st.view.c = c;
  head();
  if (st.open && (changed || !thread(c.key).items.length)) draw(st.view);
  const p = st.pending;
  if (p && p.key === c.key) { st.pending = null; openAssistant(); send(st.view, p.text, p.focus); }
}

export function openAssistant(ask) {
  if (!st.view || !st.ctx) return;
  st.open = true;
  $('#asst').hidden = false; $('#asst-fab').hidden = true;
  document.body.classList.add('asst-on');
  head(); draw(st.view);
  if (ask) send(st.view, ask);
  else if (window.matchMedia('(min-width: 1100px)').matches) st.view.inp.focus();
}
function closeAssistant() {
  st.open = false;
  $('#asst').hidden = true; $('#asst-fab').hidden = false;
  document.body.classList.remove('asst-on');
}

// "Rezolvă cu asistentul": open the step's place, then ask about it with the step in focus
export function solveStep(slug, t) {
  const sec = !t.section || t.section === 'asistent' ? 'plan' : t.section;
  st.pending = { key: slug, text: tr`Ajută-mă cu pasul „${t.title}”.`, focus: { step: t.key } };
  const target = `#/e/${slug}/${sec}`;
  if (location.hash === target && st.ctx && st.ctx.key === slug) { const p = st.pending; st.pending = null; openAssistant(); send(st.view, p.text, p.focus); }
  else location.hash = target;
}

// the conversation inside a page (planning a new event): same engine, its own thread
export function mountInlineChat(box, c) {
  box.innerHTML = '<div class="card chatcard"></div>';
  const v = makeView($('.chatcard', box));
  v.c = c;
  draw(v);
  return v;
}

function ensurePanel() {
  if ($('#asst')) return;
  document.body.insertAdjacentHTML('beforeend', `
    <button class="asst-fab" id="asst-fab" hidden aria-label="${tr`Deschide asistentul`}">${tr`${SPARK}<span>Asistent</span>`}</button>
    <aside class="asst" id="asst" hidden aria-label="${tr`Asistentul`}">
      <div class="asst-head"><span class="asst-ico">${SPARK}</span>
        <div class="grow"><b>${tr`Asistent`}</b><div class="tiny" id="asst-where"></div></div>
        <a class="chip warn" id="asst-inbox" href="#/" hidden></a>
        <button class="btn small ghost" id="asst-x" aria-label="${tr`Închide asistentul`}">✕</button></div>
      <div class="asst-body" id="asst-body"></div>
    </aside>`);
  st.view = makeView($('#asst-body'));
  $('#asst-fab').onclick = () => openAssistant();
  $('#asst-x').onclick = closeAssistant;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.open && !document.querySelector('.modal-bg')) closeAssistant(); });
}
function head() {
  const c = st.ctx;
  $('#asst-where').textContent = c.slug ? `${c.name} · ${SECTION[c.section] || tr('Plan')}` : tr('Toate evenimentele tale');
  const ib = $('#asst-inbox');
  ib.hidden = !st.inbox;
  ib.textContent = st.inbox === 1 ? tr('1 cerere') : tr`${num(st.inbox)} cereri`;
}

// ---------------------------------------------------------------- a chat view: messages, quick replies, proposals
function makeView(box) {
  box.innerHTML = `<div class="chat a-chat" aria-live="polite"></div><div class="qopts a-q"></div>
    <form class="row chat-in a-form"><input class="grow a-in" placeholder="${tr`Întreabă sau cere o schimbare…`}" autocomplete="off" aria-label="${tr`Mesaj pentru asistent`}" />
      <button class="btn dark a-send" type="submit">${tr`Trimite`}</button></form>
    <p class="tiny a-foot">${tr`Asistentul propune; tu decizi ce se aplică.`}</p>`;
  const v = { box, c: null, chat: $('.a-chat', box), q: $('.a-q', box), inp: $('.a-in', box), btn: $('.a-send', box) };
  $('.a-form', box).onsubmit = (e) => { e.preventDefault(); const t = v.inp.value; v.inp.value = ''; send(v, t); };
  v.q.addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) send(v, b.dataset.q); });
  v.chat.addEventListener('click', (e) => onCard(v, e));
  return v;
}

function draw(v) {
  const th = thread(v.c.key);
  v.chat.innerHTML = (th.items.length ? '' : `<div class="msg ai">${rich(v.c.greeting || '')}</div>`) + th.items.map((it, i) => item(v, it, i)).join('');
  options(v, th.items.length ? th.options : v.c.starters || []);
  v.btn.disabled = th.sending;
  v.chat.scrollTop = v.chat.scrollHeight;
}
function options(v, list) {
  v.q.innerHTML = (list || []).map((o) => `<button class="qopt" data-q="${esc(o)}">${esc(o)}</button>`).join('');
}
function item(v, it, i) {
  if (it.kind === 'me') return `<div class="msg me">${esc(it.text)}</div>`;
  if (it.kind === 'ai') {
    return `<div class="msg ai${it.error ? ' err' : ''}" data-item="${i}">${it.pending && !it.text ? `<span class="typing">${tr`Mă gândesc…`}</span>` : rich(it.text)}${it.pending && it.text ? '<span class="caret"></span>' : ''}</div>`;
  }
  if (it.kind === 'steps') {
    return `<div class="nsteps">${it.steps.map((x) => {
      const href = it.slug ? `#/e/${esc(it.slug)}/${esc(x.section)}` : '';
      return `<${href ? 'a' : 'div'} class="nstep"${href ? ` href="${href}"` : ''}><span class="chip role-${esc(x.role)}">${esc(ROLE_SHORT[x.role] || x.role)}</span>
        <div class="grow"><b>${esc(x.title)}</b><div class="tiny">${esc(x.why)}</div></div>${href ? ICON.arrow : ''}</${href ? 'a' : 'div'}>`;
    }).join('')}</div>`;
  }
  if (it.kind === 'actions') return `<div class="acards">${it.list.map((x, j) => card(v, x, i, j)).join('')}</div>`;
  if (it.kind === 'draft') return draftCard(it, i);
  return '';
}
function paint(v, key, i) {
  if (!v.c || v.c.key !== key) return;
  const el = v.chat.querySelector(`[data-item="${i}"]`);
  const it = thread(key).items[i];
  if (!el || !it) return;
  el.innerHTML = `${rich(it.text)}<span class="caret"></span>`;
  v.chat.scrollTop = v.chat.scrollHeight;
}

// what the planner reads back: the conversation, with what happened to each proposal
function history(th) {
  const out = [];
  th.items.forEach((it, i) => {
    if (it.kind === 'me') out.push({ role: 'user', content: it.text });
    if (it.kind === 'ai' && !it.error && !it.pending && it.text) {
      const acts = th.items.slice(i + 1).find((x, k, arr) => x.kind === 'actions' && !arr.slice(0, k).some((y) => y.kind === 'me'));
      const said = acts ? acts.list.filter((x) => x.status !== 'invalid').map((x) => `«${x.a.title}» — ${STATUS_RO[x.status] || tr('propusă')}`).join('; ') : '';
      out.push({ role: 'assistant', content: it.text + (said ? `\n[Propuneri: ${said}]` : '') });
    }
  });
  return out;
}
const STATUS_RO = { new: tr('propusă, neaplicată încă'), applied: tr('aplicată'), requested: tr('cerere de aprobare trimisă'), skipped: tr('lăsată deoparte') };

async function send(v, text, focus) {
  text = String(text || '').trim();
  const c = v.c, key = c.key, th = thread(key);
  if (!text || th.sending) return;
  th.items.push({ kind: 'me', text });
  const ai = { kind: 'ai', text: '', pending: true };
  th.items.push(ai);
  const idx = th.items.length - 1;
  th.sending = true; th.options = [];
  draw(v);
  let raf = 0;
  const body = { messages: history(th), section: c.section, mode: c.mode };
  if (c.slug) body.slug = c.slug;
  if (focus) body.focus = focus;
  const r = await agentStream(st.s.session, body, (d) => {
    ai.text += d;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(v, key, idx); });
  });
  ai.pending = false;
  if (!r.ok) {
    ai.error = true;
    ai.text = errText(r.error ? r : { error: 'agent_unavailable' }) + (c.mode === 'create' ? tr(' Poți completa evenimentul manual.') : '');
  } else {
    ai.text = r.message || ai.text;
    if ((r.next_steps || []).length) th.items.push({ kind: 'steps', steps: r.next_steps, slug: c.slug || null });
    if ((r.actions || []).length) {
      const entry = { kind: 'actions', list: r.actions.map((a) => ({ a, chk: null, status: 'new' })) };
      th.items.push(entry);
      const chk = await rpc('console_action_check', { p_session: st.s.session, p_actions: entry.list.map((x) => x.a) });
      if (chk.ok) chk.actions.forEach((x, j) => { entry.list[j].chk = x; if (!x.ok) entry.list[j].status = 'invalid'; });
      else entry.list.forEach((x) => { x.status = 'invalid'; });
    }
    th.options = r.options || [];
    if (r.type === 'draft' && r.draft && c.onDraft) th.items.push({ kind: 'draft', draft: r.draft, status: 'new' });
  }
  th.sending = false;
  // the person may have moved to another event meanwhile: draw wherever this conversation is shown
  for (const w of [st.view, v]) if (w && w.c && w.c.key === key) draw(w);
}

// ---------------------------------------------------------------- a proposal: now → after, then apply, edit, ask, or not now
function card(v, x, i, j) {
  if (x.status === 'invalid') return '';
  const a = x.a, c = x.chk || {};
  const where = c.event && (!v.c.slug || c.slug !== v.c.slug) ? ` · ${esc(c.event)}` : '';
  const delta = c.after ? `<div class="delta">${c.before ? `<span class="was">${esc(c.before)}</span><span class="arr">→</span>` : ''}<span class="now">${esc(c.after)}</span></div>` : '';
  let foot = '';
  if (x.status === 'applied') {
    foot = `<div class="astat ok">${ICON.check}<span>${esc(x.msg || tr('Aplicat · trecut în jurnal'))}</span></div>`
      + (x.pin ? `<div class="pinbox">${tr`PIN pentru ${esc(first(a.name))}: <b class="mono">${esc(x.pin)}</b>. Dă-i-l pe un canal sigur; îl vezi și în lista echipei.`}</div>` : '');
  } else if (x.status === 'requested') {
    foot = `<div class="astat">${esc(x.msg)}</div>`;
  } else if (x.status === 'skipped') {
    foot = `<div class="astat muted">${tr`Lăsat deoparte`}</div>`;
  } else if (x.asking) {
    foot = `<label class="tiny" for="note-${i}-${j}">${tr`Un cuvânt pentru ${esc(c.approver)} (opțional)`}</label>
      <textarea id="note-${i}-${j}" class="a-note" rows="2" maxlength="300" placeholder="${tr`De ce contează`}"></textarea>
      <div class="acts"><button class="btn small dark" data-do="asksend">${tr`Trimite cererea`}</button><button class="btn small ghost" data-do="askcancel">${tr`Înapoi`}</button></div>`;
  } else if (c.blocked) {
    foot = `<div class="ask-note">${esc(c.blocked)}</div><div class="acts"><button class="btn small ghost" data-do="skip">${tr`Nu acum`}</button></div>`;
  } else if (a.type === 'download_report') {
    foot = `<div class="acts"><button class="btn small dark" data-do="report">${tr`Descarcă CSV`}</button><button class="btn small ghost" data-do="skip">${tr`Nu acum`}</button></div>`;
  } else if (c.allowed) {
    foot = `<div class="acts"><button class="btn small dark" data-do="apply" ${x.busy ? 'disabled' : ''}>${tr`Aplică`}</button>
      ${NO_EDIT.includes(a.type) ? '' : `<button class="btn small" data-do="${x.editing ? 'edited' : 'edit'}">${x.editing ? tr('Gata') : tr('Modifică')}</button>`}
      <button class="btn small ghost" data-do="skip">${tr`Nu acum`}</button></div>`;
  } else {
    foot = `<div class="ask-note">${tr`Nu e în rolul tău: decide ${esc(c.approver || tr('cel de deasupra ta'))}${c.approver_role ? ` (${esc(ROLE_SHORT[c.approver_role] || c.approver_role)})` : ''}.`}</div>
      <div class="acts"><button class="btn small dark" data-do="ask">${tr`Cere aprobare de la ${esc(c.approver || 'manager')}`}</button>
      ${NO_EDIT.includes(a.type) ? '' : `<button class="btn small" data-do="${x.editing ? 'edited' : 'edit'}">${x.editing ? tr('Gata') : tr('Modifică')}</button>`}
      <button class="btn small ghost" data-do="skip">${tr`Nu acum`}</button></div>`;
  }
  return `<div class="acard ${x.status}" data-k="${i}:${j}">
    <div class="atop">${esc(TYPE_RO[a.type] || tr('Propunere'))}${where}</div>
    <div class="at">${esc(a.title)}</div>
    ${a.why ? `<div class="small">${esc(a.why)}</div>` : ''}
    ${delta}
    ${x.editing ? `<div class="aedit">${editor(v, a)}</div>` : ''}
    ${x.err ? `<div class="astat bad">${esc(x.err)}</div>` : ''}
    ${foot}</div>`;
}

// "Modifică": the values the person can change before applying
function editor(v, a) {
  const sel = (f, opts, cur) => `<select data-f="${f}">${opts.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const team = v.c.data && v.c.data.event.slug === a.slug ? v.c.data.team.filter((m) => m.assigned || ['owner', 'finance'].includes(m.role)) : [];
  switch (a.type) {
    case 'set_price': return `<label>${tr`Preț nou (€)`}</label><input data-f="price" type="number" min="0" inputmode="numeric" value="${esc(a.price)}" />`;
    case 'resale_rules': return `<label>${tr`Prețul maxim la revânzare`}</label>${sel('cap_pct', [100, 110, 120, 130, 140, 150].map((p) => [p, p === 100 ? tr('Prețul oficial') : tr`${p}% din prețul oficial`]), a.cap_pct)}
      <label class="check"><input type="checkbox" data-f="enabled" ${a.enabled ? 'checked' : ''}/> ${tr`Revânzarea pornită`}</label>`;
    case 'sale_mode': return `<label>${tr`Cum cumpără fanii`}</label>${sel('mode', [['direct', tr('Fără cont')], ['account', tr('Cont obligatoriu')], ['registration', tr('Cont + înscriere + tragere la sorți')]], a.mode)}`;
    case 'invite_budget': return `<label>${tr`Număr total de invitații`}</label><input data-f="budget" type="number" min="0" inputmode="numeric" value="${esc(a.budget)}" />`;
    case 'step_assign': return team.length ? `<label>${tr`Cui îl încredințezi`}</label>${sel('assignee_id', team.map((m) => [m.id, `${first(m.name)} · ${ROLE_SHORT[m.role]}`]), a.assignee_id)}` : '';
    case 'invite_member': return `<label>${tr`Nume`}</label><input data-f="name" value="${esc(a.name)}" /><label>${tr`Unde lucrează`}</label><input data-f="post" value="${esc(a.post || '')}" />`;
    case 'set_post': return `<label>${tr`Post nou`}</label><input data-f="post" value="${esc(a.post)}" />`;
    case 'assign_member': return `<label class="check"><input type="checkbox" data-f="on" ${a.on ? 'checked' : ''}/> ${tr`Lucrează la eveniment`}</label>`;
    case 'set_brief': return `<label>${tr`Pentru cine`}</label><input data-f="audience" value="${esc(a.audience)}" />
      <label>${tr`Ce înseamnă succes`}</label><input data-f="goals" value="${esc(a.goals)}" />
      <label>${tr`Prioritatea`}</label>${sel('priority', Object.entries(PRIORITY_RO), a.priority)}
      <label>${tr`Bugetul de echipă (oameni; 0 = fără)`}</label><input data-f="staff_budget" type="number" min="0" value="${esc(a.staff_budget || 0)}" />`;
    case 'add_step': return `<label>${tr`Pasul`}</label><input data-f="title" value="${esc(a.title)}" />
      <label>${tr`Cine îl face`}</label>${sel('role', Object.entries(ROLE_SHORT), a.role)}
      <label>${tr`Faza`}</label>${sel('phase', Object.entries(PHASE_RO), a.phase)}
      <label>${tr`Termen`}</label><input data-f="due" type="date" value="${esc(a.due || '')}" />`;
    case 'set_due': return `<label>${tr`Termen`}</label><input data-f="due" type="date" value="${esc(a.due)}" />`;
    case 'add_ticket_type': return `<label>${tr`Nume`}</label><input data-f="name" value="${esc(a.name)}" />
      <label>${tr`Preț (€)`}</label><input data-f="price" type="number" min="0" value="${esc(a.price)}" />
      <label>${tr`Locuri`}</label><input data-f="capacity" type="number" min="1" value="${esc(a.capacity)}" />
      <label class="check"><input type="checkbox" data-f="addon" ${a.addon ? 'checked' : ''}/> ${tr`Extra (camping, parcare: nu dă intrare singur)`}</label>`;
    case 'set_waves': return `${(a.waves || []).map((w, n) => `<div class="wrow"><label>${tr`Val`}<input data-w="${n}:label" value="${esc(w.label)}" /></label>
        <label>${tr`Preț (€)`}<input data-w="${n}:price" type="number" min="0" value="${esc(w.price)}" /></label>
        <label>${tr`Până la (vândute)`}<input data-w="${n}:until_sold" type="number" min="0" value="${esc(w.until_sold || 0)}" /></label>
        <label>${tr`Până pe`}<input data-w="${n}:until_date" type="date" value="${esc(w.until_date || '')}" /></label></div>`).join('')}
      <div class="tiny">${tr`„Până la” 0 și data goală = fără limită (doar la ultimul val).`}</div>`;
    default: return '';
  }
}

// the planner's event: what it proposes, then the person puts it in the form (where they check and publish) or leaves it
function draftCard(it, i) {
  const d = it.draft, types = d.ticket_types || [];
  const seats = types.reduce((a, t) => a + Number(t.capacity || 0), 0);
  const foot = it.status === 'applied' ? `<div class="tiny ok-ink">${tr`În formular. Verifică și publică.`}</div>`
    : it.status === 'skipped' ? `<div class="tiny">${tr`Lăsat deoparte.`}</div>`
    : `<div class="acts"><button class="btn small dark" data-draft="${i}">${tr`Pune în formular`}</button><button class="btn small ghost" data-draftskip="${i}">${tr`Nu acum`}</button></div>`;
  return `<div class="acards"><div class="acard"><b>${esc(d.name || tr('Eveniment nou'))}</b>
    <div class="tiny">${esc([d.venue, d.starts_at ? fmtDate(d.starts_at) : ''].filter(Boolean).join(' · '))}</div>
    <div class="tiny">${tr`${ro(types.length, 'tip de bilet', 'tipuri de bilete')} · ${num(seats)} locuri`}</div>${foot}</div></div>`;
}
async function recheck(x) {
  const r = await rpc('console_action_check', { p_session: st.s.session, p_actions: [x.a] });
  if (r.ok && r.actions[0] && r.actions[0].ok) x.chk = r.actions[0];
}

async function onCard(v, e) {
  const dr = e.target.closest('[data-draft], [data-draftskip]');
  if (dr) {
    const it = thread(v.c.key).items[Number(dr.dataset.draft ?? dr.dataset.draftskip)];
    if (!it || it.status !== 'new') return;
    if (dr.dataset.draft !== undefined) { it.status = 'applied'; v.c.onDraft(it.draft); } else it.status = 'skipped';
    return draw(v);
  }
  const b = e.target.closest('[data-do]');
  if (!b) return;
  const el = b.closest('[data-k]');
  const [i, j] = el.dataset.k.split(':').map(Number);
  const it = thread(v.c.key).items[i];
  const x = it && it.list && it.list[j];
  if (!x) return;
  const redraw = () => { const n = v.chat.querySelector(`[data-k="${i}:${j}"]`); if (n) n.outerHTML = card(v, x, i, j); };
  const op = b.dataset.do;
  x.err = null;
  if (op === 'skip') { x.status = 'skipped'; x.editing = false; return redraw(); }
  if (op === 'edit') { x.editing = true; return redraw(); }
  if (op === 'edited') {
    $$('[data-f]', el).forEach((f) => {
      const k = f.dataset.f;
      x.a[k] = f.type === 'checkbox' ? f.checked : f.type === 'number' || k === 'cap_pct' ? Number(f.value) : f.value;
    });
    $$('[data-w]', el).forEach((f) => {
      const [n, k] = f.dataset.w.split(':');
      x.a.waves[Number(n)][k] = f.type === 'number' ? Number(f.value) : f.value;
    });
    x.editing = false;
    await recheck(x);
    // the card, the request and the audit line now describe the person's version, not the assistant's
    // (a new step's title is the step itself: it stays)
    if (x.chk && x.chk.after && x.a.type !== 'add_step') { x.a.title = `${TYPE_RO[x.a.type] || tr('Schimbare')}: ${x.chk.after}`.slice(0, 90); x.a.why = tr('Varianta ta, modificată din propunerea asistentului.'); }
    return redraw();
  }
  if (op === 'ask') { x.asking = true; redraw(); const n = v.chat.querySelector(`#note-${i}-${j}`); if (n) n.focus(); return; }
  if (op === 'askcancel') { x.asking = false; return redraw(); }
  if (op === 'asksend') {
    b.disabled = true;
    const note = (el.querySelector('.a-note') || {}).value || null;
    const r = await rpc('console_request', { p_session: st.s.session, p_action: x.a, p_note: note });
    x.asking = false;
    if (r.ok) {
      x.status = 'requested';
      x.msg = tr`Cerere trimisă lui ${r.approver}. O urmărești la Acasă, la „Cererile tale”.`;
      toast(tr`Cererea a plecat la ${r.approver}. Trecut în jurnal.`, 'ok');
    } else if (r.error === 'can_apply') { await recheck(x); } else x.err = errText(r);
    return redraw();
  }
  if (op === 'apply') {
    x.busy = true; redraw();
    const r = await rpc('console_apply', { p_session: st.s.session, p_action: x.a });
    x.busy = false;
    if (r.ok) {
      x.status = 'applied'; x.editing = false; x.pin = r.pin || null;
      x.msg = r.invited != null ? tr`Tragere făcută: ${num(r.invited)} invitații noi · trecut în jurnal`
        : r.withdrawn_listings || r.cancelled_orders ? tr`Aplicat · retrase ${num(r.withdrawn_listings)} anunțuri și ${num(r.cancelled_orders)} cereri peste plafon`
        : tr('Aplicat · trecut în jurnal');
      toast(tr('Aplicat și trecut în jurnal.'), 'ok');
      if (v.c.reload) v.c.reload();
    } else if (r.error === 'permission_denied') {
      await recheck(x);
      x.err = tr('Nu e în rolul tău. Poți cere aprobare.');
    } else x.err = errText(r);
    return redraw();
  }
  if (op === 'report') {
    b.disabled = true;
    const d = v.c.data && v.c.data.event.slug === x.a.slug ? v.c.data : await rpc('console_event', { p_session: st.s.session, p_slug: x.a.slug });
    if (!d || !d.event) { x.err = errText(d || {}); return redraw(); }
    downloadReport(d);
    x.status = 'applied'; x.msg = tr('Raport descărcat');
    return redraw();
  }
}

// ---------------------------------------------------------------- the report: what the person already sees, as a CSV
function downloadReport(d) {
  const e = d.event, s = d.sales;
  const cell = (x) => { const t = String(x ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rows = [[tr`Raport · ${e.name}`], [`Generat`, new Date().toLocaleString(LOCALE, { timeZone: 'Europe/Bucharest' })], [],
    [tr('Tip bilet'), tr('Preț actual (€)'), tr('Vândute'), tr('Capacitate'), tr('Valoare la prețul actual (€)')],
    ...d.types.map((t) => [t.name, t.price, t.sold, t.capacity, t.price * t.sold]), [],
    [tr('Încasări din bilete (€)'), s.revenue ?? ''], [tr('Comenzi'), s.orders], [tr('Revânzări între fani'), s.resale_sold],
    [tr('Volumul revânzărilor (€)'), s.resale_volume ?? ''], [tr`Comisionul organizatorului (${e.fee_org_pct}%) (€)`, s.resale_fees_org ?? ''],
    [`Comisionul platformei (${e.fee_platform_pct}%) (€)`, s.resale_fees_platform ?? ''], [tr('De plătit vânzătorilor după eveniment (€)'), s.seller_payouts ?? ''],
    [tr('Intrați pe poartă'), s.checked_in]];
  const csv = '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = tr`raport-${e.slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
