// Captures UAN screens for the demo film: runs a recipe (a list of steps) in Chromium at 1280×800, DSF 2, and saves each named
// state as shots/<name>.png plus shots/<name>.json (element rects in CSS px, page size, scroll).
//   node shoot.mjs <recipe.mjs> [only-name-prefix]
import { createRequire } from 'module'; const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const OUT = process.env.OUT || resolve(new URL('../shots/', import.meta.url).pathname);
mkdirSync(OUT, { recursive: true });
const recipe = (await import(resolve(process.argv[2]))).default;
const BASE = process.env.BASE || 'http://localhost:8787';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', args: ['--lang=ro-RO'], env: { ...process.env, LANG: 'ro_RO.UTF-8', LANGUAGE: 'ro' } });
const W = +(process.env.VW || 1280), H = +(process.env.VH || 800), DSF = +(process.env.DSF || 2);
let ctx, p;
const api = {
  BASE,
  async fresh(opts = {}) { if (ctx) await ctx.close(); ctx = await b.newContext({ viewport: { width: opts.w || W, height: opts.h || H }, deviceScaleFactor: opts.dsf || DSF, locale: 'ro-RO', timezoneId: 'Europe/Bucharest' }); p = await ctx.newPage(); api.p = p;
    p.on('console', (m) => { if (m.type() === 'error') console.log('  console error:', m.text().slice(0, 160)); });
    await p.goto(BASE + '/uan/', { waitUntil: 'networkidle' }); await p.waitForTimeout(600); return p; },
  async signIn(dept, name) {
    await api.fresh();
    if (dept) { await p.locator('.lg-depts button', { hasText: dept }).first().click(); await p.waitForTimeout(400); }
    if (!(await p.locator('.lg-p', { hasText: name }).count())) {
      const n = await p.locator('.lg-depts button').count();
      for (let i = 0; i < n; i++) { await p.locator('.lg-depts button').nth(i).click(); await p.waitForTimeout(250); if (await p.locator('.lg-p', { hasText: name }).count()) break; }
    }
    await p.locator('.lg-p', { hasText: name }).first().click();
    await p.waitForLoadState('networkidle'); await p.waitForTimeout(1200); await api.settle();
  },
  async settle(ms = 400) {
    await p.waitForLoadState('networkidle').catch(() => {});
    for (let i = 0; i < 40; i++) { const t = await p.innerText('body').catch(() => ''); if (!/Se încarcă/.test(t)) break; await p.waitForTimeout(250); }
    await p.waitForTimeout(ms);
  },
  async go(hash, ms) { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(300); await api.settle(ms); },
  async sql(q) { const r = await fetch(BASE + '/__sql', { method: 'POST', body: q }); return r.json(); },
  // rects: { key: selector | {text, within?, nth?} } → CSS px relative to the page (scroll included)
  async rects(spec = {}) {
    const out = {};
    for (const [k, v] of Object.entries(spec)) {
      let loc = typeof v === 'string' ? p.locator(v) : v.text ? p.locator(v.within || '*', { hasText: v.text }).locator('visible=true') : null;
      if (v.exact) loc = p.getByText(v.exact, { exact: true });
      if (!loc) continue;
      if (typeof v === 'object' && v.last) loc = loc.last(); else loc = loc.nth((typeof v === 'object' && v.nth) || 0);
      const r = await loc.boundingBox().catch(() => null);
      if (!r) { console.log('  rect missing:', k); continue; }
      const sc = await p.evaluate(() => [scrollX, scrollY]);
      out[k] = { x: +(r.x + sc[0]).toFixed(1), y: +(r.y + sc[1]).toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
    }
    return out;
  },
  async shot(name, { full = false, rects = {}, clip, toast = false } = {}) {
    if (process.argv[3] && !name.startsWith(process.argv[3])) return;
    await p.evaluate((show) => { const t = document.getElementById('toast'); if (t) t.style.visibility = show ? '' : 'hidden'; }, toast);
    const meta = await p.evaluate(() => ({ url: location.href, scrollX, scrollY, docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight, vw: innerWidth, vh: innerHeight }));
    const R = await api.rects(rects);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full, clip, animations: 'disabled', caret: 'hide' });
    writeFileSync(`${OUT}/${name}.json`, JSON.stringify({ name, full, dsf: DSF, ...meta, rects: R }, null, 1));
    console.log('shot', name, full ? `full ${meta.docW}x${meta.docH}` : '', Object.keys(R).join(','));
  },
  wait: (ms) => p.waitForTimeout(ms),
  async page(title) { const r = await api.sql(`select id from doc_pages where title = '${title.replace(/'/g, "''")}' and archived_at is null limit 1`); return r[0] && r[0].id; },
  async team(name) { const r = await api.sql(`select t.id from teams t join events e on e.id = t.event_id where e.slug = 'beach-please-2027' and t.name = '${name.replace(/'/g, "''")}' limit 1`); return r[0] && r[0].id; },
  async dump(sel = 'main') { return p.evaluate((q) => (document.querySelector(q) || document.body).innerText.slice(0, 4000), sel); },
};
try { await recipe(api); } catch (e) { console.error('RECIPE FAILED:', e.message); await p?.screenshot({ path: `${OUT}/_fail.png` }).catch(() => {}); process.exitCode = 1; }
await b.close();
