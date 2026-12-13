import { rpc, esc, num, fmtDate, ICON, $, tr } from '../lib.js';

export async function render(root, _p, ctx) {
  root.innerHTML = `<div class="wrap page">
    <a class="back" href="#/info">${tr`${ICON.back} Cum funcționează`}</a>
    <span class="eyebrow">${tr`Simulare cu regulile reale ale platformei`}</span>
    <h1 class="mt" style="margin-top:6px">${tr`100.000 de fani. 50.000 de bilete. 10 minute.`}</h1>
    <p style="max-width:640px">${tr`Browserul tău rulează toate regulile serverului: verificarea anti-bot, tragerea la sorți, admiterea în ritm controlat,
      maximum 4 bilete de persoană, rezervări de 10 minute și stocul atomic. În paralel, pe aceleași cereri, rulează un sistem „naiv”, fără blocare atomică.`}</p>
    <div class="row mt"><button class="btn primary" id="go">${tr`Pornește vânzarea`}</button>
      <select id="speed" style="width:auto"><option value="10">${tr`Viteză 10×`}</option><option value="20" selected>${tr`Viteză 20×`}</option><option value="50">${tr`Viteză 50×`}</option></select>
      <span class="small mono" id="clock">T − 2:00</span></div>

    <div class="stats mt">
      <div class="stat"><div class="v" id="s-arr">0</div><div class="l">${tr`fani sosiți`}</div></div>
      <div class="stat"><div class="v" id="s-wait">0</div><div class="l">${tr`în coadă acum`}</div></div>
      <div class="stat"><div class="v" id="s-adm">0</div><div class="l">${tr`admiși în ordinea tragerii la sorți`}</div></div>
      <div class="stat hl"><div class="v" id="s-sold">0</div><div class="l">${tr`bilete vândute din 50.000`}</div></div>
      <div class="stat"><div class="v" id="s-ops">0</div><div class="l">${tr`comenzi pe secundă`}</div></div>
      <div class="stat"><div class="v" id="s-bots">0</div><div class="l">${tr`boți opriți la intrare`}</div></div>
    </div>

    <div class="card mt">
      <div class="row between"><h3>${tr`Desfășurarea vânzării`}</h3><span class="tiny">${tr`timp simulat`}</span></div>
      <canvas class="chart mt" id="ch" width="900" height="220"></canvas>
      <div class="legend">${tr`<span><i style="background:#111214"></i>fani în coadă</span><span><i style="background:#ff5a1f"></i>bilete vândute</span><span><i style="background:#8fd0a9"></i>comenzi / secundă</span>`}</div>
    </div>

    <div class="compare mt">
      <div class="stat good"><div class="v" id="c-n">0</div><div class="l">${tr`<b>New Horizon</b> · bilete vândute peste capacitate (stoc actualizat atomic)`}</div></div>
      <div class="stat bad"><div class="v" id="c-x">0</div><div class="l">${tr`<b>Sistem naiv</b> · bilete vândute peste capacitate (citește stocul, scrie mai târziu)`}</div></div>
    </div>

    <div id="report"></div>

    <h2>${tr`Test real pe server`}</h2>
    <p class="small" style="max-width:640px">${tr`Separat de simulare, chiar serverul aplicației a fost testat cu utilizatori virtuali (k6) care trec prin coadă, rezervă și plătesc.`}</p>
    <div id="real"><div class="card small">${tr`Se încarcă…`}</div></div>

    <h2>${tr`Laboratorul de boți`}</h2>
    <p class="small" style="max-width:640px">${tr`Scripturile noastre atacă vânzarea cum ar face-o un revânzător: apeluri directe la server, puzzle-uri refolosite,
      browsere automatizate, ferme de identități cu adrese rotite, rezervări repetate fără plată. Rulează pe un eveniment de test ascuns.`}</p>
    <div id="botlab"><div class="card small">${tr`Se încarcă…`}</div></div></div>`;

  const ch = $('#ch', root), g = ch.getContext('2d');
  const series = [];
  const W = 900, H = 220;
  function drawChart() {
    g.clearRect(0, 0, W, H);
    g.strokeStyle = '#e7e6e1'; g.lineWidth = 1;
    for (let k = 1; k < 4; k++) { g.beginPath(); g.moveTo(0, (H * k) / 4); g.lineTo(W, (H * k) / 4); g.stroke(); }
    if (!series.length) return;
    const t0 = -120, t1 = 600, X = (t) => ((t - t0) / (t1 - t0)) * W;
    const maxW = Math.max(1, ...series.map((s) => s.waiting)), maxO = Math.max(50, ...series.map((s) => s.ordersSec));
    g.fillStyle = 'rgba(31,157,85,.5)';
    series.forEach((s) => { const h = (s.ordersSec / maxO) * (H * 0.45); g.fillRect(X(s.t), H - h, Math.max(1, W / 720), h); });
    const line = (col, f) => { g.strokeStyle = col; g.lineWidth = 2.5; g.beginPath(); series.forEach((s, i) => { const y = H - f(s) * (H - 10) - 5; i ? g.lineTo(X(s.t), y) : g.moveTo(X(s.t), y); }); g.stroke(); };
    line('#111214', (s) => s.waiting / maxW);
    line('#ff5a1f', (s) => s.sold / s.cap);
    g.strokeStyle = 'rgba(17,18,20,.35)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(0), 0); g.lineTo(X(0), H); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#6b6a66'; g.font = '12px Geist, system-ui'; g.fillText(tr('start vânzare'), X(0) + 6, 14); g.fillText('10:00', W - 38, 14);
  }
  drawChart();

  let worker = null;
  const clockTxt = (t) => (t < 0 ? `T − ${Math.floor(-t / 60)}:${String(-t % 60).padStart(2, '0')}` : `T + ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
  $('#go', root).onclick = () => {
    if (worker) worker.terminate();
    series.length = 0; $('#report', root).innerHTML = '';
    worker = new Worker('/sim-worker.js');
    ctx.onCleanup(() => worker && worker.terminate());
    worker.onmessage = (m) => {
      const d = m.data;
      if (d.type === 'tick') {
        const s = d.snap; series.push(s);
        $('#clock', root).textContent = clockTxt(s.t);
        $('#s-arr', root).textContent = num(s.arrived);
        $('#s-wait', root).textContent = num(s.waiting);
        $('#s-adm', root).textContent = num(s.admitted);
        $('#s-sold', root).textContent = num(s.sold);
        $('#s-ops', root).textContent = num(s.ordersSec);
        $('#s-bots', root).textContent = num(s.botsBlocked);
        $('#c-n', root).textContent = num(s.oversold);
        $('#c-x', root).textContent = num(s.naiveOversold);
        drawChart();
      }
      if (d.type === 'done') showReport(d.report);
    };
    worker.postMessage({ type: 'start', speed: parseInt($('#speed', root).value, 10) });
    $('#go', root).textContent = tr('Repornește');
  };
  $('#speed', root).onchange = () => worker && worker.postMessage({ type: 'speed', speed: parseInt($('#speed', root).value, 10) });

  function showReport(r) {
    const mm = (t) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
    const rows = [
      [tr('Bilete vândute peste capacitate'), '0', r.oversold === 0],
      [tr('Bilete emise de două ori'), '0', r.ticketsIssued === r.sold],
      [tr('Fani admiși în afara ordinii trase la sorți'), '0', r.fairnessViolations === 0],
      [tr('Boți opriți de verificarea anti-bot'), '≥ 75%', r.botsBlocked / r.bots >= 0.75],
    ];
    $('#report', root).innerHTML = `
      <div class="card mt" style="border-color:var(--ok)">
        <div class="row between"><h3>${tr`Raportul simulării`}</h3><button class="btn small" id="dl">${tr`Descarcă raportul (JSON)`}</button></div>
        <div class="stats mt">
          <div class="stat"><div class="v">${num(r.sold)}</div><div class="l">${tr`bilete plătite · ${num(r.held)} în rezervări care expiră`}</div></div>
          <div class="stat"><div class="v">${r.soldOutAt != null ? mm(r.soldOutAt) : '—'}</div><div class="l">${tr`până la epuizare`}</div></div>
          <div class="stat"><div class="v">${num(r.peakOrdersPerSec)}</div><div class="l">${tr`comenzi pe secundă la vârf`}</div></div>
          <div class="stat"><div class="v">${num(r.orders)}</div><div class="l">${tr`comenzi · ${num(r.declines)} carduri refuzate și reîncercate`}</div></div>
          <div class="stat"><div class="v">${num(r.botsBlocked)} / ${num(r.bots)}</div><div class="l">${tr`boți opriți · ${num(r.botAttemptsBlocked)} cereri de bot refuzate`}</div></div>
          <div class="stat"><div class="v">${num(r.holdsExpired)}</div><div class="l">${tr`rezervări abandonate, revenite în stoc`}</div></div>
        </div>
        <div class="scroll mt"><table><tr><th>${tr`Verificare`}</th><th>${tr`Țintă`}</th><th>${tr`Rezultat`}</th></tr>
          ${rows.map(([a, b, ok]) => `<tr><td>${a}</td><td>${b}</td><td>${ok ? `<span class="chip ok">${tr`Trecut`}</span>` : `<span class="chip bad">${tr`Picat`}</span>`}</td></tr>`).join('')}
        </table></div>
        <p class="tiny mt">${tr`Model: ${num(r.fans)} fani (5% boți), sosiri în 2 minute înainte de start și 1 minut după, admitere ${r.admitPerSec}/s,
          latență server simulată ${r.p50ms}–${r.p99ms} ms (p50–p99). Aceasta este o simulare a regulilor, nu un test de rețea; testul real este mai jos.`}</p>
      </div>`;
    $('#dl', root).onclick = () => {
      const blob = new Blob([JSON.stringify({ generated: new Date().toISOString(), report: r, timeline: series }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'new-horizon-simulare-100k.json'; a.click();
    };
  }

  // bot lab results
  const bl = await rpc('botlab_results');
  const blBox = $('#botlab', root);
  const run = bl.ok && bl.runs && bl.runs[0];
  if (!run) {
    blBox.innerHTML = `<div class="card"><p class="small">${tr`Laboratorul de boți nu a fost rulat încă pe această instanță.`}</p></div>`;
  } else {
    const S = run.summary;
    blBox.innerHTML = `<div class="card">
      <div class="row between"><h3>${tr`Ultima rulare`}</h3><span class="tiny">${esc(fmtDate(run.at))} · ${S.target === 'live' ? tr('pe serverul live') : tr('pe serverul local de test')}</span></div>
      <div class="mt">${S.scenarios.map((x) => `<div style="padding:12px 0;border-top:1px solid var(--line)">
        <div class="row between" style="align-items:flex-start">${tr`<b class="grow">${esc(x.name)}</b><span class="tiny">${num(x.attempts)} încercări</span>`}</div>
        <div class="row mt" style="gap:6px;margin-top:8px"><span class="chip ${x.front ? 'bad' : 'ok'}">${tr`În față: ${num(x.front)}`}</span>
          ${tr`<span class="chip">În spatele cozii: ${num(x.back)}</span><span class="chip">Oprite: ${num(x.blocked + x.limited)}</span>`}</div>
        <div class="tiny" style="margin-top:6px">${esc(x.note || '')}</div></div>`).join('')}</div>
      <p class="tiny mt">${tr`„În față” = a ajuns la bilete înaintea fanilor. „În spatele cozii” = trimis discret la final, fără să afle de ce. „Oprite” = blocate sau refuzate.
        ${S.target === 'live' ? '' : tr('Local, Turnstile folosește cheia de test Cloudflare, care trece mereu.')}`}</p></div>`;
  }

  // real load test results
  const realBox = $('#real', root);
  const lr = await rpc('loadtest_results');
  const audit = await rpc('inventory_audit', { p_slug: 'test-incarcare' });
  const runs = (lr.ok && lr.runs) || [];
  if (!runs.length) {
    realBox.innerHTML = `<div class="card"><p class="small">${tr`Testul real nu a fost rulat încă pe această instanță.`}</p></div>`;
  } else {
    realBox.innerHTML = runs.slice(0, 3).map((x, i) => {
      const s = x.summary;
      return `<div class="card ${i === 0 ? '' : 'small'}">
        <div class="row between"><h3>${i === 0 ? tr('Ultimul test real') : tr('Test anterior')}</h3><span class="tiny">${esc(fmtDate(x.at))}</span></div>
        <div class="stats mt">
          <div class="stat"><div class="v">${num(s.vus_max)}</div><div class="l">${tr`utilizatori virtuali simultan`}</div></div>
          <div class="stat"><div class="v">${num(s.http_reqs)}</div><div class="l">${tr`cereri către server (${num(Math.round(s.rps))}/s)`}</div></div>
          <div class="stat"><div class="v">${tr`${num(Math.round(s.p95_ms))} ms`}</div><div class="l">${tr`timp de răspuns p95`}</div></div>
          <div class="stat ${s.error_rate < 0.001 ? 'good' : 'bad'}"><div class="v">${(s.error_rate * 100).toFixed(2)}%</div><div class="l">${tr`erori de server`}</div></div>
          <div class="stat"><div class="v">${num(s.tickets)}</div><div class="l">${tr`bilete cumpărate (${num(s.orders)} comenzi)`}</div></div>
          <div class="stat good"><div class="v">${num(s.oversold ?? 0)}</div><div class="l">${tr`bilete peste capacitate`}</div></div>
        </div>
        ${s.note ? `<p class="tiny mt">${esc(s.note)}</p>` : ''}</div>`;
    }).join('');
  }
  if (audit.ok) {
    realBox.insertAdjacentHTML('beforeend', `<div class="card"><h3>${tr`Audit stoc · eveniment de test (live din baza de date)`}</h3>
      <div class="scroll"><table><tr><th>${tr`Tip`}</th><th class="num">${tr`Capacitate`}</th><th class="num">${tr`Vândute`}</th><th class="num">${tr`Bilete emise`}</th><th class="num">${tr`Rezervate`}</th><th class="num">${tr`Peste capacitate`}</th></tr>
      ${audit.types.map((t) => `<tr><td>${esc(t.name)}</td><td class="num">${num(t.capacity)}</td><td class="num">${num(t.sold)}</td><td class="num">${num(t.tickets_issued)}</td><td class="num">${num(t.held)}</td><td class="num"><b>${num(t.oversold)}</b></td></tr>`).join('')}
      </table></div><p class="tiny">${tr`Comenzi: ${num(audit.orders)} · fani în coadă: ${num(audit.queue)} · tentative de bot blocate: ${num(audit.bots_blocked)} · serii duplicate: ${audit.duplicate_serials}`}</p></div>`);
  }
}
