// Local test of migration 028 with PGlite: UAN on Telegram, against Telegram updates written by hand and a fake Telegram API.
// Linking a person and a team's group (one-time codes), what reaches a person (their notifications, with buttons) and a group
// (its new tasks, ticks, decisions once they have stood, never from a private or marked page), the buttons (tick with the
// person's own rights, approve a request or a page's sign-off, record a suggested decision), the group's commands (/sarcini,
// /saptamana, /decizii, /decizie also as a reply, /sarcina for oneself or, from the lead, for someone), the morning summary,
// unlinking, updates seen twice, the bot (supabase/functions/telegram/bot.js) moving messages, and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createBot } from '../supabase/functions/telegram/bot.js';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed']) await db.query(`select public.${f}()`);
await db.exec(`update staff set pin = '717171' where name like 'Maria Ionescu%'; update staff set pin = '727272' where name like 'Tudor Văduva%';`);

const rpc = async (fn, args = {}) => {
  const keys = Object.keys(args);
  const r = await db.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`,
    keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])));
  return r.rows[0].r;
};
const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const login = async (pin) => (await call('staff_login', pin)).session;
const man = await login('202601'), fin = await login('202602'), ops = await login('202604'), bia = await login('202605'), maria = await login('717171');
const id = async (pin) => (await one(`select id from staff where pin = $1`, [pin])).id;
const [manId, finId, opsId, biaId, mariaId, tudorId] = [await id('202601'), await id('202602'), await id('202604'), await id('202605'), await id('717171'), await id('727272')];
const nord = (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = 'beach-please-2027' and t.name = 'Porțile Nord'`)).id;
const meet = (await one(`select id from doc_pages where title = 'Ședința din 7 decembrie'`)).id;

// Telegram, by hand: people's ids, the North gates' group
const TG = { man: 1001, ops: 1002, maria: 1003, tudor: 1004, bia: 1005, fin: 1006, stranger: 1099 }, GROUP = -1002001;
let n = 100;
const up = async (o) => rpc('tg_handle', { p_update: { update_id: ++n, ...o } });
const pm = (from, text) => up({ message: { message_id: n * 10, chat: { id: from, type: 'private' }, from: { id: from, first_name: 'X', username: `u${from}` }, text } });
const gm = (from, text, extra = {}) => up({ message: { message_id: n * 10, chat: { id: GROUP, type: 'supergroup', title: 'Porțile Nord · BP 2027' }, from: { id: from, first_name: 'X' }, text, ...extra } });
const tap = (from, data, chat = from) => up({ callback_query: { id: `cq${n}`, from: { id: from }, data, message: { message_id: 77, chat: { id: chat }, text: 'mesaj' } } });
const out = async (chat) => (await db.query(`select * from telegram_outbox where chat_id = $1 order by id`, [chat])).rows;
const last = async (chat) => (await out(chat)).pop() || {};
const link = async (session, tg) => { const c = await call('tg_link_code', session, null); return pm(tg, `/start ${c.code}`); };

// ---------------------------------------------------------------- linking people
assert((await call('tg_status', man)).bot === null && !(await call('tg_status', man)).me, 'before the bot starts, UAN shows no bot and nobody linked');
await rpc('tg_bot_set', { p_username: 'uan_test_bot' });
let code = await call('tg_link_code', man, null);
assert(code.ok && code.link === `https://t.me/uan_test_bot?start=${code.code}`, 'a person gets a one-time link to the bot');
let r = await pm(TG.man, `/start ${code.code}`);
assert(r.linked === manId && (await call('tg_status', man)).me.username === `u${TG.man}` && (await last(TG.man)).text.startsWith('Gata, Andreea'), 'opening it links their Telegram and the bot greets them');
await pm(TG.stranger, `/start ${code.code}`);
assert((await last(TG.stranger)).text.includes('nu mai e valabil') && !(await one(`select 1 from telegram_links where tg_user = $1`, [TG.stranger])), 'a code works once');
code = await call('tg_link_code', fin, null);
await pm(TG.man, `/start ${code.code}`);
assert((await last(TG.man)).text.includes('legat deja de alt om') && (await one(`select staff_id from telegram_links where tg_user = $1`, [TG.man])).staff_id === manId, 'one Telegram account is one person in UAN');
await db.query(`update telegram_codes set expires_at = now() - interval '1 minute' where code = $1`, [code.code]);
await pm(TG.fin, `/start ${code.code}`);
assert((await last(TG.fin)).text.includes('nu mai e valabil'), 'an old code does not work');
await pm(TG.stranger, '/sarcini');
assert((await last(TG.stranger)).text.includes('UAN › Notificări › Telegram'), 'someone not linked is told how to link');
for (const [s, tg] of [[ops, TG.ops], [maria, TG.maria], [bia, TG.bia], [fin, TG.fin], [await login('727272'), TG.tudor]]) await link(s, tg);
assert(Number((await one(`select count(*) n from telegram_links`)).n) === 6, 'six people linked');

// ---------------------------------------------------------------- what reaches a person
r = await call('docs_task_set', man, meet, 'n13', 'Verifică stațiile radio înainte de vineri', opsId, '2026-12-19', nord);
let msg = await last(TG.ops);
const n13 = (await one(`select id from event_steps where doc_page = $1 and doc_block = 'n13'`, [meet])).id;
assert(msg.kind === 'notify:assignment' && msg.text.includes('Ți s-a dat un pas din plan') && msg.buttons[0][0].data === `t:${n13}`, 'a task given to Radu reaches his Telegram, with "✓ Gata"');
assert(!msg.buttons[0].some((b) => b.url), 'while UAN runs on this computer, no "open" link (Telegram refuses those)');
await db.query(`insert into settings(key, value) values ('uan_url', 'https://uan.example.org/uan/') on conflict (key) do update set value = excluded.value`);
await call('docs_task_set', man, meet, 'n14', 'Lista cu stațiile defecte', opsId, null, null);
assert((await last(TG.ops)).buttons[0].some((b) => b.url && b.url.startsWith('https://uan.example.org/uan/#/docs/')), 'with a public address, a button opens the line in UAN');

// ---------------------------------------------------------------- linking a team's group
assert((await call('tg_link_code', maria, nord)).error === 'permission_denied', 'a member cannot link the team\'s group');
code = await call('tg_link_code', ops, nord);
assert(code.link === `https://t.me/uan_test_bot?startgroup=${code.code}`, 'the team\'s lead gets a code and a link that adds the bot to a group');
await gm(TG.ops, '/sarcini');
assert((await last(GROUP)).text.includes('nu e legat'), 'a group not linked says how to link it');
r = await gm(TG.ops, `/leaga@uan_test_bot ${code.code}`);
assert(r.team === nord && (await one(`select title from telegram_groups where team_id = $1`, [nord])).title === 'Porțile Nord · BP 2027' && (await last(GROUP)).text.includes('grupul e al echipei <b>Porțile Nord</b>'),
  'in the group, /leaga with the code makes it the North gates\' group');
assert((await call('console_team', ops, nord)).telegram.group.title === 'Porțile Nord · BP 2027' && (await call('tg_status', ops)).groups.length === 1, 'UAN shows the team\'s group');
const ta = (await one(`select id from teams where name = 'Tura A (12–18)'`)).id;
assert((await call('console_team', ops, ta)).telegram.via.team === 'Porțile Nord', 'a shift without a group of its own uses the North gates\' group');

// ---------------------------------------------------------------- what reaches the group
r = await call('console_team_task_add', ops, nord, 'Lista de rezerve pentru vineri', mariaId, '2026-12-20');
msg = await last(GROUP);
const t1 = r.key.slice(2);
assert(msg.kind === 'step:new' && msg.text.includes('pentru <a href="tg://user?id=1003">Maria</a>') && msg.text.includes('Până pe 20 dec.') && msg.buttons[0][0].data === `t:${t1}`,
  'a new team task reaches the group, Maria tagged, with "✓ Gata"');
const priv = (await call('docs_create', man, JSON.stringify({ event: 'beach-please-2027' }), 'Negociere SecurPro', JSON.stringify([{ id: 'p1', t: 'todo', x: 'Oferta pentru 12 oameni în plus' }]))).id;
await call('docs_share', man, priv, 'private', false, '', JSON.stringify([{ staff: opsId }]));
const before = (await out(GROUP)).length;
r = await call('docs_task_set', man, priv, 'p1', 'Oferta pentru 12 oameni în plus', opsId, null, nord);
assert(r.ok && (await out(GROUP)).length === before, 'a task from a private page does not reach the group');
r = await tap(TG.fin, `t:${t1}`, GROUP);
assert(r.answer === 'Nu poți bifa această sarcină.', 'finance taps "✓" on Maria\'s task: not theirs to tick');
r = await tap(TG.stranger, `t:${t1}`, GROUP);
assert(r.answer.startsWith('Leagă-ți contul') && r.alert, 'someone not linked is told to link first');
r = await tap(TG.maria, `t:${t1}`, GROUP);
assert(r.answer === 'Bifat.' && (await one(`select done, done_by from event_steps where id = $1`, [t1])).done && (await last(GROUP)).text.includes('<b>Maria</b> a bifat: Lista de rezerve'),
  'Maria taps "✓": ticked in UAN with her rights, and the group sees it');
assert((await tap(TG.maria, `t:${t1}`, GROUP)).answer === 'E deja bifată.', 'tapping again changes nothing');
await call('console_task', ops, 'beach-please-2027', `c-${n13}`, null, tudorId);
assert((await last(GROUP)).text.startsWith('Sarcina trece la'), 'a task handed to someone else is announced');

// ---------------------------------------------------------------- the group's commands
await gm(TG.tudor, '/sarcini');
msg = await last(GROUP);
assert(msg.text.startsWith('<b>Sarcinile deschise · Porțile Nord</b>') && msg.text.includes('Numără brățările') && msg.buttons.flat().every((b) => b.data.startsWith('t:')), '/sarcini lists the team\'s open tasks, each with its button');
assert(!msg.text.includes('Oferta pentru 12'), 'but not the ones from private pages');
await gm(TG.tudor, '/saptamana');
assert((await last(GROUP)).text.includes('Următoarele 7 zile') && (await last(GROUP)).text.includes('până la Beach, Please! 2027'), '/saptamana: what is due this week and the days to the edition');
await gm(TG.tudor, '/decizii');
assert((await last(GROUP)).text.includes('Porțile Nord se deschid la 15:30') && (await last(GROUP)).text.includes('Brățările de rezervă'), '/decizii: the team\'s latest decisions');

// /decizie, as a reply to the message that holds it
const said = { message_id: 5001, from: { id: TG.maria }, chat: { id: GROUP, type: 'supergroup' }, text: 'Deschidem Nord 4 doar după ora 18 sâmbăta.' };
await gm(TG.stranger, '/decizie', { reply_to_message: said });
assert((await last(GROUP)).text.includes('Leagă-ți contul UAN'), 'someone not in UAN cannot record a decision');
await gm(TG.ops, '/decizie', { reply_to_message: said });
let dec = await one(`select * from doc_decisions where source = 'telegram' and tg_message = 5001`);
assert(dec && dec.decided_by === mariaId && dec.recorded_by === opsId && dec.team_id === nord && (await last(GROUP)).text.startsWith('Decizie înregistrată'), 'Radu records Maria\'s message as the team\'s decision, hers');
await gm(TG.ops, '/decizie', { reply_to_message: said });
assert(Number((await one(`select count(*) n from doc_decisions where tg_message = 5001`)).n) === 1, 'the same message is one decision');
const T = await call('console_team', ops, nord);
assert(T.decisions.some((d) => d.source === 'telegram' && d.body.startsWith('Deschidem Nord 4')) && (await call('uan_links', man, 'beach-please-2027')).decisions.some((d) => d.source === 'telegram'),
  'it is on the team\'s page and on the edition\'s overview in UAN');
await gm(TG.ops, '/decizie Rezervele de brățări se numără la fiecare schimb de tură.');
assert(Number((await one(`select count(*) n from doc_decisions where source = 'telegram'`)).n) === 2, '/decizie with the text records it too');

// /sarcina
await gm(TG.maria, '/sarcina Verific stațiile radio la N2 până pe 21.12');
let st = await one(`select *, due_on::text as due from event_steps where title = 'Verific stațiile radio la N2'`);
assert(st && st.assignee === mariaId && st.team_id === nord && st.due === '2026-12-21' && (await last(GROUP)).kind === 'step:new', 'a member\'s /sarcina is a task of hers, with its date, announced');
await gm(TG.maria, '/sarcina Ia lista de rezerve', { reply_to_message: { message_id: 5002, from: { id: TG.tudor }, text: 'eu pot' } });
assert((await last(GROUP)).text.startsWith('Doar liderul echipei'), 'a member cannot give a task to someone else');
await gm(TG.ops, '/sarcina Ia lista de rezerve de la cort', { reply_to_message: { message_id: 5003, from: { id: TG.tudor }, text: 'eu pot' } });
assert((await one(`select assignee from event_steps where title = 'Ia lista de rezerve de la cort'`)).assignee === tudorId, 'the lead, answering Tudor\'s message, gives the task to him');

// a message that reads like a decision: offered, recorded only on a tap
await gm(TG.maria, 'Am hotărât: rezervele stau la N2 de mâine.');
msg = await last(GROUP);
assert(msg.kind === 'suggest' && msg.buttons[0][0].data.startsWith('d:') && !(await one(`select 1 from doc_decisions where body like 'Am hotărât: rezervele%'`)), 'it is offered as a decision, not recorded');
r = await tap(TG.tudor, msg.buttons[0][0].data, GROUP);
dec = await one(`select * from doc_decisions where body like 'Am hotărât: rezervele%'`);
assert(r.answer === 'Decizie înregistrată.' && dec.decided_by === mariaId && dec.recorded_by === tudorId && r.edit.text.includes('Tudor'), 'a tap from the team records it, Maria\'s');
assert((await tap(TG.tudor, msg.buttons[0][0].data, GROUP)).answer === 'E deja înregistrată.', 'once');
const sug = (await out(GROUP)).filter((m) => m.kind === 'suggest').length;
await gm(TG.maria, 'Ne vedem la 9 la cort.');
assert((await out(GROUP)).filter((m) => m.kind === 'suggest').length === sug, 'ordinary talk is left alone');

// ---------------------------------------------------------------- decisions from pages reach the group once they stand
let pg = await call('docs_page', man, meet);
await call('docs_save', man, meet, pg.page.version, pg.page.title, 'people', JSON.stringify([...pg.page.content, { id: 'n20', t: 'decision', x: 'Coada de la Nord se împarte în două culoare.', team: nord }]));
await call('tg_tick');
assert(!(await out(GROUP)).some((m) => m.text.includes('două culoare')), 'a decision just written waits (it may still be typed)');
await db.query(`update doc_decisions set tg_post_after = now() - interval '1 second' where block_id = 'n20'`);
await call('tg_tick');
msg = (await out(GROUP)).find((m) => m.text.includes('două culoare'));
assert(msg && msg.kind === 'decision' && msg.text.includes('în „Ședința din 7 decembrie”'), 'then it reaches the group, with its page');
await call('tg_tick');
assert((await out(GROUP)).filter((m) => m.text.includes('două culoare')).length === 1, 'once');
pg = await call('docs_page', man, priv);
await call('docs_save', man, priv, pg.page.version, pg.page.title, '', JSON.stringify([...pg.page.content, { id: 'p2', t: 'decision', x: 'Acceptăm oferta de 12 oameni.', team: nord }]));
await db.query(`update doc_decisions set tg_post_after = now() - interval '1 second' where block_id = 'p2'`);
await call('tg_tick');
assert(!(await out(GROUP)).some((m) => m.text.includes('Acceptăm oferta')), 'a decision in a private page never reaches the group');

// ---------------------------------------------------------------- approvals from Telegram
const req = await one(`select id from staff_requests where status = 'open' and approver = $1 order by created_at limit 1`, [biaId]);
r = await tap(TG.fin, `r:${req.id}:y`);
assert(r.answer === 'Nu poți decide această cerere.', 'finance cannot decide Bianca\'s request');
r = await tap(TG.bia, `r:${req.id}:y`);
assert(r.answer === 'Aprobat și aplicat.' && (await one(`select status from staff_requests where id = $1`, [req.id])).status === 'approved' && r.edit.append.includes('Bianca'), 'Bianca approves the price request from Telegram: applied with her rights');
await call('docs_signoff_request', man, meet, biaId, 'Pentru ISU');
msg = await last(TG.bia);
assert(msg.buttons[0][0].data.startsWith('s:') && msg.text.includes('De aprobat'), 'a page sent for sign-off reaches Bianca with "Aprob" / "Nu aprob"');
r = await tap(TG.bia, msg.buttons[0][0].data);
assert(r.answer === 'Aprobat.' && (await call('docs_page', man, meet)).signoff.approved, 'and she approves it there');

// ---------------------------------------------------------------- a person's commands and choices
await pm(TG.ops, '/sarcini');
msg = await last(TG.ops);
assert(msg.text.startsWith('<b>Sarcinile tale deschise</b>') && msg.buttons.length >= 1, '/sarcini in private: Radu\'s open tasks, each with its button');
await call('tg_notify_set', ops, false);
const k = (await out(TG.ops)).length;
await call('console_team_task_add', ops, nord, 'Încă un lucru', opsId, null);
await call('docs_task_set', man, meet, 'n15', 'Altă sarcină pentru Radu', opsId, null, null);
assert((await out(TG.ops)).length === k, 'with Telegram off, nothing reaches him there');
await call('tg_notify_set', ops, true);

// ---------------------------------------------------------------- the morning summary
r = await call('tg_digest', true);
assert(r.sent >= 2 && (await last(GROUP)).text.startsWith('<b>Bună dimineața, Porțile Nord.</b>'), 'the morning summary reaches the group and the people with tasks due');
assert((await call('tg_digest', false)).sent === 0, 'once a day');

// ---------------------------------------------------------------- updates seen twice, a group that changes, unlinking
const dupe = { update_id: 99999, message: { message_id: 1, chat: { id: TG.ops, type: 'private' }, from: { id: TG.ops }, text: '/ajutor' } };
await rpc('tg_handle', { p_update: dupe });
assert((await rpc('tg_handle', { p_update: dupe })).dup, 'an update seen twice is handled once');
await up({ message: { message_id: 2, chat: { id: GROUP, type: 'group' }, migrate_to_chat_id: -1009999 } });
assert((await one(`select chat_id from telegram_groups where team_id = $1`, [nord])).chat_id === -1009999, 'a group that becomes a supergroup keeps its team');
await up({ my_chat_member: { chat: { id: -1009999 }, new_chat_member: { status: 'kicked' } } });
assert(!(await one(`select 1 from telegram_groups where team_id = $1`, [nord])), 'the bot taken out of the group: the team has no group');
await pm(TG.fin, '/stop');
assert(!(await one(`select 1 from telegram_links where staff_id = $1`, [finId])), '/stop unlinks the person');
assert((await call('tg_unlink', maria, null)).ok && !(await one(`select 1 from telegram_links where staff_id = $1`, [mariaId])), 'and so does UAN');

// ---------------------------------------------------------------- the bot, against a fake Telegram
const calls = [];
let feed = [{ update_id: 500001, message: { message_id: 9, chat: { id: TG.ops, type: 'private' }, from: { id: TG.ops }, text: '/sarcini' } },
  { update_id: 500002, callback_query: { id: 'cqX', from: { id: TG.ops }, data: `t:${n13}`, message: { message_id: 3, chat: { id: TG.ops }, text: 'x' } } }];
const fakeFetch = async (url, init) => {
  const method = url.split('/').pop(), body = JSON.parse(init.body);
  calls.push({ method, body });
  const result = method === 'getUpdates' ? feed.splice(0) : method === 'getMe' ? { username: 'uan_test_bot' } : method === 'sendMessage' ? { message_id: 700 + calls.length } : true;
  if (method === 'sendMessage' && body.chat_id === 4242) return { json: async () => ({ ok: false, description: 'Forbidden: bot was blocked by the user' }) };
  return { json: async () => ({ ok: true, result }) };
};
const bot = createBot({ token: 'TEST', rpc, fetchImpl: fakeFetch, log: () => {} });
await db.query(`delete from telegram_outbox where sent_at is null`);
assert(await bot.pollOnce(0) === 2, 'the bot reads Telegram\'s updates');
assert(calls.some((c) => c.method === 'answerCallbackQuery' && c.body.callback_query_id === 'cqX'), 'and answers a tap at once');
const sent = await bot.flush();
const sm = calls.filter((c) => c.method === 'sendMessage');
assert(sent >= 1 && sm[0].body.chat_id === TG.ops && sm[0].body.parse_mode === 'HTML' && sm[0].body.reply_markup.inline_keyboard[0][0].callback_data.startsWith('t:'), 'it sends what the outbox holds, buttons as Telegram\'s keyboard');
assert(!Number((await one(`select count(*) n from telegram_outbox where sent_at is null`)).n), 'and marks it sent');
await call('_tg_send', 4242, 'test', null, 'test', null, null);
await bot.flush();
const failed = await one(`select * from telegram_outbox where chat_id = 4242`);
assert(!failed.sent_at && failed.error.includes('blocked') && failed.attempts === 1, 'a message Telegram refuses stays with its reason, to be tried again');
for (let i = 0; i < 6; i++) { await db.query(`update telegram_outbox set taken_at = null where chat_id = 4242`); await bot.flush(); }
assert((await one(`select attempts from telegram_outbox where chat_id = 4242`)).attempts === 5, 'and is given up after five tries');
await bot.start({ every: 60000 });
bot.stop();
assert(calls.some((c) => c.method === 'setMyCommands' && c.body.scope.type === 'all_group_chats') && calls.some((c) => c.method === 'deleteWebhook'), 'starting, it sets its commands for private chats and groups');

// ---------------------------------------------------------------- the browser key
for (const f of ['tg_handle(jsonb)', 'tg_outbox_take(int)', 'tg_outbox_done(bigint, bigint, text)', 'tg_tick()', 'tg_digest(boolean)', 'tg_bot_set(text)', '_tg_send(bigint, text, jsonb, text, text, bigint)', '_tg_session(uuid)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['tg_handle(jsonb)', 'tg_outbox_take(int)', 'tg_tick()']) assert((await one(`select has_function_privilege('service_role', 'public.${f}', 'execute') a`)).a, `the bot (service role) calls ${f.split('(')[0]}`);
for (const f of ['tg_status(text)', 'tg_link_code(text, uuid)', 'tg_unlink(text, uuid)', 'tg_notify_set(text, boolean)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `UAN's screens call ${f.split('(')[0]}`);
}
assert(!Number((await one(`select count(*) n from staff_sessions where token like 'tg-%'`)).n), 'no session made for a tap is left behind');

// ---------------------------------------------------------------- the demo reset
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
assert(!Number((await one(`select count(*) n from telegram_outbox`)).n) && !Number((await one(`select count(*) n from telegram_pending`)).n), 'reset-demo.sql empties the outbox and the offered decisions');
assert(Number((await one(`select count(*) n from telegram_links`)).n) === 4, 'and keeps who linked their Telegram');

console.log(fails ? `\n${fails} FAILED` : '\nALL TELEGRAM CHECKS PASSED');
process.exit(fails ? 1 : 0);
