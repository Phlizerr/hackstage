let SAFE, DB;
export default async (A) => {
  SAFE = await A.page('Plan de siguranță'); DB = await A.page('Contracte furnizori');
  await A.signIn('Management general', 'Andreea Marin');
  await A.go('#/docs', 900);
  await A.shot('docs_home', { full: true, rects: { nav: '.u-nav', tree: '.dtree, .docs-tree, aside', main: 'main' } });
  await A.go('#/docs/' + SAFE, 1200);
  await A.shot('docs_safety', { full: true, rects: { cover: '#dcover', title: '#dtitle', meta: '#dmeta', sign: '#dsign', editor: '#deditor', hist: '#dhist', com: '#dcom', more: '#dmore', table: '.t-table, table' } });
  await A.p.click('#dhist'); await A.wait(800);
  const vs = A.p.locator('#dside [data-v]'); const n = await vs.count();
  await vs.nth(Math.min(1, n - 1)).click(); await A.wait(1200);
  await A.shot('docs_history', { rects: { side: '#dside', diff: '.ddiff', ins: '.ddiff ins', del: '.ddiff del' } });
  await A.p.click('[data-close-side]'); await A.wait(400);
  await A.p.click('#dcom'); await A.wait(800);
  await A.shot('docs_comments', { rects: { side: '#dside', cmt: '.cmt' } });
  await A.p.click('[data-close-side]'); await A.wait(400);
  await A.p.evaluate(() => scrollTo(0, 0));
  await A.p.click('#dmore'); await A.wait(500);
  await A.shot('docs_export', { rects: { menu: '.dmenu2', more: '#dmore' } });
  await A.p.keyboard.press('Escape'); await A.p.mouse.click(5, 790); await A.wait(300);
  await A.go('#/docs/' + DB, 1400);
  await A.shot('docs_db_table', { full: true, rects: { tabs: '.dbtabs', table: 'table', title: '#dtitle' } });
  const board = A.p.locator('.dbtabs [data-view]', { hasText: /stări/i });
  if (await board.count()) { await board.first().click(); await A.wait(900); await A.shot('docs_db_board', { full: true, rects: { tabs: '.dbtabs' } }); }
  const cal = A.p.locator('.dbtabs [data-view]', { hasText: /Termene/i });
  if (await cal.count()) { await cal.first().click(); await A.wait(900); await A.shot('docs_db_cal', { full: true, rects: { tabs: '.dbtabs' } }); }
  const all = A.p.locator('.dbtabs [data-view]').first(); await all.click(); await A.wait(500);
};
