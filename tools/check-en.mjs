// The English site, page by page, in headless Chrome against the local dev server: opens every fan page, the info
// pages, the gate scanner and every console screen in English, and lists the text on screen that still looks Romanian.
// Best with the demo data: run tools/dev-server.mjs --demo first.
// CHROME=… BASE=http://localhost:8787 node check-en.mjs [--all]   (--all prints every line found, not just the first 12 a page)
import puppeteer from 'puppeteer-core';

const BASE = process.env.BASE || 'http://localhost:8787';
const ALL = process.argv.includes('--all');
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

// Romanian letters or common Romanian words; names of places, companies and people are left out
const RO = /[ăâîșțşţĂÂÎȘȚŞŢ]|\b(și|sau|pentru|bilete|biletul|evenimente|evenimentul|până|acum|vânzare|coadă|intrare|este|sunt|nu|cu|pe|la|din|de|un|o|al|ale)\b/i;
const NAMES = /Costinești|Berărie|Constanța|București|Berăria|Promenada NIBIRU|Ștefan|Șerban|Răzvan|Lazăr|Rareș|Tănase|Crăciun|Rădulescu|Văduva|Cătălin|Dragoș|Ionuț|Laurențiu|Mihăilă|Bălan|Ciobanu|Stoica|Neagu|Popescu|Ionescu|Marin|Stan|Dobre|Petrescu|Pavel|Constantin|Toma|Rusu|Nica|Bucur|Petcu|Chiriac|Diaconu|Ilie|SRL|Radio /g;

async function scan(page, label) {
  const found = await page.evaluate(() => {
    const out = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      // textareas hold the stored text being edited (shown as it is stored, on purpose); the language switch names Română
      if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA'].includes(el.tagName) || el.closest('[hidden], .mono, code, .kbd, svg title, #lang, .ulang')) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') continue;
      const t = n.textContent.replace(/\s+/g, ' ').trim();
      if (t.length > 1) out.add(t);
    }
    document.querySelectorAll('[placeholder], [title], [aria-label]').forEach((el) => !el.closest('#lang, .ulang') && ['placeholder', 'title', 'aria-label'].forEach((a) => {
      const v = el.getAttribute(a); if (v) out.add(`[${a}] ${v}`);
    }));
    return [...out];
  });
  const bad = found.filter((t) => RO.test(t.replace(NAMES, '')) && !/^\[(placeholder)\] .*@/.test(t) && !/^[A-ZĂÂÎȘȚ]{2}$/.test(t)); // two capitals: a person's initials
  console.log(`${bad.length ? 'RO  ' : 'ok  '} ${label}${bad.length ? ` (${bad.length})` : ''}`);
  (ALL ? bad : bad.slice(0, 12)).forEach((t) => console.log(`       ${t.slice(0, 160)}`));
  return bad.length;
}

const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
await page.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
page.on('pageerror', (e) => errors.push(e.message));
const go = async (hash, wait = 1500) => { await page.goto(`${BASE}/${hash}`, { waitUntil: 'domcontentloaded' }); await sleep(wait); };

await go('?lang=en#/', 2000);
let total = 0;
const fan = ['#/', '#/e/beach-please-2027', '#/e/sunset-session', '#/e/closing-party-2027', '#/e/berarie-live', '#/resale', '#/resale/sunset-session',
  '#/resale/stand-up-the-fool', '#/wallet', '#/cont', '#/demo', '#/info', '#/info/cont', '#/info/organizatori', '#/info/platforma', '#/info/simulare',
  ...['org', 'iam', 'ppl', 'prm', 'grp', 'aud', 'ntf', 'prv', 'env', 'evt', 'tix', 'sale', 'rsl', 'crd', 'adm', 'gate', 'shf', 'live', 'inc', 'plan', 'apr', 'rul', 'dsh', 'stl', 'ast', 'api', 'dir', 'wfm', 'cal', 'acc', 'pm'].map((f) => `#/info/f/${f}`)];
for (const h of fan) { await go(h); total += await scan(page, h); }

// the console, as the owner (local PIN 999999): every screen and every section of Beach, Please! and of the past Halloween night
await go('uan/#/', 1500);
for (const d of '999999') await page.click(`.pad button[data-n="${d}"]`);
await sleep(2500);
total += await scan(page, 'uan/#/');
const consoleRoutes = ['panou', 'nou', 'oameni', 'oameni/organigrama', 'oameni/drepturi', 'oameni/import', 'organizatie', 'reguli', 'integrari', 'jurnal', 'notificari', 'docs'];
const sections = ['prezentare', 'plan', 'bilete', 'vanzare', 'revanzare', 'echipa', 'ture', 'harta', 'acreditari', 'poarta', 'live', 'bani', 'detalii', 'documente', 'echipe', 'control', 'comercianti', 'sponsori', 'banca'];
for (const r of consoleRoutes) { await go(`uan/#/${r}`, 2000); total += await scan(page, `uan/#/${r}`); }
for (const ev of ['beach-please-2027', 'halloween-nibiru-2026', 'sunset-session']) {
  for (const sec of sections) { await go(`uan/#/e/${ev}/${sec}`, 2000); total += await scan(page, `uan/#/e/${ev}/${sec}`); }
}
// the gate scanner (gate PIN 202603 on the demo)
await go('uan/#/gate', 1500);
total += await scan(page, 'uan/#/gate');

console.log(`\n${total} lines that look Romanian${errors.length ? `; page errors: ${errors.length}` : ''}`);
errors.slice(0, 10).forEach((e) => console.log('  pageerror', e));
await browser.close();
