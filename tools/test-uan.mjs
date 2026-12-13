// Local test of migration 021 with PGlite: UAN shows festivals only when settings.uan_festivals_only is on (the demo), an
// event created in UAN is a festival, the fan site is not affected, and the browser key can't call the new helper.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
const files = readdirSync(DIR).filter((f) => /^\d{3}_/.test(f)).sort();
for (const f of files) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);

const rpc = async (fn, ...args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await rpc('staff_login', pin)).session;
const owner = await login('999999'), man = await login('202601'), gate = await login('202603');
const slugs = async (s) => (await rpc('console_home', s)).events.map((e) => e.slug);

// ---------------------------------------------------------------- off by default: every event, as before
assert((await slugs(owner)).includes('sunset-session') && (await slugs(owner)).includes('beach-please-2027'), 'with the switch off, staff see every event, as before 021');

// ---------------------------------------------------------------- an event created in UAN is a festival
let r = await rpc('console_publish_event', man, { name: 'Festival de toamnă', venue: 'Plaja Nord', starts_at: '2027-09-10T15:00:00Z', ends_at: '2027-09-12T23:00:00Z',
  golive_at: '2027-05-01T09:00:00Z', scale: 'medium', ticket_types: [{ name: 'Abonament', price: 120, capacity: 5000 }], as_draft: true });
assert(r.ok && (await one(`select kind from events where slug = $1`, [r.slug])).kind === 'Festival', 'an event created without a kind is a festival');
const other = await rpc('console_publish_event', man, { name: 'Concert', kind: 'Concert', venue: 'Sala', starts_at: '2027-09-20T18:00:00Z', ends_at: '2027-09-20T22:00:00Z',
  golive_at: '2027-05-01T09:00:00Z', scale: 'medium', ticket_types: [{ name: 'Bilet', price: 30, capacity: 2000 }], as_draft: true });
assert(other.ok && (await one(`select kind from events where slug = $1`, [other.slug])).kind === 'Concert', 'a draft that names its kind keeps it');

// ---------------------------------------------------------------- on: festivals only, for every role and every check
await db.exec(`insert into public.settings(key, value) values ('uan_festivals_only', 'on')`);
const seen = await slugs(owner);
assert(seen.includes('beach-please-2027') && seen.includes(r.slug), 'with the switch on, the owner sees the festivals');
assert(!seen.includes('sunset-session') && !seen.includes('stand-up-the-fool') && !seen.includes(other.slug), 'and none of the other events');
assert(!(await slugs(man)).includes('sunset-session'), 'nor does a manager who works on them');
assert((await rpc('console_event', man, 'sunset-session')).ok === false, "opening a hidden event's page is refused");
assert((await rpc('console_event', man, 'beach-please-2027')).ok === true, "a festival's page opens");
assert((await rpc('gate_manifest', gate, 'sunset-session')).ok === false, "a scanner can't download a hidden event's tickets");
assert((await rpc('public_home')).some((x) => x.slug === 'sunset-session'), 'the fan site still lists every event');

// ---------------------------------------------------------------- off again; the helper is closed to the browser key
await db.exec(`update public.settings set value = 'off' where key = 'uan_festivals_only'`);
assert((await slugs(owner)).includes('sunset-session'), 'switching it off brings the other events back');
const can = await one(`select has_function_privilege('anon', 'public._uan_shows(uuid)', 'execute') a`);
assert(!can.a, 'the browser key cannot call _uan_shows');

console.log(fails ? `\n${fails} FAILED` : '\nALL UAN CHECKS PASSED');
process.exit(fails ? 1 : 0);
