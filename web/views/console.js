// The organizer console: one workspace for a 250-seat night and a 138.000-pass festival.
// Home lists what the person signed in has to do and their events. Every event opens on its overview; its sections follow
// the member's role and the events they work on, and the database checks every action again.
import { rpc, esc, eur, eurc, num, ro, fmtDate, fmtTime, fmtWhen, mmss, now, toast, errText, modal, qrSvg, evStyle, ROLE_RO, ICON, $, $$, tr, LOCALE, raw, trd, lang, setLang } from '../lib.js';
import { assistantAttach, assistantContext, assistantHide, assistantReset, openAssistant, solveStep, mountInlineChat, SPARK } from './assistant.js';
import * as pc from './platform-console.js';
import { epsTickets, sourceCard } from './eps.js';
import * as docs from './docs.js';
import * as teams from './teams.js';
import * as budget from './budget.js';
import * as papers from './papers.js';
import * as show from './show.js';
import * as partners from './partners.js';
import * as bank from './bank.js';
import * as crew from './crew.js';
import * as lineup from './lineup.js';
import * as production from './production.js';
import { icon } from './docs-icons.js';
import * as people from './people.js';

const KEY = 'nt_staff';
const getSession = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };

// Event times are entered and shown in Romanian time, whatever the viewer's own time zone.
const TZ = 'Europe/Bucharest';
const toRoInput = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)).replace(' ', 'T');
const fromRoInput = (v) => {
  const asUtc = new Date(`${v}:00Z`);
  const offset = new Date(`${toRoInput(asUtc.toISOString())}:00Z`) - asUtc;
  return new Date(asUtc - offset).toISOString();
};

const SCALE = { small: [tr('Mic'), tr('sub 1.000 de locuri')], medium: [tr('Mediu'), tr('1.000–20.000 de locuri')], large: [tr('Mare'), tr('peste 20.000 sau cerere mare')] };
// what each size brings when the event is created (as _size_def in migration 012; the database decides after publishing)
const SIZE = {
  small: { onsale: 'direct', cap: 100, max: 6, setup: tr('Vânzare directă, fără cont; revânzare la prețul oficial; 8 pași în plan.') },
  medium: { onsale: 'direct', cap: 120, max: 4, setup: tr('Coadă la start cu ordine trasă la sorți; revânzare plafonată la 120%; 11 pași în plan.') },
  large: { onsale: 'registration', cap: 120, max: 4, setup: tr('Cont verificat, înscriere și tragere la sorți; revânzare plafonată la 120%; 13 pași în plan.') },
};
const PRI_RO = { fairness: tr('Corectitudine pentru fani'), revenue: tr('Venit'), speed: tr('Vânzare rapidă'), experience: tr('Experiența oamenilor') };
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const fmtDay = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
const shortDay = (d) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', timeZone: TZ }).replace('.', '');
const late = (t) => !t.done && t.due_on && t.due_on < today();
const dueChip = (t) => (t.due_on && !t.done ? `<span class="due ${late(t) ? 'late' : ''}">${late(t) ? tr('întârziat · ') : tr('până pe ')}${esc(fmtDay(t.due_on))}</span>` : '');
// who may add a step, for which role: whoever runs the event (any role), the coordinator (coordinator, gate), finance (finance)
const stepRoles = (d, role) => (d.can.run ? ['manager', 'ops', 'gate', 'finance', 'owner'] : role === 'ops' ? ['ops', 'gate'] : role === 'finance' ? ['finance'] : []);
const STATUS = { scheduled: [tr('Programat'), ''], onsale: [tr('În vânzare'), 'ok'], soldout: [tr('Epuizat'), 'dark'], past: [tr('Încheiat'), ''] };
const LIFE = { draft: [tr('Ciornă'), 'warn'], announced: [tr('Anunțat'), ''], on_sale: [tr('În vânzare'), 'ok'], show: [tr('În desfășurare'), 'sun'], closed: [tr('Încheiat'), ''], settled: [tr('Decontat'), ''] };
const statusOf = (e) => (e.lifecycle === 'on_sale' && e.status === 'soldout' ? STATUS.soldout : LIFE[e.lifecycle] || STATUS[e.status] || STATUS.onsale);
const PHASE = { pregatire: tr('Pregătire'), vanzare: tr('Vânzare'), echipa: tr('Echipa'), ziua: tr('Ziua evenimentului'), dupa: tr('După eveniment') };
// an edition's sections, grouped as its tabs, its departments first; a group with more than one section shows them as sub-tabs.
// The departments' own tools (the line-up's, production's, the bars' traders, the partners) open under Departamente.
const GROUPS = [['prezentare', tr('Prezentare'), ['prezentare']],
  ['departamente', tr('Departamente'), ['echipe', 'artisti', 'program', 'advancing', 'calatorii', 'montaj', 'livrari', 'echipamente', 'comercianti', 'sponsori']],
  ['plan', tr('Plan'), ['plan']], ['bani', tr('Buget'), ['buget', 'facturi', 'contracte', 'comenzi', 'banca', 'bani']], ['documente', tr('Documente'), ['documente']],
  ['echipa', tr('Oameni'), ['echipa', 'personal', 'rote']], ['acces', tr('Acces'), ['harta', 'acreditari', 'ture', 'poarta']], ['control', tr('Control'), ['control', 'live']],
  ['bilete', tr('Bilete'), ['bilete', 'vanzare', 'revanzare']], ['detalii', tr('Setări'), ['detalii']]];
const SUB = { echipe: tr('Echipe'), vanzare: tr('Cum cumpără fanii'), revanzare: tr('Revânzare'), bilete: tr('Tipuri și prețuri'), echipa: tr('Echipa ediției'), personal: tr('Personal'), rote: tr('Ture'), ture: tr('Porți'),
  artisti: tr('Artiști'), program: tr('Program'), advancing: tr('Advancing'), calatorii: tr('Călătorii'), montaj: tr('Montaj'), livrari: tr('Livrări'), echipamente: tr('Echipamente'), comercianti: tr('Comercianți'), sponsori: tr('Sponsori'),
  buget: tr('Prezentare'), contracte: tr('Contracte'), comenzi: tr('Comenzi'), facturi: tr('Facturi'), banca: tr('Bancă'), bani: tr('Încasări bilete'), harta: tr('Hartă'), acreditari: tr('Acreditări'), poarta: tr('Scanare'),
  control: tr('Jurnal și zone'), live: tr('Porți și incidente') };
// sections that load their own data or hold a form: the 8-second refresh of the event does not redraw them
const OWN_DATA = ['control', 'banca', 'prezentare', 'harta', 'acreditari', 'ture', 'live', 'detalii', 'documente', 'echipe', 'buget', 'contracte', 'comenzi', 'facturi', 'personal', 'rote',
  'artisti', 'program', 'advancing', 'calatorii', 'montaj', 'livrari', 'echipamente', 'comercianti', 'sponsori'];
const ROLE_SHORT = { owner: tr('Proprietar'), manager: 'Manager', finance: tr('Finanțe'), ops: tr('Coordonator'), gate: tr('Poartă') };
const LEVEL = { owner: 0, manager: 1, finance: 1, ops: 2, gate: 3 };
const first = (name) => String(name || '').split(' ·')[0];
const given = (name) => first(name).split(' ')[0];
const initials = (name) => first(name).split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const roleChip = (r) => `<span class="chip role-${esc(r)}">${esc(ROLE_SHORT[r] || r)}</span>`;
// don't redraw under someone's fingers: a form field in focus or a sheet open
const busy = (box) => !!document.querySelector('.modal-bg')
  || (document.activeElement && box.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName));
const okToast = (r, text) => toast(r.ok ? text : errText(r), r.ok || r.error === 'needs_approval' ? 'ok' : 'bad');

// the sections of an event, for this member (the assistant is a panel beside every section, not a section of its own)
function sectionsFor(can, role, ticketing = 'own', mods = {}) {
  const own = ticketing !== 'eps';
  return [role !== 'gate' && 'prezentare', 'plan', ...(mods.lineup ? ['artisti', 'program', 'advancing', 'calatorii'] : []),
    ...(mods.production ? ['montaj', 'livrari', 'echipamente'] : []), ...(mods.partners ? ['comercianti', 'sponsori'] : []), 'documente', can.site && 'harta', can.tickets && 'bilete', own && can.run && 'vanzare', own && can.resale && 'revanzare',
    can.team && 'echipa', 'echipe', mods.crew && 'personal', mods.crew && 'rote', (can.ops || can.brand_admin) && 'acreditari', (can.ops || can.brand_admin) && 'ture', can.gate && 'poarta',
    (can.ops || can.brand_admin) && 'live', role !== 'finance' && 'control', mods.budget && 'buget', mods.budget_orders && 'contracte', mods.budget_orders && 'comenzi', mods.budget && 'facturi', mods.bank && 'banca', can.money && 'bani', role !== 'gate' && 'detalii'].filter(Boolean);
}
// alerts from the gate reach a coordinator or manager on any console page, not only at home
const seenAlerts = new Set();
let alertsPrimed = '';
async function pollAlerts(s) {
  const r = await rpc('console_requests', { p_session: s.session });
  if (!r.ok) return;
  const fresh = r.inbox.filter((x) => x.kind === 'alert' && !seenAlerts.has(x.id));
  fresh.forEach((x) => seenAlerts.add(x.id));
  if (alertsPrimed === s.session && fresh.length) toast(tr`Alertă de la poartă: ${fresh[0].title}${fresh[0].event ? ` · ${fresh[0].event.name}` : ''}`, 'bad');
  alertsPrimed = s.session;
  const b = $('#inbox-n');
  if (b) { b.textContent = num(r.inbox.length); b.hidden = !r.inbox.length; }
}
// a step is mine when it was given to me, or when it was given to no one and it is my role's
const isMine = (t, me) => (t.assignee ? t.assignee === me.id : t.role === me.role);

// ---------------------------------------------------------------- entry
export async function render(root, params = [], ctx) {
  const s = getSession();
  if (!s) return login(root, params, ctx);
  const [home, desk] = await Promise.all([rpc('console_home', { p_session: s.session }), rpc('console_desk', { p_session: s.session })]);
  people.wirePeople(getSession);
  if (!home.ok) {
    if (home.error === 'not_logged_in') { localStorage.removeItem(KEY); return login(root, params, ctx); }
    root.innerHTML = `<div class="wrap page"><div class="card"><h3>${tr`Consola nu s-a încărcat`}</h3><p class="small">${esc(errText(home))}</p></div></div>`;
    return;
  }
  s.role = home.me.role;
  home.desk = desk.ok ? desk : { depts: [], me: {} };
  const [a, b, c] = params;
  root.innerHTML = frame(home, a || '', a === 'e' ? b : '', a === 'e' ? c || '' : '');
  $$('.ulang [data-lang]', root).forEach((x) => x.onclick = () => { if (x.dataset.lang !== lang) setLang(x.dataset.lang); });
  // sign out: draw the PIN pad once (changing the address already redraws the page)
  $('#out', root).onclick = () => {
    rpc('staff_logout', { p_session: s.session });   // ends the session on the server too (014)
    localStorage.removeItem(KEY);
    assistantReset();
    if (location.hash === '#/') render(root, [], ctx); else location.hash = '#/';
  };
  if (home.can.assistant) { assistantAttach(s, home.me, home.inbox, ctx); wireAsk(); } else assistantHide();
  if (['owner', 'manager', 'ops'].includes(home.me.role)) { pollAlerts(s); ctx.interval(() => pollAlerts(s), 15000); }
  pc.pollNotifs(s); ctx.interval(() => pc.pollNotifs(s), 15000);
  const main = $('#cmain', root);
  if (a === 'e' && b) return eventPage(main, s, b, c || '', ctx, params[3]);
  assistantContext({ key: 'home', mode: 'home', home });
  const invite = (box) => inviteCard(box, s, home);
  if (a === 'docs') return docs.docsPage(main, s, home, b, ctx);
  if (a === 'nou' && home.can.create) return newEventPage(main, s, home);
  if (a === 'echipa' && home.can.people) return pc.peoplePage(main, s, '', invite);
  if (a === 'reguli' && home.can.team) return pc.rulesHub(main, s, (box) => rulesPage(box, s));
  if (a === 'jurnal' && home.can.audit) return pc.auditPage(main, s);
  if (a === 'oameni' && home.can.people) return pc.peoplePage(main, s, b === 'organigrama' ? '' : b || '', invite);
  if (a === 'organizatie' && home.can.org) return pc.orgPage(main, s);
  if (a === 'panou' && home.can.dashboard) return pc.dashboardPage(main, s);
  if (a === 'integrari' && home.can.integrations) return pc.integrationsPage(main, s);
  if (a === 'notificari') return pc.notificationsPage(main, s, ctx);
  return homePage(main, s, home, ctx);
}

// the assistant opens from the side column, the edition's header and a plan step's sheet
let askWired = false;
function wireAsk() {
  if (askWired) return;
  askWired = true;
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-ask]'); if (b) { e.preventDefault(); openAssistant(); } });
}

// sign-in: in the demo, choose a person of a team (uan_demo_people, 041); the owner and real accounts use their PIN
async function login(root, params, ctx) {
  assistantReset();
  const signedIn = (r) => {
    localStorage.setItem(KEY, JSON.stringify({ session: r.session, name: r.name, role: r.role }));
    toast(tr`Bun venit, ${given(r.name)}.`, 'ok');
    render(root, params, ctx);
  };
  const D = await rpc('uan_demo_people', {});
  const demo = !!(D.ok && D.on && D.groups.length);
  let group = 0, pinMode = !demo;
  const draw = () => {
    const e = demo ? D.event : null, g = demo ? D.groups[group] : null;
    root.innerHTML = `<div class="lg">
      <aside class="lg-side">
        <div class="u-mark big" aria-hidden="true">UAN</div>
        <p class="lg-claim">${tr`Planul, bugetul, documentele și oamenii festivalului, pe departamente.`}</p>
        ${e ? `<div class="lg-ev" style="${evStyle(e)}"><span class="dot-ev"></span><div><b>${esc(e.name)}</b><span>${esc(fmtWhen(e.starts_at, e.ends_at))}${e.venue ? ` · ${esc(e.venue)}` : ''}</span></div></div>` : ''}
        <div class="lg-lang">${langSwitch('')}</div>
      </aside>
      <section class="lg-main">
        ${pinMode ? `<div class="lg-pin">
            <h1>${tr`Intră în UAN`}</h1><p class="small" style="margin-top:0">${tr`Intră cu PIN-ul tău de 6 cifre.`}</p>
            <div class="card mt"><div class="pin mono" id="pin">······</div>
              <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-n="${n}">${n}</button>`).join('')}
                <button data-n="c" aria-label="${tr`Șterge`}">⌫</button><button data-n="0">0</button><button data-n="ok" class="go">${tr`Intră`}</button></div></div>
            ${demo ? `<button type="button" class="btn ghost block mt" id="lg-back">${tr`← Alege din echipă`}</button>` : ''}</div>`
        : `<h1>${tr`Cine intră?`}</h1>
          <p class="small" style="margin-top:0">${tr`Conturile demo ale echipei ${esc(e.name)}. Alege departamentul, apoi persoana: vezi UAN cu drepturile și munca ei.`}</p>
          <nav class="lg-depts" aria-label="${tr`Departamente`}">${D.groups.map((x, i) => `<button type="button" data-g="${i}" class="${i === group ? 'on' : ''}">${esc(x.name ? trd(x.name) : tr('Alte roluri'))}<span>${x.people.length}</span></button>`).join('')}</nav>
          <div class="lg-people">${g.people.map((p) => `<button type="button" class="lg-p" data-id="${esc(p.id)}">${people.av(p, 'xl')}
              <span class="grow"><b>${esc(p.name)}</b><span>${esc(p.title || ROLE_RO[p.role] || '')}</span>
              ${p.head ? `<em class="olead">${tr`șef de departament`}</em>` : p.team ? `<em>${esc(trd(p.team))}</em>` : ''}</span>${ICON.arrow}</button>`).join('')}</div>
          <button type="button" class="lg-alt" id="lg-pin">${tr`Ai un PIN? Intră cu PIN-ul`}</button>`}
      </section></div>`;
    $$('.ulang [data-lang]', root).forEach((x) => x.onclick = () => { if (x.dataset.lang !== lang) setLang(x.dataset.lang); });
    if (!pinMode) {
      $$('[data-g]', root).forEach((b) => b.onclick = () => { group = Number(b.dataset.g); draw(); });
      $$('[data-id]', root).forEach((b) => b.onclick = async () => {
        b.disabled = true;
        const r = await rpc('uan_demo_login', { p_staff: b.dataset.id });
        if (!r.ok) { b.disabled = false; toast(errText(r), 'bad'); return; }
        signedIn(r);
      });
      $('#lg-pin', root).onclick = () => { pinMode = true; draw(); };
      return;
    }
    let pin = '';
    const show = () => { $('#pin', root).textContent = (pin.replace(/./g, '●') + '······').slice(0, 6); };
    const submit = async () => {
      const r = await rpc('staff_login', { p_pin: pin });
      if (!r.ok) { toast(errText(r), 'bad'); pin = ''; show(); return; }
      signedIn(r);
    };
    $$('.pad button', root).forEach((b) => b.onclick = () => {
      const n = b.dataset.n;
      if (n === 'c') pin = pin.slice(0, -1); else if (n === 'ok') return submit(); else if (pin.length < 6) pin += n;
      show(); if (pin.length === 6) submit();
    });
    const back = $('#lg-back', root);
    if (back) back.onclick = () => { pinMode = false; draw(); };
  };
  draw();
}

const langSwitch = (cls) => `<div class="lang ulang ${cls}" role="group" aria-label="Limba / Language">${[['ro', 'RO', 'Română'], ['en', 'EN', 'English']] // i18n-ok: each language named in itself
  .map(([k, l, full]) => `<button type="button" data-lang="${k}" class="${k === lang ? 'on' : ''}" aria-pressed="${k === lang}" title="${full}" lang="${k}">${l}</button>`).join('')}</div>`;
// UAN's frame: the organization's pages and the person's events in a side column (a top bar on phones), the page beside it
function frame(home, active, slug = '') {
  const me = home.me;
  // the person's own department and its plan come right after Home; the dashboard, the organization, the group's rules and the
  // integrations page stay reachable by their links, out of the way
  const dk = (home.desk.depts || [])[0];
  const hash = location.hash.replace(/^#\/?/, '');
  const nav = [['', tr('Acasă'), true], dk && [`e/${dk.event.slug}/echipe/${dk.id}`, trd(dk.name), true, 'dept'], dk && [`e/${dk.event.slug}/plan?dept=${dk.id}`, tr('Plan'), true, 'plan'],
    ['docs', tr('Documente'), true], ['oameni', tr('Oameni'), home.can.people], ['jurnal', tr('Jurnal'), home.can.audit]].filter((x) => x && x[2]);
  const on = dk && hash.startsWith(`e/${dk.event.slug}/echipe/${dk.id}`) ? `e/${dk.event.slug}/echipe/${dk.id}`
    : dk && hash.startsWith(`e/${dk.event.slug}/plan`) ? `e/${dk.event.slug}/plan?dept=${dk.id}` : active === 'e' ? '-' : active === 'echipa' ? 'oameni' : active;
  const where = [me.title || ROLE_RO[me.role] || me.role, dk && trd(dk.name)].filter(Boolean).join(' · ');
  const evs = home.events.filter((e) => !['closed', 'settled'].includes(e.lifecycle));
  return `<div class="u-shell">
    <aside class="u-side">
      <div class="u-top">
        <a class="u-mark" href="#/" aria-label="${tr`UAN, acasă`}">UAN</a>
        <div class="u-acts">${langSwitch('u-mob')}${home.can.assistant ? `<button type="button" class="btn small ghost u-mob u-askm" data-ask aria-label="${tr`Deschide asistentul`}">${SPARK}</button>` : ''}${pc.bellHtml(home.unread)}<button class="btn small ghost" id="out">${tr`Ieși`}</button></div>
      </div>
      <nav class="u-nav">${nav.map(([k, label]) => `<a href="#/${k}" class="${on === k ? 'on' : ''}">${label}${k === ''
        ? ` <span class="badge" id="inbox-n" ${home.inbox ? '' : 'hidden'} title="${tr`Cereri care te așteaptă`}">${num(home.inbox || 0)}</span>` : ''}</a>`).join('')}
        ${home.can.assistant ? `<button type="button" class="u-ask" data-ask>${SPARK}<span>${tr`Asistent`}</span></button>` : ''}</nav>
      <div class="u-eds">
        <div class="u-h"><span>${tr`Ediții`}</span>${home.can.create ? `<a href="#/nou" class="${active === 'nou' ? 'on' : ''}" title="${tr`Eveniment nou`}" aria-label="${tr`Eveniment nou`}">+</a>` : ''}</div>
        ${evs.map((e) => `<a href="#/e/${esc(e.slug)}" class="u-ev ${slug === e.slug ? 'on' : ''}" style="${evStyle(e)}"><span class="dot-ev"></span><span class="grow">${esc(e.name)}</span>${e.draft ? `<span class="tiny">${tr`ciornă`}</span>` : ''}</a>`).join('')}
      </div>
      <div class="u-me">
        <button type="button" class="u-who" data-person="${esc(home.desk.me.id || '')}">${people.av({ id: home.desk.me.id, name: me.name }, 'sm')}
        <span class="grow"><b>${esc(first(me.name))}</b><span class="tiny" id="role" title="${esc(where)}">${esc(where)}</span></span></button>
        ${langSwitch('')}
      </div>
    </aside>
    <main class="u-main"><div id="cmain"></div></main></div>`;
}

// ---------------------------------------------------------------- the person's department on Home (console_desk, 041)
// its money, its work, the way to its page, its plan and its tools
function deskCard(x) {
  const slug = x.event.slug, m = x.money, E = (v) => eur(Math.round(Number(v) || 0));
  const env = m ? Number(m.envelope) || 0 : 0, com = m ? Number(m.committed) || 0 : 0;
  const tools = [];
  for (const t of x.tools || []) for (const [k, l] of teams.TOOLS[t] || []) if (!tools.some((y) => y[0] === k)) tools.push([k, l]);
  return `<section class="desk mt" style="${evStyle(x.event)}">
    <div class="desk-h">
      <div class="grow"><div class="desk-k"><span class="dot-ev"></span>${tr`Departamentul tău`} · ${esc(x.event.name)}</div>
        <h2>${esc(trd(x.name))}</h2>
        <div class="tiny">${x.head ? tr`Conduci departamentul` : tr`Șef: ${x.heads.map((p) => `<button type="button" class="plink" data-person="${esc(p.id)}">${esc(p.name)}</button>`).join(', ') || '—'}`}${x.team ? ` · ${tr`echipa`} ${esc(trd(x.team))}` : ''}</div></div>
      <div class="desk-acts"><a class="btn dark" href="#/e/${esc(slug)}/echipe/${esc(x.id)}">${tr`Pagina departamentului`}</a><a class="btn" href="#/e/${esc(slug)}/plan?dept=${esc(x.id)}">${tr`Planul`}</a></div>
    </div>
    <div class="desk-stats">
      <div>${tr`<b>${num(x.open)}</b><span>pași deschiși</span>`}</div>
      <div class="${x.late ? 'late' : ''}">${tr`<b>${num(x.late)}</b><span>întârziați</span>`}</div>
      <div>${tr`<b>${num(x.pages.length)}</b><span>documente</span>`}</div>
      ${m ? `<div class="dk-money">${tr`<b>${E(env - com)}</b><span>rămân de angajat din ${E(env)}</span>`}<div class="bar"><i style="width:${env ? Math.min(100, Math.round((com / env) * 100)) : 0}%"></i></div></div>` : ''}
    </div>
    ${tools.length ? `<div class="desk-tools">${tools.map(([k, l]) => `<a href="#/e/${esc(slug)}/${k}">${l}</a>`).join('')}</div>` : ''}
  </section>`;
}
function deskNext(x) {
  if (!x.next.length) return '';
  return `<h2 class="mt2">${tr`Urmează în ${esc(trd(x.name))}`}</h2><div class="card nlist">${x.next.map((t) => `<a class="orow nrow2" href="#/e/${esc(x.event.slug)}/plan?step=${esc(t.key)}">
      <span class="ndate ${t.due_on && t.due_on < today() ? 'late' : ''}">${t.due_on ? esc(shortDay(t.due_on)) : '—'}</span>
      <div class="grow">${esc(t.title)}<div class="tiny">${t.mine ? tr`tu` : esc(t.who || tr('nimeni încă'))}</div></div></a>`).join('')}
    <a class="tiny nmore" href="#/e/${esc(x.event.slug)}/plan?dept=${esc(x.id)}">${tr`Tot planul departamentului`}</a></div>`;
}
function deskDocs(x) {
  return `<h2 class="mt2">${tr`Documentele departamentului`}</h2><div class="card dkdocs">${x.pages.slice(0, 6).map((p) => `<a class="dkdoc" href="#/docs/${esc(p.id)}"><i>${icon(p.icon || (p.kind === 'database' ? 'table' : 'doc'), 16)}</i>
      <span class="grow"><b>${esc(p.title || tr('Fără titlu'))}</b><span class="tiny">${esc([trd(p.team), p.updated_by].filter(Boolean).join(' · '))}</span></span></a>`).join('')
    || `<p class="small" style="margin:0">${tr`Nicio pagină încă.`}</p>`}
    <a class="tiny nmore" href="#/docs">${tr`Toate documentele`}</a></div>`;
}

// ---------------------------------------------------------------- home: what I have to do, what waits for me, my departments, the editions
function homePage(main, s, home, ctx) {
  let sig = '', filter = 'active';
  const draw = (h) => {
    const me = h.me, evs = h.events;
    const todo = [];
    for (const e of evs) for (const t of e.plan) if (!t.done && isMine(t, me) && !e.draft && !['closed', 'settled'].includes(e.lifecycle)) todo.push({ e, t });
    // the late ones first, then by date; steps without a date keep the plan's order
    todo.sort((x, y) => (x.t.due_on || '9999').localeCompare(y.t.due_on || '9999'));
    const ended = (e) => ['closed', 'settled'].includes(e.lifecycle);
    const lists = { active: evs.filter((e) => !e.draft && !ended(e)), draft: evs.filter((e) => e.draft), past: evs.filter(ended) };
    const lateN = todo.filter(({ t }) => late(t)).length;
    const D = (home.desk.depts || []), dk = D[0];
    const toGo = dk ? Math.round((Date.parse(String(dk.event.starts_at).slice(0, 10)) - Date.parse(today())) / 864e5) : null;
    main.innerHTML = `
      <div class="phead mt"><h1>${tr`Bună, ${esc(given(me.name))}`}</h1>
        <p class="small">${esc([me.title, dk && trd(dk.name), dk && dk.event.name].filter(Boolean).join(' · '))}${dk && toGo > 0 ? tr` · peste ${ro(toGo, 'zi', 'zile')}` : ''}</p></div>
      ${D.map((x) => deskCard(x, h)).join('')}
      <div class="homegrid">
      <div class="hmain">
      <h2>${tr`Ce ai de făcut`} ${todo.length ? `<span class="hcount ${lateN ? 'bad' : ''}">${num(todo.length)}</span>` : ''}</h2>
      ${todo.length ? `<div class="card todo">${todo.slice(0, 8).map(({ e, t }) => `
        <div class="todo-row" style="${evStyle(e)}">
          <a class="todo-link" href="${t.doc ? `#/docs/${esc(t.doc)}?b=${esc(t.block || '')}` : t.custom ? `#/e/${esc(e.slug)}/plan?step=${esc(t.key)}` : `#/e/${esc(e.slug)}/${esc(t.section === 'asistent' ? 'plan' : t.section)}`}">
            <span class="dot-ev"></span>
            <div class="grow"><div class="t">${esc(t.title)}</div>
              <div class="tiny">${esc([e.name, t.team_name].filter(Boolean).join(' · '))}${t.due_on ? ` · ${dueChip(t)}` : ''}${t.progress ? ` · ${esc(t.progress)}` : ''}</div></div>${t.doc ? `<span class="tdoc" title="${tr`Din document`}">${icon('doc', 15)}</span>` : ''}${ICON.arrow}</a></div>`).join('')}
        ${todo.length > 8 ? `<p class="tiny" style="margin:10px 0 4px">${tr`și încă ${num(todo.length - 8)}.`}</p>` : ''}</div>`
        : `<div class="card"><p class="small" style="margin:0">${tr`Nimic de făcut acum.`}</p></div>`}
      ${D.length ? D.map((x) => deskNext(x, me)).join('') : '<div id="myteams"></div>'}
      ${['gate'].includes(me.role) && lists.active.length ? `<div class="row mt" style="gap:8px">${lists.active.map((e) => `<a class="btn primary" href="#/gate/${esc(e.slug)}">${tr`Scanner · ${esc(e.name)}`}</a>`).join('')}</div>` : ''}
      </div>
      <div class="hside"><div id="reqs"></div>${D.map(deskDocs).join('')}</div>
      </div>
      ${D.length && lists.active.length <= 1 && !lists.draft.length ? '' : `<div class="row between mt2" style="gap:8px;flex-wrap:wrap;align-items:center"><h2 style="margin:0">${tr`Ediții`}</h2>
        <div class="row" style="gap:6px;flex-wrap:wrap">${[['active', tr('Active')], ['draft', tr('Ciorne')], ['past', tr('Încheiate')]].filter(([k]) => k === 'active' || lists[k].length)
          .map(([k, l]) => `<button class="chipbtn ${filter === k ? 'on' : ''}" data-f="${k}">${l} <span class="tiny">${num(lists[k].length)}</span></button>`).join('')}</div></div>
      <div class="ecards mt">${lists[filter].map(eventCard).join('') || `<div class="card"><p class="small" style="margin:0">${tr`Nicio ediție aici.`}</p></div>`}</div>`}`;
    $$('[data-f]', main).forEach((b) => b.onclick = () => { filter = b.dataset.f; draw(h); });
    requests();
    if ($('#myteams', main)) teams.myTeams($('#myteams', main), s);
  };
  // what waits for me (approvals, alerts from the gate) and what I asked for
  let rsig = '';
  const requests = async () => {
    const r = await rpc('console_requests', { p_session: s.session });
    const box = $('#reqs', main);
    if (!box || !r.ok || !ctx.alive) return;
    const ns = JSON.stringify(r);
    if (ns === rsig && box.childElementCount) return;
    rsig = ns;
    const b = $('#inbox-n');
    if (b) { b.textContent = num(r.inbox.length); b.hidden = !r.inbox.length; }
    box.innerHTML = requestsHtml(r) || `<h2>${tr`Te așteaptă`}</h2><div class="card"><p class="small" style="margin:0">${tr`Nicio cerere deschisă.`}</p></div>`;
    $$('[data-dec]', box).forEach((btn) => btn.onclick = async () => {
      btn.disabled = true;
      const [id, how] = btn.dataset.dec.split(':');
      const x = await rpc('console_request_decide', { p_session: s.session, p_id: id, p_approve: how === 'yes', p_note: null });
      if (!x.ok) toast(errText(x), 'bad');
      else if (x.status === 'approved' && x.pin) modal(`<h3>${tr`Aprobat`}</h3><p class="small">${tr`PIN-ul de acces al noului membru:`}</p>
        <div class="pin mono center">${esc(x.pin)}</div><p class="tiny">${tr`Trimite-l pe un canal sigur.`}</p><button class="btn primary block mt" data-close>${tr`Gata`}</button>`);
      else toast(x.status === 'approved' ? tr('Aprobat și aplicat.') : x.status === 'declined' ? tr('Refuzat.') : x.status === 'done' ? tr('Preluat.') : errText(x), x.status === 'failed' ? 'bad' : 'ok');
      rsig = ''; requests();
    });
  };
  sig = JSON.stringify({ ...home, server_now: 0 });
  draw(home);
  ctx.interval(async () => {
    const h = await rpc('console_home', { p_session: s.session });
    if (!ctx.alive || !h.ok || busy(main)) return;
    const ns = JSON.stringify({ ...h, server_now: 0 });
    if (ns !== sig) { sig = ns; draw(h); } else requests();
  }, 10000);
}

const REQ_STATUS = { open: [tr('Așteaptă'), 'warn'], approved: [tr('Aprobată'), 'ok'], declined: [tr('Refuzată'), 'bad'], failed: [tr('Nereușită'), 'bad'], done: [tr('Preluată'), 'ok'] };
const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 1 ? tr('acum') : m < 60 ? tr`acum ${m} min` : m < 1440 ? tr`acum ${Math.round(m / 60)} h` : fmtDay(iso); };
function requestsHtml(r) {
  const row = (x) => `<div class="req ${x.kind}" style="${evStyle(x.event || {})}">
      <span class="avatar sm">${esc(initials(x.from && x.from.name))}</span>
      <div class="grow">
        <div><b>${esc(first(x.from && x.from.name))}</b> <span class="tiny">${x.kind === 'alert' ? tr('alertă de la poartă · ') : ''}${esc(x.event ? x.event.name : '')} · ${esc(ago(x.created_at))}</span></div>
        <div class="rt">${esc(x.title)}${x.link ? ` <a class="tiny" href="${esc(x.link)}">${tr`Vezi`}</a>` : ''}</div>
        ${x.change && x.change.after ? `<div class="delta">${x.change.before ? `<span class="was">${esc(x.change.before)}</span><span class="arr">→</span>` : ''}<span class="now">${esc(x.change.after)}</span></div>` : ''}
        ${x.note ? `<div class="small">„${esc(x.note)}”</div>` : ''}
      </div>
      <div class="req-acts">${x.kind === 'alert' ? `<button class="btn small dark" data-dec="${esc(x.id)}:yes">${tr`Am preluat`}</button>`
        : `<button class="btn small dark" data-dec="${esc(x.id)}:yes">${tr`Aprobă`}</button><button class="btn small ghost" data-dec="${esc(x.id)}:no">${tr`Refuză`}</button>`}</div></div>`;
  const sent = r.sent.filter((x) => x.kind === 'approval' || x.status === 'open').slice(0, 5);
  if (!r.inbox.length && !sent.length) return '';
  return `${r.inbox.length ? `<h2>${tr`Te așteaptă <span class="badge">${num(r.inbox.length)}</span>`}</h2>
      <div class="card reqs">${r.inbox.map(row).join('')}</div>` : `<h2>${tr`Te așteaptă`}</h2><div class="card"><p class="small" style="margin:0">${tr`Nimic de aprobat.`}</p></div>`}
    ${sent.length ? `<h3 class="phase">${tr`Cererile tale`}</h3><div class="card reqs">${sent.map((x) => `<div class="req mine">
        <div class="grow"><div class="rt">${esc(x.title)}</div>
          <div class="tiny">${tr`${esc(x.event ? x.event.name : '')} · către ${esc(first(x.to && x.to.name))} · ${esc(ago(x.created_at))}${x.decided_by ? ` · ${esc(first(x.decided_by))}` : ''}`}</div></div>
        <span class="chip ${REQ_STATUS[x.status][1]}">${REQ_STATUS[x.status][0]}</span></div>`).join('')}</div>` : ''}`;
}

// an edition on Home: when, its state, the way to it
function eventCard(e) {
  const open = e.plan.filter((t) => !t.done), lateN = open.filter(late).length, st = statusOf(e);
  const ended = ['closed', 'settled'].includes(e.lifecycle);
  const toGo = Math.round((Date.parse(String(e.starts_at).slice(0, 10)) - Date.parse(today())) / 864e5);
  return `<a class="ecard" href="#/e/${esc(e.slug)}" style="${evStyle(e)}">
    <div class="row between" style="gap:8px"><span class="tiny">${esc(fmtWhen(e.starts_at, e.ends_at))}</span><span class="chip ${st[1]}">${st[0]}</span></div>
    <h3 style="margin-top:6px">${esc(e.name)}</h3><div class="tiny">${esc(e.venue || '')}</div>
    <div class="ec-nums">${ended ? `<div>${tr`<b>${num(e.checked_in)}</b><span>intrați</span>`}</div>`
      : `<div>${toGo > 0 ? tr`<b>${num(toGo)}</b><span>zile până la ediție</span>` : tr`<b>${e.lifecycle === 'show' ? 'Live' : '—'}</b><span>acum</span>`}</div>
        <div>${tr`<b>${num(open.length)}</b><span>pași deschiși</span>`}</div><div class="${lateN ? 'late' : ''}">${tr`<b>${num(lateN)}</b><span>întârziați</span>`}</div>`}</div>
  </a>`;
}

// ---------------------------------------------------------------- one event: header, tabs, sections
async function eventPage(main, s, slug, section, ctx, sub) {
  let data = null, sig = '';
  const [sec0, query] = section.split('?');
  section = sec0;
  let openStep = new URLSearchParams(query || '').get('step');
  // old links to the assistant's tab open the plan with the assistant beside it
  const openAsk = section === 'asistent';
  if (openAsk) section = 'plan';
  const head = (d) => {
    const e = d.event, st = statusOf(e);
    return `<div class="ev-bar" style="${evStyle(e)}"><span class="dot-ev"></span><div class="grow"><h1>${esc(e.name)}</h1>
        <div class="m">${esc(fmtWhen(e.starts_at, e.ends_at))}${e.venue ? ` · ${esc(e.venue)}` : ''}</div></div><span class="chip ${st[1]}">${st[0]}</span>
        ${d.can.assistant ? `<button type="button" class="btn small ev-ask" data-ask title="${tr`Deschide asistentul`}">${SPARK}<span>${tr`Asistent`}</span></button>` : ''}</div>`;
  };
  const draw = () => {
    const secs = sectionsFor(data.can, s.role, data.ticketing && data.ticketing.ticketing, data.modules || {});
    if (!secs.includes(section)) section = secs[0];
    data.secs = secs;
    // the tabs this person's work needs (console_modules.focus, 041); a tool of their department opens under Departamente
    const M = data.modules || {}, focus = M.focus || null, mineD = M.mine || [];
    const groups = GROUPS.map(([k, l, keys]) => [k, l, keys.filter((x) => secs.includes(x))]).filter((g) => g[2].length && (!focus || focus.includes(g[0])));
    const toolOf = (dept) => (dept.tools || []).find((t) => (teams.TOOLS[t] || []).some(([x]) => x === section));
    const viaDept = section === 'echipe' ? null : (M.depts || []).filter(toolOf).sort((a, b) => Number(mineD.includes(b.id)) - Number(mineD.includes(a.id)))[0];
    let cur = groups.find((g) => g[2].includes(section));
    if (!cur && viaDept) cur = groups.find((g) => g[0] === 'departamente');
    if (!cur) { section = groups[0] ? groups[0][2][0] : section; cur = groups[0]; }
    // under Departamente: the department's tool, with the way back to the department
    let subnav = '';
    if (cur && cur[0] === 'departamente' && viaDept) {
      const tool = toolOf(viaDept);
      subnav = `<nav class="subtabs"><a class="sback" href="#/e/${esc(slug)}/echipe/${esc(viaDept.id)}">${tr`← ${esc(trd(viaDept.name))}`}</a>${teams.TOOLS[tool].filter(([k]) => secs.includes(k))
        .map(([k, l]) => `<a href="#/e/${esc(slug)}/${k}" class="${k === section ? 'on' : ''}">${l}</a>`).join('')}</nav>`;
    } else if (cur && cur[2].length > 1) subnav = `<nav class="subtabs">${cur[2].map((k) => `<a href="#/e/${esc(slug)}/${k}" class="${k === section ? 'on' : ''}">${SUB[k]}</a>`).join('')}</nav>`;
    main.innerHTML = `${head(data)}
      <nav class="tabs c-sec">${groups.map(([k, l, keys]) => `<a href="#/e/${esc(slug)}/${keys[0]}" class="${cur && cur[0] === k ? 'on' : ''}">${l}</a>`).join('')}</nav>
      ${subnav}<div id="seclinks"></div><div id="sec"></div>`;
    const box = $('#sec', main);
    $('#seclinks', main).innerHTML = ['plan', 'echipe', 'documente', 'prezentare'].includes(section) ? '' : teams.linkedStrip(data.links, section);
    const reload = () => load(true);
    ({ prezentare: (b, s2, d2) => overviewSec(b, s2, d2, ctx), detalii: settingsSec, plan: planSec, bilete: ticketsSec, vanzare: saleSec, revanzare: resaleSec, echipa: teamSec,
       poarta: gateSec, bani: moneySec, harta: pc.siteSec, acreditari: pc.credSec, ture: (b, s2, d2) => pc.shiftSec(b, s2, d2),
       live: (b, s2, d2, r2, c2) => pc.liveSec(b, s2, d2, c2), documente: (b, s2, d2) => docs.eventDocs(b, s2, d2.event.slug),
       echipe: (b, s2, d2) => (sub ? teams.teamPage(b, s2, d2, sub, ctx) : teams.teamsSec(b, s2, d2, ctx)),
       buget: (b, s2, d2) => budget.budgetSec(b, s2, d2), comenzi: (b, s2, d2) => budget.ordersSec(b, s2, d2), facturi: (b, s2, d2) => papers.invoicesSec(b, s2, d2), control: (b, s2, d2) => show.controlSec(b, s2, d2, ctx), banca: (b, s2, d2) => bank.bankSec(b, s2, d2), contracte: (b, s2, d2) => papers.contractsSec(b, s2, d2),
       personal: (b, s2, d2) => crew.crewSec(b, s2, d2, ctx), rote: (b, s2, d2) => crew.rotaSec(b, s2, d2, ctx),
       artisti: (b, s2, d2) => lineup.artistsSec(b, s2, d2, ctx), program: (b, s2, d2) => lineup.programSec(b, s2, d2, ctx), advancing: (b, s2, d2) => lineup.advancingSec(b, s2, d2, ctx),
       calatorii: (b, s2, d2) => lineup.travelSec(b, s2, d2), montaj: (b, s2, d2) => production.buildSec(b, s2, d2, ctx), livrari: (b, s2, d2) => production.deliveriesSec(b, s2, d2, ctx),
       echipamente: (b, s2, d2) => production.equipmentSec(b, s2, d2, ctx), comercianti: (b, s2, d2) => partners.tradersSec(b, s2, d2, ctx), sponsori: (b, s2, d2) => partners.sponsorsSec(b, s2, d2, ctx) })[section](box, s, data, reload, ctx);
    // opened from a link to a step: its sheet
    if (openStep && section === 'plan') {
      const st = data.plan.find((x) => x.key === openStep);
      openStep = null;
      history.replaceState(null, '', `#/e/${slug}/plan`);
      if (st) stepModal(s, data, st, reload);
    }
    if (section === 'bani') pc.statementCard(box, s, data);
    // the assistant beside the page knows the event, the section and the latest numbers; its conversation stays
    if (data.can.assistant) assistantContext({ key: slug, slug, name: data.event.name, section, data, reload, mode: 'event' });
  };
  const load = async (force) => {
    const [r, tk, lk, md] = await Promise.all([rpc('console_event', { p_session: s.session, p_slug: slug }), rpc('console_ticketing', { p_session: s.session, p_slug: slug }),
      rpc('uan_links', { p_session: s.session, p_slug: slug }), rpc('console_modules', { p_session: s.session, p_slug: slug })]);
    if (!ctx.alive) return;
    if (r.ok) { r.ticketing = tk.ok ? tk : null; r.links = lk.ok ? lk : null; r.modules = md.ok ? md : {}; }
    if (!r.ok) {
      main.innerHTML = `<div class="card mt"><h3>${tr`Nu ai acces la acest eveniment`}</h3><p class="small">${tr`Cere-i celui care conduce evenimentul să te adauge în echipă.`}</p>
        <a class="btn mt" href="#/">${tr`Înapoi`}</a></div>`;
      return;
    }
    const ns = JSON.stringify({ ...r, server_now: 0 });
    if (!force && (ns === sig || busy(main) || OWN_DATA.includes(section))) return;
    sig = ns; data = r; draw();
  };
  await load(true);
  if (openAsk && data && data.can.assistant) openAssistant();
  ctx.interval(() => load(false), 8000);
}

// ---------------------------------------------------------------- overview: the edition at a glance, around its departments
// the budget as approved and spent, each department's money and work, what waits for the person, what comes next, the tickets in one card
async function overviewSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const slug = d.event.slug, mods = d.modules || {};
  const [B, R, O] = await Promise.all([mods.budget ? rpc('console_budget', { p_session: s.session, p_slug: slug }) : null, rpc('console_requests', { p_session: s.session }),
    d.can.run || d.can.money ? rpc('console_event_overview', { p_session: s.session, p_slug: slug }) : null]);
  if (!box.isConnected) return;
  const T = today(), money = B && B.ok;
  const D = teams.deptSummary(d, money ? B : null);
  const open = d.plan.filter((t) => !t.done), lateN = open.filter(late).length;
  const next = open.filter((t) => t.due_on && t.due_on >= T).sort((a, b) => a.due_on.localeCompare(b.due_on)).slice(0, 7);
  const mine = R && R.ok ? R.inbox.filter((x) => x.event && x.event.name === d.event.name) : [];
  const P = money ? B.plan : null, tot = money ? B.departments.reduce((a, x) => ({ env: a.env + Number(x.envelope), com: a.com + Number(x.committed), paid: a.paid + Number(x.paid), inv: a.inv + Number(x.invoiced) }), { env: 0, com: 0, paid: 0, inv: 0 }) : null;
  const E = (x) => eur(Math.round(Number(x) || 0));
  const tk = O && O.ok ? O.totals : null;
  box.innerHTML = `
    <div class="kpis mt">
      ${money ? `<div class="kpi">${tr`<b>${E(tot.env)}</b><span>${P ? tr`bugetul aprobat` : tr`bugetul, încă neaprobat`}</span>`}</div>
        <div class="kpi">${tr`<b>${E(tot.com)}</b><span>angajat prin comenzi · ${tot.env ? Math.round((tot.com / tot.env) * 100) : 0}%</span>`}</div>
        <div class="kpi">${tr`<b>${E(tot.paid)}</b><span>plătit · ${E(tot.inv)} facturat</span>`}</div>` : ''}
      <div class="kpi ${lateN ? 'bad' : ''}">${tr`<b>${num(open.length)}</b><span>pași deschiși${lateN ? tr` · ${num(lateN)} întârziați` : ''}</span>`}</div>
    </div>
    <div class="ovgrid mt">
      <div class="ovmain">
        <div class="card"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Departamente`}</h3><a class="tiny" href="#/e/${esc(slug)}/echipe">${tr`Toate`}</a></div>
          <div class="dlist">${D.map((x) => teams.deptRow(slug, x)).join('') || `<p class="small" style="margin:8px 0 0">${tr`Niciun departament încă.`}</p>`}</div></div>
        <div class="card mt"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Urmează`}</h3><a class="tiny" href="#/e/${esc(slug)}/plan">${tr`Tot planul`}</a></div>
          ${next.map((t) => `<a class="orow nrow2" href="#/e/${esc(slug)}/plan?step=${esc(t.key)}"><span class="ndate">${esc(shortDay(t.due_on))}</span><div class="grow">${esc(t.title)}
            <div class="tiny">${esc([teams.deptNameOf(d, t.team) || tr('ediție'), t.assignee_name && first(t.assignee_name)].filter(Boolean).join(' · '))}</div></div></a>`).join('')
            || `<p class="small" style="margin:8px 0 0">${tr`Niciun termen în față.`}</p>`}
          ${lateN ? `<p class="tiny warn-ink" style="margin:10px 0 0">${tr`${ro(lateN, 'pas întârziat', 'pași întârziați')}: vezi planul.`}</p>` : ''}</div>
      </div>
      <div class="ovside ${mine.length ? 'has' : ''}">
        <div id="ov-req">${mine.length ? requestsHtml({ inbox: mine, sent: [] }) : `<h3 class="ovh">${tr`Te așteaptă`}</h3><div class="card"><p class="small" style="margin:0">${tr`Nimic de aprobat la ediția asta.`}</p></div>`}</div>
        ${teams.decisionsCard(d.links)}
        ${tk ? `<div class="card mt"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Bilete`}</h3>${(d.secs || []).includes('bilete') ? `<a class="tiny" href="#/e/${esc(slug)}/bilete">${tr`Deschide`}</a>` : ''}</div>
          <div class="bar mt"><i style="width:${tk.capacity ? Math.min(100, Math.round((tk.sold / tk.capacity) * 100)) : 0}%"></i></div>
          <div class="tiny" style="margin-top:6px">${tr`${num(tk.sold)} vândute din ${num(tk.capacity)}`}${O.money && tk.revenue != null ? tr` · ${E(tk.revenue)} încasări` : ''}${tk.checked_in ? tr` · ${num(tk.checked_in)} intrați` : ''}</div></div>` : ''}
      </div>
    </div>`;
  $$('[data-dec]', box).forEach((btn) => btn.onclick = async () => {
    btn.disabled = true;
    const [id, how] = btn.dataset.dec.split(':');
    const x = await rpc('console_request_decide', { p_session: s.session, p_id: id, p_approve: how === 'yes', p_note: null });
    toast(x.ok ? (x.status === 'approved' ? tr('Aprobat și aplicat.') : x.status === 'declined' ? tr('Refuzat.') : tr('Preluat.')) : errText(x), x.ok && x.status !== 'failed' ? 'ok' : 'bad');
    overviewSec(box, s, d, ctx);
  });
}

// ---------------------------------------------------------------- settings: the event's details, its state, its public page
function settingsSec(box, s, d, reload) {
  const e = d.event, can = d.can.run || d.can.brand_admin, dis = can ? '' : 'disabled';
  const url = `${location.origin}/#/e/${e.slug}`;
  box.innerHTML = `
    <div class="card mt"><h3 style="margin:0">${tr`Detalii`}</h3>
      <label for="ed-n">${tr`Nume`}</label><input id="ed-n" value="${esc(raw(e, 'name'))}" maxlength="80" ${dis} />
      <label for="ed-s">${tr`Subtitlu`}</label><input id="ed-s" value="${esc(raw(e, 'subtitle') || '')}" maxlength="120" ${dis} />
      <label for="ed-v">${tr`Locație`}</label><input id="ed-v" value="${esc(raw(e, 'venue') || '')}" maxlength="120" ${dis} />
      <div class="field-row"><div><label for="ed-a">${tr`Început`}</label><input id="ed-a" type="datetime-local" value="${e.starts_at ? esc(toRoInput(e.starts_at)) : ''}" ${dis} /></div>
        <div><label for="ed-b">${tr`Sfârșit`}</label><input id="ed-b" type="datetime-local" value="${e.ends_at ? esc(toRoInput(e.ends_at)) : ''}" ${dis} /></div></div>
      <div class="field-row"><div><label for="ed-g">${tr`Start vânzare`}</label><input id="ed-g" type="datetime-local" value="${e.golive_at ? esc(toRoInput(e.golive_at)) : ''}" ${dis} /></div>
        <div><label for="ed-m">${tr`Bilete de persoană`}</label><input id="ed-m" type="number" min="1" max="${esc(d.rules.max_per_person_max)}" value="${esc(e.max_per_person)}" ${dis} /></div></div>
      <label for="ed-d">${tr`Descriere`}</label><textarea id="ed-d" rows="4" maxlength="1200" ${dis}>${esc(raw(e, 'description') || '')}</textarea>
      ${can ? `<button class="btn primary block mt" id="ed-save">${tr`Salvează`}</button>` : ''}
    </div>
    ${pc.lifecycleCard(d)}
    <div class="card"><h3 style="margin:0">${tr`Pagina publică`}</h3>
      <p class="small mono" style="word-break:break-all">${esc(url)}</p>
      <div class="row" style="gap:6px;flex-wrap:wrap"><a class="btn small" href="#/e/${esc(e.slug)}">${tr`Deschide`}</a><button class="btn small ghost" data-qr>${tr`Cod QR`}</button></div>
      <dl class="bf mt"><dt>${tr`Mărime`}</dt><dd>${esc(SCALE[e.scale][0])} · ${esc(SCALE[e.scale][1])}</dd>
        ${e.brand ? `<dt>Brand</dt><dd>${esc(e.brand.name)}</dd>` : ''}
        ${e.created_by ? `<dt>${tr`Creat de`}</dt><dd>${esc(first(e.created_by))}</dd>` : ''}</dl>
    </div>`;
  $('[data-qr]', box).onclick = () => shareModal(e.slug);
  pc.wireLifecycle(box, s, d, reload);
  const sv = $('#ed-save', box);
  if (sv) sv.onclick = async () => {
    const v = (id) => $(id, box).value;
    if (v('#ed-n').trim().length < 3) { toast(tr('Scrie numele evenimentului.'), 'bad'); return; }
    if (!v('#ed-a')) { toast(tr('Alege data de început.'), 'bad'); return; }
    sv.disabled = true;
    const r = await rpc('console_event_update', { p_session: s.session, p_slug: e.slug, p_patch: {
      name: v('#ed-n'), subtitle: v('#ed-s'), venue: v('#ed-v'), description: v('#ed-d'), max_per_person: v('#ed-m'),
      starts_at: fromRoInput(v('#ed-a')), ends_at: v('#ed-b') ? fromRoInput(v('#ed-b')) : '', golive_at: v('#ed-g') ? fromRoInput(v('#ed-g')) : '' } });
    sv.disabled = false;
    toast(r.ok ? (r.changed ? tr('Salvat.') : tr('Nicio schimbare.')) : errText(r), r.ok ? 'ok' : 'bad');
    if (r.ok && r.changed) reload();
  };
}

// ---------------------------------------------------------------- plan
// one plan for the whole edition; each department sees its own part (the filter), the edition's own steps are under Ediție
const STEP_STATE = { doing: [tr('în lucru'), 'sun'], blocked: ['blocat', 'bad'] };
const planDept = {};
function planSec(box, s, d, reload) {
  const e = d.event, slug = e.slug, me = d.me;
  const secs = d.secs || sectionsFor(d.can, s.role);
  const roles = stepRoles(d, s.role);
  const extra = d.plan_extra || {};
  const tl = (d.links && d.links.teams) || [];
  const depts = tl.filter((t) => !t.parent);
  const deptOf = (t) => teams.deptIdOf(d, t.team) || '';
  // a department head opens on their department's part; whoever runs the edition on all of it
  // opened from a department's page: its part (the address then drops the filter, so the choice stays the person's)
  const q = new URLSearchParams(location.hash.split('?')[1] || '').get('dept');
  if (q !== null) { planDept[slug] = q; history.replaceState(null, '', `#/e/${slug}/plan`); }
  if (!(slug in planDept)) planDept[slug] = d.can.run ? 'all' : (depts.find((x) => tl.some((t) => t.mine && teams.deptIdOf(d, t.id) === x.id)) || {}).id || 'all';
  const f = planDept[slug];
  const inF = (t) => f === 'all' || deptOf(t) === f;
  const T = today(), in14 = new Date(Date.parse(T) + 14 * 864e5).toISOString().slice(0, 10);
  const list = d.plan.filter(inF), open = list.filter((t) => !t.done), done = list.filter((t) => t.done);
  const groups = [[tr('Întârziate'), open.filter(late), 'late'], [tr('În următoarele două săptămâni'), open.filter((t) => t.due_on && t.due_on >= T && t.due_on <= in14)],
    [tr('Mai târziu'), open.filter((t) => t.due_on && t.due_on > in14)], [tr('Fără termen'), open.filter((t) => !t.due_on)]];
  const row = (t) => {
    const x = extra[t.key] || {};
    const canTick = !t.auto && (d.can.run || t.role === s.role || t.assignee === me.id || t.created_by_id === me.id);
    const dn = teams.deptNameOf(d, t.team);
    const meta = [dn && dn !== t.team_name ? `${dn} › ${t.team_name}` : t.team_name || tr('ediție'), t.assignee_name ? first(t.assignee_name) : ROLE_SHORT[t.role] || t.role, t.progress,
      t.done && !t.auto && t.done_by && tr`bifat de ${first(t.done_by)}`, x.comments && x.comments.length && ro(x.comments.length, 'comentariu', 'comentarii')].filter(Boolean);
    return `<div class="task ${t.done ? 'done' : ''}">
      <button class="tick" data-tick="${esc(t.key)}" data-done="${t.done ? 1 : 0}" ${canTick ? '' : 'disabled'}
        aria-label="${t.done ? tr('Debifează') : tr('Bifează')}: ${esc(t.title)}" title="${t.auto ? tr('Se bifează singur, din date') : ''}">${t.done ? ICON.check : ''}</button>
      <div class="grow">
        <div class="tt">${esc(t.title)}${!t.done && x.state ? ` <span class="chip ${STEP_STATE[x.state][1]}">${STEP_STATE[x.state][0]}</span>` : ''}</div>
        <div class="tmeta"><span class="tiny">${meta.map(esc).join(' · ')}</span>${dueChip(t)}</div>
      </div>
      <div class="tacts">${docOf(d, t.doc) ? `<a class="btn small ghost" href="#/docs/${esc(t.doc)}?b=${esc(t.block || '')}" title="${esc(docOf(d, t.doc).title)}">${tr`Pagina`}</a>` : ''}${secs.includes(t.section) && !['plan', 'asistent'].includes(t.section) ? `<a class="btn small ghost" href="#/e/${esc(slug)}/${esc(t.section)}">${tr`Deschide`}</a>` : ''}
        <button class="btn small ghost" data-more="${esc(t.key)}">${tr`Detalii`}</button></div>
    </div>`;
  };
  const cnt = (id) => d.plan.filter((t) => !t.done && (id === 'all' || deptOf(t) === id)).length;
  box.innerHTML = `
    <div class="row mt" style="gap:6px;flex-wrap:wrap">${[['all', tr('Toate')], ['', tr('Ediție')], ...depts.map((x) => [x.id, x.name])].filter(([k]) => k === 'all' || k === f || cnt(k))
      .map(([k, l]) => `<button class="chipbtn ${f === k ? 'on' : ''}" data-pf="${esc(k)}">${esc(l)} <span class="tiny">${num(cnt(k))}</span></button>`).join('')}</div>
    ${f && f !== 'all' ? `<p class="tiny" style="margin:8px 0 0">${tr`Sarcinile noi ale departamentului se adaugă din pagina lui:`} <a href="#/e/${esc(slug)}/echipe/${esc(f)}">${esc((depts.find((x) => x.id === f) || {}).name || '')}</a></p>` : ''}
    <div class="card tasks mt">${groups.map(([label, l, cls]) => (l.length ? `<h4 class="tgh ${cls || ''}">${label}<span>${num(l.length)}</span></h4>${l.map(row).join('')}` : '')).join('')
      || `<p class="small" style="margin:0">${tr`Nimic deschis aici.`}</p>`}
      ${done.length ? `<details class="tdone"><summary>${tr`Gata`} <span>${num(done.length)}</span></summary>${done.map(row).join('')}</details>` : ''}</div>
    ${roles.length && (f === 'all' || f === '') ? `<details class="card mt addstep"><summary><b>${tr`+ Un pas al ediției`}</b></summary>
      <label for="ns-t">${tr`Pasul`}</label><input id="ns-t" placeholder="${tr`Ex: Contract cu firma de pază`}" maxlength="120" />
      <div class="field-row"><div><label for="ns-r">${tr`Responsabil`}</label><select id="ns-r">${roles.map((r) => `<option value="${r}">${esc(ROLE_RO[r])}</option>`).join('')}</select></div>
        <div><label for="ns-d">${tr`Termen`}</label><input id="ns-d" type="date" /></div></div>
      <label for="ns-w">${tr`Notă`}</label><input id="ns-w" maxlength="300" />
      <button class="btn block mt" id="ns-add">${tr`Adaugă`}</button></details>` : ''}`;
  $$('[data-pf]', box).forEach((b) => b.onclick = () => { planDept[slug] = b.dataset.pf; planSec(box, s, d, reload); });
  $$('[data-tick]', box).forEach((b) => b.onclick = async () => {
    b.disabled = true;
    const r = await rpc('console_task', { p_session: s.session, p_slug: slug, p_key: b.dataset.tick, p_done: b.dataset.done !== '1', p_assignee: null });
    if (!r.ok) toast(errText(r), 'bad');
    reload();
  });
  $$('[data-more]', box).forEach((b) => b.onclick = () => stepModal(s, d, d.plan.find((x) => x.key === b.dataset.more), reload));
  const add = $('#ns-add', box);
  if (add) add.onclick = async () => {
    if ($('#ns-t', box).value.trim().length < 3) { toast(tr('Scrie pasul.'), 'bad'); $('#ns-t', box).focus(); return; }
    add.disabled = true;
    // the phase follows the date: before the first day it is preparation, from it the show
    const due = $('#ns-d', box).value;
    const r = await rpc('console_step_add', { p_session: s.session, p_slug: slug, p_step: {
      title: $('#ns-t', box).value, role: $('#ns-r', box).value, phase: due && due >= String(e.starts_at).slice(0, 10) ? 'ziua' : 'pregatire', due, why: $('#ns-w', box).value } });
    add.disabled = false;
    okToast(r, tr('Pas adăugat.'));
    if (r.ok) reload();
  };
}

// a page of the edition the person may open (for a step's source)
const docOf = (d, pid) => (pid && d.links ? d.links.docs.find((x) => x.id === pid) : null);
// one step: who does it, by when, its state and comments; the assistant; removing a step the team added
function stepModal(s, d, t, reload) {
  const slug = d.event.slug, me = d.me, x = (d.plan_extra || {})[t.key] || { comments: [] };
  const canEdit = d.can.run && !t.done;
  const canState = !t.done && (d.can.run || t.role === s.role || t.assignee === me.id || t.created_by_id === me.id);
  const people = d.team.filter((m) => m.assigned || ['owner', 'finance'].includes(m.role));
  modal(`<h3>${esc(t.title)}</h3>
    <p class="tiny" style="margin-top:0">${esc(ROLE_RO[t.role] || t.role)}${t.auto ? tr(' · se bifează singur, din date') : ''}${t.custom && t.created_by ? tr` · adăugat de ${esc(first(t.created_by))}` : ''}</p>
    ${t.why ? `<p class="small">${esc(t.why)}</p>` : ''}
    ${docOf(d, t.doc) ? `<p class="small" style="margin:0 0 8px">${tr`Din`} <a class="xref" href="#/docs/${esc(t.doc)}?b=${esc(t.block || '')}">${esc(docOf(d, t.doc).title)}</a>${t.team_name ? ` · <a class="xref" href="#/e/${esc(slug)}/echipe/${esc(t.team)}">${esc(t.team_name)}</a>` : ''}</p>`
      : t.team_name ? `<p class="small" style="margin:0 0 8px"><a class="xref" href="#/e/${esc(slug)}/echipe/${esc(t.team)}">${esc(t.team_name)}</a></p>` : ''}
    ${teams.linkedStrip(d.links, `plan?step=${t.key}`)}
    ${canEdit ? `<div class="field-row"><div><label for="sm-a">${tr`Responsabil`}</label><select id="sm-a"><option value="">${esc(ROLE_RO[t.role] || t.role)}</option>
        ${people.map((m) => `<option value="${esc(m.id)}" ${t.assignee === m.id ? 'selected' : ''}>${esc(first(m.name))} · ${esc(ROLE_SHORT[m.role])}</option>`).join('')}</select></div>
      <div><label for="sm-d">${tr`Termen`}</label><input id="sm-d" type="date" value="${esc(t.due_on || '')}" /></div></div>` : ''}
    ${canState ? `<label for="sm-s">${tr`Stare`}</label><select id="sm-s"><option value="">${tr`De făcut`}</option>
      <option value="doing" ${x.state === 'doing' ? 'selected' : ''}>${tr`În lucru`}</option><option value="blocked" ${x.state === 'blocked' ? 'selected' : ''}>${tr`Blocat`}</option></select>` : ''}
    <h4 class="mt" style="margin-bottom:4px">${tr`Comentarii`}</h4>
    ${(x.comments || []).map((c) => `<div class="cmt"><b>${esc(first(c.by))}</b> <span class="tiny">${esc(ago(c.at))}</span><div class="small">${esc(c.body)}</div></div>`).join('') || `<p class="tiny">${tr`Niciun comentariu.`}</p>`}
    <label for="sm-c">${tr`Comentariu`}</label><textarea id="sm-c" rows="2"></textarea>
    <button class="btn primary block mt" id="sm-go">${tr`Salvează`}</button>
    ${d.can.assistant && !t.done ? `<button class="btn block" id="sm-ai" style="margin-top:6px">${tr`${SPARK}<span>Întreabă asistentul despre pas</span>`}</button>` : ''}
    ${t.custom && (d.can.run || t.created_by_id === me.id) ? `<button class="btn ghost block" id="sm-rm" style="margin-top:6px">${tr`Scoate pasul`}</button>` : ''}
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`, (m, close) => {
    const ai = $('#sm-ai', m);
    if (ai) ai.onclick = () => { close(); solveStep(slug, t); };
    $('#sm-go', m).onclick = async () => {
      const calls = [];
      const asg = $('#sm-a', m), due = $('#sm-d', m), st = $('#sm-s', m), cm = $('#sm-c', m).value.trim();
      if (asg && asg.value && asg.value !== (t.assignee || '')) calls.push(['console_task', { p_session: s.session, p_slug: slug, p_key: t.key, p_done: null, p_assignee: asg.value }]);
      if (due && (due.value || null) !== (t.due_on || null)) calls.push(['console_step_due', { p_session: s.session, p_slug: slug, p_key: t.key, p_due: due.value || null }]);
      if (st && (st.value || null) !== (x.state || null)) calls.push(['console_step_state', { p_session: s.session, p_slug: slug, p_key: t.key, p_state: st.value }]);
      if (cm) calls.push(['console_step_comment', { p_session: s.session, p_slug: slug, p_key: t.key, p_body: cm }]);
      if (!calls.length) { close(); return; }
      for (const [fn, args] of calls) {
        const r = await rpc(fn, args);
        if (!r.ok) { toast(errText(r), 'bad'); return; }
      }
      close(); toast(tr('Salvat.'), 'ok'); reload();
    };
    const rm = $('#sm-rm', m);
    if (rm) rm.onclick = async () => {
      const r = await rpc('console_step_remove', { p_session: s.session, p_slug: slug, p_key: t.key });
      close(); okToast(r, tr('Pasul a fost scos din plan.')); reload();
    };
  });
}

// ---------------------------------------------------------------- tickets
function ticketsSec(box, s, d, reload) {
  if (d.ticketing && d.ticketing.ticketing === 'eps') return epsTickets(box, s, d, reload);
  const e = d.event, run = d.can.run;
  box.innerHTML = `<div class="card mt">
      <div class="row between" style="gap:8px;flex-wrap:wrap"><h3 style="margin:0">${tr`Tipuri de bilete`}</h3>
        <div class="row" style="gap:6px">${tr`${run ? `<button class="btn small dark" id="t-add">${tr`+ Tip de bilet`}</button>` : ''}<a class="btn small" href="/#/e/${esc(e.slug)}" target="_blank" rel="noopener">Pagina publică</a>`}<button class="btn small ghost" data-qr="${esc(e.slug)}">${tr`Cod QR`}</button></div></div>
      <div class="scroll mt"><table><tr><th>${tr`Tip`}</th><th class="num">${tr`Preț`}</th><th>${tr`Vândute`}</th><th class="num">${tr`Rezervate`}</th>${run ? '<th></th>' : ''}</tr>
        ${d.types.map((t) => `<tr><td><b>${esc(t.name)}</b>${t.addon ? ` <span class="tiny">· ${tr`extra`}</span>` : ''}${t.description ? `<div class="tiny">${esc(t.description)}</div>` : ''}
            ${t.live === false ? `<div class="tiny warn-ink">${tr`Intră în vânzare pe ${esc(fmtDate(t.sale_starts_at))}`}</div>` : ''}
            ${t.waves.length ? `<div class="waves">${wavesLine(t)}</div>` : ''}</td>
          <td class="num">${eur(t.price)}</td>
          <td style="min-width:140px"><div class="bar"><i style="width:${t.capacity ? (t.sold / t.capacity) * 100 : 0}%"></i></div>
            <div class="tiny">${tr`${num(t.sold)} din ${num(t.capacity)}`}</div></td>
          <td class="num">${num(t.held)}</td>
          ${run ? `<td class="tacts"><button class="btn small" data-te="${esc(t.id)}">${tr`Modifică`}</button><button class="btn small" data-wv="${esc(t.id)}">${tr`Valuri`}</button>
            ${t.waves.length ? '' : `<button class="btn small" data-price="${esc(t.id)}" data-name="${esc(t.name)}" data-cur="${t.price}">${tr`Preț`}</button>`}</td>` : ''}</tr>`).join('')}
      </table></div>
      <p class="tiny" style="margin:12px 0 0">${tr`Start vânzare: ${esc(fmtDate(e.golive_at))} · cel mult ${ro(e.max_per_person, 'bilet', 'bilete')} de persoană`}</p>
    </div>
    ${stagesCard(d)}`;
  $$('[data-price]', box).forEach((b) => b.onclick = () => priceModal(s, b.dataset.price, b.dataset.name, b.dataset.cur, reload));
  $$('[data-qr]', box).forEach((b) => b.onclick = () => shareModal(b.dataset.qr));
  $$('[data-wv]', box).forEach((b) => b.onclick = () => wavesModal(s, d.types.find((t) => t.id === b.dataset.wv), reload));
  $$('[data-te]', box).forEach((b) => b.onclick = () => typeModal(s, e, d.types.find((t) => t.id === b.dataset.te), reload));
  const add = $('#t-add', box);
  if (add) add.onclick = () => typeModal(s, e, null, reload);
  sourceCard(box, s, d, reload);
}

// the sale's stages, in order of date: the announcement, the sale start with the types on sale from it, each type planned
// for later, the price waves (wave by wave across the passes, the one on now marked), the end of resale, the event
function stagesCard(d) {
  const e = d.event, sw = d.stages || { waves: [], current_wave: null };
  const t0 = now(), at = (iso) => (iso ? Date.parse(iso) : null), gl = at(e.golive_at), st = at(e.starts_at);
  const price = (v) => eur(v).replace(' ', '\u00a0');   // "279 €" stays on one line
  const items = [];
  const add = (key, title, sub, cls = '') => items.push({ key, title, sub, cls, seq: items.length });
  if (e.announced_at) add(at(e.announced_at), tr('Anunț'), fmtDate(e.announced_at), at(e.announced_at) <= t0 ? 'done' : '');
  const fromStart = d.types.filter((t) => !t.sale_starts_at || at(t.sale_starts_at) <= gl);
  // with no price waves, the sale start itself is "now" while the sale is on
  const saleOn = gl <= t0 && t0 < st && !sw.waves.length;
  add(gl, e.registration_required ? tr('Start vânzare · înscriere și tragere la sorți') : tr('Start vânzare'),
    `${fmtDate(e.golive_at)}${fromStart.length === d.types.length ? tr(' · toate tipurile de bilete') : fromStart.length ? ` · ${fromStart.map((t) => t.name).join(', ')}` : ''}`, saleOn ? 'now' : gl <= t0 ? 'done' : '');
  // a wave starts where the one before it ended on a date (a limit by tickets sold has no date: it keeps the earlier one)
  let from = gl;
  sw.waves.forEach((w) => {
    const cur = sw.current_wave != null && w.ord === sw.current_wave, done = sw.current_wave != null && w.ord < sw.current_wave;
    const lim = w.until_on ? tr`până pe ${fmtDay(w.until_on)}` : w.until_sold ? tr`până la ${num(w.until_sold)} de bilete vândute` : tr('până se epuizează');
    add(from, tr`${w.label || tr`Valul ${w.ord + 1}`} · de la ${price(w.from_price)}`,
      `${lim} · ${w.types.map((x) => `${x.name} ${price(x.price)}`).join(' · ')}`, cur ? 'now' : done ? 'done' : '');
    if (w.until_on) from = Date.parse(`${w.until_on}T21:00:00Z`);   // through midnight, Romanian summer time
  });
  d.types.filter((t) => t.sale_starts_at && at(t.sale_starts_at) > gl).forEach((t) =>
    add(at(t.sale_starts_at), tr`${t.name} intră în vânzare`, `${fmtDate(t.sale_starts_at)} · ${price(t.price)} · ${ro(t.capacity, 'loc', 'locuri')}`, t.live ? 'done' : ''));
  if (e.resale_enabled && e.resale_until) add(at(e.resale_until), tr('Se închide revânzarea oficială'), fmtDate(e.resale_until), at(e.resale_until) <= t0 ? 'done' : '');
  add(st, e.name, fmtWhen(e.starts_at, e.ends_at), st <= t0 ? 'done' : '');
  items.sort((a, b) => a.key - b.key || a.seq - b.seq);
  return `<div class="card">
    <div class="row between" style="gap:8px;flex-wrap:wrap"><h3 style="margin:0">${tr`Etapele vânzării`}</h3>
      ${d.can.run ? `<a class="btn small" href="#/e/${esc(e.slug)}/detalii">${tr`Startul vânzării`}</a>` : ''}</div>
    <ol class="stages mt">${items.map((x) => `<li class="${x.cls}"><b>${esc(x.title)}</b><span>${esc(x.sub)}${x.cls === 'now' ? tr` · <em>acum</em>` : ''}</span></li>`).join('')}</ol>
  </div>`;
}

// "Early bird 30 € · până la 500 vândute → Val 1 35 € · până pe 1 iul. → Final 40 €", the current wave marked
function wavesLine(t) {
  // the wave selling now: the one the database reports, else (every limit passed, or the open-ended last one) the last
  let cur = t.wave ? t.waves.findIndex((w) => (w.label || '') === (t.wave.label || '') && w.price === t.wave.price) : t.waves.length - 1;
  if (cur < 0) cur = t.waves.findIndex((w) => w.price === t.price);
  return t.waves.map((w, i) => {
    const on = i === cur;
    const lim = [w.until_sold ? tr`până la ${num(w.until_sold)} vândute` : '', w.until_date ? tr`până pe ${fmtDay(w.until_date)}` : ''].filter(Boolean).join(', ');
    return `<span class="wv ${on ? 'on' : ''}">${w.label ? `${esc(w.label)} ` : ''}<b>${eur(w.price)}</b>${lim ? ` · ${lim}` : ''}</span>`;
  }).join('<span class="wv-arr">→</span>');
}

// a new ticket type or extra (t = null), or a change to one, with when it goes on sale (empty = with the event's sale start)
function typeModal(s, e, t, reload) {
  const selling = t && t.live !== false && t.sold + t.held > 0;
  modal(`<h3>${t ? esc(t.name) : tr('Tip de bilet nou')}</h3>
    <label for="ty-n">${tr`Nume`}</label><input id="ty-n" value="${esc(t ? raw(t, 'name') : '')}" placeholder="${tr`Ex: Parcare, Camping, Masă VIP`}" maxlength="60" />
    <label for="ty-d">${tr`Descriere`}</label><input id="ty-d" value="${esc(t ? raw(t, 'description') || '' : '')}" maxlength="200" />
    <div class="field-row">${t ? '' : `<div><label for="ty-p">${tr`Preț (€)`}</label><input id="ty-p" type="number" min="0" value="20" /></div>`}
      <div><label for="ty-c">${tr`Locuri`}</label><input id="ty-c" type="number" min="${t ? t.sold + t.held : 1}" value="${t ? t.capacity : 100}" /></div></div>
    ${t ? `<p class="tiny">${tr`Cel puțin ${num(t.sold + t.held)} (vândute sau rezervate).`}</p>`
      : `<label class="check"><input type="checkbox" id="ty-x" /> ${tr`Extra (camping, parcare): nu dă intrare singur`}</label>`}
    <label for="ty-s">${tr`Intră în vânzare`}</label>
    <input id="ty-s" type="datetime-local" value="${t && t.sale_starts_at ? esc(toRoInput(t.sale_starts_at)) : ''}" ${selling ? 'disabled' : ''} />
    <p class="tiny">${selling ? tr('Se vinde deja.') : tr`Gol: odată cu startul vânzării (${esc(fmtDate(e.golive_at))}). Până atunci nu apare pe pagina evenimentului.`}</p>
    <button class="btn primary block mt" id="ty-go">${t ? tr('Salvează') : tr('Adaugă')}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#ty-go', m).onclick = async () => {
      if ($('#ty-n', m).value.trim().length < 2) { toast(tr('Scrie numele.'), 'bad'); return; }
      const sv = $('#ty-s', m).value;
      const patch = { name: $('#ty-n', m).value, description: $('#ty-d', m).value, capacity: $('#ty-c', m).value };
      if (!selling) patch.sale_starts_at = sv ? fromRoInput(sv) : '';
      const r = t
        ? await rpc('console_type_update', { p_session: s.session, p_type: t.id, p_patch: patch })
        : await rpc('console_type_add', { p_session: s.session, p_slug: e.slug, p_type: { ...patch, price: $('#ty-p', m).value, addon: $('#ty-x', m).checked } });
      if (!r.ok) { toast(errText(r), 'bad'); return; }
      close(); toast(t ? tr('Salvat.') : tr('Tip de bilet adăugat.'), 'ok'); reload();
    };
  });
}

// price waves: by tickets sold and/or by date; only the last one may have no limit
function wavesModal(s, t, reload) {
  let rows = t.waves.length ? t.waves.map((w) => ({ label: raw(w, 'label') || '', price: w.price, until_sold: w.until_sold || 0, until_date: w.until_date || '' }))
    : [{ label: 'Early bird', price: Math.max(1, Math.round(t.price * 0.85)), until_sold: Math.min(t.capacity, Math.max(t.sold + 1, Math.round(t.capacity * 0.2))), until_date: '' },
      { label: tr('Final'), price: t.price, until_sold: 0, until_date: '' }];
  modal(`<h3>${tr`Valuri de preț · ${esc(t.name)}`}</h3>
    <p class="tiny" style="margin-top:0">${tr`Fiecare val se încheie după un număr de bilete vândute sau la o dată. Ultimul val nu are limită.`}</p>
    <div id="wv-rows"></div>
    <button class="btn small mt" id="wv-add">${tr`+ Val`}</button>
    <button class="btn primary block mt" id="wv-save">${tr`Salvează`}</button>
    ${t.waves.length ? `<button class="btn ghost block" id="wv-clear" style="margin-top:6px">${tr`Fără valuri (preț fix)`}</button>` : ''}
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    const read = () => { rows = $$('#wv-rows .wrow', m).map((r) => ({ label: $('[data-k="label"]', r).value, price: Number($('[data-k="price"]', r).value),
      until_sold: Number($('[data-k="until_sold"]', r).value) || 0, until_date: $('[data-k="until_date"]', r).value })); };
    const draw = () => {
      $('#wv-rows', m).innerHTML = rows.map((w, i) => `<div class="wrow"><label>${tr`Val`}<input data-k="label" value="${esc(w.label)}" placeholder="${tr`Ex: Early bird`}" /></label>
        <label>${tr`Preț (€)`}<input data-k="price" type="number" min="0" value="${esc(w.price)}" /></label>
        <label>${tr`Până la (vândute)`}<input data-k="until_sold" type="number" min="0" value="${esc(w.until_sold)}" /></label>
        <label>${tr`Până pe`}<input data-k="until_date" type="date" value="${esc(w.until_date)}" /></label>
        <button class="btn small ghost" data-del="${i}" aria-label="${tr`Scoate valul`}">✕</button></div>`).join('');
      $$('[data-del]', m).forEach((b) => b.onclick = () => { read(); rows.splice(Number(b.dataset.del), 1); draw(); });
    };
    draw();
    $('#wv-add', m).onclick = () => { read(); if (rows.length < 5) rows.push({ label: '', price: t.price, until_sold: 0, until_date: '' }); draw(); };
    const save = async (list) => {
      const r = await rpc('console_type_waves', { p_session: s.session, p_type: t.id, p_waves: list });
      if (!r.ok) { toast(r.error === 'bad_request' ? tr('Limitele trebuie să crească de la un val la altul, iar doar ultimul val poate fi fără limită.') : errText(r), 'bad'); return; }
      close(); toast(list.length ? tr`Valuri salvate. Preț acum: ${eur(r.price)}.` : tr('Valuri scoase.'), 'ok'); reload();
    };
    $('#wv-save', m).onclick = () => { read(); save(rows); };
    const c = $('#wv-clear', m);
    if (c) c.onclick = () => save([]);
  });
}

function priceModal(s, typeId, name, cur, done) {
  modal(`<h3>${tr`Preț · ${esc(name)}`}</h3>
    <label for="np">${tr`Preț nou (€)`}</label><input id="np" type="number" inputmode="numeric" min="0" value="${esc(cur)}" />
    <p class="tiny">${tr`Acum: ${eur(cur)}`}</p>
    <button class="btn primary block mt" id="go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#go', m).onclick = async () => {
      const r = await rpc('console_update_price', { p_session: s.session, p_type: typeId, p_price: parseInt($('#np', m).value, 10) });
      close();
      okToast(r, tr('Preț actualizat.'));
      done();
    };
  });
}

function shareModal(slug) {
  const url = slug ? `${location.origin}/#/e/${slug}` : `${location.origin}/`;
  modal(`<h3 class="center">${tr`Pagina evenimentului`}</h3>
    <div class="qr mt" style="max-width:340px">${qrSvg(url, 'L')}</div>
    <p class="center small mono mt" style="word-break:break-all">${esc(url)}</p>
    <button class="btn block mt" data-close>${tr`Închide`}</button>`);
}

// ---------------------------------------------------------------- how fans buy (and the invitation draw, for big events)
const FLAG_RO = {
  disposable_email: tr('Email de unică folosință'),
  new_account: tr('Cont creat chiar acum'),
  many_accounts_network: tr('Multe conturi noi din aceeași rețea'),
  shared_device: tr('Mai multe conturi pe același telefon'),
  blocked_network: tr('Rețea cu multe cereri blocate'),
  turnstile_missing: tr('Fără verificare Turnstile'),
  webdriver: tr('Browser automatizat'), headless: tr('Browser fără ecran'), too_fast: tr('Prea rapid pe pagină'),
  no_interaction: tr('Nicio interacțiune cu pagina'), no_languages: tr('Browser fără limbi'), no_signals: tr('Fără semnale de browser'),
};

function saleSec(box, s, d, reload, ctx) {
  const e = d.event, reg = d.registrations;
  const mode = e.registration_required ? 'registration' : e.requires_account ? 'account' : 'direct';
  const rec = e.scale === 'large' ? 'registration' : 'direct';
  const MODES = [
    ['direct', tr('Fără cont'), tr('Fanii cumpără direct. La start, ordinea din coadă se trage la sorți.'), [false, false]],
    ['account', tr('Cont obligatoriu'), tr('Fiecare cumpără din contul lui; limita de bilete ține pe orice telefon.'), [true, false]],
    ['registration', tr('Înscriere și tragere la sorți'), tr('Fanii se înscriu, tragerea trimite invitații, doar invitații cumpără.'), [true, true]],
  ];
  box.innerHTML = `
    <div class="card mt"><h3 style="margin:0">${tr`Cum cumpără fanii`}</h3>
      <div class="opts3 mt">${MODES.map(([k, t, why]) => `<button class="opt3 ${k === mode ? 'on' : ''}" data-mode="${k}" ${d.can.run ? '' : 'disabled'}>
        ${k === rec ? `<span class="rec">${tr`recomandat`}</span>` : ''}
        <b>${t}</b><div class="small">${why}</div></button>`).join('')}</div>
    </div>
    ${reg ? `<div class="card"><div class="row between" style="gap:8px"><h3 style="margin:0">${tr`Înscrieri și invitații`}</h3><span class="tiny">${tr`tragere automată la ${num(e.draw_every_minutes)} min`}</span></div>
      <div class="stats two mt">
        <div class="stat"><div class="v">${num(reg.registered)}</div><div class="l">${tr`înscrieri`}</div></div>
        <div class="stat"><div class="v">${num(reg.waiting)}</div><div class="l">${tr`așteaptă tragerea`}</div></div>
        <div class="stat good"><div class="v">${num(reg.invited)}</div><div class="l">${tr`invitați din ${num(e.invite_budget)}`}</div></div>
        <div class="stat bad"><div class="v">${num(reg.flagged)}</div><div class="l">${tr`excluși (risc mare)`}</div></div>
        <div class="stat"><div class="v" data-next="${esc(reg.next_draw_at)}">–</div><div class="l">${tr`până la următoarea tragere`}</div></div>
      </div>
      ${d.can.run ? `<button class="btn primary block mt" data-draw="${esc(e.slug)}">${tr`Trage la sorți acum`}</button>
        <div class="field-row mt"><div><label for="bud">${tr`Total invitații`}</label><input id="bud" type="number" min="0" value="${esc(e.invite_budget ?? 0)}" /></div>
          <div><button class="btn block" id="bud-save">${tr`Salvează`}</button></div></div>` : ''}
      <div id="flags"></div></div>` : ''}`;
  $$('[data-mode]', box).forEach((b) => b.onclick = () => {
    const [k, t, , [acct, regOn]] = MODES.find((x) => x[0] === b.dataset.mode);
    if (k === mode) return;
    modal(`<h3>${tr`Schimbi modul de vânzare?`}</h3><p class="small">${esc(e.name)}: <b>${t}</b>. ${regOn ? tr('Doar fanii invitați la tragere vor putea cumpăra.') : acct ? tr('Fanii vor trebui să intre în cont.') : tr('Fanii vor putea cumpăra fără cont.')}</p>
      <button class="btn primary block mt" id="ok">${tr`Schimbă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#ok', m).onclick = async () => {
        const r = await rpc('console_sale_settings', { p_session: s.session, p_slug: e.slug, p_requires_account: acct, p_registration: regOn });
        close(); okToast(r, tr('Mod de vânzare schimbat.')); reload();
      };
    });
  });
  const draw = $('[data-draw]', box);
  if (draw) draw.onclick = async () => {
    draw.disabled = true;
    const x = await rpc('console_registration_draw', { p_session: s.session, p_slug: e.slug });
    okToast(x, tr`Tragere făcută: ${num(x.invited)} invitații noi.`); reload();
  };
  const bud = $('#bud-save', box);
  if (bud) bud.onclick = async () => {
    const x = await rpc('console_registration_settings', { p_session: s.session, p_slug: e.slug, p_budget: parseInt($('#bud', box).value, 10) });
    okToast(x, tr('Salvat.')); reload();
  };
  if (reg) {
    const tick = () => box.querySelectorAll('[data-next]').forEach((el) => { const ms = Date.parse(el.dataset.next) - now(); el.textContent = ms > 0 ? mmss(ms) : tr('acum'); });
    tick(); ctx.interval(tick, 1000);
    rpc('console_registrations', { p_session: s.session }).then((r) => {
      const ev = r.ok && r.events.find((x) => x.slug === e.slug);
      const f = $('#flags', box);
      if (f && ev && ev.flags.length) f.innerHTML = `<h3 class="mt">${tr`Motive de excludere`}</h3><table>${ev.flags.map((x) => `<tr><td>${esc(FLAG_RO[x.flag] || x.flag)}</td><td class="num"><b>${num(x.n)}</b></td></tr>`).join('')}</table>`;
    });
  }
}

// ---------------------------------------------------------------- resale rules and market
async function resaleSec(box, s, d, reload) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const r = await rpc('console_resale', { p_session: s.session });
  const e = r.ok && r.events.find((x) => x.slug === d.event.slug);
  if (!e) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r.ok ? { error: 'event_not_found' } : r))}</p></div>`; return; }
  box.innerHTML = `<div class="card mt">
      <div class="row between"><h3 style="margin:0">${tr`Revânzare`}</h3><span class="chip ${e.enabled ? 'ok' : 'bad'}">${e.enabled ? tr('Pornită') : tr('Oprită')}</span></div>
      <div class="stats two mt">
        <div class="stat"><div class="v">${num(e.trades)}</div><div class="l">${tr`vânzări între fani`}</div></div>
        <div class="stat"><div class="v">${eur(e.volume)}</div><div class="l">${tr`volum`}</div></div>
        ${d.can.money ? `<div class="stat good"><div class="v">${eurc(e.fees_org)}</div><div class="l">${tr`comisionul organizatorului (${num(e.fee_org_pct)}%)`}</div></div>
        <div class="stat"><div class="v">${eurc(e.fees_platform)}</div><div class="l">${tr`comisionul platformei (${num(e.fee_platform_pct)}%)`}</div></div>` : ''}
        <div class="stat"><div class="v">${num(e.listed)}</div><div class="l">${tr`bilete de vânzare acum`}</div></div>
        <div class="stat"><div class="v">${num(e.waiting)}</div><div class="l">${tr`bilete cerute`}</div></div>
      </div>
      ${e.types.some((t) => t.listed || t.waiting || t.last) ? `<div class="scroll mt"><table><tr><th>${tr`Tip`}</th><th class="num">${tr`Oficial`}</th><th class="num">${tr`Maxim`}</th><th class="num">${tr`Cel mai ieftin`}</th><th class="num">${tr`Cea mai bună cerere`}</th><th class="num">${tr`Ultima vânzare`}</th></tr>
        ${e.types.filter((t) => t.listed || t.waiting || t.last).map((t) => `<tr><td>${esc(t.name)}</td><td class="num">${eur(t.official)}</td><td class="num">${eur(t.cap)}</td>
          <td class="num">${t.cheapest ? eur(t.cheapest) : '—'}</td><td class="num">${t.best_bid ? eur(t.best_bid) : '—'}</td><td class="num">${t.last ? eur(t.last) : '—'}</td></tr>`).join('')}</table></div>` : ''}
      <a class="btn small mt" href="#/resale/${esc(e.slug)}">${tr`Vezi piața`}</a>
    </div>
    ${e.can_edit ? `<div class="card"><h3 style="margin:0">${tr`Setări`}</h3>
      <label for="cap">${tr`Preț maxim la revânzare`}</label>
      <select id="cap">${[100, 110, 120, 130, 140, 150].map((v) => `<option value="${v}" ${Number(e.cap_pct) === v ? 'selected' : ''} ${v > d.rules.resale_cap_max ? 'disabled' : ''}>${v === 100 ? tr('Prețul oficial') : tr`${(v / 100).toLocaleString(LOCALE)} × prețul oficial`}</option>`).join('')}</select>
      <p class="tiny" style="margin:6px 0 0">${tr`Regula brandului: cel mult ${num(d.rules.resale_cap_max)}%.`}</p>
      <label class="check"><input type="checkbox" id="on" ${e.enabled ? 'checked' : ''}/> ${tr`Revânzare pornită`}</label>
      <button class="btn block mt" id="save">${tr`Salvează`}</button></div>` : ''}`;
  const sv = $('#save', box);
  if (sv) sv.onclick = async () => {
    const x = await rpc('console_resale_settings', { p_session: s.session, p_slug: e.slug, p_enabled: $('#on', box).checked, p_cap_pct: parseInt($('#cap', box).value, 10) });
    okToast(x, `Salvat.${x.withdrawn_listings || x.cancelled_orders ? tr` Retrase: ${num(x.withdrawn_listings)} anunțuri, ${num(x.cancelled_orders)} cereri.` : ''}`);
    reload();
  };
}

// ---------------------------------------------------------------- the event's team, as a hierarchy
const INVITABLE = { owner: ['manager', 'ops', 'gate'], manager: ['ops', 'gate'], ops: ['gate'] };

function memberRow(m, extra = '') {
  return `<div class="mrow l${LEVEL[m.role] ?? 3}">
    <span class="avatar sm">${esc(initials(m.name))}</span>
    <div class="grow"><div><b>${esc(first(m.name))}</b> ${roleChip(m.role)}</div>
      <div class="tiny">${esc([m.title, m.reports_to && tr`raportează lui ${first(m.reports_to)}`].filter(Boolean).join(' · '))}${m.pin && m.pin !== '••••' ? tr` · PIN <span class="mono">${esc(m.pin)}</span>` : ''}</div></div>
    ${extra}</div>`;
}

function pinModal(name, pin) {
  modal(`<h3>${tr`${esc(name)} a fost adăugat`}</h3><p class="small">${tr`PIN de acces în consolă și în scanner:`}</p>
    <div class="pin mono center">${esc(pin)}</div>
    <p class="tiny">${tr`Trimite-l persoanei pe un canal sigur.`}</p>
    <button class="btn primary block mt" data-close>${tr`Gata`}</button>`);
}

function teamSec(box, s, d, reload) {
  const e = d.event;
  const order = ['owner', 'manager', 'finance', 'ops', 'gate'];
  const team = d.team.slice().sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  const can = d.can.team_edit, mine = INVITABLE[s.role] || [];
  box.innerHTML = `
    <div class="card members mt">
      <div class="row between"><h3 style="margin:0">${tr`Echipa ediției`}</h3><span class="tiny">${ro(team.length, 'persoană', 'persoane')}</span></div>
      ${team.map((m) => memberRow(m, can && m.assigned && m.role !== s.role && LEVEL[m.role] > LEVEL[s.role] && m.role !== 'owner'
        ? `<button class="btn small ghost" data-off="${esc(m.id)}">${tr`Scoate`}</button>` : '')).join('')}
    </div>
    ${can ? `<div class="card"><h3 style="margin:0">${tr`Adaugă în echipă`}</h3>
      ${(d.bench || []).length ? `<div class="field-row mt"><div><label for="bn">${tr`Din organizație`}</label><select id="bn">${d.bench.map((m) => `<option value="${esc(m.id)}">${esc(first(m.name))} · ${esc(ROLE_SHORT[m.role])}${m.title ? ` · ${esc(m.title)}` : ''}</option>`).join('')}</select></div>
          <div><button class="btn block" id="add">${tr`Adaugă`}</button></div></div><h4 class="mt" style="margin-bottom:0">${tr`Sau invită pe cineva nou`}</h4>` : ''}
      <div class="field-row"><div><label for="nm">${tr`Nume`}</label><input id="nm" placeholder="${tr`Ex: Ana Pop`}" /></div>
        <div><label for="rl">${tr`Rol`}</label><select id="rl">${mine.map((r) => `<option value="${r}">${esc(ROLE_RO[r])}</option>`).join('')}</select></div></div>
      <label for="tl">${tr`Post`}</label><input id="tl" placeholder="${tr`Ex: Poarta Nord`}" />
      <button class="btn primary block mt" id="inv">${tr`Invită`}</button>
    </div>` : ''}`;
  $$('[data-off]', box).forEach((b) => b.onclick = async () => {
    const r = await rpc('console_member_assign', { p_session: s.session, p_staff: b.dataset.off, p_slug: e.slug, p_on: false });
    okToast(r, tr('Scos din echipa evenimentului.')); reload();
  });
  const inv = $('#inv', box);
  if (inv) inv.onclick = async () => {
    if ($('#nm', box).value.trim().length < 2) { toast(tr('Scrie numele persoanei.'), 'bad'); $('#nm', box).focus(); return; }
    inv.disabled = true;
    const r = await rpc('console_member_invite', { p_session: s.session, p_name: $('#nm', box).value, p_role: $('#rl', box).value, p_slugs: [e.slug], p_title: $('#tl', box).value });
    inv.disabled = false;
    if (!r.ok) { toast(errText(r), 'bad'); return; }
    pinModal($('#nm', box).value, r.pin);
    reload();
  };
  const add = $('#add', box);
  if (add) add.onclick = async () => {
    const r = await rpc('console_member_assign', { p_session: s.session, p_staff: $('#bn', box).value, p_slug: e.slug, p_on: true });
    okToast(r, tr('Adăugat în echipa evenimentului.')); reload();
  };
}

// ---------------------------------------------------------------- gate
function gateSec(box, s, d) {
  const e = d.event, sa = d.sales;
  const gates = d.team.filter((m) => m.role === 'gate');
  box.innerHTML = `<div class="card mt">
      <div class="stats two">
        <div class="stat good"><div class="v">${num(sa.checked_in)}</div><div class="l">${tr`intrați`}</div></div>
        <div class="stat"><div class="v">${num(sa.tickets_issued)}</div><div class="l">${tr`bilete emise`}</div></div>
      </div>
      <a class="btn primary block mt" href="#/gate/${esc(e.slug)}">${tr`Deschide scannerul`}</a>
    </div>
    <div class="card members"><div class="row between"><h3 style="margin:0">${tr`Personal de poartă`}</h3><span class="tiny ${gates.length >= e.gate_needed ? '' : 'warn-ink'}">${tr`${num(gates.length)} din ${num(e.gate_needed)}`}</span></div>
      ${gates.length ? gates.map((m) => memberRow(m)).join('') : `<p class="small">${tr`Nimeni încă.`}</p>`}</div>`;
}

// ---------------------------------------------------------------- money
// Bani is the statement (platform-console.js statementCard): sales, refunds, resale, fees and the net, with its checks
function moneySec(box) { box.innerHTML = ''; }

// ---------------------------------------------------------------- a new event: the form (the assistant can fill it in)
async function newEventPage(main, s, home) {
  const [ru, org] = await Promise.all([rpc('console_org_rules', { p_session: s.session }), rpc('console_org', { p_session: s.session })]);
  const rules = ru.ok ? ru.rules : { resale_cap_max: 150, max_per_person_max: 10 };
  const brands = org.ok ? org.brands.map((b) => ({ slug: b.slug, name: b.name, rules: b.rules })) : [];
  main.innerHTML = `<div class="row between mt" style="gap:8px;flex-wrap:wrap;align-items:center"><h1 style="margin:0">${tr`Eveniment nou`}</h1>
      ${home.can.assistant ? `<button class="btn small" id="ai">${tr`${SPARK}<span>Completează cu asistentul</span>`}</button>` : ''}</div>
    <div id="chatbox" class="mt" hidden></div>
    <div id="draft"></div>`;
  const blank = { name: '', subtitle: '', venue: '', starts_at: '', description: '', scale: null, ticket_types: [{ name: tr('Acces General'), price: 25, capacity: 500, description: '' }] };
  draftEditor($('#draft', main), s, blank, rules, brands);
  const ai = $('#ai', main);
  if (ai) ai.onclick = () => {
    const box = $('#chatbox', main);
    if (!box.hidden) return;
    box.hidden = false; ai.disabled = true;
    mountInlineChat(box, {
      key: 'create', mode: 'create',
      greeting: tr('Spune-mi ce festival pregătești și câți oameni aștepți. Îți propun evenimentul; tu îl pui în formular, verifici și publici.'),
      starters: [tr('Un festival de 3 zile, 30.000 de oameni'), tr('Un festival de o zi pe plajă, 8.000 de oameni')],
      onDraft: (dr) => draftEditor($('#draft', main), s, dr, rules, brands, true),
    });
  };
}

function draftEditor(box, s, d, rules, brands, fromAssistant = false) {
  const types = (d.ticket_types && d.ticket_types.length ? d.ticket_types : [{ name: tr('Acces General'), price: 25, capacity: 500 }]).map((t) => ({ ...t }));
  const local = (iso) => (iso && !isNaN(new Date(iso)) ? toRoInput(iso) : '');
  const nextHour = () => { const x = new Date(Date.now() + 3600000); x.setMinutes(0, 0, 0); return toRoInput(x.toISOString()); };
  let scale = ['medium', 'large'].includes(d.scale) ? d.scale : null;
  const z = SIZE[scale] || {};
  const onsale = d.onsale === 'registration' ? 'registration' : z.onsale || 'direct';
  const brandRule = (slug) => ((brands.find((b) => b.slug === slug) || {}).rules || rules);
  const brand0 = brands.some((b) => b.slug === d.brand) ? d.brand : (brands.find((b) => b.slug === 'nibiru') || brands[0] || {}).slug;
  box.innerHTML = `
    <div class="card mt"><h3 style="margin:0">${tr`Detalii`}</h3>
      <label for="d-name">${tr`Nume`}</label><input id="d-name" value="${esc(d.name || '')}" maxlength="80" placeholder="${tr`Ex: Sunset Session`}" />
      <label for="d-sub">${tr`Subtitlu`}</label><input id="d-sub" value="${esc(d.subtitle || '')}" maxlength="120" />
      <div class="field-row">${brands.length ? `<div><label for="d-brand">Brand</label><select id="d-brand">${brands.map((b) => `<option value="${esc(b.slug)}" ${b.slug === brand0 ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>` : ''}
        <div><label for="d-venue">${tr`Locație`}</label><input id="d-venue" value="${esc(d.venue || '')}" maxlength="120" placeholder="${tr`Ex: NIBIRU, Costinești`}" /></div></div>
      <div class="field-row"><div><label for="d-start">${tr`Început`}</label><input id="d-start" type="datetime-local" value="${esc(local(d.starts_at))}" /></div>
        <div><label for="d-end">${tr`Sfârșit`}</label><input id="d-end" type="datetime-local" value="${esc(local(d.ends_at))}" /></div></div>
      <label for="d-desc">${tr`Descriere`}</label><textarea id="d-desc" rows="4" maxlength="1200">${esc(d.description || '')}</textarea>
    </div>
    <div class="card"><h3 style="margin:0">${tr`Mărime`}</h3>
      <div class="seg mt" id="d-size">${['medium', 'large'].map((k) => `<button data-size="${k}" class="${k === scale ? 'on' : ''}"><b>${SCALE[k][0]}</b><span>${SCALE[k][1]}</span></button>`).join('')}</div>
      <p class="tiny" id="d-setup" style="margin:8px 0 0">${scale ? esc(SIZE[scale].setup) : tr('Nu se mai schimbă după creare.')}</p></div>
    <div class="card"><h3 style="margin:0">${tr`Bilete`}</h3>
      <div class="trow thead tiny">${tr`<span class="grow">Nume</span><span style="width:96px">Preț (€)</span><span style="width:104px">Locuri</span><span style="width:38px"></span>`}</div>
      <div id="d-types"></div>
      <button class="btn small mt" id="d-add">${tr`+ Tip de bilet`}</button>
      <p class="tiny" id="d-total" style="margin:8px 0 0"></p></div>
    <div class="card"><h3 style="margin:0">${tr`Vânzare`}</h3>
      <div class="field-row"><div><label for="d-golive">${tr`Start vânzare`}</label><input id="d-golive" type="datetime-local" value="${esc(local(d.golive_at) || nextHour())}" /></div>
        <div><label for="d-onsale">${tr`Cum cumpără fanii`}</label><select id="d-onsale">
          <option value="direct" ${onsale !== 'registration' ? 'selected' : ''}>${tr`Direct, fără cont`}</option>
          <option value="registration" ${onsale === 'registration' ? 'selected' : ''}>${tr`Cont, înscriere și tragere la sorți`}</option></select></div></div>
      <div class="field-row"><div><label for="d-max">${tr`Bilete de persoană`}</label><input id="d-max" type="number" min="1" value="${esc(Math.min(d.max_per_person || z.max || 4, rules.max_per_person_max))}" /></div>
        <div><label for="d-cap">${tr`Revânzare: preț maxim`}</label><select id="d-cap"></select></div></div>
    </div>
    <details class="card" ${d.audience || d.goals ? 'open' : ''}><summary>${tr`<b>Brief</b> <span class="tiny">opțional</span>`}</summary>
      <div class="field-row"><div><label for="d-aud">${tr`Public`}</label><input id="d-aud" value="${esc(d.audience || '')}" placeholder="${tr`Ex: studenți 18–25`}" /></div>
        <div><label for="d-goal">${tr`Obiectiv`}</label><input id="d-goal" value="${esc(d.goals || '')}" placeholder="${tr`Ex: sală plină cu o săptămână înainte`}" /></div></div>
      <label for="d-pri">${tr`Prioritate`}</label><select id="d-pri"><option value="">—</option>${Object.entries(PRI_RO).map(([k, l]) => `<option value="${k}" ${d.priority === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </details>
    <div class="row mt" style="gap:8px"><button class="btn" id="d-draft">${tr`Salvează ca ciornă`}</button><button class="btn primary grow" id="d-pub">${tr`Publică`}</button></div>`;
  // the resale ceiling and the per-person limit follow the chosen brand's rules
  const drawLimits = () => {
    const br = $('#d-brand', box) ? brandRule($('#d-brand', box).value) : rules;
    const want = Number($('#d-cap', box).value) || Number(d.resale_cap_pct || (SIZE[scale] || {}).cap || 120);
    $('#d-cap', box).innerHTML = [100, 110, 120, 130, 140, 150].filter((v) => v <= br.resale_cap_max)
      .map((v) => `<option value="${v}" ${Math.min(want, br.resale_cap_max) === v ? 'selected' : ''}>${v === 100 ? tr('Prețul oficial') : tr`${(v / 100).toLocaleString(LOCALE)} × prețul oficial`}</option>`).join('');
    $('#d-max', box).max = br.max_per_person_max;
    if (Number($('#d-max', box).value) > br.max_per_person_max) $('#d-max', box).value = br.max_per_person_max;
  };
  const drawTypes = () => {
    $('#d-types', box).innerHTML = types.map((t, i) => `<div class="trow">
        <input class="grow" data-i="${i}" data-k="name" value="${esc(t.name)}" placeholder="${tr`Nume`}" aria-label="${tr`Nume`}" />
        <input data-i="${i}" data-k="price" type="number" min="0" value="${esc(t.price)}" style="width:96px" aria-label="${tr`Preț (€)`}" />
        <input data-i="${i}" data-k="capacity" type="number" min="1" value="${esc(t.capacity)}" style="width:104px" aria-label="${tr`Locuri`}" />
        <button class="btn small ghost" data-del="${i}" aria-label="${tr`Scoate`}">✕</button></div>`).join('');
    $$('#d-types input', box).forEach((inp) => inp.oninput = () => {
      const t = types[inp.dataset.i]; t[inp.dataset.k] = inp.dataset.k === 'name' ? inp.value : parseInt(inp.value, 10) || 0; total();
    });
    $$('[data-del]', box).forEach((b) => b.onclick = () => { types.splice(parseInt(b.dataset.del, 10), 1); drawTypes(); });
    total();
  };
  const total = () => { const cap = types.reduce((a, t) => a + (Number(t.capacity) || 0), 0); $('#d-total', box).textContent = tr`Capacitate totală: ${num(cap)} de locuri`; };
  drawTypes(); drawLimits();
  if ($('#d-brand', box)) $('#d-brand', box).onchange = drawLimits;
  $$('[data-size]', box).forEach((b) => b.onclick = () => {
    scale = b.dataset.size;
    $$('[data-size]', box).forEach((x) => x.classList.toggle('on', x === b));
    const k = SIZE[scale];
    $('#d-setup', box).textContent = k.setup;
    $('#d-onsale', box).value = k.onsale; $('#d-cap', box).value = String(k.cap); $('#d-max', box).value = String(k.max);
    drawLimits();
  });
  $('#d-add', box).onclick = () => { if (types.length < 6) types.push({ name: '', price: 20, capacity: 100 }); drawTypes(); };
  if (fromAssistant) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const go = async (btn, asDraft) => {
    const v = (id) => ($(id, box) ? $(id, box).value : '');
    if (v('#d-name').trim().length < 3) { toast(tr('Scrie numele evenimentului.'), 'bad'); $('#d-name', box).focus(); return; }
    if (!v('#d-start')) { toast(tr('Alege data de început.'), 'bad'); $('#d-start', box).focus(); return; }
    if (!scale) { toast(tr('Alege mărimea evenimentului.'), 'bad'); $('#d-size', box).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const tt = types.filter((t) => t.name.trim() && t.capacity > 0);
    if (!tt.length) { toast(tr('Adaugă cel puțin un tip de bilet.'), 'bad'); return; }
    btn.disabled = true;
    const draft = {
      name: v('#d-name'), subtitle: v('#d-sub'), venue: v('#d-venue'), brand: v('#d-brand') || undefined, description: v('#d-desc'),
      starts_at: fromRoInput(v('#d-start')), ends_at: v('#d-end') ? fromRoInput(v('#d-end')) : '', golive_at: v('#d-golive') ? fromRoInput(v('#d-golive')) : '',
      max_per_person: parseInt(v('#d-max'), 10), scale, onsale: v('#d-onsale'), resale_cap_pct: parseInt(v('#d-cap'), 10),
      audience: v('#d-aud'), goals: v('#d-goal'), priority: v('#d-pri'), ticket_types: tt, as_draft: asDraft,
    };
    const r = await rpc('console_publish_event', { p_session: s.session, p_draft: draft });
    btn.disabled = false;
    if (!r.ok) { toast(errText(r), 'bad'); return; }
    toast(asDraft ? tr('Ciornă salvată.') : tr('Eveniment publicat.'), 'ok');
    location.hash = `#/e/${r.slug}/${asDraft ? 'detalii' : 'prezentare'}`;
  };
  $('#d-pub', box).onclick = (ev) => go(ev.currentTarget, false);
  $('#d-draft', box).onclick = (ev) => go(ev.currentTarget, true);
}

// ---------------------------------------------------------------- invitations (Oameni › Toți oamenii), for who may invite
function inviteCard(main, s, home) {
  const roles = (INVITABLE[s.role] || []).concat(s.role === 'owner' ? ['finance'] : []);
  const myEvents = home.events.filter((e) => (e.run || s.role === 'ops') && !['closed', 'settled'].includes(e.lifecycle));
  if (!roles.length) { main.innerHTML = ''; return; }
  main.innerHTML = `${roles.length ? `<div class="card mt"><h3 style="margin:0">${tr`Invită pe cineva`}</h3>
      <div class="field-row"><div><label for="nm">${tr`Nume`}</label><input id="nm" placeholder="${tr`Ex: Ana Pop`}" /></div>
        <div><label for="rl">${tr`Rol`}</label><select id="rl">${roles.map((x) => `<option value="${x}">${esc(ROLE_RO[x])}</option>`).join('')}</select></div></div>
      <label for="tl">${tr`Post`}</label><input id="tl" placeholder="${tr`Ex: Serile de vară`}" />
      <div id="evpick"><label>${tr`Evenimente`}</label>${myEvents.map((e) => `<label class="check"><input type="checkbox" value="${esc(e.slug)}" /> ${esc(e.name)}</label>`).join('') || `<p class="small">${tr`Niciun eveniment activ.`}</p>`}</div>
      <button class="btn primary block mt" id="inv">${tr`Invită`}</button></div>` : ''}`;
  const rl = $('#rl', main), pick = $('#evpick', main);
  if (rl) { const upd = () => { pick.hidden = rl.value === 'finance'; }; rl.onchange = upd; upd(); }
  const inv = $('#inv', main);
  if (inv) inv.onclick = async () => {
    if ($('#nm', main).value.trim().length < 2) { toast(tr('Scrie numele persoanei.'), 'bad'); $('#nm', main).focus(); return; }
    const slugs = $$('#evpick input:checked', main).map((x) => x.value);
    const res = await rpc('console_member_invite', { p_session: s.session, p_name: $('#nm', main).value, p_role: rl.value, p_slugs: rl.value === 'finance' ? [] : slugs, p_title: $('#tl', main).value });
    if (!res.ok) { toast(errText(res), 'bad'); return; }
    pinModal($('#nm', main).value, res.pin);
    people.dropCache();
    inviteCard(main, s, home);
  };
}

// ---------------------------------------------------------------- the group's rules (the owner sets them; everyone reads)
async function rulesPage(main, s) {
  main.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const r = await rpc('console_org_rules', { p_session: s.session });
  if (!r.ok) { main.innerHTML = `<div class="card mt">${esc(errText(r))}</div>`; return; }
  const ru = r.rules, edit = r.can_edit;
  let pr = (raw(ru, 'principles') || []).slice();
  main.innerHTML = `<h1 class="mt">${tr`Reguli`}</h1>
    <div class="card mt"><h3 style="margin:0">${tr`Regulile grupului`}</h3>
      <p class="tiny" style="margin-top:4px">${tr`Se aplică fiecărui eveniment; un brand le poate face doar mai stricte.`}</p>
      <div class="field-row"><div><label for="ru-cap">${tr`Revânzare: cel mult`}</label><select id="ru-cap" ${edit ? '' : 'disabled'}>${[100, 110, 120, 130, 140, 150].map((v) => `<option value="${v}" ${Number(ru.resale_cap_max) === v ? 'selected' : ''}>${v === 100 ? tr('prețul oficial') : tr`${v}% din prețul oficial`}</option>`).join('')}</select></div>
        <div><label for="ru-max">${tr`Bilete de persoană: cel mult`}</label><input id="ru-max" type="number" min="1" max="10" value="${esc(ru.max_per_person_max)}" ${edit ? '' : 'disabled'} /></div></div>
      <h4 class="mt" style="margin-bottom:4px">${tr`Principii`}</h4>
      <div id="ru-pr"></div>
      ${edit ? `<button class="btn small mt" id="ru-addp">${tr`+ Principiu`}</button><button class="btn primary block mt" id="ru-save">${tr`Salvează`}</button>` : ''}
      ${ru.updated_by ? `<p class="tiny" style="margin:10px 0 0">${tr`Actualizate de ${esc(first(ru.updated_by))} · ${esc(fmtDate(ru.updated_at))}`}</p>` : ''}
    </div>`;
  const draw = () => {
    $('#ru-pr', main).innerHTML = pr.length || edit ? pr.map((x, i) => (edit
      ? `<div class="row" style="gap:6px;margin-top:6px"><input class="grow" data-pi="${i}" value="${esc(x)}" maxlength="200" placeholder="${tr`Ex: Studenții au mereu un bilet redus`}" /><button class="btn small ghost" data-pd="${i}" aria-label="${tr`Scoate principiul`}">✕</button></div>`
      : `<div class="small" style="padding:6px 0;border-top:1px solid var(--line)">${esc(x)}</div>`)).join('') : `<p class="small">${tr`Niciun principiu scris.`}</p>`;
    $$('[data-pd]', main).forEach((b) => b.onclick = () => { read(); pr.splice(Number(b.dataset.pd), 1); draw(); });
  };
  const read = () => { pr = $$('[data-pi]', main).map((x) => x.value); };
  draw();
  const addp = $('#ru-addp', main);
  if (addp) addp.onclick = () => { read(); if (pr.length < 8) pr.push(''); draw(); };
  const save = $('#ru-save', main);
  if (save) save.onclick = async () => {
    read();
    const x = await rpc('console_org_rules_set', { p_session: s.session, p_rules: { resale_cap_max: Number($('#ru-cap', main).value), max_per_person_max: Number($('#ru-max', main).value), principles: pr } });
    okToast(x, tr('Reguli salvate.'));
    if (x.ok) rulesPage(main, s);
  };
}
