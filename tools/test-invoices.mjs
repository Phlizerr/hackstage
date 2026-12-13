// Local test of migration 034 with PGlite: invoices and contracts captured once. A photo or PDF uploaded in UAN or sent to the
// Telegram bot becomes a capture; the reader (supabase/functions/reader/reader.js, here with a stand-in for the Claude client)
// reads what is printed and hands it back; the database checks it, finds its order (printed PO number, the supplier's tax ID or
// name, room on the order, a contract's payment due) and files it, or keeps it in "De verificat" with the reason. A person
// places what waits (on an order, or on a new order that may wait for finance). Contracts read from a document are proposals a
// person saves; submitting raises the order through 029's approval; payments due wait for their invoices. Also who sees what,
// the bot fetching a file from Telegram, the demo's contracts and what the browser key may call.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createReader, SCHEMA } from '../supabase/functions/reader/reader.js';
import { createBot } from '../supabase/functions/telegram/bot.js';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed', '_uan_budget_seed']) await db.query(`select public.${f}()`);

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
const svc = (fn, args) => call(fn, ...Object.values(args).map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : v)));
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const BP = 'beach-please-2027';

// ---------------------------------------------------------------- the demo's contracts
let r = await call('_uan_papers_seed');
assert(r.ok && r.contracts === 7 && r.payments === 14 && (await call('_uan_papers_seed')).seeded === false, 'the demo adds the seven supplier contracts behind the orders, with 14 payments, once');
for (const f of ['_uan_crew_seed', '_uan_lineup_seed']) await db.query(`select public.${f}()`);
const pin = async (name, p) => { await db.query(`update staff set pin = $2 where name like $1`, [`${name}%`, p]); return (await call('staff_login', p)).session; };
const man = (await call('staff_login', '202601')).session, fin = (await call('staff_login', '202602')).session, ops = (await call('staff_login', '202604')).session;
const victor = await pin('Victor Enache', '737373'), maria = await pin('Maria Ionescu', '717171'), liaison = await pin('Irina Matei', '727272'), catalina = await pin('Cătălina Dumitru', '757575');
const sid = async (p) => (await one(`select id from staff where pin = $1`, [p])).id;
let I = await call('console_invoices', fin, BP);
const scena = I.contracts.find((k) => k.supplier === 'Scena Pro SRL');
assert(scena && scena.status === 'signed' && scena.payments.length === 3 && scena.payments[0].invoice_number === 'SCP-0441' && !scena.payments[1].invoice, 'Scena Pro\'s contract: signed, the 30% advance settled by SCP-0441, two payments still to come');
assert(I.due.some((x) => x.kind === 'expected' && x.supplier === 'Gard Mobil SRL') && I.due.some((x) => x.kind === 'invoice' && x.supplier === 'SecurPro SRL'), 'payments due: invoices to pay and contract payments still to be invoiced');

// ---------------------------------------------------------------- documents, with the reader off
const fake = (seed, mime = 'application/pdf') => Buffer.from(`${mime === 'application/pdf' ? '%PDF-1.4\n' : '\xff\xd8\xff'}${seed} ${'x'.repeat(300)}`).toString('base64');
r = await call('capture_add', ops, BP, JSON.stringify({ name: 'factura.pdf', mime: 'application/pdf', data: fake('off') }));
let c = await one(`select * from captures where id = $1`, [r.id]);
assert(r.ok && c.status === 'to_place' && c.note.startsWith('Citirea automată nu e pornită'), 'without the reader a document goes straight to "De verificat"');
assert((await call('capture_add', maria, BP, JSON.stringify({ name: 'x.pdf', mime: 'application/pdf', data: fake('m') }))).error === 'permission_denied', 'a scanner can\'t send documents');
assert((await call('capture_add', ops, BP, JSON.stringify({ name: 'x.txt', mime: 'text/plain', data: fake('t') }))).error === 'file_type', 'only photos and PDFs');

// ---------------------------------------------------------------- the reader on: a stand-in Claude client
await svc('reader_set', { p_on: true });
const sent = [];
let replies = [];
const client = { beta: { messages: { create: async (req) => { sent.push(req); const x = replies.shift(); if (x instanceof Error) throw x; return x; } } } };
const reader = createReader({ client, rpc: svc, log: () => {} });
const reading = (o) => ({ type: 'invoice', supplier: { name: null, tax_id: null }, buyer: { name: 'Beach Events SRL', tax_id: 'RO37215661' }, number: null, issued_on: '2026-12-12',
  due_on: null, currency: 'EUR', net: null, vat: null, total: null, exchange_rate: null, iban: null, order_ref: null, title: null, value: null, starts_on: null, ends_on: null,
  signed_on: null, notice: null, payments: [], printed: {}, unsure: [], ...o });
const answer = (o) => ({ stop_reason: 'end_turn', model: 'claude-opus-5-5', content: [{ type: 'text', text: JSON.stringify(reading(o)) }] });
const send = async (sess, seed, mime = 'application/pdf', extra = {}) => (await call('capture_add', sess, BP, JSON.stringify({ name: 'doc', mime, data: fake(seed, mime), ...extra }))).id;

// an invoice that matches its contract's next payment: filed, the line's lead asked to confirm the delivery
let id = await send(victor, 'scena2');
replies.push(answer({ supplier: { name: 'SCENA PRO S.R.L.', tax_id: 'RO39182749' }, number: 'SCP 0442', net: 246400, vat: 51744, total: 298144 }));
assert((await one(`select status from captures where id = $1`, [id])).status === 'reading' && (await reader.work()) === 1, 'it waits to be read, and the reader reads it');
const req0 = sent[0];
assert(req0.model === 'claude-opus-5-5' && req0.output_config.format.type === 'json_schema' && req0.output_config.format.schema === SCHEMA && req0.betas.includes('server-side-fallback-2026-07-01')
  && req0.fallbacks === 'default' && req0.messages[0].content[0].type === 'document' && req0.messages[0].content[0].source.data.length > 100, 'the reader sends the PDF to Claude Opus 5.5 with the schema and refusal fallbacks');
c = await one(`select c.*, i.number, i.amount, i.payment_id, i.source from captures c join invoices i on i.id = c.invoice_id where c.id = $1`, [id]);
const p2 = (await one(`select p.id from contract_payments p join contracts k on k.id = p.contract_id where k.supplier = 'Scena Pro SRL' and p.seq = 2`)).id;
assert(c && c.status === 'filed' && Number(c.amount) === 246400 && c.payment_id === p2 && c.source === 'document', 'Scena Pro\'s second instalment is filed on its order and settles the contract\'s second payment');
const victorId = await sid('737373');
assert(Number((await one(`select count(*) n from notifications where staff_id = $1 and title = 'Confirmă livrarea: Scena Pro SRL'`, [victorId])).n) === 0, 'who sent it isn\'t asked to confirm his own delivery');
// the same file again; the same invoice from another photo
assert((await call('capture_add', victor, BP, JSON.stringify({ name: 'doc', mime: 'application/pdf', data: fake('scena2') }))).same_file, 'the same file twice is one document');
id = await send(victor, 'scena2-photo', 'image/jpeg');
replies.push(answer({ supplier: { name: 'Scena Pro SRL', tax_id: 'RO39182749' }, number: 'SCP-0442', net: 246400, vat: 51744, total: 298144 }));
await reader.work();
c = await one(`select * from captures where id = $1`, [id]);
assert(c.status === 'duplicate' && c.note === 'Factura e deja înregistrată pe PO-0001.' && sent[1].messages[0].content[0].type === 'image', 'a photo of an invoice already in is recognised as a duplicate');

// a supplier with no order: it waits; the bars' head puts it on a new order, which waits for finance, then files itself
id = await send(catalina, 'gheata');
replies.push(answer({ supplier: { name: 'Gheață Litoral SRL', tax_id: 'RO45932160' }, number: 'GL 118', net: 3200, vat: 672, total: 3872, due_on: '2027-01-15' }));
await reader.work();
c = await one(`select * from captures where id = $1`, [id]);
assert(c.status === 'to_place' && c.note === 'Nu am găsit o comandă a acestui furnizor: alege linia de buget.' && c.fields.amount === 3200, 'an invoice with no order behind it waits, read and checked');
const barLine = (await one(`select id from budget_lines where name = 'Personal și consumabile baruri'`)).id;
assert((await call('capture_place', ops, id, JSON.stringify({ line: barLine, supplier: 'Gheață Litoral SRL', number: 'GL 118', amount: 3200 }))).error === 'not_found', 'another department\'s head can\'t place it');
r = await call('capture_place', catalina, id, JSON.stringify({ line: barLine, supplier: 'Gheață Litoral SRL', tax_id: 'RO45932160', number: 'GL 118', amount: 3200, vat: 672, total: 3872, issued_on: '2026-12-12', due_on: '2027-01-15', description: 'Gheață pentru baruri, decembrie' }));
assert(r.ok && r.status === 'waiting' && r.approver === 'Mihai Dobre', 'the bars\' head puts it on a new order: over 2.000 € it waits for finance');
const glReq = (await one(`select o.request_id from purchase_orders o where o.supplier = 'Gheață Litoral SRL'`)).request_id;
await call('console_request_decide', fin, glReq, true, null);
c = await one(`select c.status, i.amount, i.due_on from captures c join invoices i on i.id = c.invoice_id where c.id = $1`, [id]);
assert(c && c.status === 'filed' && Number(c.amount) === 3200 && String(c.due_on).startsWith('2027-01-15') || (c && c.due_on instanceof Date && c.due_on.toISOString().startsWith('2027-01-1')), 'Mihai approves the order: the invoice files itself on it');

// what the checks catch
const waitWhy = async (sess, seed, o) => { const x = await send(sess, seed); replies.push(answer(o)); await reader.work(); return one(`select status, note from captures where id = $1`, [x]); };
c = await waitWhy(victor, 'sums', { supplier: { name: 'Electro Event SRL', tax_id: 'RO33559107' }, number: 'EE-2026-1301', net: 10000, vat: 2100, total: 12500 });
assert(c.status === 'to_place' && c.note.startsWith('Suma fără TVA, TVA-ul și totalul nu se potrivesc'), 'net + VAT not adding up to the total is asked about');
c = await waitWhy(victor, 'cui', { supplier: { name: 'Electro Event SRL', tax_id: 'RO33559108' }, number: 'EE-2026-1302', net: 10000, vat: 2100, total: 12100 });
assert(c.note === 'Codul fiscal al furnizorului nu e valid.', 'a tax ID with a wrong control digit is asked about');
c = await waitWhy(victor, 'unsure', { supplier: { name: 'Electro Event SRL', tax_id: 'RO33559107' }, number: 'EE-2026-1303', net: 10000, vat: 2100, total: 12100, unsure: ['net'] });
assert(c.note === 'Unele date nu se citesc sigur: verifică-le.', 'a value the reader isn\'t sure of is asked about');
c = await waitWhy(victor, 'ron', { supplier: { name: 'Electro Event SRL', tax_id: 'RO33559107' }, number: 'EE-2026-1304', currency: 'RON', net: 49750, vat: 10447.5, total: 60197.5 });
assert(c.note === 'Factura e în RON și nu are cursul tipărit: scrie suma în euro.', 'an invoice in lei without a printed rate asks for the amount in euros');
id = await send(victor, 'ron-rate');
replies.push(answer({ supplier: { name: 'Electro Event SRL', tax_id: 'RO33559107' }, number: 'EE-2026-1305', currency: 'RON', net: 49750, vat: 10447.5, total: 60197.5, exchange_rate: 4.975 }));
await reader.work();
c = await one(`select c.status, i.amount, i.orig_amount, i.currency from captures c join invoices i on i.id = c.invoice_id where c.id = $1`, [id]);
assert(c && c.status === 'filed' && Number(c.amount) === 10000 && Number(c.orig_amount) === 49750 && c.currency === 'RON', 'with the rate printed it is converted and filed, the lei kept');
c = await waitWhy(victor, 'other', { type: 'other' });
assert(c.status === 'to_place' && c.note === 'Nu pare o factură sau un contract.', 'something that isn\'t an invoice waits for a person');
// the reader failing twice: a person fills it in
id = await send(victor, 'fail');
replies.push(Object.assign(new Error('overloaded'), {}), { stop_reason: 'refusal', stop_details: { category: null }, content: [] });
await reader.work(); await db.query(`update captures set taken_at = null where id = $1`, [id]); await reader.work();
c = await one(`select status, note, read_tries from captures where id = $1`, [id]);
assert(c.status === 'to_place' && c.read_tries === 2 && c.note === 'Nu am putut citi documentul: completează datele.', 'after two failed readings it waits for a person');
r = await call('capture_place', victor, id, JSON.stringify({ po: (await one(`select id from purchase_orders where supplier = 'Electro Event SRL'`)).id, supplier: 'Electro Event SRL', number: 'EE-2026-1306', amount: 1500 }));
assert(r.ok && r.status === 'filed' && r.po === 'PO-0003', 'he types it in and puts it on the order');
assert((await call('capture_place', victor, id, JSON.stringify({ po: '', line: barLine, supplier: 'X', number: '1', amount: 1 }))).error === 'request_closed', 'a placed document stays placed');

// ---------------------------------------------------------------- a contract read from a document: a proposal a person saves
id = await send(ops, 'medicus');
replies.push(answer({ type: 'contract', supplier: { name: 'Medicus Event SRL', tax_id: 'RO42518394' }, title: 'A doua ambulanță, nopțile de vineri și sâmbătă', value: 24000,
  starts_on: '2027-07-07', ends_on: '2027-07-11', payments: [{ label: 'Avans 50% la semnare', amount: null, percent: 50, due_on: null, condition: 'la semnare' }, { label: 'Rest 50% după festival', amount: null, percent: 50, due_on: '2027-07-25', condition: null }] }));
await reader.work();
c = await one(`select status, found, note from captures where id = $1`, [id]);
assert(c.status === 'to_place' && c.found === 'contract' && c.note.startsWith('Contract citit'), 'a contract is read, never saved on its own');
const medLine = (await one(`select id from budget_lines where name = 'Medical și ambulanță'`)).id;
const kdoc = { line: medLine, capture: id, supplier: 'Medicus Event SRL', tax_id: 'RO42518394', title: 'A doua ambulanță, nopțile de vineri și sâmbătă', value: 24000, starts_on: '2027-07-07', ends_on: '2027-07-11' };
assert((await call('contract_save', ops, BP, JSON.stringify({ ...kdoc, payments: [{ label: 'Avans', amount: 10000 }, { label: 'Rest', amount: 10000 }] }))).error === 'schedule_sum', 'the payment schedule must add up to the value');
r = await call('contract_save', ops, BP, JSON.stringify({ ...kdoc, payments: [{ label: 'Avans 50% la semnare', amount: 12000, due_on: '2027-01-20' }, { label: 'Rest 50% după festival', amount: 12000, due_on: '2027-07-25' }] }));
const kid = r.id;
assert(r.ok && (await one(`select status, contract_id from captures where id = $1`, [id])).contract_id === kid, 'Radu saves it as a draft contract, with its file');
assert((await call('contract_save', liaison, BP, JSON.stringify({ ...kdoc, capture: '' }))).error === 'permission_denied', 'someone who keeps no line can\'t write a contract on it');
r = await call('contract_submit', ops, kid);
assert(r.ok && r.status === 'pending' && (await one(`select status from contracts where id = $1`, [kid])).status === 'pending', 'submitting raises its order: 24.000 € waits for finance');
await call('console_request_decide', fin, (await one(`select o.request_id from contracts k join purchase_orders o on o.id = k.po_id where k.id = $1`, [kid])).request_id, true, null);
assert((await one(`select status from contracts where id = $1`, [kid])).status === 'approved', 'finance approves the order: the contract is approved');
assert((await call('contract_save', ops, BP, JSON.stringify({ ...kdoc, id: kid, capture: '' }))).error === 'contract_locked', 'an approved contract no longer changes');
assert((await call('contract_sign', ops, kid, '2026-12-13')).ok && (await one(`select status from contracts where id = $1`, [kid])).status === 'signed', 'Radu records the signing');
I = await call('console_invoices', ops, BP);
assert(I.due.filter((x) => x.kind === 'expected' && x.supplier === 'Medicus Event SRL').length === 2, 'its two payments are now in the payments due');
// its first invoice settles the first payment
id = await send(ops, 'medicus-inv');
replies.push(answer({ supplier: { name: 'Medicus Event SRL', tax_id: 'RO42518394' }, number: 'ME 0091', net: 12000, vat: 2520, total: 14520 }));
await reader.work();
assert((await one(`select p.invoice_id is not null as paid from contract_payments p where p.contract_id = $1 and p.seq = 1`, [kid])).paid, 'its first invoice is filed and settles the first payment');

// ---------------------------------------------------------------- who sees what
const capsOf = async (sess) => (await call('console_invoices', sess, BP)).captures.map((x) => x.id);
const gl = (await one(`select id from captures where fields->>'number' = 'GL 118'`)).id;
assert((await capsOf(catalina)).includes(gl) && !(await capsOf(ops)).includes(gl) && (await capsOf(fin)).includes(gl), 'the bars\' document: its head and finance see it, security\'s head doesn\'t');
const lid = await send(liaison, 'liaison');
assert((await capsOf(liaison)).includes(lid) && (await call('capture_file', liaison, lid)).data.length > 100 && (await call('capture_file', ops, lid)).error === 'not_found', 'someone who keeps no line still sends documents and sees their own');
assert((await call('console_invoices', maria, BP)).error === 'permission_denied', 'a scanner sees none');

// ---------------------------------------------------------------- Telegram: a photo sent to the bot
const opsId = await sid('202604');
await db.query(`insert into telegram_links(staff_id, tg_user, chat_id) values ($1, 5001, 5001)`, [opsId]);
let n = 1000;
const upd = (chat, from, msg, type = 'private') => svc('tg_handle', { p_update: { update_id: ++n, message: { message_id: n, chat: { id: chat, type }, from: { id: from }, date: 0, ...msg } } });
await upd(5001, 5001, { photo: [{ file_id: 'small', file_size: 900 }, { file_id: 'big', file_size: 90000 }] });
const job = await one(`select * from telegram_fetch order by id desc limit 1`);
const ack = await one(`select * from telegram_outbox where chat_id = 5001 order by id desc limit 1`);
assert(job && job.file_id === 'big' && job.mime === 'image/jpeg' && ack.text === 'Am primit documentul. Îl citesc…' && Number(ack.reply_to) === n, 'a photo in Radu\'s chat: the bot is asked to fetch the largest size, and answers him');
await upd(5001, 5001, { document: { file_id: 'd', mime_type: 'text/plain', file_name: 'a.txt', file_size: 10 } });
assert((await one(`select text from telegram_outbox where chat_id = 5001 order by id desc limit 1`)).text === 'Trimite o poză sau un PDF al documentului, sau XML-ul unei facturi e-Factura.', 'a file that isn\'t a photo, a PDF or an e-Factura is turned down');
await upd(5002, 5002, { photo: [{ file_id: 'p', file_size: 10 }] });
assert((await one(`select text from telegram_outbox where chat_id = 5002 order by id desc limit 1`)).text.startsWith('Leagă-ți întâi contul'), 'someone not linked is asked to link first');
// the bot fetches it (a stand-in for Telegram's API)
const bytes = Buffer.from(`\xff\xd8\xff radio invoice ${'y'.repeat(400)}`);
const tgFetch = async (url, opts) => {
  if (url.endsWith('/getFile')) return new Response(JSON.stringify({ ok: true, result: { file_path: 'photos/big.jpg' } }));
  if (url.includes('/file/bot')) return new Response(bytes);
  return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
};
const bot = createBot({ token: 'TEST', rpc: svc, fetchImpl: tgFetch, log: () => {} });
assert((await bot.fetchFiles()) === 1, 'the bot downloads the file and hands it over');
c = await one(`select * from captures where source = 'telegram' order by created_at desc limit 1`);
const secId = (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = $1 and t.name = 'Securitate și acces'`, [BP])).id;
assert(c && c.sent_by === opsId && c.team_id === secId && Number(c.tg_chat) === 5001 && c.size === bytes.length, 'a capture from Telegram: Radu\'s, for his department');
replies.push(answer({ supplier: { name: 'RadioLink', tax_id: 'RO43860254' }, number: 'RL 3390', net: 1800, vat: 378, total: 2178 }));
await svc('capture_take', { p_limit: 1 }).then(() => db.query(`update captures set taken_at = null where id = $1`, [c.id]));
await reader.work();
const done = await one(`select * from telegram_outbox where chat_id = 5001 and ref = $1 order by id desc limit 1`, [c.id]);
assert(done && done.text.startsWith('✓ Factura RL 3390 de la RadioLink, 1.800 € fără TVA, e pe PO-0007') && Number(done.reply_to) === Number(c.tg_message), 'the answer comes back to his photo: filed on the radios\' order');
// in a team's group
await db.query(`insert into telegram_links(staff_id, tg_user, chat_id) values ($1, 6001, 6001)`, [victorId]);
const prodId = (await one(`select t.id from teams t join events e on e.id = t.event_id where e.slug = $1 and t.name = 'Producție'`, [BP])).id;
await db.query(`insert into telegram_groups(team_id, chat_id, title, linked_name) values ($1, -700, 'Producție BP', 'Victor')`, [prodId]);
await upd(-700, 6001, { document: { file_id: 'pdf1', mime_type: 'application/pdf', file_name: 'scena-0443.pdf', file_size: 5000 } }, 'group');
const gj = await one(`select * from telegram_fetch order by id desc limit 1`);
assert(gj.team_id === prodId && gj.staff_id === victorId && gj.name === 'scena-0443.pdf', 'a PDF in production\'s group goes to production, sent by Victor');
await upd(-700, 9999, { photo: [{ file_id: 'x', file_size: 10 }] }, 'group');
assert((await one(`select text from telegram_outbox where chat_id = -700 order by id desc limit 1`)).text.startsWith('Ca să trimiți documente în UAN'), 'in a group, someone not linked is asked to link first');

// ---------------------------------------------------------------- the browser key
for (const f of ['capture_take(int)', 'capture_read_done(uuid, jsonb, text)', 'reader_set(boolean)', 'tg_fetch_done(bigint, text, text)', '_capture_process(uuid)', '_invoice_insert(uuid, jsonb, uuid, uuid, text)', '_uan_papers_seed()']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['capture_add(text, text, jsonb)', 'capture_place(text, uuid, jsonb)', 'console_invoices(text, text)', 'contract_save(text, text, jsonb)', 'capture_file(text, uuid)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL INVOICE CHECKS PASSED');
process.exit(fails ? 1 : 0);
