// The Telegram side of the film, through the bot's real database logic (tg_handle, tg_fetch_*): what each person sends or taps.
//   node tg.mjs <step>   steps: approve | decide | tap-decision | photo | tick | outbox
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:8787';
const sql = async (q) => { const r = await fetch(BASE + '/__sql', { method: 'POST', body: q }); const j = await r.json(); if (j.error) throw new Error(j.error); return j; };
const TG = { andreea: 7000001, bianca: 7000002, george: 7000003, ilinca: 7000004, irina: 7000005, mihai: 7000006, radu: 7000007, victor: 7000008 };
const GROUP = -1009000000001;
let n = Number((await sql('select coalesce(max(update_id), 900000) m from telegram_updates'))[0].m) + 1;
const up = async (o) => { const u = JSON.stringify({ update_id: n++, ...o }); return (await sql(`select tg_handle($u$${u}$u$::jsonb) r`))[0].r; };
const tap = (from, data, chat = from, mid = 77) => up({ callback_query: { id: `cq${n}`, from: { id: from }, data, message: { message_id: mid, chat: { id: chat }, text: 'mesaj' } } });
const out = async (since = 0) => sql(`select id, chat_id, kind, text, buttons, reply_to from telegram_outbox where id > ${since} order by id`);
const last = async () => Number((await sql('select coalesce(max(id),0) m from telegram_outbox'))[0].m);
const step = process.argv[2];
const before = await last();
if (step === 'approve') {
  const o = (await out()).find((x) => x.chat_id == TG.mihai && /Mutare de buget/.test(x.text));
  console.log(await tap(TG.mihai, o.buttons[0][0].data, TG.mihai, 3001));
} else if (step === 'decide') {
  console.log(await up({ message: { message_id: 4101, chat: { id: GROUP, type: 'supergroup', title: 'Producție și site · BP 2027' }, from: { id: TG.victor, first_name: 'Victor', username: 'victor_enache' }, date: 0,
    text: 'Am stabilit: turnurile de delay stau la 60 m de Main Stage, nu la 45.' } }));
} else if (step === 'tap-decision') {
  const o = (await out()).reverse().find((x) => x.chat_id == GROUP && x.buttons && JSON.stringify(x.buttons).includes('"d:'));
  console.log(await tap(TG.victor, o.buttons[0][0].data, GROUP, 4102));
} else if (step === 'photo') {
  console.log(await up({ message: { message_id: 5201, chat: { id: TG.ilinca, type: 'private' }, from: { id: TG.ilinca, first_name: 'Ilinca', username: 'ilinca_rusu' }, date: 0, caption: 'Factura de la Scena Pro, a doua tranșă',
    photo: [{ file_id: 'scp0442-small', file_size: 9000 }, { file_id: 'scp0442-big', file_size: 310000 }] } }));
  const job = (await sql('select * from tg_fetch_take()'));
  console.log('fetch job', JSON.stringify(job).slice(0, 300));
  const j = Array.isArray(job) ? job[0] : job; const jj = j.tg_fetch_take || j;
  const id = (jj.jobs ? jj.jobs[0].id : jj.id) ?? jj[0]?.id;
  const b64 = readFileSync(new URL('../shots/invoice_scp0442_photo.jpg', import.meta.url)).toString('base64');
  console.log(await sql(`select tg_fetch_done(${id}, '${b64}', 'image/jpeg') r`));
} else if (step === 'tick') {
  const o = (await out()).find((x) => x.chat_id == TG.ilinca && /pas din plan/.test(x.text));
  console.log(await tap(TG.ilinca, o.buttons[0][0].data, TG.ilinca, 1001));
}
const msgs = await out(step === 'outbox' ? 0 : before);
for (const m of msgs) console.log(`#${m.id} → ${m.chat_id} [${m.kind}]${m.reply_to ? ` reply_to ${m.reply_to}` : ''}\n${m.text}\n${m.buttons ? JSON.stringify(m.buttons) : ''}\n`);
