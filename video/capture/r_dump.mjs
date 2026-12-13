import { writeFileSync } from 'node:fs';
const EV = '#/e/beach-please-2027';
export default async (A) => {
  const PROD = await A.team('Producție și site');
  const pages = [['Producție și site', 'Victor Enache', EV + '/echipe/' + PROD, 'after_team'], ['Producție și site', 'Victor Enache', EV + '/buget', 'bud_after'],
    ['Management general', 'Andreea Marin', EV + '/buget', 'bud_overview'], ['Producție și site', 'Ilinca Rusu', '#/', 'task_ilinca_home'], ['Producție și site', 'Victor Enache', EV + '/plan?dept=' + PROD, 'task_plan'],
    [null, 'Mihai Dobre', EV + '/facturi', 'inv_mihai'], ['Management general', 'Andreea Marin', '#/oameni', 'org_chart'], ['Management general', 'Andreea Marin', '#/docs', 'docs_home']];
  let who = '';
  for (const [d, n, route, name] of pages) {
    if (who !== n) { await A.signIn(d, n); who = n; }
    await A.go(route, 1500);
    const out = await A.p.evaluate(() => {
      const R = (e) => { const r = e.getBoundingClientRect(); return { x: +(r.x + scrollX).toFixed(1), y: +(r.y + scrollY).toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
      const pick = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent).map((e) => ({ sel, ...R(e), t: e.innerText.replace(/\s+/g, ' ').slice(0, 70) }));
      return [...pick('main .card'), ...pick('main h2'), ...pick('main h3'), ...pick('.todo-row'), ...pick('.prow, .step-row, .pstep'), ...pick('.dcard'), ...pick('.invrow'), ...pick('.onode'), ...pick('.ocol'), ...pick('.kpi'), ...pick('nav.tabs'), ...pick('.tline, .trow, .tk-row, li')].filter((x) => x.w > 0);
    });
    writeFileSync(new URL(`../shots/${name}.dump.json`, import.meta.url), JSON.stringify(out, null, 0));
    console.log(name, out.length);
  }
};
