const EV = '#/e/beach-please-2027';
export default async (A) => {
  // the sign-in: choose a department, then a person
  await A.fresh();
  await A.shot('role_login', { rects: { title: { text: 'Cine intră?', within: 'h1' }, depts: '.lg-depts', people: '.lg-people', lineup: { text: 'Line-up', within: '.lg-depts button' } } });
  await A.p.locator('.lg-depts button', { hasText: 'Line-up' }).click(); await A.wait(500);
  await A.shot('role_login_lineup', { rects: { depts: '.lg-depts', people: '.lg-people', bianca: { text: 'Bianca', within: '.lg-p' }, irina: { text: 'Irina', within: '.lg-p' }, lineup: { text: 'Line-up', within: '.lg-depts button' } } });
  const who = [['Management general', 'Andreea Marin', 'andreea'], ['PR și comunicare', 'Diana Pârvu', 'diana'], ['Line-up', 'Irina Matei', 'irina'], ['Alte roluri', 'Daria Pop', 'daria'], ['Line-up', 'Bianca Stan', 'bianca']];
  for (const [dept, name, k] of who) {
    await A.signIn(dept, name);
    await A.shot(`role_home_${k}`, { rects: { nav: '.u-nav', side: '.u-side, aside', main: 'main' } });
    if (k === 'daria') continue;
    await A.go(EV, 900);
    await A.shot(`role_ev_${k}`, { rects: { tabs: 'nav.tabs', bar: '.ev-bar', nav: '.u-nav' } });
    if (k === 'irina' || k === 'bianca') {
      await A.go(EV + '/artisti', 1000);
      await A.shot(`role_lineup_${k}`, { full: true, rects: { tabs: 'nav.tabs', sub: 'nav.subtabs', fee1: { text: k === 'irina' ? 'onorariu ascuns' : '€', within: '.tiny, span, b, div' } } });
    }
  }
};
