// Lists the Romanian text stored in the database after the migrations and the demo (showcase, market, timed sale), by table
// and column, so the English dictionary for database text (web/i18n/en-data.js) can cover it.
// node db-texts.mjs [--missing]   (--missing: only the texts the English dictionaries don't translate yet)
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const MIG = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(MIG).filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(MIG + f, 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
await db.query('select public._showcase_seed()');
await db.query('select public.demo_seed()');
await db.query('select public._showcase_backdate()');
await db.query('select public._demo_drop_setup()');

const RO = /[ăâîșțşţĂÂÎȘȚŞŢ]|\b(de|la|pe|cu|nu|sau|din|pentru|și|si|un|o|al|ale|lui|cel|cea|zi|ziua|bilete|bilet)\b/i;
const cols = (await db.query(`select table_name, column_name, data_type from information_schema.columns
  where table_schema = 'public' and data_type in ('text', 'jsonb', 'ARRAY') order by 1, 2`)).rows;
const found = new Map(); // text → [table.column]
// short labels are listed whatever their wording: they are often Romanian words without diacritics (Valul 2, Petrecere)
const ALWAYS = new Set(['events.kind', 'ticket_types.name', 'price_waves.label', 'event_areas.name', 'event_gates.name', 'event_gates.group_name',
  'teams.name', 'credential_types.name', 'event_steps.title', 'staff.title', 'shifts.label', 'event_days.label', 'ticket_types.description',
  'events.subtitle', 'events.description', 'event_steps.why', 'event_briefs.goals', 'event_briefs.audience', 'event_briefs.notes']);
const add = (s, where) => { if (typeof s !== 'string' || !(RO.test(s) || ALWAYS.has(where)) || s.length > 2000) return; if (!found.has(s)) found.set(s, new Set()); found.get(s).add(where); };
const walk = (v, where) => { if (typeof v === 'string') add(v, where); else if (Array.isArray(v)) v.forEach((x) => walk(x, where)); else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, `${where}.${k}`)); };
for (const { table_name: t, column_name: c, data_type: dt } of cols) {
  if (['settings'].includes(t)) continue;
  const rows = (await db.query(`select distinct ${c} as v from public.${t} where ${c} is not null limit 5000`)).rows;
  for (const r of rows) walk(r.v, `${t}.${c}`);
}
if (process.argv.includes('--missing')) {
  // run the site's own translation (web/i18n.js) in English, as the browser would, and keep what it leaves Romanian
  const store = { nh_lang: 'en' };
  Object.assign(globalThis, {
    location: { search: '', pathname: '/', hash: '' }, history: { replaceState() {} }, document: { documentElement: {} },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
  });
  const { trd } = await import(pathToFileURL(fileURLToPath(new URL('../web/i18n.js', import.meta.url))).href);
  // names of places and companies stay as they are
  const NAMES = /Costinești|^Berăria NIBIRU$|^Promenada NIBIRU$|SRL$|^[A-ZĂÂÎȘȚ][a-zăâîșț]+ [A-ZĂÂÎȘȚ][a-zăâîșț]+$/;
  const RO_LEFT = /[ăâîșțşţĂÂÎȘȚŞŢ]|\b(de|la|pe|cu|nu|sau|din|pentru|și|un|o|al|ale|lui|cel|cea|zi|ziua|bilete|bilet|până|mare|mic|mediu|cont|coadă)\b/i;
  for (const s of [...found.keys()]) {
    const out = trd(s);
    if (out === s && [...found.get(s)].some((w) => ALWAYS.has(w)) && !NAMES.test(s) && !/^(VIP|Camping|Golden Circle|Ultra VIP|VIP Lounge|Fan Pit|General Access|General Access Plus|Camping Pass|Early Bird|Early bird|Final|Backstage|Staff|The Fool|NIBIRU Arena|Ultra VIP \+ Golden Circle|Artist|Medical|Concert|Festival|Stand-up|Scanner|Admin)$/.test(s)) continue;
    if ((out !== s && !RO_LEFT.test(out.replace(/[A-ZĂÂÎȘȚ][\wăâîșț]+ [A-ZĂÂÎȘȚ][\wăâîșț]+|Constanța|București|Costinești|Berăria/g, ''))) || NAMES.test(s) || !RO_LEFT.test(s)) found.delete(s);
    else if (out !== s) { found.set(`${s}\n   → ${out}`, found.get(s)); found.delete(s); }
  }
}
const byWhere = {};
for (const [s, w] of found) { const k = [...w].sort().join(' '); (byWhere[k] ||= []).push(s); }
for (const [w, list] of Object.entries(byWhere).sort()) {
  console.log(`\n## ${w} (${list.length})`);
  list.sort().forEach((s) => console.log(JSON.stringify(s)));
}
console.log(`\n${found.size} texts`);
