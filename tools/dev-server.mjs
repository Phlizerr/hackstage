// Local dev server: static files from ../web + Supabase-like RPC endpoint backed by PGlite.
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { handle as onsale, clientIp } from '../supabase/functions/onsale/handler.js';
import * as webauthn from '@simplewebauthn/server';

const WEB = fileURLToPath(new URL('../web/', import.meta.url)); // decoded, so paths with spaces work
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of ['001_core.sql', '002_functions.sql', '003_seed.sql', '004_new_horizon.sql', '005_fees_and_resale_cutoff.sql', '006_bot_protection.sql', '007_accounts_registration.sql', '008_resale_order_book.sql', '009_demo_market.sql', '010_organizer_workspace.sql', '011_assistant_actions.sql', '012_event_sizes.sql', '013_planning_depth.sql', '014_platform_foundation.sql', '015_platform_events_control.sql', '016_platform_access.sql', '017_platform_insight.sql', '018_console_showcase.sql', '019_demo_sales.sql', '020_type_schedule.sql', '021_uan.sql', '022_eps_tickets.sql', '023_docs.sql', '024_docs_demo.sql', '025_docs_more.sql', '026_docs_demo_more.sql', '027_uan_connected.sql', '028_uan_telegram.sql', '029_uan_budget.sql', '030_uan_workforce.sql', '031_uan_lineup.sql', '032_uan_production.sql', '033_uan_departments.sql', '034_uan_invoices.sql', '035_uan_changes.sql', '036_uan_show.sql', '037_uan_partners.sql', '038_uan_connectors.sql', '039_uan_simpler.sql', '040_uan_org.sql', '041_uan_roles.sql', '042_uan_speed.sql']) await db.exec(readFileSync(new URL(`../supabase/migrations/${f}`, import.meta.url), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');
               insert into public.settings(key, value) values ('loadtest_key', 'testkey');`);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain' };
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn, fn));
// `node dev-server.mjs --demo`: the showcase and simulated fans, like deliver/demo-start.sql on Supabase (where pg_cron ticks every 30 s)
if (process.argv.includes('--demo')) {
  // the showcase first (018: the team, the past Halloween night, plans, requests, audit history), then the market, spread over weeks
  // UAN shows festivals only in the demo (021)
  await db.exec(`insert into public.settings(key, value) values ('uan_festivals_only', 'on') on conflict (key) do update set value = 'on'`);
  console.log('showcase:', JSON.stringify((await db.query('select public._showcase_seed() as r')).rows[0].r));
  // UAN's past festival, sold through EPS (022): Beach, Please! 2026, as EPS's export left it (about 8 s here)
  console.log('bp 2026:', JSON.stringify((await db.query('select public._uan_bp2026_seed(1) as r')).rows[0].r));
  // UAN's docs: the team's pages for Beach, Please! 2027 (024)
  console.log('docs:', JSON.stringify((await db.query('select public._uan_docs_seed() as r')).rows[0].r));
  console.log('docs, more:', JSON.stringify((await db.query('select public._uan_docs_seed_more() as r')).rows[0].r));
  // tasks, decisions and links between the pages and the screens (027)
  console.log('links:', JSON.stringify((await db.query('select public._uan_links_seed() as r')).rows[0].r));
  // the budget and the workforce (029, 030)
  console.log('budget:', JSON.stringify((await db.query('select public._uan_budget_seed() as r')).rows[0].r));
  console.log('contracts:', JSON.stringify((await db.query('select public._uan_papers_seed() as r')).rows[0].r));
  console.log('crew:', JSON.stringify((await db.query('select public._uan_crew_seed() as r')).rows[0].r));
  // the lineup and production (031, 032)
  console.log('lineup:', JSON.stringify((await db.query('select public._uan_lineup_seed() as r')).rows[0].r));
  console.log('partners:', JSON.stringify((await db.query('select public._uan_partners_seed() as r')).rows[0].r));
  console.log('organization:', JSON.stringify((await db.query('select public._uan_org_seed() as r')).rows[0].r));
  console.log('contacts:', JSON.stringify((await db.query('select public._uan_contacts_seed() as r')).rows[0].r));
  console.log('role docs:', JSON.stringify((await db.query('select public._uan_role_docs_seed() as r')).rows[0].r));
  // the sign-in lists the festival's people by team (041)
  await db.exec(`insert into public.settings(key, value) values ('uan_demo_login', 'on') on conflict (key) do update set value = 'on'`);
  console.log('history:', JSON.stringify((await db.query('select public._dept_log_backfill() as r')).rows[0].r));
  console.log('proposals:', JSON.stringify((await db.query('select public._uan_changes_seed() as r')).rows[0].r));
  console.log('control room:', JSON.stringify((await db.query('select public._uan_show_seed() as r')).rows[0].r));
  const seeded = (await db.query('select public.demo_seed() as r')).rows[0].r;
  console.log('demo market seeded:', JSON.stringify(seeded));
  console.log('sales spread:', JSON.stringify((await db.query('select public._showcase_backdate() as r')).rows[0].r));
  // the timed sale (019): Closing Party every 10 minutes, and the year-long sales' price waves; ticks every 5 s here
  console.log('timed sale:', JSON.stringify((await db.query('select public._demo_drop_setup() as r')).rows[0].r));
  setInterval(() => serial(() => db.query('select public.demo_drop_tick() as r')).then((x) => {
    const r = x.rows[0].r; if (!r.ok) console.log('drop tick error:', r.error);
  }).catch((e) => console.log('drop tick error:', e.message)), Number(process.env.DROP_TICK_MS || 5000));
  const every = Number(process.env.DEMO_TICK_MS || 15000);
  setInterval(() => serial(() => db.query('select public.demo_tick() as r')).then((x) => {
    const r = x.rows[0].r; if (!r.ok) console.log('demo tick error:', r.error);
  }), every);
}
// Browser calls run as the restricted `anon` role, like on Supabase, so missing grants show up locally too.
const callAs = (role, fn, args) => serial(async () => {
  const keys = Object.keys(args);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  const pgArray = (a) => `{${a.map((x) => `"${String(x).replace(/[\\"]/g, (c) => `\\${c}`)}"`).join(',')}}`;
  // non-empty lists of strings are Postgres text[]; any other object or list (e.g. the gate's scans) is JSON
  const isTextList = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string');
  const vals = keys.map((k) => (isTextList(args[k]) ? pgArray(args[k]) : args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
  await db.exec(`set role ${role}`);
  try { return (await db.query(sql, vals)).rows[0].r; } finally { await db.exec('reset role'); }
});
// UAN's Telegram bot (028): on when a token is given, in TELEGRAM_BOT_TOKEN or in the file .telegram_token (never in the repo).
// It polls Telegram, so it works from this computer; buttons that open UAN need a public address (UAN_PUBLIC_URL).
await db.query(`insert into public.settings(key, value) values ('uan_url', $1) on conflict (key) do update set value = excluded.value`, [process.env.UAN_PUBLIC_URL || 'http://localhost:8787/uan/']);
const TG_FILE = new URL('../.telegram_token', import.meta.url);
const tgToken = (process.env.TELEGRAM_BOT_TOKEN || (existsSync(TG_FILE) ? readFileSync(TG_FILE, 'utf8') : '')).trim();
if (tgToken) {
  const { createBot } = await import('../supabase/functions/telegram/bot.js');
  const bot = createBot({ token: tgToken, rpc: (fn, args) => callAs('service_role', fn, args) });
  bot.start().then((me) => console.log(`telegram: @${me.username} is listening`)).catch((e) => console.log('telegram off:', e.message));
} else console.log('telegram: off (no bot token)');
// UAN's document reader (034): reads invoices and contracts people photograph or upload, with Claude (claude-opus-5-5), when this
// computer has Anthropic credentials: ANTHROPIC_API_KEY, the file .anthropic_key (never in the repo), or an `ant auth login`
// profile. Without them, documents go straight to "De verificat" for a person to fill in.
{
  const KEY_FILE = new URL('../.anthropic_key', import.meta.url);
  const apiKey = (process.env.ANTHROPIC_API_KEY || (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, 'utf8') : '')).trim();
  const profile = existsSync(join(homedir(), '.config', 'anthropic'));
  await callAs('service_role', 'reader_set', { p_on: false });
  if (apiKey || profile) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const { createReader, MODEL } = await import('../supabase/functions/reader/reader.js');
    const reader = createReader({ client: apiKey ? new Anthropic({ apiKey }) : new Anthropic(), rpc: (fn, args) => callAs('service_role', fn, args) });
    await reader.start();
    console.log(`reader: on (${MODEL})`);
  } else console.log('reader: off (no Anthropic credentials)');
}
// The AI planner, offline: the same answers' shapes as the real one (supabase/functions/agent) — streamed text, then quick
// replies, next steps and one-tap proposals ("actions") — from simple rules, behind the same database check (agent_context:
// owner, manager, finance and coordinator on events they see, daily cap). The browser and the database can't tell the difference.
const fmt = (n) => Number(n || 0).toLocaleString('ro-RO');
const firstName = (n) => String(n || '').split(' ·')[0];
const toSection = (s) => (s === 'asistent' ? 'plan' : s);
// the proposal that resolves a step of the plan, with values that fit the event (null: no single action does it)
function actionFor(t, d) {
  const e = d.event, slug = e.slug;
  const gates = d.team.filter((m) => m.role === 'gate' && m.assigned).length;
  switch (t.key) {
    case 'resale': {
      const target = e.scale === 'small' ? 100 : 120;
      if (e.resale_enabled && Number(e.resale_cap_pct) === target) return { type: 'step_done', slug, key: t.key, title: 'Bifează regulile de revânzare', why: `Plafonul de ${target}% e deja potrivit.` };
      return { type: 'resale_rules', slug, title: `Plafonează revânzarea la ${target}%`, enabled: true, cap_pct: target,
        why: e.scale === 'small' ? 'La o seară mică, prețul oficial e corect pentru toți.' : `Acum e ${Number(e.resale_cap_pct)}%: ${target}% lasă loc pieței, fără speculă.` };
    }
    case 'registration': return e.registration_required
      ? { type: 'invite_budget', slug, title: `Stabilește ${fmt(e.capacity)} de invitații`, why: 'O invitație pentru fiecare loc; suplimentezi după primul val.', budget: e.capacity }
      : { type: 'sale_mode', slug, title: 'Pornește înscrierea și tragerea la sorți', why: 'Cererea depășește de multe ori locurile.', mode: 'registration' };
    case 'strategy': return { type: 'sale_mode', slug, title: e.scale === 'large' ? 'Vinde prin înscriere și tragere la sorți' : 'Vinde direct, fără cont', why: 'Așa se vinde corect la această mărime.', mode: e.scale === 'large' ? 'registration' : 'direct' };
    case 'gate_team': return { type: 'invite_member', slug, title: 'Adu un scaner la Poarta Nord', why: `${gates} din ${e.gate_needed} scanere recomandate.`, name: 'Scaner nou', role: 'gate', post: 'Poarta Nord' };
    case 'ops_lead': {
      const ops = d.team_plan.find((x) => x.role === 'ops') || { have: 0, need: 1 };
      return { type: 'invite_member', slug, title: 'Adu un coordonator al accesului', why: `${ops.have} din ${ops.need} coordonatori ${ops.need > 1 ? '(unul la 25.000 de bilete)' : ''}`.trim() + '.',
        name: 'Coordonator nou', role: 'ops', post: ops.need > 1 ? 'Intrările de nord' : 'Intrări' };
    }
    case 'area_managers': {
      const m = d.team_plan.find((x) => x.role === 'manager') || { have: 1, need: 3 };
      return { type: 'invite_member', slug, title: 'Numește un manager de zonă pentru camping', why: `${m.have} din ${m.need} manageri: fiecare zonă are nevoie de omul ei.`,
        name: 'Manager de zonă nou', role: 'manager', post: 'Camping' };
    }
    case 'finance': return { type: 'invite_member', slug, title: 'Numește un responsabil financiar', why: 'Încasări, comisioane și plăți: un om dedicat.', name: 'Responsabil financiar nou', role: 'finance', post: '' };
    case 'concept': return { type: 'set_brief', slug, title: 'Scrie brief-ul evenimentului', why: 'Echipa și asistentul pornesc de la el.',
      audience: e.scale === 'large' ? 'Tineri 18–30 din toată țara, mulți în grupuri de prieteni' : 'Publicul local, 20–35 de ani',
      goals: e.scale === 'large' ? 'Sold out înainte de vară, fără boți și fără speculă' : 'Sală plină cu o săptămână înainte',
      priority: 'fairness', revenue_target: 0, sellout_by: '', staff_budget: 0, notes: '' };
    default: return { type: 'step_done', slug, key: t.key, title: `Bifează „${t.title}”`, why: 'Când e gata, bifează-l, ca echipa să vadă.' };
  }
}
const steps = (list) => list.slice(0, 3).map((t) => ({ title: t.title, why: t.why || '', role: t.role, section: toSection(t.section) }));
async function mockAgent(args) {
  const ctx = await callAs('service_role', 'agent_context', { p_session: String(args.session || ''), p_slug: args.slug || null })
    .catch((e) => { console.error('agent_context', e.message); return { ok: false, error: 'server_error' }; });
  if (!ctx.ok) return ctx;
  const users = (args.messages || []).filter((m) => m.role === 'user').map((m) => String(m.content || ''));
  const last = users[users.length - 1] || '';
  const me = { id: ctx.id, role: ctx.role, first: firstName(ctx.name) };
  const mine = (t) => !t.done && (t.assignee ? t.assignee === me.id : t.role === me.role);
  if (args.slug) {
    const d = ctx.event, e = d.event, s = d.sales, open = d.plan.filter((t) => !t.done);
    const section = args.section || 'plan';
    const focus = args.focus && d.plan.find((t) => t.key === args.focus.step);
    if (focus) {
      const a = actionFor(focus, d);
      return { ok: true, type: 'reply', message: `${me.first}, la **${e.name}** pasul „${focus.title}” înseamnă: ${focus.why || 'de făcut'}${a ? ' Ți-am pregătit propunerea:' : ' Nu se rezolvă dintr-o apăsare: lucrează-l cu echipa, apoi bifează-l.'}`,
        options: ['Ce urmează după?', 'De ce așa?'], next_steps: [], actions: a ? [a] : [] };
    }
    if (me.role === 'finance' && (section === 'bani' || /bani|încas|incas|raport|comision/i.test(last))) {
      const actions = [{ type: 'download_report', slug: e.slug, title: 'Descarcă raportul evenimentului', why: 'Bilete, încasări și revânzări, într-un CSV.' }];
      // the brand's rule is the ceiling (014: Beach, Please! 120%); propose it when the event sits above it
      const ceil = Math.min(130, Number((d.rules || {}).resale_cap_max || 130));
      if (e.resale_enabled && Number(e.resale_cap_pct) > ceil) actions.push({ type: 'resale_rules', slug: e.slug, title: `Coboară plafonul de revânzare la ${ceil}%`, why: `Revânzări peste prețul oficial cu mai mult de ${ceil - 100}% nu mai trec; acum plafonul e ${Number(e.resale_cap_pct)}%.`, enabled: true, cap_pct: ceil });
      return { ok: true, type: 'reply', message: `${me.first}, la **${e.name}** încasările din bilete sunt ${fmt(s.revenue)} €, din ${fmt(s.orders)} comenzi. Din ${fmt(s.resale_sold)} revânzări, comisionul organizatorului e ${fmt(s.resale_fees_org)} €, iar vânzătorii primesc ${fmt(s.seller_payouts)} € după eveniment.`,
        options: ['Cât plătim vânzătorilor?', 'Ce comision are platforma?'], next_steps: [], actions };
    }
    if (me.role === 'ops' && (['poarta', 'echipa'].includes(section) || /poart|scaner|intr|post/i.test(last))) {
      const mineGates = d.team.filter((m) => m.role === 'gate' && m.assigned && m.reports_to && firstName(m.reports_to) === me.first);
      const gates = d.team.filter((m) => m.role === 'gate' && m.assigned).length;
      const actions = [];
      const g = mineGates.find((m) => m.title !== 'Poarta Est');
      if (g) actions.push({ type: 'set_post', slug: e.slug, title: `Mut-o pe ${firstName(g.name)} la Poarta Est`, why: 'Poarta Est are cea mai mare coadă la vârf.', staff_id: g.id, post: 'Poarta Est' });
      if (gates < e.gate_needed) actions.push({ type: 'invite_member', slug: e.slug, title: 'Adu un scaner la Poarta Nord', why: `${gates} din ${e.gate_needed} scanere recomandate.`, name: 'Scaner nou', role: 'gate', post: 'Poarta Nord' });
      return { ok: true, type: 'reply', message: `${me.first}, la **${e.name}** ai ${gates} din ${fmt(e.gate_needed)} scanere recomandate. Împarte-le pe intrări după vârful de seară și adu ce lipsește.`,
        options: ['Câți oameni la ora 18?', 'Cum împart turele?'], next_steps: steps(open.filter(mine)), actions };
    }
    if (section === 'revanzare' || /revânz|revanz|plafon/i.test(last)) {
      const t = d.plan.find((x) => x.key === 'resale');
      const a = t && actionFor(t, d);
      return { ok: true, type: 'reply', message: `${me.first}, la **${e.name}** revânzarea e ${e.resale_enabled ? `pornită, cu plafon ${Number(e.resale_cap_pct)}%` : 'oprită'}: ${fmt(s.resale_sold)} bilete au trecut între fani, ${fmt(s.resale_open)} sunt la vânzare acum.`,
        options: ['De ce acest plafon?', 'Ce urmează?'], next_steps: [], actions: a ? [a] : [] };
    }
    if (section === 'bilete' || /preț|pret|bilet/i.test(last)) {
      const t = d.types.filter((x) => !x.addon && x.capacity).sort((a, b) => b.sold / b.capacity - a.sold / a.capacity)[0];
      const actions = [];
      if (t && !(t.waves || []).length) {
        const first = Math.max(t.sold + 1, Math.round(t.capacity * 0.2));
        actions.push({ type: 'set_waves', slug: e.slug, type_id: t.id, title: `Pune valuri de preț la ${t.name}`, why: 'Primii cumpărători primesc un preț mai bun; apoi prețul crește singur.',
          waves: [{ label: 'Early bird', price: Math.max(1, Math.round(t.price * 0.85)), until_sold: Math.min(first, t.capacity), until_date: '' }, { label: 'Final', price: t.price, until_sold: 0, until_date: '' }] });
      }
      if (!d.types.some((x) => x.addon && /parcare/i.test(x.name))) actions.push({ type: 'add_ticket_type', slug: e.slug, title: 'Adaugă parcarea ca extra', why: 'Mulți vin cu mașina; un loc rezervat se vinde odată cu biletul.',
        name: 'Parcare', description: 'Un loc pe toată durata evenimentului', price: 20, capacity: 300, addon: true });
      return { ok: true, type: 'reply', message: `${me.first}, la **${e.name}** cel mai bine se vinde ${t ? t.name : 'biletul principal'}.`, options: ['Ce alte categorii merg greu?'], next_steps: [], actions };
    }
    if (/calendar|termen|când|cand/i.test(last)) {
      const undated = open.filter((t) => !t.due_on).slice(0, 2);
      const start = Date.parse(e.starts_at) || Date.now() + 60 * 86400000;
      const actions = undated.map((t, i) => ({ type: 'set_due', slug: e.slug, key: t.key, title: `Termen pentru „${t.title}”`, why: 'În ordinea pașilor, înainte de eveniment.',
        due: new Date(Math.max(Date.now() + 86400000 * (7 + i * 7), start - 86400000 * (30 - i * 10))).toISOString().slice(0, 10) }));
      actions.push({ type: 'add_step', slug: e.slug, title: 'Contract cu firma de pază', why: 'Paza la porți se semnează din timp.', role: 'manager', phase: 'pregatire', due: '' });
      return { ok: true, type: 'reply', message: `${me.first}, la **${e.name}** pun termene pe pașii fără dată și adaug ce lipsește din calendar.`, options: ['Ce urmează?'], next_steps: [], actions };
    }
    const pick = /echip|lipse|cine/i.test(last) ? open.filter((t) => ['ops_lead', 'finance', 'gate_team'].includes(t.key)) : open;
    const list = pick.length ? pick : open;
    const own = list.find((t) => d.can.run || t.role === me.role);
    const a = own ? actionFor(own, d) : null;
    const message = /vânzar|vanzar|stăm|stam/i.test(last)
      ? `**${e.name}**: ${fmt(s.sold)} din ${fmt(e.capacity)} bilete vândute (${Math.round((s.sold / Math.max(1, e.capacity)) * 100)}%).${s.resale_sold ? ` ${fmt(s.resale_sold)} revânzări între fani.` : ''}`
      : list.length ? `La **${e.name}** urmează ${list.length === 1 ? 'un pas, cu cine se ocupă:' : `${Math.min(3, list.length)} pași, fiecare cu cine se ocupă:`}`
      : 'Toți pașii sunt bifați. Urmărește vânzarea și intrarea în ziua evenimentului.';
    return { ok: true, type: 'reply', message, options: ['Ce urmează?', 'Cine îmi lipsește din echipă?', 'Cum stăm cu vânzarea?'],
      next_steps: steps(list), actions: a ? [a] : [] };
  }
  if (args.mode !== 'create' || !['owner', 'manager'].includes(ctx.role)) {
    // home: every event of the member, the one that needs them most first
    const evs = ctx.home.events.map((e) => ({ e, done: e.plan.filter((t) => t.done).length / Math.max(1, e.plan.length), own: e.plan.filter(mine) }));
    evs.sort((a, b) => b.own.length - a.own.length || a.done - b.done);
    const top = evs[0];
    const inbox = (ctx.requests.inbox || []).length;
    const message = top ? `${me.first}, cel mai mult are nevoie de tine **${top.e.name}**: planul e la ${Math.round(top.done * 100)}%${top.own.length ? `, iar ${top.own.length === 1 ? 'un pas e' : `${top.own.length} pași sunt`} ai tăi` : ''}.${inbox ? ` Te ${inbox === 1 ? 'așteaptă o cerere' : `așteaptă ${inbox} cereri`} la Acasă.` : ''}`
      : `${me.first}, nu lucrezi încă la niciun eveniment.`;
    return { ok: true, type: 'reply', message, options: ['Ce am de făcut azi?', 'Ce aprobări am?'],
      next_steps: top ? steps(top.own.length ? top.own : top.e.plan.filter((t) => !t.done)) : [], actions: [] };
  }
  if (users.length < 2) {
    return { ok: true, type: 'reply', message: 'Super idee! Pentru cine e evenimentul? Câte persoane estimezi?',
      options: ['Studenți, cam 800', 'Tineri profesioniști, 3.000', 'Festival, peste 20.000'], next_steps: [], actions: [] };
  }
  const n = Number((users.join(' ').replace(/(\d)\.(\d{3})/g, '$1$2').match(/\d{3,6}/) || ['1200'])[0]);
  const scale = n >= 20000 ? 'large' : n >= 1000 ? 'medium' : 'small';
  const types = scale === 'small' ? [{ name: 'Acces General', description: 'Intrare', audience: 'toată lumea', price: 15, capacity: n }]
    : scale === 'medium' ? [{ name: 'Early Bird', description: 'Primele bilete, mai ieftine', audience: 'studenți care cumpără devreme', price: 12, capacity: Math.round(n * 0.25) },
        { name: 'Acces General', description: 'Intrare', audience: 'publicul larg', price: 18, capacity: Math.round(n * 0.67) },
        { name: 'VIP', description: 'Zonă cu bar dedicat', audience: 'grupuri care vor confort', price: 49, capacity: n - Math.round(n * 0.25) - Math.round(n * 0.67) }]
    : [{ name: 'Abonament', description: 'Toate zilele', audience: 'fanii de festival', price: 189, capacity: Math.round(n * 0.9) },
        { name: 'VIP', description: 'Zonă VIP, Fast Lane', audience: 'cei care plătesc pentru confort', price: 349, capacity: n - Math.round(n * 0.9) }];
  const draft = {
    message: `Am pregătit ciorna: un eveniment ${scale === 'small' ? 'mic' : scale === 'medium' ? 'mediu' : 'mare'}, cu bilete pe segmente de public.`,
    name: 'Closing Party Costinești', subtitle: 'House & disco până dimineața', venue: 'NIBIRU, Costinești', starts_at: '2027-08-29T21:00:00+03:00',
    description: 'Petrecerea de închidere a sezonului, pe plajă, cu house și disco până dimineața.', audience: 'studenți și tineri, 18–28 de ani',
    scale, onsale: scale === 'small' ? 'direct' : scale === 'medium' ? 'queue' : 'registration', max_per_person: 4, resale_cap_pct: scale === 'small' ? 100 : 120,
    ticket_types: types,
    // the team each size calls for (as in _team_plan, migration 012)
    team: scale === 'small' ? [{ role: 'manager', count: 1, why: 'face tot, inclusiv banii' }, { role: 'gate', count: Math.min(2, Math.max(1, Math.ceil(n / 200))), why: 'la ușă' }]
      : scale === 'medium' ? [{ role: 'manager', count: 1, why: 'conduce evenimentul' }, { role: 'finance', count: 1, why: 'încasări și plăți' },
         { role: 'ops', count: 1, why: 'conduce intrarea' }, { role: 'gate', count: Math.max(2, Math.ceil(n / 1000)), why: 'un scaner la 1.000 de bilete' }]
      : [{ role: 'manager', count: 3, why: 'managerul principal și doi manageri de zonă' }, { role: 'finance', count: 1, why: 'încasări și plăți' },
         { role: 'ops', count: Math.max(2, Math.ceil(n / 25000)), why: 'un coordonator la 25.000 de bilete' }, { role: 'gate', count: Math.max(2, Math.ceil(n * 1.1 / 1000)), why: 'un scaner la 1.000 de bilete, plus 10% rezervă' }],
    reasoning: 'Prețuri accesibile pentru studenți, cu o zonă VIP pentru grupuri.',
    next_steps: [{ title: 'Verifică prețurile și capacitatea', why: 'Sunt baza vânzării.', role: 'manager', section: 'bilete' },
      { title: 'Adu echipa de la intrare', why: 'Un scaner la 1.000 de bilete.', role: 'manager', section: 'echipa' }],
  };
  return { ok: true, type: 'draft', message: draft.message, draft, options: [], next_steps: draft.next_steps, actions: [] };
}

// Cloudflare's published test keys: the test widget returns this dummy token, which the test secret accepts.
const TURNSTILE_TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (u.pathname.startsWith('/rest/v1/rpc/') || u.pathname.startsWith('/functions/v1/')) {
    let body = ''; for await (const c of req) body += c;
    const args = body ? JSON.parse(body) : {};
    if (u.pathname === '/functions/v1/agent') {
      const out = await mockAgent(args);
      // like the Edge Function: errors before the answer as JSON; with `stream`, the text as server-sent events, then the rest
      if (!out.ok || !args.stream) { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(out)); }
      res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
      const words = String(out.message || '').split(/(?<= )/);
      for (let i = 0; i < words.length; i += 3) {
        res.write(`data: ${JSON.stringify({ t: 'd', x: words.slice(i, i + 3).join('') })}\n\n`);
        await new Promise((r) => setTimeout(r, 25));
      }
      return res.end(`data: ${JSON.stringify({ t: 'done', ...out })}\n\n`);
    }
    if (u.pathname === '/functions/v1/onsale') {
      let ip = clientIp(req.headers);
      if (ip === 'unknown') ip = (req.socket.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '');
      const out = await onsale({ action: String(args.action || ''), body: args.body, ip, ltKey: req.headers['x-loadtest-key'], origin: req.headers.origin || '' }, {
        rpc: (fn, a) => callAs('service_role', fn, a).catch((e) => { console.error(fn, e.message); return { ok: false, error: 'server_error' }; }),
        verifyTurnstile: async (token) => ({ success: token === TURNSTILE_TEST_TOKEN }),
        turnstileSecret: 'local-test-secret',
        // no email leaves the dev server: the sign-in email is simulated on screen, as on the live prototype
        sendEmail: async () => false, simulateEmail: true, webauthn, origins: ['http://localhost:8787'],
      });
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(out));
    }
    const fn = u.pathname.split('/').pop().replace(/[^a-z_]/g, '');
    try {
      const r = await callAs('anon', fn, args);
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(r));
    } catch (e) {
      console.error(fn, e.message);
      res.writeHead(400, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: e.message }));
    }
    return;
  }
  if (u.pathname === '/__sql') { // test helper
    let body = ''; for await (const c of req) body += c;
    try { const r = await serial(() => db.query(body)); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(r.rows)); } catch (e) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: e.message })); }
  }
  if (u.pathname === '/uan') { res.writeHead(301, { Location: '/uan/' }); return res.end(); }
  let p = join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (p.startsWith(WEB) && existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!p.startsWith(WEB) || !existsSync(p) || statSync(p).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
}).listen(8787, () => console.log('dev server on http://localhost:8787'));
