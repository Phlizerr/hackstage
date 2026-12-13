export default async (A) => {
  await A.signIn('Producție și site', 'Victor Enache');
  const ids = Object.fromEntries((await A.sql("select left(id::text,8) k, id::text from doc_pages")).map((r) => [r.k, r.id]));
  for (const [n, k] of [['meet', '36fc8ccf'], ['safety', 'ac97d59f'], ['montaj', '90d3c9af'], ['contracts', '562c95f3']]) {
    await A.go('#/docs/' + ids[k], 1200); await A.shot('x_' + n, { full: true });
  }
  await A.go('#/', 800); await A.shot('x_vhome', { full: true });
  const team = (await A.sql("select t.id from teams t join events e on e.id=t.event_id where e.slug='beach-please-2027' and t.name='Producție și site' and t.parent_id is null"))[0].id;
  await A.go('#/e/beach-please-2027/echipe/' + team, 1200); await A.shot('x_vteam', { full: true });
};
