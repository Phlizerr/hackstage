let PAGE, TEAM;
const TEXT = 'Verifică cu Scena Pro amplasarea turnurilor de delay';
export default async (A) => {
  PAGE = await A.page('Ședința din 7 decembrie'); TEAM = await A.team('Producție și site'); console.log(PAGE, TEAM);
  await A.signIn('Producție și site', 'Victor');
  await A.go('#/docs/' + PAGE, 1200);
  await A.shot('task_page', { full: true, rects: { todo: { text: 'De făcut', within: '.blk.t-h2' }, b8: '#deditor .blk:nth-child(9)', live: '.blk.t-live' } });
  const bc = A.p.locator('#deditor .blk').nth(8).locator('.bc');
  await bc.click(); await A.p.keyboard.press('End'); await A.p.keyboard.press('Enter'); await A.wait(400);
  await A.shot('task_empty', { rects: { newb: '#deditor .blk:nth-child(10)', prev: '#deditor .blk:nth-child(9)' } });
  await A.p.keyboard.type(TEXT, { delay: 25 }); await A.wait(500);
  const nb = A.p.locator('#deditor .blk').nth(9);
  await A.shot('task_typed', { rects: { newb: '#deditor .blk:nth-child(10)', text: '#deditor .blk:nth-child(10) .bc' } });
  await nb.hover(); await A.wait(300);
  await A.shot('task_hover', { rects: { newb: '#deditor .blk:nth-child(10)', assign: '#deditor .blk:nth-child(10) .tassign' } });
  await nb.locator('.tassign').click(); await A.wait(600);
  await A.shot('task_pop', { rects: { pop: '.dpop', who: '#tk-who', due: '#tk-due', team: '#tk-team', go: '#tk-go', assign: '#deditor .blk:nth-child(10) .tassign' } });
  const opt = await A.p.$$eval('#tk-who option', (o) => o.map((x) => [x.value, x.textContent]));
  console.log(opt.map((x) => x[1]).join(' | '));
  const il = opt.find((x) => /Ilinca/.test(x[1]));
  await A.p.selectOption('#tk-who', il[0]); await A.wait(200);
  await A.p.fill('#tk-due', '2026-12-18');
  await A.p.selectOption('#tk-team', TEAM); await A.wait(300);
  await A.p.locator('.dpop .tp-h').click(); await A.wait(200);
  await A.shot('task_pop_filled', { rects: { pop: '.dpop', who: '#tk-who', due: '#tk-due', team: '#tk-team', go: '#tk-go' } });
  await A.p.click('#tk-go'); await A.wait(1500);
  await A.shot('task_done', { toast: true, rects: { newb: '#deditor .blk:nth-child(10)', chip: '#deditor .blk:nth-child(10) .tchip, #deditor .blk:nth-child(10) .chip', toast: '#toast' } });
  await A.p.mouse.click(5, 5); await A.wait(2000);
  // the edition plan, the department filter
  await A.go('#/e/beach-please-2027/plan?dept=' + TEAM, 1200);
  await A.shot('task_plan', { full: true, rects: { row: { text: 'turnurilor de delay', within: '.prow, .step, li, a, button, div' } } });
  // Ilinca: her home, then the line, then the tick
  await A.signIn('Producție și site', 'Ilinca');
  await A.shot('task_ilinca_home', { full: true, rects: { todo: { text: 'turnurilor de delay', within: '.todo-row' }, h: { text: 'Ce ai de făcut', within: 'h2' } } });
  await A.p.locator('.todo-row', { hasText: 'turnurilor de delay' }).locator('a').first().click(); await A.wait(1500); await A.settle(500);
  await A.shot('task_ilinca_line', { rects: { newb: { text: 'turnurilor de delay', within: '.blk' }, box: '.blk.hl .bk, .blk.on .bk' } });
  await A.go('#/e/beach-please-2027/echipe/' + TEAM, 1200);
  await A.shot('task_team', { full: true, rects: { row: { text: 'turnurilor de delay', within: 'li, .trow, .task, a, div' } } });
};
