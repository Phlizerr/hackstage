// UAN's document reader (migration 034). It reads what is printed on an invoice or a contract someone photographed or uploaded,
// with Claude, and hands it back to the database, which checks it, finds its order and files it (or asks a person). The reader
// decides nothing and never makes up a value: what isn't printed stays empty. Plain JS, so the local dev server and a Supabase
// Edge Function (./index.ts) share it.
//   createReader({ client, rpc, model, log }) → { start, stop, work, readOne }
//   client: an Anthropic SDK client (`new Anthropic()`); rpc(fn, args) calls a database function as the service role.

export const MODEL = 'claude-opus-5-5';

const S = { type: 'string' };
const N = { type: 'number' };
const D = { type: 'string', format: 'date' };
const nul = (t) => ({ anyOf: [t, { type: 'null' }] });
const party = { type: 'object', additionalProperties: false, required: ['name', 'tax_id'], properties: { name: nul(S), tax_id: nul(S) } };
export const FIELDS = ['supplier', 'tax_id', 'buyer', 'number', 'issued_on', 'due_on', 'currency', 'net', 'vat', 'total', 'exchange_rate', 'iban', 'order_ref',
  'title', 'value', 'starts_on', 'ends_on', 'signed_on', 'notice', 'payments'];
const PRINTED = ['supplier', 'tax_id', 'number', 'issued_on', 'due_on', 'currency', 'net', 'vat', 'total', 'order_ref', 'value'];
export const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['type', 'supplier', 'buyer', 'number', 'issued_on', 'due_on', 'currency', 'net', 'vat', 'total', 'exchange_rate', 'iban', 'order_ref',
    'title', 'value', 'starts_on', 'ends_on', 'signed_on', 'notice', 'payments', 'printed', 'unsure'],
  properties: {
    type: { type: 'string', enum: ['invoice', 'contract', 'other'] },
    supplier: party, buyer: party,
    number: nul(S), issued_on: nul(D), due_on: nul(D), currency: nul(S),
    net: nul(N), vat: nul(N), total: nul(N), exchange_rate: nul(N), iban: nul(S), order_ref: nul(S),
    title: nul(S), value: nul(N), starts_on: nul(D), ends_on: nul(D), signed_on: nul(D), notice: nul(S),
    payments: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'amount', 'percent', 'due_on', 'condition'],
      properties: { label: S, amount: nul(N), percent: nul(N), due_on: nul(D), condition: nul(S) } } },
    printed: { type: 'object', additionalProperties: false, required: PRINTED, properties: Object.fromEntries(PRINTED.map((k) => [k, nul(S)])) },
    unsure: { type: 'array', items: { type: 'string', enum: FIELDS } },
  },
};

export const SYSTEM = `You read one document that a festival's organizing team photographed or uploaded so it can be filed in their budget. It is usually a Romanian supplier invoice (factură) or a contract, sometimes something else. Report only what is printed on the document. Never infer, estimate or complete a value that isn't on it: leave it null. The team relies on your reading to pay the right supplier the right amount, so a missing value is far better than a guessed one.

- type: "invoice" for an invoice (factură, factură fiscală). "contract" for a contract, an annex or an addendum. "other" for anything else, such as a proforma, a receipt, an offer or a delivery note.
- supplier: who issued the invoice or provides the service (furnizor, prestator), with its tax ID (CUI, CIF, cod fiscal) exactly as printed, keeping an "RO" prefix if there is one. buyer: the client (cumpărător, beneficiar), the same way.
- number: the invoice number with its series, as printed (for example "SCP 0442" or "BPF-1234").
- Dates as YYYY-MM-DD. issued_on is the issue date (data emiterii); due_on only if a due date (data scadenței) is printed.
- Amounts as plain numbers with a dot for decimals: the Romanian "1.234,56" is 1234.56. net is the total without VAT (total fără TVA, bază impozabilă); vat is the VAT (TVA); total is the amount to pay including VAT (total de plată). currency is the ISO code (RON for lei).
- exchange_rate only if an exchange rate is printed (for example "curs BNR 4,9750").
- order_ref: a purchase order number printed on the document (for example "PO-0007" or "comanda nr. 7"), else null.
- For a contract: title is its subject in a few words as written; value is the contract value without VAT if stated, else as printed; starts_on, ends_on and signed_on as printed; notice is the notice or termination clause in a few words as written; payments lists each instalment in order, with its label in the document's words, its amount or its percent, and its due date or its condition. For an invoice, leave these null or empty.
- printed: for each key field, copy the exact text as it appears on the document, null if it isn't there.
- unsure: every field whose value you could not read with certainty (blurry, cut off, handwritten, ambiguous, or found more than once with different values).`;

const str = (v, n = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const numb = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e11 ? Math.round(v * 100) / 100 : null);
const rate = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e6 ? Math.round(v * 1e6) / 1e6 : null);
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const who = (p) => ({ name: str(p && p.name, 160), tax_id: str(p && p.tax_id, 20) });

// keeps only what the schema allows, in the shapes the database expects
export function normalize(r) {
  if (!r || typeof r !== 'object') throw new Error('reading_not_an_object');
  return {
    type: ['invoice', 'contract', 'other'].includes(r.type) ? r.type : 'other',
    supplier: who(r.supplier), buyer: who(r.buyer),
    number: str(r.number, 40), issued_on: date(r.issued_on), due_on: date(r.due_on), currency: str(r.currency, 8),
    net: numb(r.net), vat: numb(r.vat), total: numb(r.total), exchange_rate: rate(r.exchange_rate), iban: str(r.iban, 40), order_ref: str(r.order_ref, 40),
    title: str(r.title, 160), value: numb(r.value), starts_on: date(r.starts_on), ends_on: date(r.ends_on), signed_on: date(r.signed_on), notice: str(r.notice, 200),
    payments: (Array.isArray(r.payments) ? r.payments : []).slice(0, 20).map((p) => ({ label: str(p && p.label, 120) || '', amount: numb(p && p.amount),
      percent: numb(p && p.percent), due_on: date(p && p.due_on), condition: str(p && p.condition, 160) })).filter((p) => p.label),
    printed: Object.fromEntries(PRINTED.map((k) => [k, str(r.printed && r.printed[k], 120)])),
    unsure: (Array.isArray(r.unsure) ? r.unsure : []).filter((x) => FIELDS.includes(x)),
  };
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export function createReader({ client, rpc, model = MODEL, log = console.log }) {
  if (!client) throw new Error('reader: no Anthropic client');

  async function readOne(c) {
    const source = { type: 'base64', media_type: c.mime, data: c.data };
    const doc = c.mime === 'application/pdf' ? { type: 'document', source } : IMAGE_TYPES.includes(c.mime) ? { type: 'image', source } : null;
    if (!doc) throw new Error('file_type');
    const hint = c.kind === 'invoice' ? ' The sender says it is an invoice.' : c.kind === 'contract' ? ' The sender says it is a contract.' : '';
    const res = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: [doc, { type: 'text', text: `Read this document.${hint}` }] }],
    });
    if (res.stop_reason === 'refusal') throw new Error(`refusal${res.stop_details && res.stop_details.category ? `: ${res.stop_details.category}` : ''}`);
    if (res.stop_reason === 'max_tokens') throw new Error('max_tokens');
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    return { read: normalize(JSON.parse(text)), model: res.model || model };
  }

  // takes what waits to be read, reads it, hands it back; a failure is reported so the database can ask a person after two tries
  let busy = false;
  async function work(limit = 2) {
    if (busy) return 0;
    busy = true;
    try {
      const list = (await rpc('capture_take', { p_limit: limit })) || [];
      for (const c of list) {
        try {
          const r = await readOne(c);
          await rpc('capture_read_done', { p_id: c.id, p_read: r.read, p_model: r.model });
        } catch (e) {
          log('reader:', e.message || e);
          await rpc('capture_read_fail', { p_id: c.id, p_error: String(e.message || e).slice(0, 300) });
        }
      }
      return list.length;
    } finally { busy = false; }
  }

  let timer = null;
  async function start({ every = 3000 } = {}) {
    await rpc('reader_set', { p_on: true });
    timer = setInterval(() => { work().catch((e) => log('reader:', e.message || e)); }, every);
  }
  const stop = async () => { if (timer) clearInterval(timer); timer = null; await rpc('reader_set', { p_on: false }); };
  return { readOne, work, start, stop };
}
