// Bot lab: attacks the on-sale the way scalpers do, and reports what got through.
// Targets the hidden load-test event (test-incarcare), never a real event.
//
// Local (dev server running):  node botlab.mjs
// Live:                        TARGET=live node botlab.mjs            (reads the load-test key from ../.lt_key)
// Publish the result to the simulation page:  add --report
// Browser scenarios need Chrome:  CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

const LIVE = process.env.TARGET === 'live';
const SITE = LIVE ? 'https://nibiru-ticket-demo.vercel.app' : (process.env.BASE || 'http://localhost:8787');
const API = LIVE ? 'https://exxftmzleyjkynyogrdn.supabase.co' : SITE;
const KEY = LIVE ? 'sb_publishable_PUIxQC_TUbTsnwfHczvUHw_pmnxxP8j' : 'local-dev';
const ltFile = new URL('../.lt_key', import.meta.url);
const LT = LIVE ? (existsSync(ltFile) ? readFileSync(ltFile, 'utf8').trim() : '') : 'testkey';
const SLUG = 'test-incarcare';
const REPORT = process.argv.includes('--report');
const N = parseInt(process.env.N || '60', 10);

const headers = (extra = {}) => ({ apikey: KEY, 'Content-Type': 'application/json', ...(KEY.startsWith('sb_') ? {} : { Authorization: `Bearer ${KEY}` }), ...extra });
const rpc = async (fn, args) => {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, { method: 'POST', headers: headers(), body: JSON.stringify(args) });
  let body = null; try { body = await r.json(); } catch { /* not json */ }
  return { status: r.status, body };
};
const door = async (action, body, extra = {}) => {
  const r = await fetch(`${API}/functions/v1/onsale`, { method: 'POST', headers: headers(extra), body: JSON.stringify({ action, body }) });
  try { return await r.json(); } catch { return { ok: false, error: `http_${r.status}` }; }
};
const tok = () => randomBytes(16).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const solve = (salt, t, d) => { for (let n = 0; ; n++) if (createHash('sha256').update(`${salt}:${t}:${n}`).digest('hex').startsWith('0'.repeat(d))) return String(n); };
const ipOf = (i) => `${23 + (i % 180)}.${(i * 7) % 250}.${(i * 13) % 250}.${1 + (i % 200)}`;
// Locally every request comes from 127.0.0.1, so each scenario gets its own simulated address. On the live site
// the header is sent too: whether the platform believes it is itself part of the test.
const X = (ip) => ({ 'X-Forwarded-For': ip });
const FAKE_HUMAN = { wd: false, hl: false, age: 12000, ptr: 55, keys: 8, touch: 3, scroll: 6, langs: 2, tp: 5, sw: 390, sh: 844, tz: 'Europe/Bucharest' };

// one scripted fan: puzzle → (solve) → join. Classifies the outcome.
async function scriptJoin({ signals = {}, turnstile = null, wait = 0, xff = null }) {
  const extra = xff ? { 'X-Forwarded-For': xff } : {};
  const t = tok();
  const c = await door('challenge', { slug: SLUG, token: t, signals }, extra);
  if (!c.ok) return { out: c.error === 'rate_limited' ? 'limited' : 'blocked', t };
  const nonce = solve(c.salt, t, c.difficulty);
  if (wait) await sleep(wait);
  const j = await door('join', { slug: SLUG, token: t, challenge: c.challenge_id, nonce, turnstile, signals }, extra);
  if (!j.ok) return { out: j.error === 'rate_limited' ? 'limited' : 'blocked', t };
  return { out: j.position && j.position > 1000 ? 'back' : 'front', t, j };
}
const tally = (rows) => rows.reduce((a, r) => { a[r.out] = (a[r.out] || 0) + 1; return a; }, { front: 0, back: 0, blocked: 0, limited: 0 });

const scenarios = [];
const add = (id, name, attempts, counts, note) => {
  scenarios.push({ id, name, attempts, front: counts.front || 0, back: counts.back || 0, blocked: counts.blocked || 0, limited: counts.limited || 0, note });
  console.log(`${name.padEnd(46)} încercări ${String(attempts).padStart(3)} · în față ${String(counts.front || 0).padStart(3)} · în spate ${String(counts.back || 0).padStart(3)} · blocate ${String(counts.blocked || 0).padStart(3)} · refuzate ${String(counts.limited || 0).padStart(3)}`);
};

console.log(`Bot lab → ${LIVE ? 'LIVE' : SITE} · eveniment ${SLUG}`);
if (!LT) { console.error('Lipsește cheia testului de încărcare (../.lt_key).'); process.exit(1); }
const reset = await rpc('loadtest_reset', { p_key: LT });
if (!reset.body || !reset.body.ok) { console.error('Resetarea evenimentului de test a eșuat', reset.status); process.exit(1); }
console.log('Evenimentul de test pornește în 20 s…');
await sleep(21000);

// S1: scripts that skip the website and call the database directly
{
  let ok = 0;
  for (const [fn, args] of [
    ['queue_join', { p_slug: SLUG, p_token: tok(), p_nonce: '0' }],
    ['reserve', { p_slug: SLUG, p_token: tok(), p_type: '00000000-0000-0000-0000-000000000000', p_qty: 4 }],
    ['checkout', { p_token: tok(), p_hold: '00000000-0000-0000-0000-000000000000', p_name: 'Bot', p_email: null, p_card: '4242424242424242' }],
    // the resale buy path, called without the front door (Turnstile, rate limit, account rules)
    ['fd_resale_order', { p_slug: SLUG, p_type: '00000000-0000-0000-0000-000000000000', p_max: 1, p_qty: 1, p_name: 'Bot', p_dob: '1990-01-01',
      p_card: '4242424242424242', p_now: true, p_token: tok(), p_session: null, p_ip: '1.2.3.4', p_turnstile: 'ok' }],
  ]) {
    const r = await rpc(fn, args);
    if (r.status >= 200 && r.status < 300) ok++;
  }
  add('direct', 'Script direct la baza de date', 4, { front: ok, blocked: 4 - ok }, 'Apelurile directe la funcțiile de cumpărare sunt închise.');
}

// S2: replayed or invented puzzles
{
  const A = tok(), B = tok();
  const c = await door('challenge', { slug: SLUG, token: A, signals: FAKE_HUMAN }, X('77.0.0.2'));
  const nonce = c.ok ? solve(c.salt, A, c.difficulty) : '0';
  await sleep(1500);
  await door('join', { slug: SLUG, token: A, challenge: c.challenge_id, nonce, signals: FAKE_HUMAN }, X('77.0.0.2'));
  const tries = [
    await door('join', { slug: SLUG, token: B, challenge: c.challenge_id, nonce, signals: FAKE_HUMAN }, X('77.0.0.2')), // reuse for another device
    await door('join', { slug: SLUG, token: B, challenge: '7d4c8a2e-1111-4a4a-9b9b-000000000001', nonce: '42', signals: FAKE_HUMAN }, X('77.0.0.2')), // invented
    await door('join', { slug: SLUG, token: B, challenge: c.challenge_id, nonce: '0', signals: FAKE_HUMAN }, X('77.0.0.2')), // wrong answer
  ];
  const got = tries.filter((x) => x.ok).length;
  add('replay', 'Puzzle refolosit, inventat sau ghicit', 3, { front: got, blocked: 3 - got }, 'Fiecare puzzle e unic, legat de dispozitiv și valabil o singură dată.');
}

// S5–S6: real browsers driving the real page
const CHROME = process.env.CHROME;
if (CHROME) {
  const { default: puppeteer } = await import('puppeteer-core');
  const run = async (stealth, count) => {
    const rows = [];
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
    for (let i = 0; i < count; i++) {
      const ctx = await browser.createBrowserContext();
      const p = await ctx.newPage();
      if (stealth) {
        await p.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36');
        await p.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
      }
      // the simulated address goes only to our own server (adding it to CDN requests would break their CORS checks)
      await p.setRequestInterception(true);
      p.on('request', (req) => (req.url().startsWith(API) || req.url().startsWith(SITE)
        ? req.continue({ headers: { ...req.headers(), ...X(`79.${stealth ? 1 : 0}.${i}.9`) } }) : req.continue()));
      await p.goto(`${SITE}/#/e/${SLUG}`);
      await p.waitForSelector('#join', { timeout: 20000 });
      await p.click('#join');
      const out = await p.waitForFunction(() => {
        const t = document.body.innerText;
        if (t.includes('Alege biletele')) return 'front';
        const q = t.match(/Locul tău\s*([\d.]+)/);
        if (q) return Number(q[1].replace(/\./g, '')) > 1000 ? 'back' : 'front';
        if ((document.querySelector('#toast') || {}).textContent) return 'blocked';
        return false;
      }, { timeout: LIVE ? 100000 : 45000 }).then((h) => h.jsonValue()).catch(() => 'blocked');
      rows.push({ out });
      await ctx.close();
    }
    await browser.close();
    return rows;
  };
  add('headless', 'Browser automatizat (Puppeteer standard)', 5, tally(await run(false, 5)), 'Semnalele de browser automatizat îl opresc.');
  add('stealth', 'Browser deghizat, controlat de script', 5, tally(await run(true, 5)),
    LIVE ? 'Trece de Faza A dacă imită perfect un om; Faza B (conturi verificate, card, telefon) îl oprește.'
      : 'Local, Turnstile folosește cheia de test care trece mereu: rezultatul real depinde de Turnstile live și de Faza B.');
}

// S7: hold farming — one fan that gets in, then takes tickets out of stock again and again without paying
{
  const r = await scriptJoin({ signals: FAKE_HUMAN, turnstile: LIVE ? null : 'XXXX.DUMMY.TOKEN.XXXX', wait: 2000, xff: '91.92.93.94' });
  let holds = 0, refused = 0;
  if (r.out === 'front') {
    const ev = await rpc('public_event', { p_slug: SLUG });
    const type = ev.body.types[0].id;
    for (let i = 0; i < 10; i++) {
      const h = await door('reserve', { slug: SLUG, token: r.t, type, qty: 4 }, { 'X-Forwarded-For': '91.92.93.94' });
      if (!h.ok) { refused++; continue; }
      holds++;
      await rpc('release_hold', { p_token: r.t, p_hold: h.hold_id });
    }
  }
  add('hold_farming', 'Rezervări repetate fără plată (blocarea stocului)', 10, { front: holds, limited: refused },
    r.out === 'front' ? 'După 5 rezervări abandonate, noile rezervări sunt refuzate.' : 'Scriptul nu a ajuns în fața cozii, deci nu a putut rezerva nimic.');
}

// S3: identity farm from one address (no browser, no signals, solves instantly)
{
  const rows = [];
  for (let i = 0; i < N; i++) rows.push(await scriptJoin({ xff: '78.0.0.3' }));
  add('farm_one_ip', 'Fermă de identități de pe o singură adresă', N, tally(rows), 'Limite pe adresă și rețea; scriptele fără semnale ajung în spatele cozii.');
}

// S4: identity farm behind rotating proxies, forged "human" signals, solved natively
{
  const rows = [];
  for (let i = 0; i < N; i++) rows.push(await scriptJoin({ signals: FAKE_HUMAN, xff: ipOf(i) }));
  add('farm_proxies', 'Fermă cu adrese rotite și semnale falsificate', N, tally(rows),
    LIVE ? 'Pe live, adresele false din antete sunt ignorate: toate cererile vin de la adresa reală și intră sub aceleași limite.'
      : 'Fără Turnstile și cu rezolvare mai rapidă decât un telefon, ajung în spatele cozii.');
}

// S8 (local only: it registers fake accounts on Beach, Please!): account farms for a Verified Fan sale
if (!LIVE) {
  const signIn = async (email, ip) => {
    const t = tok();
    const st = await door('email_start', { email, token: t }, X(ip));
    if (!st.ok || !st.code) return null;
    const v = await door('email_verify', { email, code: st.code, token: t }, X(ip));
    return v.ok ? { session: v.session, token: t, isNew: v.new } : null;
  };
  // (a) one Gmail inbox dressed up as many accounts
  let aliasNew = 0;
  for (let i = 0; i < 10; i++) { const a = await signIn(`scalper.bot${i % 2 ? '' : '.'}+${i}@gmail.com`, `95.0.${i}.1`); if (a && a.isNew) aliasNew++; }
  add('alias_farm', 'Fermă de conturi cu aliasuri Gmail', 10, { front: aliasNew, blocked: 10 - aliasNew },
    'Punctele și +eticheta din Gmail duc la aceeași căsuță: un singur cont, o singură înscriere.');
  // (b) throwaway inboxes register for Beach, Please!, then the organizer runs the draw
  const regs = [];
  for (let i = 0; i < 10; i++) {
    const a = await signIn(`fan${i}.${Date.now() % 100000}@mailinator.com`, `96.${i}.0.1`);
    if (!a) continue;
    await door('register', { slug: 'beach-please-2027', token: a.token, session: a.session, signals: FAKE_HUMAN, turnstile: 'XXXX.DUMMY.TOKEN.XXXX' }, X(`96.${i}.0.1`));
    regs.push(a);
  }
  const staff = await rpc('staff_login', { p_pin: '202601' });
  if (staff.body && staff.body.ok) await rpc('console_registration_draw', { p_session: staff.body.session, p_slug: 'beach-please-2027' });
  let invited = 0;
  for (const a of regs) { const st = await rpc('registration_status', { p_session: a.session, p_slug: 'beach-please-2027' }); if (st.body && st.body.status === 'invited') invited++; }
  add('disposable_farm', 'Conturi cu emailuri de unică folosință', 10, { front: invited, back: regs.length - invited, blocked: 10 - regs.length },
    'Se pot înscrie, dar nu intră la tragerea la sorți și nu află asta.');
}

const summary = { target: LIVE ? 'live' : 'local', at: new Date().toISOString(), turnstile: LIVE ? 'live config' : 'test key', scenarios };
if (REPORT) {
  const s = await rpc('botlab_report', { p_key: LT, p_summary: summary });
  console.log(s.body && s.body.ok ? 'Rezultatul a fost publicat pe pagina simulării.' : 'Nu am putut publica rezultatul.');
}
await rpc('loadtest_reset', { p_key: LT });
