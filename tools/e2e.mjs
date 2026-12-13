// End-to-end test in headless Chrome against the local dev server.
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE || 'http://localhost:8787';
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url)); mkdirSync(SHOTS, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const fails = [];
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails.push(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage(ctxName) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  // test fans look like an ordinary phone browser; without this, the bot protection (rightly) blocks them
  await p.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36');
  await p.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
  p.on('pageerror', (e) => { console.log(`[${ctxName}] pageerror`, e.message); fails.push(`${ctxName} pageerror: ${e.message}`); });
  p.on('console', (m) => { if (m.type() === 'error') console.log(`[${ctxName}] console.error`, m.text()); });
  return p;
}
const toastText = async (p) => p.$eval('#toast', (e) => e.textContent).catch(() => '');
const waitText = (p, text, timeout = 15000) => p.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, text);
const shot = (p, n, fullPage = false) => p.screenshot({ path: `${SHOTS}${n}.png`, fullPage });

// ---------- home
const A = await newPage('A');
await A.goto(`${BASE}/#/`); await waitText(A, 'Cumpără bilete'); await waitText(A, 'Sunset Session');
ok((await A.evaluate(() => document.body.innerText)).includes('de la 179 €'), 'home: Beach, Please! headline from 179 €, NIBIRU nights listed'); await shot(A, '01-home');
const navTxt = await A.$eval('#nav', (e) => e.innerText);
ok(navTxt.includes('Evenimente') && navTxt.includes('Revânzare') && navTxt.includes('Biletele mele') && !navTxt.includes('Organizator'), 'fan nav: Evenimente, Revânzare, Biletele mele');
ok(await A.$eval('.protobar', (e) => e.innerText.includes('Prototip')), 'prototype marker visible');

// ---------- purchase (Beach, Please! first: the headline flow, then Sunset Session for resale/gate checks)
await A.goto(`${BASE}/#/e/beach-please-2027`);
await A.waitForSelector('#si-email'); await shot(A, '02a-bp-event');
await A.goto(`${BASE}/#/e/sunset-session`);
await A.waitForSelector('#join');
await shot(A, '02-event');
await A.click('#join');
await waitText(A, 'Alege biletele', 20000);
ok(true, 'joined queue after proof of work and got admitted'); await shot(A, '03-admitted');
await A.click('#plus'); await A.click('#plus');
await A.click('#hold');
await A.waitForSelector('#pay');
await shot(A, '04-checkout');
await A.type('#nm', 'Ana Popescu');
await A.$eval('#dob', (e) => { e.value = '2001-05-14'; });
await A.$eval('#cc', (e) => { e.value = '4000 0000 0000 0002'; });
await A.click('#pay');
await A.waitForFunction(() => (document.querySelector('#toast') || {}).textContent?.includes('refuzată'), { timeout: 15000 }).catch(() => {});
ok((await toastText(A)).includes('refuzată'), 'declined test card shows refusal');
await A.waitForFunction(() => !document.querySelector('#pay').disabled, { timeout: 15000 });
await A.$eval('#cc', (e) => { e.value = '4242 4242 4242 4242'; });
await A.click('#pay');
await waitText(A, 'Plata a fost confirmată');
ok(true, 'payment succeeds'); await shot(A, '05-paid');

// ---------- wallet + resale listing
await A.goto(`${BASE}/#/wallet`);
await A.waitForSelector('.qr svg');
await sleep(600);
ok((await A.$$('.ticket')).length === 3, 'wallet shows 3 tickets with QR'); await shot(A, '06-wallet');
const wTxt = await A.evaluate(() => document.body.innerText);
ok(wTxt.includes('Bilet activ') && !wTxt.includes('Codul se schimbă'), 'wallet shows no code countdown, only a live marker');
const payloadA = await A.evaluate(async () => {
  const lib = await import('/lib.js'); const r = await lib.rpc('my_tickets', { p_token: lib.deviceToken() });
  const t = r.tickets[r.tickets.length - 1];
  return { id: t.id, payload: await lib.ticketPayload(t), expired: `NT1.${t.id}.${t.version}.${lib.currentWindow() - 6}.${await lib.ticketCode(t.id, t.version, t.seed, lib.currentWindow() - 6)}` };
});
ok((await A.evaluate(() => document.body.innerText)).includes('14.05.2001'), 'ticket shows date of birth');
// ---------- resale order book: B waits with a buy order, A's listing meets it instantly
const B = await newPage('B');
await B.goto(`${BASE}/#/e/sunset-session`); await B.waitForSelector('#resale'); await B.click('#resale');
await B.waitForSelector('#place'); await shot(B, '08-market-empty');
await B.click('#place'); await B.waitForSelector('#mx');
await B.$eval('#mx', (e) => { e.value = '40'; e.dispatchEvent(new Event('input')); });
await B.type('#nm', 'Bogdan Ionescu'); await B.$eval('#dob', (e) => { e.value = '1996-02-03'; });
await B.click('#go');
await B.waitForFunction(() => (document.querySelector('#toast') || {}).textContent?.includes('Cererea ta e activă'), { timeout: 15000 });
ok(true, 'fan B leaves a buy order: up to 40 € for Acces General');
await B.waitForFunction(() => document.body.innerText.includes('Ai aici o cerere pentru 1 bilet'), { timeout: 10000 });
await shot(B, '08-market-order');
await A.click('[data-sell]'); await A.waitForSelector('#rp');
await A.$eval('#rp', (e) => { e.value = '35'; e.dispatchEvent(new Event('input')); });
const sellLabel = await A.$eval('#go', (e) => e.textContent);
ok(sellLabel.includes('Vinde acum cu 40 €'), `seller A sees the waiting buyer: "${sellLabel}"`); await shot(A, '07-sell-sheet');
await A.click('#go');
await A.waitForFunction(() => (document.querySelector('#toast') || {}).textContent?.includes('Vândut cu 40 €'), { timeout: 15000 });
ok((await toastText(A)).includes('36,80 €'), 'sold instantly at the waiting price (40 €); A receives 36,80 €');
await sleep(1500);
await B.goto(`${BASE}/#/wallet`); await B.waitForSelector('.qr svg'); await sleep(500);
const bTxt = await B.evaluate(() => document.body.innerText);
ok(bTxt.includes('Bogdan Ionescu') && bTxt.includes('· v2') && bTxt.includes('Îndeplinită'), "B's order is filled: ticket reissued as v2 in B's name"); await shot(B, '09-b-wallet', true);
const payloadB = await B.evaluate(async () => { const lib = await import('/lib.js'); const r = await lib.rpc('my_tickets', { p_token: lib.deviceToken() }); return lib.ticketPayload(r.tickets[0]); });

// ---------- A lists another ticket straight from the market page ("Vinde"), then fan D buys it with one tap
await A.goto(`${BASE}/#/resale/sunset-session`); await A.waitForSelector('#sell');
const order = await A.evaluate(() => {
  const y = (sel) => document.querySelector(sel).getBoundingClientRect().top;
  return { book: y('.book'), sell: y('#sell'), place: y('#place') };
});
ok(order.book < order.sell && order.sell <= order.place, 'market page: the sellers and buyers lists come first, the buy and sell buttons right under them');
await A.click('#sell'); await A.waitForSelector('[data-pick]');
const picks = await A.$$('[data-pick]');
ok(picks.length === 2, `"Vinde" on the market asks which of A's ${picks.length} tickets to sell`);
await picks[0].click(); await A.waitForSelector('#rp');
await A.$eval('#rp', (e) => { e.value = '42'; e.dispatchEvent(new Event('input')); });
await A.click('#go');
await A.waitForFunction(() => (document.querySelector('#toast') || {}).textContent?.includes('e la revânzare'), { timeout: 15000 });
ok(true, 'A lists a second ticket at 42 € (cap 43 €) from the market page');
await A.waitForFunction(() => document.body.innerText.includes('Ai aici 1 bilet la vânzare'), { timeout: 10000 });
await shot(A, '07-market-mine');
await A.goto(`${BASE}/#/wallet`);
await A.waitForFunction(() => document.body.innerText.includes('La revânzare cu 42 €'), { timeout: 10000 });
await shot(A, '07-listed');
const D = await newPage('D');
await D.goto(`${BASE}/#/`); await D.waitForSelector('#nav a[href="#/resale"]'); await D.click('#nav a[href="#/resale"]');
await waitText(D, 'Alege evenimentul'); await D.waitForFunction(() => document.body.innerText.includes('de la 42 €'), { timeout: 15000 });
ok((await D.evaluate(() => document.body.innerText)).includes('1 bilet de vânzare · de la 42 €'), 'Revânzare tab lists Sunset Session: 1 bilet de vânzare, de la 42 €'); await shot(D, '08-resale-hub', true);
await D.goto(`${BASE}/#/resale/sunset-session`); await D.waitForSelector('#buy-now');
ok((await D.$eval('#buy-now', (e) => e.textContent)).includes('42 €'), 'fan D sees the cheapest ticket at 42 €'); await shot(D, '08-market');
await D.click('#buy-now'); await D.waitForSelector('#pay');
await D.type('#nm', 'Dana Dumitru'); await D.$eval('#dob', (e) => { e.value = '1999-09-09'; });
await D.click('#pay'); await waitText(D, 'Biletul e al tău', 20000);
ok(true, 'fan D buys it with one tap');
await A.goto(`${BASE}/#/wallet`); await waitText(A, 'Vândute');
await A.waitForFunction(() => document.body.innerText.includes('38,64 €'), { timeout: 10000 }).catch(() => {});
const soldTxt = await A.evaluate(() => document.body.innerText);
ok(soldTxt.includes('36,80 €') && soldTxt.includes('2,00 €') && soldTxt.includes('1,20 €') && soldTxt.includes('38,64 €'),
  'seller A sees both payouts: 36,80 € (40 € − 5% − 3%) and 38,64 € (42 € − 2,10 € − 1,26 €)'); await shot(A, '10-a-sold', true);
// fan phone with no signal: the wallet opens from the saved copy
await A.setOfflineMode(true);
await A.evaluate(() => { location.hash = '#/'; }); await sleep(400); await A.evaluate(() => { location.hash = '#/wallet'; });
await waitText(A, 'Offline'); await A.waitForSelector('.qr svg');
ok((await A.$$('.ticket')).length === 1, 'wallet opens offline from the saved copy, QR still drawn');
await A.setOfflineMode(false);

// ---------- console: finance reads, the manager runs the plan, plans with the assistant and publishes
const C = await newPage('C');
await C.setViewport({ width: 1280, height: 900 });
await C.goto(`${BASE}/uan/#`); await C.waitForSelector('.pad');
for (const d of '202602') await C.click(`.pad button[data-n="${d}"]`);
await waitText(C, 'Ce ai de făcut'); ok(!(await C.evaluate(() => document.body.innerText)).includes('202601'), 'console shows no demo PINs');
await C.goto(`${BASE}/uan/#/e/sunset-session/bilete`); await waitText(C, 'Tipuri de bilete');
ok(!(await C.$('[data-price]')), 'Finance reads the prices, without edit buttons'); await shot(C, '11-console-finance');
const denied = await C.evaluate(async () => {
  const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff'));
  const ev = await lib.rpc('console_event', { p_session: st.session, p_slug: 'sunset-session' });
  return lib.rpc('console_update_price', { p_session: st.session, p_type: ev.types[0].id, p_price: 99 });
});
ok(denied.error === 'permission_denied', 'Finance is denied price change');
// finance can't change the resale cap: it asks the event's manager (UAN has no floating assistant; the request is the same)
await C.goto(`${BASE}/uan/#/e/beach-please-2027/bani`); await C.waitForSelector('#sec .stl'); await sleep(400);
ok(!(await C.$('#asst-fab:not([hidden])')) || !(await C.$eval('#asst-fab', (b) => b.offsetParent)), 'UAN shows no floating assistant button');
const asked = await C.evaluate(async () => {
  const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff'));
  return lib.rpc('console_request', { p_session: st.session, p_action: { type: 'resale_rules', slug: 'beach-please-2027', title: 'Coboară plafonul de revânzare la 120%', enabled: true, cap_pct: 120 }, p_note: 'Comisioanele merită un plafon mai jos' });
});
ok(asked.ok && (asked.to || asked.approver || '').length > 0, "finance asks the event's manager for the change it can't make");
await C.click('#out'); await C.waitForSelector('.pad');
for (const d of '202601') await C.click(`.pad button[data-n="${d}"]`);
await C.waitForFunction(() => document.querySelector('#role') && document.querySelector('#role').textContent.includes('Manager'));
await waitText(C, 'Ce ai de făcut'); await shot(C, '11b-console-home');
ok((await C.$$('.ecard')).length >= 5 && (await C.$$('.todo-row')).length >= 1, "the manager's home: their steps across events, then the events with their plans");
await C.waitForSelector('.req [data-dec$=":yes"]');
ok((await C.$eval('#reqs', (e) => e.innerText)).includes('Mihai') && !!(await C.$('.req .delta .now')), "the manager's home shows finance's request: who asks, now → after");
await shot(C, '11c-console-approvals');
await C.click('.req [data-dec$=":yes"]'); await waitText(C, 'Aprobat și aplicat');
const capNow = await C.evaluate(async () => { const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff')); return (await lib.rpc('console_event', { p_session: st.session, p_slug: 'beach-please-2027' })).event.resale_cap_pct; });
ok(Number(capNow) === 120, "approved from home: the resale cap is now 120% (the Beach, Please! rule), applied with the manager's rights");
await C.goto(`${BASE}/uan/#/jurnal`); await waitText(C, 'Refuzat'); ok(true, 'audit log shows the denial'); await shot(C, '12-audit');
await C.goto(`${BASE}/uan/#/e/sunset-session/plan`); await C.waitForSelector('[data-tick="resale"]');
await C.click('[data-tick="resale"]');
await C.waitForFunction(() => (document.querySelector('[data-tick="resale"]') || {}).dataset?.done === '1', { timeout: 10000 });
ok(true, 'the manager ticks a step of the plan'); await shot(C, '12b-plan');
// the old link to the assistant's tab opens the plan with the assistant beside it; each event has its own conversation
await C.goto(`${BASE}/uan/#/e/sunset-session/asistent`); await C.waitForSelector('#asst:not([hidden]) [data-q]');
await sleep(600); await C.click('#asst [data-q]'); await C.waitForSelector('#asst .nstep', { timeout: 15000 });
ok((await C.$$('#asst .nstep')).length >= 1, 'the assistant beside the plan answers "what next?" with steps, each with who does it'); await shot(C, '12c-assistant');
ok(await C.evaluate(() => { const m = [...document.querySelectorAll('#asst .msg.ai')]; return m.some((x) => x.querySelector('strong')) && !m.some((x) => x.textContent.includes('**')); }),
  "the planner's **bold** shows as bold text, not as asterisks");
const applyBtn = await C.$('#asst [data-do="apply"]');
if (applyBtn) { await applyBtn.click(); await C.waitForSelector('#asst .acard.applied', { timeout: 10000 }); }
ok(!!applyBtn, 'a proposal is applied in one tap from the assistant');
await C.goto(`${BASE}/uan/#/nou`); await C.waitForSelector('#d-name');
ok(!!(await C.$('#d-pub')) && !!(await C.$('#d-draft')), 'a new event starts as a form: publish it or save it as a draft');
await C.click('#ai'); await C.waitForSelector('.chatcard .a-in');
await C.type('.chatcard .a-in', 'Vreau o petrecere de închidere de sezon pe plajă'); await C.click('.chatcard .a-send');
await waitText(C, 'Câte persoane');
await C.type('.chatcard .a-in', '1200 de oameni, prețuri pentru studenți'); await C.click('.chatcard .a-send');
await C.waitForSelector('.chatcard [data-draft]', { timeout: 20000 });
ok(!(await C.$eval('#d-name', (e) => e.value)), 'the planner proposes the event; the form stays empty until the person taps');
await C.click('.chatcard [data-draft]');
await C.waitForFunction(() => (document.querySelector('#d-name') || {}).value, { timeout: 20000 }); await shot(C, '13-agent-draft');
ok((await C.$eval('#d-name', (e) => e.value)).length > 2 && (await C.$$('#d-types .trow')).length >= 2, 'the assistant fills the form: name, size, tickets');
// the sale opens in two minutes, so the waiting room shows before it
await C.$eval('#d-golive', (e) => { e.value = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(Date.now() + 120000)).replace(' ', 'T'); });
await C.click('#d-pub'); await waitText(C, 'Eveniment publicat');
await C.waitForFunction(() => /#\/e\/[^/]+\/prezentare/.test(location.hash), { timeout: 10000 });
ok(true, 'the drafted event is published and opens on its overview'); await shot(C, '14-published');
const newSlug = await C.evaluate(() => location.hash.split('/')[2]);

// pre-golive waiting room on the new event
await B.goto(`${BASE}/#/e/${newSlug}`); await B.waitForSelector('#join'); await B.click('#join');
await waitText(B, 'până la start', 20000); ok(true, 'pre-go-live waiting room shown'); await shot(B, '15-waiting-room');

// ---------- planning depth (013): the brief, the team's own steps with due dates, extras and price waves, the owner's rules
await C.goto(`${BASE}/uan/#/e/${newSlug}/plan`); await C.waitForSelector('details.addstep summary');
await C.click('details.addstep summary'); await C.type('#ns-t', 'Contract cu firma de pază'); await C.select('#ns-r', 'manager');
await C.$eval('#ns-d', (e) => { e.value = '2020-01-15'; });
await C.click('#ns-add'); await waitText(C, 'Pas adăugat'); await waitText(C, 'Contract cu firma de pază');
ok(await C.evaluate(() => [...document.querySelectorAll('.task')].some((t) => t.innerText.includes('Contract cu firma de pază') && t.querySelector('.due.late'))),
  "the team's own step joins the plan with its owner and due date (already late here)");
const dueKey = await C.$eval('.task:not(.done) [data-more]:not([data-more^="c-"])', (b) => b.dataset.more);
await C.click(`[data-more="${dueKey}"]`); await C.waitForSelector('#sm-d');
await C.$eval('#sm-d', (e) => { e.value = '2030-06-01'; }); await C.select('#sm-s', 'doing'); await C.click('#sm-go'); await waitText(C, 'Salvat');
await C.waitForFunction((k) => { const t = document.querySelector(`[data-more="${k}"]`)?.closest('.task'); return t && t.querySelector('.due') && t.innerText.includes('2030') && t.innerText.includes('în lucru'); }, { timeout: 10000 }, dueKey);
ok(true, 'a due date on a built-in step of the plan'); await shot(C, '14a-plan-brief-steps', true);
await C.goto(`${BASE}/uan/#`); await C.waitForSelector('.todo-row');
ok(await C.$eval('.todo-row', (r) => r.innerText.includes('Contract cu firma de pază') && r.innerText.includes('întârziat')), "home's to-do puts the late step first, with its date");
await C.goto(`${BASE}/uan/#/e/${newSlug}/bilete`); await C.waitForSelector('#t-add');
await C.click('#t-add'); await C.waitForSelector('#ty-n');
await C.type('#ty-n', 'Parcare'); await C.$eval('#ty-p', (e) => { e.value = '15'; }); await C.$eval('#ty-c', (e) => { e.value = '200'; });
await C.click('#ty-x'); await C.click('#ty-go'); await waitText(C, 'Tip de bilet adăugat');
await C.waitForFunction(() => [...document.querySelectorAll('td')].some((t) => t.innerText.includes('Parcare') && t.innerText.includes('extra')), { timeout: 10000 });
ok(true, 'an extra (parking) is added after publishing');
await C.click('[data-wv]'); await C.waitForSelector('#wv-rows .wrow'); await C.click('#wv-save'); await waitText(C, 'Valuri salvate');
await C.waitForSelector('.waves .wv.on');
ok((await C.$$('[data-price]')).length === (await C.$$('[data-wv]')).length - 1, "price waves (early bird → final) are set; that type's manual price button gives way to them"); await shot(C, '14c-tickets-waves');
await D.goto(`${BASE}/#/e/${newSlug}`); await D.waitForSelector('.pass .wave', { timeout: 15000 });
ok((await D.$eval('.pass .wave', (e) => e.innerText)).includes('la acest preț, apoi'), 'fans see the price wave: how many are left at this price, then the next price'); await shot(D, '15b-fan-wave');
// phone width: the new plan and ticket screens fit
await C.setViewport({ width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const wide = [];
for (const sec of ['plan', 'bilete']) { await C.goto(`${BASE}/uan/#/e/${newSlug}/${sec}`); await sleep(900); if (await C.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) wide.push(sec); await shot(C, `14d-${sec}-phone`, true); }
await C.click('[data-wv]'); await C.waitForSelector('#wv-rows .wrow'); await shot(C, '14e-waves-phone'); await C.click('.modal-bg .modal [data-close]');
ok(!wide.length, `the plan and tickets fit at 375 px (${wide.join(', ') || 'no overflow'})`);
await C.setViewport({ width: 1280, height: 900 });
// the owner's rules: resale at most 120%, everywhere; the team reads them, the database enforces them
const O = await newPage('O'); await O.setViewport({ width: 1280, height: 900 });
await O.goto(`${BASE}/uan/#`); await O.waitForSelector('.pad');
for (const d of '999999') await O.click(`.pad button[data-n="${d}"]`);
await waitText(O, 'Ce ai de făcut');
await O.goto(`${BASE}/uan/#/reguli`); await O.waitForSelector('#ru-save');
await O.select('#ru-cap', '120'); await O.click('#ru-addp'); await O.type('[data-pi="0"]', 'Corectitudine pentru fani înainte de venit');
await O.click('#ru-save'); await waitText(O, 'Reguli salvate'); await shot(O, '14f-rules-owner');
await C.goto(`${BASE}/uan/#/reguli`); await waitText(C, 'Corectitudine pentru fani înainte de venit');
ok(await C.$eval('#ru-cap', (s) => s.disabled) && !(await C.$('#ru-save')), "the manager reads the organization's rules; only the owner edits them");
await C.goto(`${BASE}/uan/#/e/sunset-session/revanzare`); await C.waitForSelector('#cap');
ok(await C.$eval('#cap option[value="130"]', (o) => o.disabled) && !(await C.$eval('#cap option[value="120"]', (o) => o.disabled)),
  "the manager's resale cap stops at the owner's rule: options above 120% are off");
const overRule = await C.evaluate(async () => { const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff')); return lib.rpc('console_resale_settings', { p_session: st.session, p_slug: 'sunset-session', p_enabled: true, p_cap_pct: 140 }); });
ok(overRule.error === 'org_rule' && Number(overRule.max) === 120, 'the database refuses a resale cap above the rule');
await O.close();

// ---------- the platform concept (014–017): feature pages, approvals between people, credentials, the new console pages
const P = await newPage('P');
await P.goto(`${BASE}/#/info/platforma`); await waitText(P, 'Harta funcțiilor');
ok((await P.$$('figure.dg svg')).length >= 3 && (await P.$$('.fcard')).length === 32, 'the platform overview: feature map, change path, flows and 32 feature cards');
await P.goto(`${BASE}/#/info/f/adm`); await P.waitForSelector('#as-go');
await P.select('#as-i', 'day2'); await P.select('#as-d', '3'); await P.click('#as-go');
ok((await P.$eval('.verdict-card', (e) => e.innerText)).includes('Nu e valabil azi'), 'the ADM page simulates the gate: a day-2 ticket on day 3 is refused, with the reason'); await shot(P, '26-feature-adm');
const featOverflow = await P.evaluate(async () => { const bad = []; for (const id of ['org', 'iam', 'ppl', 'prm', 'apr', 'crd', 'shf', 'live', 'dsh', 'api', 'cal']) { location.hash = `#/info/f/${id}`; await new Promise((r) => setTimeout(r, 400)); if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(id); } return bad; });
ok(!featOverflow.length, `feature pages fit at 375 px (${featOverflow.join(', ') || 'no overflow'})`);
// Andreea raises the VIP price by more than 10%: the Beach, Please! policy sends it to Bianca, who approves it on her phone
const vipBefore = await C.evaluate(async () => { const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff'));
  const ev = await lib.rpc('console_event', { p_session: st.session, p_slug: 'beach-please-2027' }); const t = ev.types.find((x) => x.name === 'VIP');
  const r = await lib.rpc('console_update_price', { p_session: st.session, p_type: t.id, p_price: t.price + 60 }); return { price: t.price, r }; });
ok(vipBefore.r.error === 'needs_approval' && vipBefore.r.approver === 'Bianca', "the manager's +20% VIP price goes to Bianca, the Beach, Please! admin, instead of applying");
const Bi = await newPage('Bi');
await Bi.goto(`${BASE}/uan/#`); await Bi.waitForSelector('.pad');
for (const dg of '202605') await Bi.click(`.pad button[data-n="${dg}"]`);
await waitText(Bi, 'Ce ai de făcut');
ok(await Bi.$eval('#notif-n', (e) => !e.hidden && Number(e.textContent) >= 1), "Bianca's bell shows the new notification");
await Bi.waitForSelector('.req [data-dec$=":yes"]'); await shot(Bi, '27-bianca-approval');
await Bi.click('.req [data-dec$=":yes"]'); await waitText(Bi, 'Aprobat și aplicat');
const vipAfter = await C.evaluate(async () => { const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff'));
  return (await lib.rpc('console_event', { p_session: st.session, p_slug: 'beach-please-2027' })).types.find((x) => x.name === 'VIP').price; });
ok(vipAfter === vipBefore.price + 60, 'approved by the brand admin, the price applies exactly as asked');
await Bi.goto(`${BASE}/uan/#/notificari`); await waitText(Bi, 'Te așteaptă o aprobare');
ok(!/push|SMS/.test(await Bi.evaluate(() => document.querySelector('#cmain').innerText)), 'notifications name no simulated channel (push, email, SMS)'); await shot(Bi, '28-notifications');
// credentials: Bianca approves the crew the manager asked for; the holder's link shows a rotating code
await Bi.goto(`${BASE}/uan/#/e/beach-please-2027/acreditari`); await Bi.waitForSelector('#ca-yes');
await Bi.click('#ca-yes'); await waitText(Bi, 'Emise:');
await Bi.waitForSelector('a[href^="#/acreditare/"]'); await shot(Bi, '29-credentials', true);
const credHref = await Bi.$eval('a[href^="#/acreditare/"]', (a) => a.getAttribute('href'));
await D.goto(`${BASE}/${credHref}`); await D.waitForSelector('.cred .qrbox svg');
ok((await D.evaluate(() => document.body.innerText)).includes('Codul se schimbă la 15 secunde'), "the holder's credential page shows a rotating QR, like a ticket"); await shot(D, '30-credential');
// the new console pages, at phone width
const pagesOk = await Bi.evaluate(async () => {
  const bad = [], wide = [];
  for (const h of ['oameni', 'oameni/organigrama', 'oameni/drepturi', 'organizatie', 'reguli', 'panou', 'integrari', 'jurnal', 'notificari', 'e/beach-please-2027/prezentare', 'e/beach-please-2027/detalii',
    'e/beach-please-2027/harta', 'e/beach-please-2027/echipa', 'e/beach-please-2027/ture', 'e/beach-please-2027/acreditari', 'e/beach-please-2027/live', 'e/beach-please-2027/bani', 'e/beach-please-2027/poarta']) {
    location.hash = `#/${h}`; await new Promise((r) => setTimeout(r, 1600));
    const t = document.body.innerText;
    if (/Ceva nu a mers|Nu se poate deschide/.test(t)) bad.push(h);
    if (document.documentElement.scrollWidth > innerWidth + 1) wide.push(h);
  }
  return { bad, wide };
});
ok(!pagesOk.bad.length, `the platform pages open for the brand admin (${pagesOk.bad.join(', ') || 'all'})`);
ok(!pagesOk.wide.length, `and fit at 375 px (${pagesOk.wide.join(', ') || 'no overflow'})`);
await Bi.goto(`${BASE}/uan/#/e/beach-please-2027/live`); await waitText(Bi, 'Porțile se deschid'); await shot(Bi, '31-live');
ok((await Bi.$$('.gcard')).length === 12, 'before the festival, the live board shows its 12 gates and who is on shift (no made-up entries)');
const alertTo = await Bi.evaluate(async () => { const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff'));
  return lib.rpc('console_live_alert', { p_session: st.session, p_slug: 'beach-please-2027', p_gate: 'n3', p_kind: 'queue', p_note: 'test' }); });
ok(alertTo.ok && alertTo.to === 'Radu', 'a queue alert at Nord 3 goes to Radu, who covers the North gates');
await Bi.close(); await P.close();

// ---------- Beach, Please!: verified account (email code + passkey), registration, draw, purchase
const V = await newPage('V');
const cdp = await V.createCDPSession();
await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await V.goto(`${BASE}/#/e/beach-please-2027`);
await waitText(V, 'Intră în cont ca să cumperi');
ok(!(await V.$('#join')), 'Beach, Please!: no buy button before signing in');
await V.type('#si-email', 'vera.verificat@example.ro'); await V.click('#si-send');
await V.waitForSelector('#si-code');
await V.waitForFunction(() => document.querySelector('#si-code').value.length === 6, { timeout: 15000 });
await V.click('#si-verify');
await waitText(V, 'Adaugă un passkey'); await V.click('#si-add');
await waitText(V, 'Înscrie-te la vânzare', 20000);
ok(true, 'signed in with an email code and added a passkey'); await shot(V, '21-bp-register');
await V.click('#reg'); await waitText(V, 'Următoarea tragere la sorți', 20000);
ok(true, 'registered for the invitation draw'); await shot(V, '22-bp-registered');
await C.goto(`${BASE}/uan/#/e/beach-please-2027/vanzare`);
await C.waitForSelector('[data-draw]'); await shot(C, '23-console-registrations');
await C.click('[data-draw]');
await waitText(V, 'Cumpără bilete', 20000);
ok(true, "the invitation reaches the fan's page after the organizer's draw");
await V.click('#join'); await waitText(V, 'Alege biletele', 20000);
await V.click('#hold'); await V.waitForSelector('#pay');
await V.type('#nm', 'Vera Verificat'); await V.$eval('#dob', (e) => { e.value = '1998-03-04'; });
await V.click('#pay'); await waitText(V, 'Plata a fost confirmată', 20000);
ok(true, 'the invited, verified fan buys a Beach, Please! pass'); await shot(V, '24-bp-paid');
await V.goto(`${BASE}/#/cont`); await waitText(V, 'Ieși din cont');
ok((await V.evaluate(() => document.body.innerText)).includes('Un passkey activ'), 'account page shows the passkey and the registration'); await shot(V, '25-account');
await V.click('#acc-out'); await V.waitForSelector('#si-pk'); await V.click('#si-pk');
await waitText(V, 'Ieși din cont', 15000);
ok(true, 'signs back in with the passkey, no email code');

// ---------- gate
const G = await newPage('G');
await G.goto(`${BASE}/uan/#/gate`); await G.waitForSelector('#pin');
await G.type('#pin', '202603'); await G.click('#go');
await G.waitForSelector('.tile'); await G.goto(`${BASE}/uan/#/gate/sunset-session`);
await waitText(G, 'bilete în lista locală'); await shot(G, '16-gate');
const scan = async (code) => { await G.$eval('#manual', (e, v) => { e.value = v; }, code); await G.click('#check'); await G.waitForSelector('.verdict'); const t = await G.$eval('.verdict', (e) => e.innerText); await G.$eval('.verdict', (e) => e.remove()); return t; };
await G.click('#sync'); await sleep(800);
// fresh code right before scanning (B's earlier code has rotated out by now)
const payloadBNow = await B.evaluate(async () => { const lib = await import('/lib.js'); const r = await lib.rpc('my_tickets', { p_token: lib.deviceToken() }); return lib.ticketPayload(r.tickets[0]); });
let v = await scan(payloadBNow); ok(v.includes('Valid'), `B new ticket is valid (${v.split('\n')[1]})`);
v = await scan(payloadBNow); ok(v.includes('Deja intrat'), 'second scan = already inside');
v = await scan('NT1.garbage'); ok(v.includes('nerecunoscut'), 'garbage code rejected');
v = await scan(payloadA.expired); ok(v.includes('expirat') || v.includes('revândut') || v.includes('Deja'), `expired/screenshot code rejected (${v.split('\n')[1]})`);
// offline scan of A's remaining ticket
const payloadA2 = await A.evaluate(async () => { const lib = await import('/lib.js'); const r = await lib.rpc('my_tickets', { p_token: lib.deviceToken() }); const t = r.tickets[0]; return { v: t.version, p: await lib.ticketPayload(t) }; });
await G.setOfflineMode(true); await G.evaluate(() => window.dispatchEvent(new Event('offline')));
v = await scan(payloadA2.p); ok(v.includes('Valid'), `offline scan validates locally (${v.replace(/\n/g,' | ')})`);
await shot(G, '17-gate-offline');
// regression: re-opening the gate offline with an old list must not shift its clock (used to turn every code into 'Cod expirat')
await G.evaluate(() => { const k = 'nt_manifest:sunset-session'; const m = JSON.parse(localStorage[k]); m.server_now = new Date(Date.now() - 3600e3).toISOString(); localStorage[k] = JSON.stringify(m); location.hash = '#/'; });
await sleep(400); await G.evaluate(() => { location.hash = '#/gate/sunset-session'; }); await G.waitForSelector('#manual');
const freshB = await B.evaluate(async () => { const lib = await import('/lib.js'); const r = await lib.rpc('my_tickets', { p_token: lib.deviceToken() }); return lib.ticketPayload(r.tickets[0]); });
v = await scan(freshB); ok(v.includes('Deja intrat'), 'gate re-opened offline keeps server time (fresh code gives Deja intrat, not Cod expirat)');
await G.setOfflineMode(false); await G.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(1500);
const synced = await G.evaluate(() => document.body.innerText.includes('0 scanări de trimis'));
ok(synced, 'scans synced after reconnect');
// the scanner's guide, and "Cheamă coordonatorul": Ioana reports to Andreea, so the alert reaches the manager's console
ok((await G.$$('.faq')).length >= 5, 'the scanner has a "what do I do if…" guide for its verdicts');
await G.click('#callc'); await G.waitForSelector('[data-kind="queue"]');
await G.type('#anote', 'Coadă până la parcare'); await G.click('[data-kind="queue"]');
await waitText(G, 'Alerta a ajuns la Andreea'); await shot(G, '17b-gate-alert');
const inboxM = await C.evaluate(async () => { const lib = await import('/lib.js'); const st = JSON.parse(localStorage.getItem('nt_staff')); return lib.rpc('console_requests', { p_session: st.session }); });
ok(inboxM.inbox.some((x) => x.kind === 'alert' && x.note === 'Coadă până la parcare'), "a scanner's alert waits in the manager's console");

// ---------- live sim
const L = await newPage('L'); await L.setViewport({ width: 1280, height: 900 });
await L.goto(`${BASE}/#/info/simulare`); await L.waitForSelector('#go');
await L.select('#speed', '50'); await L.click('#go');
await waitText(L, 'Raportul simulării', 60000);
const rep = await L.evaluate(() => document.querySelector('#report').innerText);
ok(!rep.includes('Picat'), 'simulation report: all checks passed'); await shot(L, '18-live');

// ---------- info + demo guide
const I = await newPage('I');
let infoTxt = '', svgs = 0;
for (const [tab, title] of [['', 'Platforma de ticketing'], ['revanzare', 'Platforma de revânzare'], ['cont', 'Contul utilizatorului'], ['organizatori', 'Platforma organizatorului']]) {
  await I.goto(`${BASE}/#/info${tab ? `/${tab}` : ''}`); await waitText(I, title);
  ok((await I.$$('.infotabs a')).length === 4 && (await I.$eval('.infotabs a.on', (a) => a.textContent)) === title, `How it works › ${title} is its own tab`);
  svgs += await I.$$eval('figure.dg svg', (xs) => xs.length); infoTxt += await I.evaluate(() => document.body.innerText);
  await shot(I, `19-info${tab ? `-${tab}` : ''}`);
}
ok(svgs >= 5 && ['Sala de așteptare', 'HMAC-SHA256', 'mod avion', '202,40', 'Passkey', 'Biletele mele', 'jurnalul de audit', 'Agentul', 'Deschide simularea', 'Ce urmează'].every((t) => infoTxt.includes(t)), `the four tabs have ${svgs} diagrams and every mechanism`);
await I.goto(`${BASE}/#/demo`); await waitText(I, 'Ghid demo');
const demoTxt = await I.evaluate(() => document.body.innerText);
ok(['202601', '202602', '202603', '202604', '4242 4242 4242 4242', '0002'].every((t) => demoTxt.includes(t)), 'demo guide has PINs and test cards'); await shot(I, '20-demo');
const overflow = await I.evaluate(async () => { const bad = []; for (const h of ['#/', '#/e/beach-please-2027', '#/resale', '#/resale/beach-please-2027', '#/resale/sunset-session', '#/wallet', '#/info', '#/info/revanzare', '#/info/cont', '#/info/organizatori', '#/demo']) { location.hash = h; await new Promise((r) => setTimeout(r, 700)); if (document.documentElement.scrollWidth > innerWidth + 1) bad.push(h); } return bad; });
ok(!overflow.length, `no horizontal overflow at 375 px (${overflow.join(', ') || 'none'})`);

await browser.close();
console.log(fails.length ? `\n${fails.length} FAILURES:\n- ${fails.join('\n- ')}` : '\nALL E2E CHECKS PASSED');
process.exit(fails.length ? 1 : 0);
