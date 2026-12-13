// New Horizon — real load test of an on-sale (k6).
// Every virtual user is one fan: puzzle → queue → admitted → hold → pay, through the same front door (Edge Function
// `onsale`) as the website. The load-test key skips only the human checks (Turnstile, signals, per-address limits),
// and only on the hidden test event.
// Run:  k6 run onsale.js            (500 simultaneous fans, ~5 minutes)
//       k6 run -e VUS=1500 onsale.js
// Results are sent automatically to the prototype (Cum funcționează → simulation page) and saved to nibiru-loadtest-result.json.
import http from 'k6/http';
import crypto from 'k6/crypto';
import { sleep, check } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const URL = __ENV.URL || '__SUPABASE_URL__';
const KEY = __ENV.KEY || '__PUBLISHABLE_KEY__';
const LT = __ENV.LT || '__LOADTEST_KEY__';
const VUS = parseInt(__ENV.VUS || '500', 10);
const SLUG = 'test-incarcare';

export const options = {
  scenarios: {
    onsale: {
      executor: 'ramping-vus', startVUs: 0,
      stages: [{ duration: __ENV.RAMP || '60s', target: VUS }, { duration: __ENV.HOLD || '3m', target: VUS }, { duration: '30s', target: 0 }],
      gracefulRampDown: '30s',
    },
  },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<1500'] },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

const headers = { apikey: KEY, 'Content-Type': 'application/json' };
if (!KEY.startsWith('sb_')) headers.Authorization = `Bearer ${KEY}`;
const rpc = (fn, body) => http.post(`${URL}/rest/v1/rpc/${fn}`, JSON.stringify(body), { headers, tags: { name: fn } });
const doorHeaders = Object.assign({}, headers, { 'x-loadtest-key': LT });
const door = (action, body) => http.post(`${URL}/functions/v1/onsale`, JSON.stringify({ action, body }), { headers: doorHeaders, tags: { name: action } });

const tickets = new Counter('tickets_bought');
const orders = new Counter('orders');
const soldOut = new Counter('sold_out_seen');
const queueWait = new Trend('queue_wait_ms', true);
let typeId = null;

export function setup() {
  const r = rpc('loadtest_reset', { p_key: LT });
  if (r.status !== 200 || !r.json('ok')) throw new Error(`Reset failed: ${r.status} ${r.body}`);
  console.log(`Vânzarea de test începe la ${r.json('golive_at')}`);
  return {};
}

function pow(base, d) {
  const p = '0'.repeat(d);
  for (let n = 0; ; n++) if (crypto.sha256(`${base}:${n}`, 'hex').startsWith(p)) return String(n);
}

export default function () {
  const token = crypto.sha256(`${__VU}-${__ITER}-${Date.now()}-${Math.random()}`, 'hex').slice(0, 32);
  const c = door('challenge', { slug: SLUG, token });
  if (!check(c, { 'puzzle primit': (r) => r.status === 200 && r.json('ok') === true })) { sleep(1); return; }
  const j = door('join', { slug: SLUG, token, challenge: c.json('challenge_id'), nonce: pow(`${c.json('salt')}:${token}`, c.json('difficulty')) });
  if (!check(j, { 'intrat în coadă': (r) => r.status === 200 && r.json('ok') === true })) { sleep(1); return; }
  let s = j.json();
  const t0 = Date.now();
  while (s.state !== 'admitted') {
    if (Date.now() - t0 > 150000) return;
    sleep(2 + Math.random());
    const r = rpc('queue_status', { p_slug: SLUG, p_token: token });
    if (r.status !== 200) continue;
    s = r.json();
  }
  queueWait.add(Date.now() - t0);
  if (s.available <= 0) { soldOut.add(1); sleep(1); return; }
  if (!typeId) typeId = rpc('public_event', { p_slug: SLUG }).json('types.0.id');
  sleep(1 + Math.random() * 3); // the fan picks tickets
  const qty = 1 + Math.floor(Math.random() * 4);
  const h = door('reserve', { slug: SLUG, token, type: typeId, qty });
  if (h.status !== 200) return;
  const hb = h.json();
  if (!hb.ok) { if (hb.error === 'sold_out') soldOut.add(1); sleep(1); return; }
  sleep(2 + Math.random() * 5); // the fan fills in the form
  const p = door('checkout', { token, hold: hb.hold_id, name: `Fan test ${__VU}`, email: null, card: '4242424242424242' });
  if (check(p, { 'plată reușită': (r) => r.status === 200 && r.json('ok') === true })) { orders.add(1); tickets.add(qty); }
}

export function handleSummary(data) {
  const m = data.metrics;
  const v = (name, key) => (m[name] && m[name].values ? m[name].values[key] || 0 : 0);
  const audit = rpc('inventory_audit', { p_slug: SLUG }).json() || {};
  const types = audit.types || [];
  const summary = {
    vus_max: v('vus_max', 'max'),
    http_reqs: v('http_reqs', 'count'),
    rps: v('http_reqs', 'rate'),
    p50_ms: v('http_req_duration', 'p(50)'),
    p95_ms: v('http_req_duration', 'p(95)'),
    p99_ms: v('http_req_duration', 'p(99)'),
    error_rate: v('http_req_failed', 'rate'),
    orders: v('orders', 'count'),
    tickets: v('tickets_bought', 'count'),
    sold_out_seen: v('sold_out_seen', 'count'),
    queue_wait_p95_ms: v('queue_wait_ms', 'p(95)'),
    capacity: types.reduce((a, t) => a + t.capacity, 0),
    sold: types.reduce((a, t) => a + t.sold, 0),
    tickets_issued: types.reduce((a, t) => a + t.tickets_issued, 0),
    oversold: types.reduce((a, t) => a + t.oversold, 0),
    duplicate_serials: audit.duplicate_serials || 0,
    note: `k6 rulat de pe un singur laptop · până la ${VUS} fani virtuali simultan · server Supabase Free (cea mai mică instanță)`,
  };
  const sent = rpc('loadtest_report', { p_key: LT, p_summary: summary });
  const ok = sent.status === 200 && sent.json('ok');
  const text = `\n===== Rezultat test New Horizon =====\n${JSON.stringify(summary, null, 2)}\n` +
    `${ok ? 'Rezultatul a fost trimis în prototip (pagina simulării).' : 'ATENȚIE: rezultatul nu a putut fi trimis în prototip.'}\n`;
  return { stdout: text, 'nibiru-loadtest-result.json': JSON.stringify(summary, null, 2) };
}
