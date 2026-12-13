export default async (a) => {
  await a.signIn('Producție și site', 'Victor');
  await a.go('#/docs/36fc8ccf', 800);
  const ids = await a.sql("select id from doc_pages where title like 'Ședința din 7%'");
  console.log(ids);
};
