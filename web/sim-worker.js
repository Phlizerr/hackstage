// Simulation of a 100,000-fan on-sale, using the same rules as the real backend:
// proof-of-work bot check, random draw at go-live, admission at a fixed rate, max tickets per person,
// 10-minute holds, atomic stock updates. It also runs a "naive" stock counter on the same request
// stream (read stock, then write later) to show what happens without atomic updates.

let P, rng, state;

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const U = (a, b) => a + rng() * (b - a);

function setup(params) {
  P = Object.assign({
    fans: 100000, botShare: 0.05, botPassPow: 0.2, preShare: 0.6, preWindow: 120, postWindow: 60,
    admitPerSec: 150, burst: 500, duration: 600, dt: 0.1, maxPer: 4,
    types: [{ name: 'Acces General', cap: 40000, w: 0.8 }, { name: 'Fan Pit', cap: 8000, w: 0.15 }, { name: 'VIP', cap: 2000, w: 0.05 }],
    abandon: 0.06, decline: 0.03, seed: 20261201,
  }, params || {});
  rng = mulberry32(P.seed);
  const N = P.fans;
  const startStep = -Math.round(P.preWindow / P.dt), endStep = Math.round(P.duration / P.dt);
  const S = {
    N, startStep, endStep, step: startStep,
    arrive: new Float32Array(N), bot: new Uint8Array(N), pos: new Int32Array(N).fill(0), st: new Uint8Array(N),
    want: new Uint8Array(N), qty: new Uint8Array(N), typeIdx: new Int8Array(N).fill(-1),
    buckets: new Map(), posOrder: [], pointer: 0, nextPos: 0, preList: [], shuffled: false,
    avail: P.types.map((t) => t.cap), held: P.types.map(() => 0), sold: P.types.map(() => 0),
    naiveAvail: P.types.map((t) => t.cap),
    arrived: 0, waiting: 0, admitted: 0, botsBlocked: 0, botAttemptsBlocked: 0, orders: 0, ordersSec: 0, turnedAway: 0,
    inflight: 0, lat: [], peakOrders: 0, soldOutAt: null, fairnessViolations: 0, ticketsIssued: 0, holdsExpired: 0, declines: 0,
    series: [],
  };
  // arrivals
  for (let i = 0; i < N; i++) {
    S.bot[i] = rng() < P.botShare ? 1 : 0;
    S.arrive[i] = rng() < P.preShare ? -U(0, P.preWindow) : U(0, P.postWindow);
    S.want[i] = (() => { const r = rng(); let a = 0; for (let k = 0; k < P.types.length; k++) { a += P.types[k].w; if (r < a) return k; } return 0; })();
    const q = rng(); S.qty[i] = S.bot[i] ? P.maxPer : q < 0.3 ? 1 : q < 0.7 ? 2 : q < 0.85 ? 3 : 4;
    at(S, S.arrive[i], 1, i);
  }
  state = S;
}

function at(S, t, kind, i) {
  const k = Math.max(S.step + 1, Math.round(t / P.dt));
  let b = S.buckets.get(k); if (!b) { b = []; S.buckets.set(k, b); }
  b.push(kind, i);
}
const upto = (S, t) => (t < 0 ? 0 : P.burst + Math.floor(t * P.admitPerSec));
const totalAvail = (S) => S.avail.reduce((a, b) => a + b, 0);
function latency(S) { return (0.04 + rng() * 0.12) * (1 + S.inflight / 1500); }

function admit(S, i, t) {
  S.st[i] = 3; S.waiting--; S.admitted++;
  at(S, t + (S.bot[i] ? U(0.2, 1) : U(5, 25)), 2, i); // think, then reserve
}

function tick() {
  const S = state; const t = S.step * P.dt;
  // go-live: random draw for everyone who joined before
  if (!S.shuffled && t >= 0) {
    const L = S.preList;
    for (let k = L.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); const x = L[k]; L[k] = L[j]; L[j] = x; }
    for (const i of L) { S.pos[i] = ++S.nextPos; S.posOrder.push(i); }
    S.shuffled = true;
  }
  const ev = S.buckets.get(S.step);
  if (ev) {
    S.buckets.delete(S.step);
    for (let e = 0; e < ev.length; e += 2) handle(S, ev[e], ev[e + 1], t);
  }
  // admission by position, strictly in order
  if (t >= 0) {
    const u = upto(S, t);
    while (S.pointer < S.posOrder.length && S.pos[S.posOrder[S.pointer]] <= u) {
      const i = S.posOrder[S.pointer++];
      if (S.st[i] === 2) admit(S, i, t);
    }
  }
  if (S.step % Math.round(1 / P.dt) === 0) snapshot(S, t);
  S.step++;
}

function handle(S, kind, i, t) {
  if (kind === 1) { // arrival + proof of work
    S.arrived++;
    if (S.bot[i] && rng() > P.botPassPow) { S.st[i] = 8; S.botsBlocked++; return; }
    S.st[i] = 2; S.waiting++;
    if (S.bot[i]) S.botAttemptsBlocked += 10 + Math.floor(rng() * 30); // bots hammering checkout before admission: refused
    if (t < 0) { S.preList.push(i); return; }
    S.pos[i] = ++S.nextPos; S.posOrder.push(i);
    return;
  }
  if (kind === 2) { // send reserve request
    if (totalAvail(S) <= 0) { S.st[i] = 7; S.turnedAway++; return; }
    let k = S.want[i];
    if (S.avail[k] < S.qty[i]) { k = S.avail.findIndex((a) => a >= S.qty[i]); if (k < 0) k = S.avail.findIndex((a) => a > 0); }
    if (k < 0) { S.st[i] = 7; S.turnedAway++; return; }
    S.typeIdx[i] = k; S.st[i] = 4; S.inflight++;
    const q = Math.min(S.qty[i], Math.max(1, S.avail[k])); S.qty[i] = q;
    const stale = S.naiveAvail[k]; // naive system reads stock now and writes later
    const L = latency(S); S.lat.push(L);
    at(S, t + L, 3, i);
    S.naiveRead = S.naiveRead || new Map(); S.naiveRead.set(i, stale);
    return;
  }
  if (kind === 3) { // reserve response
    S.inflight--;
    const k = S.typeIdx[i], q = S.qty[i];
    const stale = S.naiveRead.get(i); S.naiveRead.delete(i);
    if (stale >= q) S.naiveAvail[k] -= q; // naive: trusts the stale read
    if (S.avail[k] >= q) { // Nibiru: conditional update at write time (atomic)
      S.avail[k] -= q; S.held[k] += q; S.st[i] = 5;
      if (rng() < P.abandon && !S.bot[i]) at(S, t + (rng() < 0.5 ? U(60, 180) : 600), 5, i); // abandons: cancels, or the 10-min hold expires
      else at(S, t + (S.bot[i] ? U(1, 3) : U(20, 90)), 4, i);
    } else {
      at(S, t + U(1, 3), 2, i); // retry another type
      S.st[i] = 3;
    }
    if (S.soldOutAt === null && totalAvail(S) <= 0) S.soldOutAt = t;
    return;
  }
  if (kind === 4) { // checkout
    if (S.st[i] !== 5) return;
    if (rng() < P.decline && !S.bot[i] && !S.declined?.has(i)) { (S.declined = S.declined || new Set()).add(i); S.declines++; at(S, t + U(8, 20), 4, i); return; }
    const k = S.typeIdx[i], q = S.qty[i];
    S.held[k] -= q; S.sold[k] += q; S.orders++; S.ordersSec++; S.ticketsIssued += q; S.st[i] = 6;
    return;
  }
  if (kind === 5) { // hold expiry
    if (S.st[i] !== 5) return;
    const k = S.typeIdx[i], q = S.qty[i];
    S.held[k] -= q; S.avail[k] += q; S.holdsExpired++; S.st[i] = 7;
  }
}

function snapshot(S, t) {
  const cap = P.types.reduce((a, x) => a + x.cap, 0);
  const sold = S.sold.reduce((a, b) => a + b, 0), held = S.held.reduce((a, b) => a + b, 0);
  const naiveOversold = S.naiveAvail.reduce((a, b) => a + Math.max(0, -b), 0);
  const overs = P.types.reduce((a, x, k) => a + Math.max(0, S.sold[k] + S.held[k] - x.cap), 0);
  S.peakOrders = Math.max(S.peakOrders, S.ordersSec);
  // fairness: nobody still waiting may hold a position below the admission line
  if (t >= 0) {
    const u = upto(S, t);
    for (let p = Math.max(0, S.pointer - 50); p < S.pointer; p++) { const i = S.posOrder[p]; if (S.st[i] === 2 && S.pos[i] <= u) S.fairnessViolations++; }
  }
  const snap = { t: Math.round(t), arrived: S.arrived, waiting: S.waiting, admitted: S.admitted, sold, held, cap,
    ordersSec: S.ordersSec, orders: S.orders, botsBlocked: S.botsBlocked, botAttemptsBlocked: S.botAttemptsBlocked,
    naiveOversold, oversold: overs, turnedAway: S.turnedAway, inflight: S.inflight, upto: upto(S, t) };
  S.series.push(snap);
  S.ordersSec = 0;
  postMessage({ type: 'tick', snap });
}

function report() {
  const S = state;
  const lat = S.lat.slice().sort((a, b) => a - b);
  const pct = (p) => (lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] * 1000) : 0);
  const last = S.series[S.series.length - 1];
  return {
    fans: P.fans, bots: Array.from(S.bot).reduce((a, b) => a + b, 0), capacity: last.cap,
    sold: last.sold, held: last.held, oversold: last.oversold, naiveOversold: last.naiveOversold,
    ticketsIssued: S.ticketsIssued, orders: S.orders, botsBlocked: S.botsBlocked, botAttemptsBlocked: S.botAttemptsBlocked,
    turnedAway: S.turnedAway, holdsExpired: S.holdsExpired, declines: S.declines,
    soldOutAt: S.soldOutAt, peakOrdersPerSec: S.peakOrders, p50ms: pct(0.5), p95ms: pct(0.95), p99ms: pct(0.99),
    fairnessViolations: S.fairnessViolations, admitPerSec: P.admitPerSec, durationSec: P.duration,
    perType: P.types.map((x, k) => ({ name: x.name, capacity: x.cap, sold: S.sold[k], held: S.held[k] })),
  };
}

let timer = null, speed = 10;
onmessage = (m) => {
  const d = m.data;
  if (d.type === 'start') {
    if (timer) clearInterval(timer);
    setup(d.params); speed = d.speed || 10;
    postMessage({ type: 'ready', params: P });
    timer = setInterval(() => {
      const stepsPerTick = Math.max(1, Math.round(speed * (0.1 / P.dt)));
      for (let k = 0; k < stepsPerTick; k++) {
        if (state.step > state.endStep) { clearInterval(timer); timer = null; postMessage({ type: 'done', report: report() }); return; }
        tick();
      }
    }, 100);
  }
  if (d.type === 'speed') speed = d.speed;
  if (d.type === 'stop') { if (timer) clearInterval(timer); timer = null; }
};
