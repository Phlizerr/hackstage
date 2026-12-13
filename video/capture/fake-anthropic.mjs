// Stand-in for the Messages API so the local UAN reader files the sample invoice the way a correct reading would.
import http from 'node:http';
const iso = (days) => { const x = new Date(); x.setDate(x.getDate() + days); return x.toISOString().slice(0, 10); };
const ro = (days) => { const x = new Date(); x.setDate(x.getDate() + days); return x.toLocaleDateString('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric' }); };
const reading = () => ({
  type: 'invoice', supplier: { name: 'Scena Pro SRL', tax_id: 'RO39182749' }, buyer: { name: 'Festival Costinești SRL', tax_id: 'RO37215661' },
  number: 'SCP 0442', issued_on: iso(-1), due_on: iso(29), currency: 'EUR', net: 246400, vat: 51744, total: 298144, exchange_rate: null, iban: null, order_ref: null,
  title: null, value: null, starts_on: null, ends_on: null, signed_on: null, notice: null, payments: [],
  printed: { supplier: 'Scena Pro SRL', tax_id: 'CUI RO39182749', number: 'Seria SCP nr. 0442', issued_on: ro(-1), due_on: ro(29), currency: 'EUR',
    net: '246.400,00 EUR', vat: '51.744,00 EUR', total: '298.144,00 EUR', order_ref: null, value: null }, unsure: [] });
http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    console.log(new Date().toISOString(), req.method, req.url, b.length);
    const delay = +(process.env.DELAY || 4000);
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'msg_local', type: 'message', role: 'assistant', model: 'local-standin', content: [{ type: 'text', text: JSON.stringify(reading()) }],
        stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
    }, delay);
  });
}).listen(8799, () => console.log('fake anthropic on 8799'));
