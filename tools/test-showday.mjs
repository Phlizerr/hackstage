// Local test of step 8 (migrations 036–038) with PGlite: the show day run from one board, vendors and sponsors, and the
// connectors that bring numbers in. 036: the control room's log (written once; incidents and gate alerts write themselves),
// people per area against capacity (85% warns, 95% stops entries and tells the managers), weather readings against the
// edition's limits, the board (console_show) in its modes. 037: traders on pitches with rent and commission, their papers,
// takings and credentials; sponsors with what they pay and what was promised, ticked by whoever owns a promise; who sees the
// amounts. 038: an e-Factura XML read exactly and filed like a photographed invoice; a bank statement matched to invoices,
// traders and sponsors, the rest left for a person. Also the demo seeds and the browser key.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema extensions; create role anon; create role authenticated; create role service_role;`);
for (const f of readdirSync(DIR).filter((x) => /^\d{3}_/.test(x)).sort()) await db.exec(readFileSync(new URL(f, DIR), 'utf8'));
await db.exec(`insert into public.staff(name, role, pin) values ('Sebastian · Proprietar', 'owner', '999999');`);
for (const f of ['_showcase_seed', '_uan_docs_seed', '_uan_docs_seed_more', '_uan_links_seed', '_uan_budget_seed', '_uan_papers_seed', '_uan_crew_seed', '_uan_lineup_seed']) await db.query(`select public.${f}()`);
await db.query(`select public._uan_bp2026_seed(0.02)`);

const call = async (fn, ...a) => (await db.query(`select public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')}) as r`, a)).rows[0].r;
const one = async (q, a = []) => (await db.query(q, a)).rows[0];
let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok -', m); };
const BP = 'beach-please-2027', OLD = 'beach-please-2026';
const pin = async (name, p) => { await db.query(`update staff set pin = $2 where name like $1`, [`${name}%`, p]); return (await call('staff_login', p)).session; };
const man = (await call('staff_login', '202601')).session, fin = (await call('staff_login', '202602')).session, ioana = (await call('staff_login', '202603')).session;
const ops = (await call('staff_login', '202604')).session;
const catalina = await pin('Cătălina Dumitru', '757575'), victor = await pin('Victor Enache', '737373');
const notes = async (name, like) => Number((await one(`select count(*) n from notifications n join staff s on s.id = n.staff_id where s.name like $1 and n.title like $2`, [`${name}%`, like])).n);

// ================================================================ 036: the control room
let r = await call('_uan_show_seed');
assert(r.ok && r.limits === 6 && r.log >= 19 && (await call('_uan_show_seed')).seeded === false, 'the demo: the edition\'s weather limits and the control room\'s record of last year\'s busiest day, once');
let S = await call('console_show', ops, OLD);
assert(S.ok && S.mode === 'past' && S.log.length >= 19 && S.limits.length === 6, 'last year\'s board: the busiest day, its log and the limits');
assert(!S.can.write && !S.can.run && (await call('show_log_add', ops, OLD, { body: 'Notă târzie' })).error === 'event_over', 'a closed edition\'s control room is a record: nothing more is written to it');
const golden = S.areas.find((a) => a.key === 'golden');
assert(golden.count === 7400 && golden.capacity === 8000 && golden.entered > 0, 'Golden Circle: the last count against its capacity, beside the entries scanned at its gates');
assert(S.weather && S.weather.gust != null && S.readings.length === 12, 'the day\'s weather readings');
assert(S.log.some((l) => l.severity === 'critical' && l.area_name === 'Golden Circle'), 'the log says when Golden Circle reached 96%');
S = await call('console_show', ops, BP);
assert(S.ok && S.mode === 'before' && S.log.length === 0 && S.gates.need > 0 && S.can.write && S.can.run, 'this year\'s board before the festival: no log yet, the gate posts to fill; Radu writes and runs it');
assert((await call('console_show', fin, BP)).error === 'permission_denied', 'finance has no control room');
S = await call('console_show', ioana, BP);
assert(S.ok && S.can.write && !S.can.run, 'a scanner writes to the log, but doesn\'t set limits or weather');

// the log
r = await call('show_log_add', ioana, BP, { category: 'lost', severity: 'warn', body: 'Rucsac negru găsit la N2', gate: 'n2' });
assert(r.ok, 'a scanner writes a line, with its gate');
assert((await call('show_log_add', ioana, BP, { category: 'party', body: 'x y z' })).error === 'bad_input', 'only the log\'s categories');
assert((await call('show_log_add', fin, BP, { body: 'Test de finanțe' })).error === 'permission_denied', 'finance doesn\'t write to it');
const before = await notes('Andreea Marin', 'Jurnal:%');
r = await call('show_log_add', ops, BP, { category: 'safety', severity: 'critical', body: 'Structura de lângă Stage B se mișcă: zona e închisă', area: 'festival' });
assert(r.ok && (await notes('Andreea Marin', 'Jurnal:%')) === before + 1, 'a critical line reaches the edition\'s managers');
let err = '';
try { await db.query(`update site_log set body = 'altceva' where id = $1`, [r.id]); } catch (e) { err = e.message; }
assert(err.includes('append-only'), 'a line is never rewritten');
r = await call('show_log_incident', ops, BP, r.id, '');
const lineAfter = await one(`select incident_id from site_log where body like 'Structura de lângă Stage B%'`);
const inc = await one(`select * from incidents where id = $1`, [r.id]);
assert(r.ok && lineAfter.incident_id === r.id && inc.severity === 'high' && inc.kind === 'other', 'the line becomes an incident (high, from a critical line) and points to it');
assert((await one(`select count(*) n from site_log where incident_id = $1 and body like 'Incident deschis:%'`, [r.id])).n == 1, 'the incident writes its own line');
await call('console_incident_save', ops, BP, { id: r.id, state: 'resolved', notes: 'Structura verificată de echipa de montaj' });
assert((await one(`select count(*) n from site_log where incident_id = $1 and body like 'Incident rezolvat%'`, [r.id])).n == 1, 'and its resolution');
const elena = await pin('Elena Vasile', '747474');
await call('gate_alert', elena, BP, 'queue', 'Coadă până la parcare');
assert((await one(`select count(*) n from site_log l join events e on e.id = l.event_id where e.slug = $1 and l.body like 'Alertă de la poartă: Coadă mare%'`, [BP])).n == 1, 'a gate alert writes itself into the log');

// people per area
r = await call('show_count', ioana, BP, 'golden', 6900);
assert(r.ok && r.pct === 86, 'a count of Golden Circle: 86%');
const lastLine = async () => one(`select l.* from site_log l join events e on e.id = l.event_id where e.slug = $1 and l.category = 'crowd' and l.source = 'system' order by l.id desc limit 1`, [BP]);
assert((await lastLine()).severity === 'warn', 'past 85% the log warns');
const mgrBefore = await notes('Andreea Marin', 'Golden Circle la%');
r = await call('show_count', ioana, BP, 'golden', 7700);
assert(r.pct === 96 && (await lastLine()).severity === 'critical' && (await notes('Andreea Marin', 'Golden Circle la%')) === mgrBefore + 1, 'at 95% entries stop and the managers hear it');
await call('show_count', ioana, BP, 'golden', 7720);
assert((await notes('Andreea Marin', 'Golden Circle la%')) === mgrBefore + 1, 'only once while it stays full');
await call('show_count', ioana, BP, 'golden', 7000);
assert((await lastLine()).body.includes('se pot redeschide'), 'under 90% the log says entries can reopen');
assert((await call('show_count', ioana, BP, 'nowhere', 10)).error === 'bad_input' && (await call('show_count', ioana, BP, 'golden', -5)).error === 'bad_input', 'a real area, a real count');
const G7 = (await call('console_show', ops, BP)).areas.find((a) => a.key === 'golden');
assert(G7.count === 7000, `the board shows the latest count (${JSON.stringify(G7)})`);

// weather
assert((await call('show_weather', ioana, BP, { gust: 25 })).error === 'permission_denied', 'a scanner doesn\'t enter readings');
r = await call('show_weather', ops, BP, { wind: 11, gust: 18, temp: 31 });
assert(r.ok && r.crossed.length === 1 && r.crossed[0].metric === 'gust' && r.crossed[0].level === 'warn', 'gusts of 18 m/s cross the warning (17), not the stop (20)');
const stopBefore = await notes('Andreea Marin', 'Vreme:%');
r = await call('show_weather', ops, BP, { wind: 13, gust: 21 });
assert(r.crossed.some((c) => c.metric === 'gust' && c.level === 'stop') && r.crossed.some((c) => c.metric === 'wind' && c.level === 'warn'), 'gusts of 21 m/s: stop; wind of 13: warning');
assert((await notes('Andreea Marin', 'Vreme:%')) === stopBefore + 1, 'a stop tells the managers');
r = await call('show_weather', ops, BP, { wind: 13, gust: 22 });
assert(r.crossed.length === 0, 'a limit already crossed isn\'t crossed again');
r = await call('show_weather', ops, BP, { lightning: 4 });
assert(r.crossed.filter((c) => c.metric === 'lightning').length === 2, 'lightning 4 km away: closer than both its limits');
assert((await call('show_weather', ops, BP, { note: 'nimic' })).error === 'bad_input', 'a reading has at least one value');
r = await call('show_limit_set', ops, BP, { metric: 'rain', threshold: 20, level: 'warn', action: 'Covoare pe culoarele de acces' });
assert(r.ok && (await call('console_show', ops, BP)).limits.length === 7, 'Radu adds a rain limit');
assert((await call('show_limit_set', ops, BP, { metric: 'snow', threshold: 1, level: 'warn', action: 'xxx' })).error === 'bad_input', 'only the metrics it reads');
assert((await call('show_limit_set', ioana, BP, { metric: 'rain', threshold: 5, level: 'warn', action: 'xxx' })).error === 'permission_denied', 'a scanner doesn\'t set limits');
assert((await call('show_limit_set', ops, BP, { id: r.id, remove: true })).ok, 'and removes it');

// ================================================================ 037: vendors and partners
r = await call('_uan_partners_seed');
assert(r.ok && r.pitches === 18 && r.traders === 12 && r.sponsors === 4 && (await call('_uan_partners_seed')).seeded === false, 'the demo: 18 pitches, 12 traders, 4 sponsors, once');
let P = await call('console_partners', catalina, BP);
assert(P.ok && P.can.vendors && !P.can.partners && P.can.vendor_money && !P.can.pay, 'Cătălina keeps the traders (the bars\' traders team), not the sponsors; she doesn\'t record money in');
P = await call('console_partners', ops, BP);
assert(P.ok && !P.can.vendors && P.traders.every((t) => t.money === null && t.phone == null) && P.sponsors.every((x) => x.money === null) && P.pitches.every((p) => p.rent == null),
  'Radu reads traders, pitches and sponsors without amounts or phone numbers');
assert((await call('console_partners', ioana, BP)).error === 'permission_denied', 'a scanner has no such screen');
assert((await call('console_modules', man, BP)).partners === true && (await call('console_modules', ioana, BP)).partners === false, 'the Partners tab for those who read it');
const tid = async (n) => (await one(`select t.id from traders t join events e on e.id = t.event_id where e.slug = $1 and t.name = $2`, [BP, n])).id;
const pid = async (c) => (await one(`select p.id from pitches p join events e on e.id = p.event_id where e.slug = $1 and p.code = $2`, [BP, c])).id;
const pizza = await tid('Pizza Foc'), burger = await tid('Burger Mare'), vegan = await tid('Vegan Bowl');
assert((await call('trader_set', ops, BP, { id: pizza, status: 'on_site' })).error === 'permission_denied', 'Radu doesn\'t change traders');
assert((await call('trader_set', catalina, BP, { id: pizza, status: 'on_site' })).error === 'papers_missing', 'on site only with its papers: Pizza Foc has no insurance');
assert((await call('trader_set', catalina, BP, { id: pizza, insurance: true, status: 'on_site' })).ok, 'with the insurance, it is on site');
assert((await call('trader_set', catalina, BP, { id: vegan, pitch: await pid('F-01') })).error === 'pitch_taken', 'a pitch takes one trader');
r = await call('trader_set', catalina, BP, { name: 'Gogoși Calde', kind: 'food', pitch: await pid('F-09'), commission: 10 });
let T = (await call('console_partners', catalina, BP)).traders.find((t) => t.name === 'Gogoși Calde');
assert(r.ok && T.money.rent === 5000 && T.pitch_code === 'F-09' && T.status === 'applied', 'a new trader on a pitch takes its rent');
assert((await call('trader_set', catalina, BP, { name: 'X', kind: 'food' })).error === 'bad_input' && (await call('trader_set', catalina, BP, { name: 'Prea Mult', commission: 60 })).error === 'bad_input', 'a name, and a commission up to 50%');
assert((await call('pitch_set', catalina, BP, { area: 'festival', code: 'F-01', rent: 100 })).error === 'code_taken', 'pitch codes are unique');
assert((await call('pitch_set', catalina, BP, { area: 'camping', code: 'C-03', size: '3x3 m', rent: 2500 })).ok, 'she adds a pitch in the camping');
// takings and what is owed
const days = (await call('console_partners', catalina, BP)).days;
await call('trader_sales_set', catalina, burger, days[0], 10000, 'declared');
await call('trader_sales_set', catalina, burger, days[1], 12000, 'cashless');
await call('trader_sales_set', catalina, burger, days[1], 12500, 'cashless');
T = (await call('console_partners', fin, BP)).traders.find((t) => t.name === 'Burger Mare');
assert(T.money.sales === 22500 && T.money.owed === 6500 + 2700 && T.money.received === 3250 && T.money.days.length === 2, 'Burger Mare: 22.500 € sold, so 6.500 € rent + 12% = 9.200 € owed, 3.250 € paid (a day corrected, not doubled)');
assert((await call('trader_sales_set', ops, burger, days[0], 1, 'declared')).error === 'permission_denied', 'only who keeps the traders records takings');
assert((await call('partner_payment', catalina, 'trader', burger, 1000, null)).error === 'permission_denied', 'money in is recorded by finance');
assert((await call('partner_payment', fin, 'trader', burger, 2000, null)).ok, 'finance records a payment');
// staff credentials
r = await call('trader_credentials', catalina, burger, ['Ion Popa', 'Maria Stoica']);
assert(r.ok && r.requested === 2, 'a contracted trader\'s staff get credentials through the accreditation office');
assert((await call('trader_credentials', catalina, vegan, ['Ana Pop'])).error === 'not_contracted', 'not before the contract');
assert((await call('console_partners', catalina, BP)).traders.find((t) => t.name === 'Burger Mare').credentials === 2, 'the trader shows its credentials');

// sponsors and what they were promised
P = await call('console_partners', man, BP);
assert(P.can.partners && P.can.partner_money && P.sponsors.length === 4, 'Andreea keeps the sponsors (the partners team)');
const brizo = P.sponsors.find((x) => x.name === 'Brizo'), kaldo = P.sponsors.find((x) => x.name === 'Kaldo Telecom');
assert(brizo.money.cash === 450000 && brizo.money.received === 135000 && brizo.items.length === 5 && brizo.items.filter((i) => i.done).length === 1, 'Brizo: 450.000 €, 30% paid, five promises, one delivered');
const charge = kaldo.items.find((i) => i.title.startsWith('Stația de încărcare'));
assert((await call('sponsor_item_set', catalina, BP, { id: charge.id, done: true, proof: 'https://exemplu.ro/foto-statie.jpg' })).ok, 'Cătălina owns a promise and ticks it, with the proof');
assert((await call('sponsor_item_set', catalina, BP, { id: charge.id, title: 'Altceva' })).error === 'permission_denied', 'but doesn\'t rewrite it');
const wifi = kaldo.items.find((i) => i.title.startsWith('Wi-Fi'));
assert((await call('sponsor_item_set', ops, BP, { id: wifi.id, done: true })).error === 'permission_denied', 'someone else\'s promise isn\'t Radu\'s to tick');
const radu = await one(`select id from staff where pin = '202604'`);
const yday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const nb = await notes('Radu Ionescu', 'Promis sponsorului%');
r = await call('sponsor_item_set', man, BP, { sponsor: kaldo.id, title: 'Antene suplimentare la porțile Nord', kind: 'activation', due_on: yday, owner: radu.id });
assert(r.ok && (await notes('Radu Ionescu', 'Promis sponsorului%')) === nb + 1, 'a new promise with an owner tells them');
P = await call('console_partners', ops, BP);
const late = P.sponsors.find((x) => x.name === 'Kaldo Telecom').items.find((i) => i.id === r.id);
assert(late.late && late.mine && P.sponsors.every((x) => x.money === null), 'past its date it is late; Radu sees it as his, without the sponsor\'s money');
assert((await call('sponsor_item_set', ops, BP, { id: r.id, done: true })).ok, 'and ticks it');
assert((await call('sponsor_set', catalina, BP, { name: 'Alt Sponsor' })).error === 'permission_denied', 'only the partners team adds sponsors');
r = await call('sponsor_set', man, BP, { name: 'Răcoare Ice Tea', tier: 'Furnizor oficial', in_kind: 18000, in_kind_note: 'Ceai rece pentru voluntari', status: 'talks' });
assert(r.ok, 'Andreea adds a sponsor in talks');
assert((await call('partner_payment', fin, 'sponsor', kaldo.id, 66000, null)).ok, 'finance records Kaldo\'s second payment');

// ================================================================ 038: connectors
// an e-Factura, as the SPV gives it
const ubl = ({ id, cur = 'EUR', ref, sup, cui, net, vat }) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1</cbc:CustomizationID>
  <cbc:ID>${id}</cbc:ID><cbc:IssueDate>2026-12-12</cbc:IssueDate><cbc:DueDate>2027-01-02</cbc:DueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>${ref ? `<cac:OrderReference><cbc:ID>${ref}</cbc:ID></cac:OrderReference>` : ''}
  <cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>${cui}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>${sup}</cbc:RegistrationName><cbc:CompanyID>J40/3318/2015</cbc:CompanyID></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>RO37215661</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>Festival Costinești SRL</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:PaymentMeansCode>31</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>RO02BTRLEURCRT0412783901</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
  <cac:TaxTotal><cbc:TaxAmount currencyID="${cur}">${vat.toFixed(2)}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="${cur}">${net.toFixed(2)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="${cur}">${net.toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${cur}">${(net + vat).toFixed(2)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="${cur}">${(net + vat).toFixed(2)}</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="${cur}">${net.toFixed(2)}</cbc:LineExtensionAmount></cac:InvoiceLine>
</Invoice>`;
const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
const xml = ubl({ id: 'SLP-1043', ref: 'PO-0002', sup: 'Sound &amp; Light Pro SRL', cui: 'RO27640532', net: 282600, vat: 59346 });
const R = await call('_efactura_read', xml);
assert(R.type === 'invoice' && R.number === 'SLP-1043' && R.supplier.name === 'Sound & Light Pro SRL' && R.supplier.tax_id === 'RO27640532' && R.buyer.tax_id === 'RO37215661'
  && Number(R.net) === 282600 && Number(R.vat) === 59346 && Number(R.total) === 341946 && R.currency === 'EUR' && R.order_ref === 'PO-0002' && R.due_on === '2027-01-02' && R.iban.startsWith('RO02'),
  'an e-Factura is read exactly: number, supplier and buyer with tax IDs, amounts, currency, order, due date, IBAN');
assert((await call('_efactura_read', '<note>nu e factură</note>')) === null, 'another XML isn\'t one');
r = await call('capture_add', victor, BP, { mime: 'application/xml', name: 'SLP-1043.xml', data: b64(xml) });
let C = await one(`select * from captures where id = $1`, [r.id]);
const inv = await one(`select i.*, o.number po from invoices i join purchase_orders o on o.id = i.po_id where i.capture_id = $1`, [r.id]);
assert(r.ok && r.efactura && C.status === 'filed' && C.read_model === 'e-Factura' && inv && inv.po === 2 && Number(inv.amount) === 282600 && Number(inv.total) === 341946,
  'uploaded, it is filed at once on PO-0002, without the reader');
assert((await one(`select invoice_id from contract_payments where id = $1`, [inv.payment_id])).invoice_id === inv.id, 'and settles the contract\'s first payment');
assert((await call('capture_add', victor, BP, { mime: 'application/xml', name: 'SLP-1043.xml', data: b64(xml) })).same_file, 'the same file again is the same document');
r = await call('capture_add', victor, BP, { mime: 'text/xml', name: 'altceva.xml', data: b64(`<?xml version="1.0"?><raport><linie>${'x'.repeat(200)}</linie></raport>`) });
C = await one(`select * from captures where id = $1`, [r.id]);
assert(C.status === 'to_place' && C.note.includes('nu e o factură e-Factura'), 'an XML that isn\'t an e-Factura waits for a person');
r = await call('capture_add', victor, BP, { mime: 'application/xml', name: 'GM.xml', data: b64(ubl({ id: 'GM-2207', cur: 'RON', sup: 'Gard Mobil SRL', cui: 'RO41207837', net: 185318.75, vat: 38916.94 })) });
C = await one(`select * from captures where id = $1`, [r.id]);
assert(C.status === 'to_place' && C.note.includes('cursul'), 'in lei without a rate on it, it asks for the euro amount');
// from Telegram
const vic = await one(`select id from staff where name like 'Victor Enache%'`);
const ev = await one(`select id from events where slug = $1`, [BP]);
const fx = await one(`insert into telegram_fetch(chat_id, message_id, file_id, mime, name, size, staff_id, event_id) values (5551, 77, 'f1', 'text/xml', 'EE.xml', 2000, $1, $2) returning id`, [vic.id, ev.id]);
r = await call('tg_fetch_done', fx.id, b64(ubl({ id: 'EE-2027-0031', ref: 'PO-0003', sup: 'Electro Event SRL', cui: 'RO33559107', net: 130200, vat: 27342 })), 'text/xml');
C = await one(`select * from captures where source = 'telegram' and name = 'EE.xml'`);
assert(r.ok && C.status === 'filed' && (await one(`select count(*) n from telegram_outbox where chat_id = 5551 and text like '✓ Factura EE-2027-0031%'`)).n == 1, 'sent to the bot, it is filed and the sender is told');

// a bank statement
const gross = async (num) => Number((await one(`select public._inv_gross(i) g from invoices i where number = $1`, [num])).g);
assert(await gross('SP-26-0912') === 99704, 'an invoice costs its total with VAT at the bank');
const rows = [
  { date: '2026-12-07', amount: 135000, details: 'Incasare OP; BRIZO SRL; transa 2 contract sponsorizare' },
  { date: '2026-12-08', amount: -99704, details: 'Plata OP; SecurPro SRL; CUI 28514478; factura SP-26-0912 avans paza' },
  { date: '2026-12-08', amount: -15, details: 'Comision plata OP' },
  { date: '2026-12-09', amount: 1250, counterparty: 'BURGER MARE SRL', details: 'rest chirie loc F-01' },
  { date: '2026-12-10', amount: 500000, details: 'Transfer intre conturi proprii; Festival Costinesti SRL' },
  { date: '2026-12-12', amount: -341946, details: 'Plata OP; Sound & Light Pro SRL; avans 30%' },
  { date: 'ieri', amount: 5 },
];
assert((await call('bank_import', man, BP, { file: 'extras.csv', rows })).error === 'permission_denied', 'a manager doesn\'t import bank statements');
r = await call('bank_import', fin, BP, { file: 'extras.csv', currency: 'EUR', rows });
assert(r.ok && r.lines === 7 && r.new === 6 && r.matched === 4 && r.open === 2 && r.skipped.length === 1 && r.skipped[0].row === 7, 'finance imports it: 6 lines, 4 matched, 2 left, a bad row refused with its number');
assert(r.unconfirmed.length === 1 && r.unconfirmed[0].label.includes('Sound & Light'), 'a payment made before the delivery was confirmed is pointed out');
let I = await one(`select * from invoices where number = 'SP-26-0912'`);
assert(I.status === 'paid' && I.paid_on.toISOString().slice(0, 10) === '2026-12-08' && I.bank_line, 'SecurPro\'s invoice is paid on the booking date (its number was in the details)');
I = await one(`select * from invoices where number = 'SLP-1043'`);
assert(I.status === 'paid' && I.note.includes('înainte de confirmarea'), 'Sound & Light\'s, found by its supplier and total, says it was paid before confirmation');
assert((await call('console_partners', fin, BP)).sponsors.find((x) => x.name === 'Brizo').money.received === 270000, 'Brizo\'s second payment is recorded');
assert((await call('console_partners', fin, BP)).traders.find((t) => t.name === 'Burger Mare').money.received === 3250 + 2000 + 1250, 'Burger Mare\'s rest, too');
r = await call('bank_import', fin, BP, { file: 'extras.csv', currency: 'EUR', rows: rows.slice(0, 6) });
assert(r.ok && r.new === 0 && r.matched === 0, 'the same statement again adds nothing');
let B = await call('console_bank', fin, BP);
assert(B.ok && B.open === 2 && B.imports.length === 2 && B.invoices.every((i) => i.status !== 'paid'), 'the bank screen: two lines to decide, the imports, the invoices still unpaid');
const fee = B.lines.find((l) => l.amount === -15), transfer = B.lines.find((l) => l.amount === 500000);
assert((await call('bank_line_set', fin, fee.id, { kind: 'invoice', id: B.invoices[0].id })).error === 'amount_mismatch', 'a line pays an invoice of its exact total only');
assert((await call('bank_line_set', fin, fee.id, { action: 'ignore', note: 'Comision bancar' })).ok, 'the fee is set aside, with a note');
assert((await call('bank_line_set', fin, fee.id, { action: 'reopen' })).ok && (await call('bank_line_set', fin, fee.id, { action: 'ignore', note: 'Comision bancar' })).ok, 'and can be put back');
assert((await call('bank_line_set', man, transfer.id, { action: 'ignore', note: 'Transfer' })).error === 'permission_denied', 'only finance decides lines');
assert((await call('bank_line_set', fin, transfer.id, { kind: 'sponsor', id: kaldo.id })).ok, 'a line linked by hand to a sponsor');
assert((await call('bank_line_set', fin, transfer.id, { action: 'ignore', note: 'x y z' })).error === 'already_matched', 'a matched line stays matched');
assert((await call('console_bank', man, BP)).error === 'permission_denied' && (await call('console_modules', fin, BP)).bank && !(await call('console_modules', man, BP)).bank, 'the Bank tab is finance\'s and the owner\'s');

// ================================================================ 039: each department and the tools its work holds
const M = await call('console_modules', man, BP);
const tools = Object.fromEntries(M.depts.map((x) => [x.name, x.tools]));
assert(tools['Securitate și acces'].includes('access') && !tools['Producție'].includes('access') && tools['Producție'].includes('production'),
  'security holds the gates\' tools; production its build, not one service gate\'s access tools');
assert(tools['Baruri'].includes('vendors') && tools['Baruri'].includes('crew') && tools['Line-up'].includes('lineup') && tools['Marketing'].includes('partners') && tools['Voluntari'].includes('crew'),
  'the bars hold the traders and their crew, the line-up its booking, marketing the partners, the volunteers their crew');
assert((await call('console_modules', ioana, BP)).depts.length === M.depts.length, 'everyone on the edition sees the departments (reading is wide)');
await db.query(`update settings set value = 'on' where key = 'uan_festivals_only'`).catch(() => {});
await db.query(`insert into settings(key, value) values ('uan_festivals_only', 'on') on conflict (key) do update set value = 'on'`);
const hidden = await one(`select e.id from events e where e.slug = 'sunset-session'`);
const mgr = await one(`select id from staff where pin = '202601'`);
await db.query(`insert into notifications(staff_id, kind, title, body, link, event_id) values ($1, 'assignment', 'Pas la un eveniment ascuns', 'x', '#/', $2)`, [mgr.id, hidden.id]);
const N = await call('console_notifications', man);
assert(N.ok && !N.items.some((x) => x.title === 'Pas la un eveniment ascuns'), 'notifications leave out events UAN does not show');
await db.query(`update settings set value = 'off' where key = 'uan_festivals_only'`);

// ================================================================ reset and the browser key
await db.exec(readFileSync(new URL('../deliver/reset-demo.sql', import.meta.url), 'utf8'));
assert((await one(`select (select count(*) from site_log) + (select count(*) from bank_lines) + (select count(*) from traders) + (select count(*) from sponsors) n`)).n == 0, 'reset-demo empties the log, the bank lines, traders and sponsors');
assert((await one(`select count(*) n from pitches`)).n > 0 && (await one(`select count(*) n from weather_limits`)).n > 0, 'and keeps the pitches and the weather limits');
r = await call('_uan_partners_seed');
const r2 = await call('_uan_show_seed');
assert(r.ok && r.traders === 12 && r.sponsors === 4 && r.pitches === 19 && r2.ok && r2.log >= 19, 'demo-start seeds traders, sponsors and last year\'s log again, keeping what stayed');
for (const f of ['_uan_show_seed()', '_uan_partners_seed()', '_slog(uuid, text, text, text, text, text, uuid, text)', '_show_tell(uuid, text, text, uuid)', '_efactura_read(text)', '_xml_leaf(text, text)',
  '_bank_guess(bank_lines)', '_bank_apply(bank_lines, text, uuid, staff)', '_trader_json(traders, boolean)', '_vend_edits(staff, uuid)', '_capture_new(uuid, uuid, text, text, text, bytea, text, staff, bigint, bigint)', 'tg_fetch_done(bigint, text, text)']) {
  assert(!(await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the browser key cannot call ${f.split('(')[0]}`);
}
for (const f of ['console_show(text, text)', 'show_log_add(text, text, jsonb)', 'show_count(text, text, text, integer)', 'show_weather(text, text, jsonb)', 'console_partners(text, text)',
  'trader_set(text, text, jsonb)', 'sponsor_item_set(text, text, jsonb)', 'bank_import(text, text, jsonb)', 'console_bank(text, text)', 'capture_add(text, text, jsonb)']) {
  assert((await one(`select has_function_privilege('anon', 'public.${f}', 'execute') a`)).a, `the screens call ${f.split('(')[0]}`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL SHOW DAY CHECKS PASSED');
process.exit(fails ? 1 : 0);
