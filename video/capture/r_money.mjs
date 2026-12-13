const EV = '#/e/beach-please-2027';
export default async (A) => {
  const PROD = await A.team('Producție și site');
  // the general manager: every department's money
  await A.signIn('Management general', 'Andreea Marin');
  await A.go(EV + '/buget', 1500);
  await A.shot('bud_overview', { full: true, rects: { kpis: '.kpis', prod: { text: 'Producție și site', within: '.dcard, .card, section, div' }, move: '#bm-new' } });
  // the production head: his department's page, its money card
  await A.signIn('Producție și site', 'Victor Enache');
  await A.go(EV + '/echipe/' + PROD, 1500);
  await A.shot('bud_team_victor', { full: true, rects: { bani: { text: 'Bani', within: '.card, section' } } });
  // the operations head asks for 25.000 € of production's unsplit money, for a second ambulance
  await A.signIn('Operațiuni', 'Radu Ionescu');
  await A.go(EV + '/buget', 1500);
  await A.shot('bud_radu', { full: true, rects: { move: '#bm-new' } });
  await A.p.click('#bm-new'); await A.wait(600);
  await A.shot('bud_move_empty', { rects: { modal: '.modal, [role=dialog]', from: '#mv-f', to: '#mv-t' } });
  const fromOpt = await A.p.$$eval('#mv-f option', (o) => o.map((x) => [x.value, x.textContent]));
  const toOpt = await A.p.$$eval('#mv-t option', (o) => o.map((x) => [x.value, x.textContent]));
  console.log(fromOpt.map((x) => x[1]).join(' | ')); console.log(toOpt.map((x) => x[1]).join(' | '));
  await A.p.selectOption('#mv-f', 'd:' + PROD);
  await A.p.selectOption('#mv-t', toOpt.find((x) => /Medical și ambulanță/.test(x[1]))[0]);
  await A.p.fill('#mv-a', '25000');
  await A.p.click('#mv-r'); await A.p.keyboard.type('A doua ambulanță pentru nopțile de vineri și sâmbătă', { delay: 10 });
  await A.wait(300);
  await A.shot('bud_move_filled', { rects: { modal: '.modal, [role=dialog]', from: '#mv-f', to: '#mv-t', amt: '#mv-a', why: '#mv-r', hint: '#mv-h', go: '#mv-go' } });
  await A.p.click('#mv-go'); await A.wait(1500);
  await A.shot('bud_move_sent', { full: true, toast: true, rects: { toast: '#toast', moves: { text: 'A doua ambulanță', within: '.mvrow, .card div, li, tr, div' } } });
  // finance: the request waits on his home
  await A.signIn(null, 'Mihai Dobre');
  await A.shot('bud_mihai_home', { full: true, rects: { req: { text: 'ambulanță', within: '.rq, .req, .card, li, div' }, h: { text: 'Te așteaptă', within: 'h2' } } });
  // contracts, orders, invoices, as finance
  await A.go(EV + '/contracte', 1500);
  await A.shot('ct_list', { full: true, rects: { scena: { text: 'Scena Pro', within: '.krow' }, kpis: '.kpis' } });
  await A.p.locator('.krow', { hasText: 'Scena Pro' }).first().click(); await A.wait(900);
  await A.shot('ct_sheet', { rects: { modal: '.modal, [role=dialog]' } });
  await A.p.keyboard.press('Escape'); await A.wait(300);
  await A.go(EV + '/comenzi', 1500);
  await A.shot('po_list', { full: true, rects: { po1: { text: 'PO-0001', within: '.porow' } } });
  await A.go(EV + '/facturi', 1500);
  await A.shot('inv_before', { full: true, rects: { kpis: '.kpis', send: '#iv-send' } });
};
