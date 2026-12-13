export default async (A) => {
  await A.signIn('Producție și site', 'Victor Enache');
  await A.go('#/e/beach-please-2027/prezentare', 1000);
  const info = await A.p.evaluate(() => { const b = document.querySelector('.ev-ask'); const cs = getComputedStyle(b); const r = b.getBoundingClientRect();
    const span = b.querySelector('span'); const c2 = getComputedStyle(span);
    return { r: [r.x, r.y, r.width, r.height], bg: cs.backgroundColor, color: cs.color, pos: cs.position, spanColor: c2.color, parent: b.parentElement.className, html: b.outerHTML.slice(0, 300), sheets: [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].filter((x) => x.selectorText && b.matches(x.selectorText)).map((x) => x.cssText.slice(0, 200)); } catch { return []; } }) }; });
  console.log(JSON.stringify(info, null, 1));
  await A.shot('x_evbar', { clip: { x: 900, y: 0, width: 380, height: 90 } });
};
