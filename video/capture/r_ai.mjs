export default async (A) => {
  await A.signIn('Producție și site', 'Victor Enache');
  await A.go('#/e/beach-please-2027/plan', 1200);
  await A.p.locator('.ev-ask, .u-ask').first().click(); await A.wait(900);
  await A.shot('ai_open', { rects: { panel: '#asst', input: '.a-in', send: '.a-send', navAsk: '.u-ask', evAsk: '.ev-ask' } });
  const q = process.env.Q || 'Ce urmează pentru Producție și site în următoarele două săptămâni?';
  await A.p.locator('.a-in').click(); await A.p.locator('.a-in').type(q, { delay: 35 }); await A.wait(300);
  await A.shot('ai_typed', { rects: { panel: '#asst', input: '.a-in', send: '.a-send' } });
  await A.p.locator('.a-send').click();
  const t0 = Date.now(); let n = 0, last = '';
  while (Date.now() - t0 < 60000) {
    await A.wait(650);
    const txt = await A.p.locator('#asst').innerText();
    const busy = await A.p.locator('.a-send').isDisabled().catch(() => false);
    if (txt !== last) { await A.shot(`ai_s${String(n++).padStart(2, '0')}`, { rects: { panel: '#asst', chat: '.a-chat' } }); last = txt; }
    if (!busy && n > 2 && /Aplică|Cere aprobare|Modifică/.test(txt)) break;
  }
  await A.wait(1500);
  await A.shot('ai_done', { rects: { panel: '#asst', chat: '.a-chat', cards: '.a-chat .acard, .a-chat .card', apply: { text: 'Aplică', within: 'button' } } });
  console.log(await A.p.locator('#asst').innerText());
};
