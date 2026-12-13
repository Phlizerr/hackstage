export default async (A) => {
  await A.signIn('Management general', 'Andreea Marin');
  await A.go('#/oameni', 800);
  await A.shot('org_chart', { full: true, rects: { search: 'input[type=search], .osearch input, input', owner: { text: 'Sebastian', within: 'button.onode' }, andreea: { text: 'Andreea Marin', within: 'button.onode' },
    irina: { text: 'Irina Matei', within: 'button.onode' }, lineup: { text: 'Line-up', within: 'section, .ocol, div.card' }, navOameni: { text: 'Oameni', within: '.u-nav a' } } });
  const s = A.p.locator('input').first();
  await s.click(); await s.type('Irina', { delay: 60 }); await A.wait(700);
  await A.shot('org_search', { rects: { search: 'input', results: '.oresults, .osr, .card' } });
  await A.p.locator('button.onode, [data-person]', { hasText: 'Irina Matei' }).first().click(); await A.wait(900);
  await A.shot('org_card', { rects: { modal: '.modal, .sheet, [role=dialog]' } });
};
