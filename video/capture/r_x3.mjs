export default async (A) => {
  await A.signIn('Producție și site', 'Victor');
  await A.go('#/docs/36fc8ccf-b15e-4ef3-a674-91f321d994a3', 1200);
  console.log(await A.p.evaluate(() => [...document.querySelectorAll('#deditor .blk')].map((b, i) => i + ' ' + b.className + ' | ' + b.innerText.replace(/\n/g, ' / ').slice(0, 90)).join('\n')));
  await A.shot('task_page', { full: true });
};
