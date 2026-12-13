import { writeFileSync } from 'node:fs';
export default async (A) => {
  await A.signIn('Producție și site', 'Victor Enache');
  await A.go('#/e/beach-please-2027/plan', 1500);
  await A.p.locator('.u-ask').first().click(); await A.wait(1200);
  await A.shot('ai2_open', { rects: { panel: '#asst', input: '.a-in', send: '.a-send', navAsk: '.u-ask' } });
  const q = 'Ce urmează pentru Producție și site în următoarele două săptămâni?';
  await A.p.locator('.a-in').click(); await A.p.locator('.a-in').type(q, { delay: 30 }); await A.wait(300);
  await A.shot('ai2_typed', { rects: { panel: '#asst', input: '.a-in', send: '.a-send' } });
  await A.p.locator('.a-send').click();
  const t0 = Date.now(); const log = []; let last = '';
  while (Date.now() - t0 < 90000) {
    await A.wait(400);
    const txt = await A.p.locator('.a-chat').innerText().catch(() => '');
    if (txt !== last) { log.push({ t: Date.now() - t0, len: txt.length }); last = txt; }
    const busy = await A.p.locator('.a-send').isDisabled().catch(() => false);
    if (!busy && /Aplică|Cere aprobare/.test(txt)) break;
  }
  await A.wait(1500);
  await A.shot('ai2_done', { rects: { panel: '#asst', chat: '.a-chat' } });
  const m = await A.p.evaluate(() => { const c = document.querySelector('.a-chat'); return { sh: c.scrollHeight, ch: c.clientHeight }; });
  await A.p.setViewportSize({ width: 1280, height: 800 + (m.sh - m.ch) + 20 }); await A.wait(800);
  await A.p.evaluate(() => { const c = document.querySelector('.a-chat'); c.scrollTop = 0; });
  await A.wait(300);
  await A.shot('ai2_tall', { rects: { panel: '#asst', chat: '.a-chat', q: '.a-chat .a-q, .a-chat .me, .a-chat > :first-child', cards: '.a-chat .acard', quick: '.a-chat .a-quick, .a-chips' } });
  const blocks = await A.p.evaluate(() => [...document.querySelectorAll('.a-chat > *')].map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className, y: r.y + scrollY, h: r.height, x: r.x, w: r.width, t: e.innerText.slice(0, 80) }; }));
  writeFileSync(new URL('../shots/ai2_stream.json', import.meta.url), JSON.stringify({ log, blocks, chat: m }, null, 1));
  console.log(await A.p.locator('.a-chat').innerText());
};
