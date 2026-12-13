import { rpc, esc, fmtTime, toast, errText, modal, ticketCode, currentWindow, now, WINDOW_MS, ROLE_RO, FEATURED, $, $$, tr, ro, lang } from '../lib.js';

// At the gate, speed and working without signal matter more than a conversation: a fixed guide, one line per verdict the
// scanner can show, and a button that alerts the coordinator.
const GUIDE = [
  [tr('„Deja intrat”'), tr('Biletul a trecut deja pe o poartă. Dacă ora primei scanări e de acum câteva secunde, probabil ai scanat de două ori: lasă omul să intre. Altfel cere un act și cheamă coordonatorul: poate fi o copie a biletului.')],
  [tr('„Cod expirat”'), tr('Codul se schimbă la câteva secunde, deci o captură de ecran nu trece. Roagă fanul să deschidă biletul în pagina „Biletele mele” și scanează codul viu; merge și fără internet pe telefonul lui.')],
  [tr('„Bilet revândut”'), tr('Biletul a fost revândut pe platformă și are acum alt cod, pe numele cumpărătorului. Codul vechi nu mai intră. Dacă omul spune că el l-a cumpărat, roagă-l să-l deschidă din contul lui.')],
  [tr('Numele nu se potrivește'), tr('Biletele sunt pe nume: cere un act. Revânzarea pe platformă schimbă numele pe bilet; biletele luate de pe alte site-uri sau grupuri nu sunt valabile.')],
  [tr('„Cod nerecunoscut” sau „Bilet necunoscut”'), tr('Biletul nu e în lista acestui eveniment: e pentru alt eveniment sau nu e un bilet real. Spune-i politicos și cheamă coordonatorul dacă insistă.')],
  [tr('„Bilet anulat”'), tr('Biletul a fost rambursat de casa de bilete. Omul nu poate intra cu el; trimite-l la casa de bilete sau cheamă coordonatorul.')],
  [tr('Nu am semnal'), tr('Scannerul validează din lista descărcată, iar scanările se trimit singure când revine internetul. Dacă vezi „Listă neactualizată”, sincronizează cât prinzi semnal.')],
  [tr('Telefonul fanului s-a descărcat'), tr('Fără cod nu poți valida biletul la poartă. Cheamă coordonatorul: el decide ce face cu omul.')],
];

const KEY = 'nt_staff';
const getSession = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const mKey = (slug) => `nt_manifest:${slug}`;
const sKey = (slug) => `nt_scans:${slug}`;
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const bilete = (n) => ro(n, 'bilet', 'bilete');

function loadJsQR() {
  if (window.jsQR) return Promise.resolve();
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'; s.integrity = 'sha384-b5Ya4Bq3qCyz39m2ISh+4DxjAIljdeFwK/BsXLuj9gugaNwAcj/ia15fxNZL9Nlx'; s.crossOrigin = 'anonymous'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}

export async function render(root, [slugParam], ctx) {
  const s = getSession();
  if (!s) {
    root.innerHTML = `<div class="wrap page"><div class="narrow" style="max-width:400px"><h1>${tr`Scanner poartă`}</h1>
      <p class="small" style="margin-top:0">${tr`Intră cu PIN-ul tău de personal poartă.`}</p>
      <div class="card mt">
      <input id="pin" inputmode="numeric" maxlength="6" placeholder="PIN" aria-label="PIN" class="mono" style="font-size:24px;text-align:center;letter-spacing:8px" />
      <button class="btn dark block mt" id="go">${tr`Intră`}</button></div></div></div>`;
    $('#pin', root).onkeydown = (e) => { if (e.key === 'Enter') $('#go', root).click(); };
    $('#go', root).onclick = async () => {
      const r = await rpc('staff_login', { p_pin: $('#pin', root).value });
      if (!r.ok) { toast(errText(r), 'bad'); return; }
      localStorage.setItem(KEY, JSON.stringify({ session: r.session, name: r.name, role: r.role }));
      render(root, [slugParam], ctx);
    };
    return;
  }
  if (s.role === 'finance') {
    root.innerHTML = `<div class="wrap page"><div class="narrow"><div class="card"><h3>${tr`Rolul Finanțe nu are acces la scanner`}</h3>
      <p class="small">${tr`Încercarea a fost trecută în jurnalul de audit.`}</p>
      <button class="btn" id="sw">${tr`Schimbă utilizatorul`}</button></div></div></div>`;
    rpc('gate_manifest', { p_session: s.session, p_slug: FEATURED });
    $('#sw', root).onclick = () => {
      const tok = getSession();
      if (tok) rpc('staff_logout', { p_session: tok.session });
      // the downloaded ticket lists (names, dates of birth) leave the phone with the scanner (PRV-2); unsent scans stay to sync
      Object.keys(localStorage).filter((k) => k.startsWith('nt_manifest:')).forEach((k) => localStorage.removeItem(k));
      localStorage.removeItem(KEY); render(root, [slugParam], ctx);
    };
    return;
  }

  // choose event
  let slug = slugParam || localStorage.getItem('nt_gate_event');
  if (!slug) {
    const ov = await rpc('console_overview', { p_session: s.session });
    if (!ov.ok) { localStorage.removeItem(KEY); return render(root, [], ctx); }
    root.innerHTML = `<div class="wrap page"><div class="narrow"><h1>${tr`Alege evenimentul`}</h1>
      <div class="elist mt" style="grid-template-columns:1fr">${ov.events.filter((e) => !e.is_loadtest).map((e) => `<a class="erow tile" href="#/gate/${esc(e.slug)}"><div class="grow"><h3>${esc(e.name)}</h3><div class="m">${esc(e.venue || '')}</div></div></a>`).join('')}</div></div></div>`;
    return;
  }
  localStorage.setItem('nt_gate_event', slug);

  let manifest = load(mKey(slug), null);
  let scans = load(sKey(slug), []);
  root.innerHTML = `
    <div class="wrap page"><div class="narrow">
      <div class="row between"><h1 style="margin:0">${tr`Poartă`}</h1><button class="btn small" id="chg">${tr`Alt eveniment`}</button></div>
      <div class="small" id="evname"></div>
      <div class="card mt">
        <div class="row between"><span><span class="dotlive" id="dot"></span> <b id="net">–</b></span>
          <button class="btn small" id="sync">${tr`Sincronizează`}</button></div>
        <div class="tiny mt" id="syncinfo"></div>
      </div>
      <div class="scanwrap mt" id="cam"><video id="vid" playsinline muted></video><div class="frame"></div>
        <button class="btn primary" id="start" style="position:absolute;inset:auto 16px 16px 16px">${tr`Pornește camera`}</button></div>
      <canvas id="cv" style="display:none"></canvas>
      <div class="card mt"><label style="margin-top:0">${tr`Sau lipește codul manual`}</label>
        <div class="row"><input id="manual" class="grow mono" placeholder="${tr`NT1.…`}" /><button class="btn" id="check">${tr`Verifică`}</button></div></div>
      <div class="card mt"><h3>${tr`Ultimele scanări`}</h3><div id="log" class="small">—</div></div>
      <div class="card mt guide"><h3>${tr`Ce fac dacă…`}</h3>
        ${GUIDE.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p class="small">${esc(a)}</p></details>`).join('')}
        ${['gate', 'ops'].includes(s.role) ? `<button class="btn dark block mt" id="callc">${s.role === 'gate' ? tr('Cheamă coordonatorul') : tr('Cheamă managerul')}</button>
          <p class="tiny" style="margin:8px 0 0">${tr`Ajunge în UAN la cel căruia îi raportezi, cu postul tău. Ghidul de mai sus merge și fără internet.`}</p>` : ''}
      </div>
      <p class="tiny center">${tr`${esc(s.name)} · ${esc(ROLE_RO[s.role])} · validează și fără internet`}</p>
    </div></div>`;
  $('#chg', root).onclick = () => { localStorage.removeItem('nt_gate_event'); location.hash = '#/gate'; };
  // "Cheamă coordonatorul": an alert on the coordinator's console (database function gate_alert)
  const callc = $('#callc', root);
  if (callc) callc.onclick = () => modal(`<h3>${tr`Ce se întâmplă?`}</h3><p class="small" style="margin-top:0">${tr`Alerta pleacă imediat, cu postul tău și evenimentul.`}</p>
      <div class="passes mt">${[['help', tr('Am nevoie de ajutor la poartă')], ['queue', tr('Coadă mare')], ['incident', 'Incident']].map(([k, l]) => `<button class="pass" data-kind="${k}"><div class="grow"><div class="n">${l}</div></div></button>`).join('')}</div>
      <label for="anote">${tr`Detalii (opțional)`}</label><input id="anote" maxlength="300" placeholder="${tr`Ex: coada ajunge la parcare`}" />
      <button class="btn ghost block mt" data-close>${tr`Anulează`}</button>`, (m, close) => {
    $$('[data-kind]', m).forEach((b) => b.onclick = async () => {
      if (!navigator.onLine) { close(); toast(tr('Fără semnal: alerta n-a plecat. Mergi la coordonator sau încearcă din nou când prinzi semnal.'), 'bad'); return; }
      b.disabled = true;
      const r = await rpc('gate_alert', { p_session: s.session, p_slug: slug, p_kind: b.dataset.kind, p_note: $('#anote', m).value || null });
      close();
      toast(r.ok ? tr`Alerta a ajuns la ${r.to}.` : errText(r), r.ok ? 'ok' : 'bad');
    });
  });

  const localIn = () => new Map(scans.filter((x) => x.result === 'ok').map((x) => [x.id, x.at]));
  const drawStatus = () => {
    const on = navigator.onLine;
    $('#dot', root).className = `dotlive ${on ? '' : 'off'}`;
    $('#net', root).textContent = on ? 'Online' : tr('Offline · validare locală');
    const pending = scans.filter((x) => x.result === 'ok' && !x.synced).length;
    $('#evname', root).textContent = manifest ? tr`${manifest.event.name} · ${bilete(manifest.tickets.length)} în lista locală` : tr('Lista de bilete nu e descărcată');
    $('#syncinfo', root).textContent = manifest ? tr`Listă sincronizată la ${fmtTime(manifest.synced_at)} · ${pending} scanări de trimis` : tr('Apasă „Sincronizează” cât ai internet.');
  };
  const drawLog = () => {
    const last = scans.slice(-8).reverse();
    $('#log', root).innerHTML = last.length ? last.map((x) => `<div class="row between" style="padding:7px 0;border-bottom:1px solid var(--line)">
      <span><span class="chip ${x.result === 'ok' ? 'ok' : 'bad'}">${x.result === 'ok' ? tr('Intrat') : tr('Refuzat')}</span> ${esc(x.label)}</span><span class="tiny">${esc(fmtTime(x.at))}${x.synced ? ' · trimis' : ''}</span></div>`).join('') : '—';
  };

  async function sync(quiet) {
    if (!navigator.onLine) { if (!quiet) toast(tr('Ești offline. Scannerul continuă să valideze local.'), ''); return; }
    const pending = scans.filter((x) => x.result === 'ok' && !x.synced);
    if (pending.length) {
      const r = await rpc('gate_sync', { p_session: s.session, p_scans: pending.map((x) => ({ id: x.id, v: x.v, at: x.at })) });
      if (r.ok) {
        r.results.forEach((res) => {
          const sc = pending.find((x) => x.id === res.id);
          if (sc) sc.synced = true;
          // the server keeps the scan time we send: same time = this gate's own scan (e.g. an earlier timed-out call)
          const ours = sc && res.at && Math.abs(Date.parse(res.at) - Date.parse(sc.at)) < 1000;
          if (res.result === 'already_in' && !ours) toast(tr('Atenție: un bilet scanat offline intrase deja pe altă poartă.'), 'bad');
        });
        save(sKey(slug), scans);
      }
    }
    const m = await rpc('gate_manifest', { p_session: s.session, p_slug: slug });
    if (m.ok) {
      manifest = { event: m.event, tickets: m.tickets, synced_at: new Date().toISOString(), server_now: m.server_now };
      save(mKey(slug), manifest);
      if (!quiet) toast(tr`Listă actualizată: ${bilete(m.tickets.length)}.`, 'ok');
    } else if (!quiet) toast(errText(m), 'bad');
    drawStatus();
  }

  function verdict(kind, title, sub) {
    const el = document.createElement('div');
    el.className = `verdict ${kind}`;
    el.innerHTML = `<div><div class="ico">${kind === 'ok' ? '✓' : kind === 'warn' ? '!' : '✕'}</div><div class="big">${esc(title)}</div><p>${esc(sub || '')}</p></div>`;
    document.body.appendChild(el);
    if (navigator.vibrate) navigator.vibrate(kind === 'ok' ? 80 : [120, 60, 120]);
    setTimeout(() => el.remove(), 1800);
    el.onclick = () => el.remove();
  }

  async function validate(text) {
    const record = (result, label, extra = {}) => { scans.push({ at: new Date(now()).toISOString(), result, label, ...extra }); save(sKey(slug), scans); drawLog(); drawStatus(); };
    if (!manifest) { verdict('warn', tr('Lista nu e descărcată'), tr('Sincronizează cât ai internet.')); return; }
    const raw = String(text).trim();
    const p = raw.split('.');
    let t, id, v;
    if (p.length === 5 && p[0] === 'NT1') {
      const [, tid, vs, ws, code] = p;
      id = tid; v = parseInt(vs, 10);
      const win = parseInt(ws, 10);
      t = manifest.tickets.find((x) => x.id === id);
      if (!t) { verdict('bad', tr('Bilet necunoscut'), tr('Nu există în lista acestui eveniment.')); record('bad', tr('Bilet necunoscut')); return; }
      if (v < t.v) { verdict('bad', tr('Bilet revândut'), tr('Acest cod a fost anulat la revânzare.')); record('bad', tr`${t.serial} · cod vechi (revândut)`); return; }
      if (v > t.v) { verdict('warn', tr('Listă neactualizată'), tr('Biletul a fost revândut recent. Sincronizează.')); record('bad', tr`${t.serial} · listă veche`); return; }
      const cur = currentWindow(), into = now() % WINDOW_MS;
      const fresh = win === cur || (win === cur - 1 && into < 4000) || (win === cur + 1 && into > WINDOW_MS - 4000);
      if (!fresh) { verdict('bad', tr('Cod expirat'), tr('Probabil o captură de ecran.')); record('bad', tr`${t.serial} · cod expirat`); return; }
      if (code !== await ticketCode(id, v, t.seed, win)) { verdict('bad', tr('Cod falsificat'), tr('Semnătura nu se potrivește.')); record('bad', tr`${t.serial} · semnătură invalidă`); return; }
    } else {
      // a barcode from the festival's ticketing provider: it is valid if it is in this event's list
      t = raw && manifest.tickets.find((x) => x.code && x.code === raw);
      if (!t) { verdict('bad', tr('Cod nerecunoscut'), tr('Nu este un bilet al acestui eveniment.')); record('bad', tr('Cod nerecunoscut')); return; }
      id = t.id; v = t.v;
    }
    if (t.void) { verdict('bad', tr('Bilet anulat'), tr('Biletul a fost rambursat și nu mai e valabil.')); record('bad', tr`${t.serial} · anulat`); return; }
    const inMap = localIn();
    if (t.in || inMap.has(id)) {
      verdict('bad', tr('Deja intrat'), inMap.has(id) ? tr`Scanat la ${fmtTime(inMap.get(id))}` : tr('Biletul a fost folosit deja.'));
      record('bad', tr`${t.serial} · deja intrat`); return;
    }
    // With signal, the server records the entry first, so the same ticket can't also pass at another gate.
    // Without signal (or if the server is slow), the gate decides locally and syncs later.
    const at = new Date(now()).toISOString();
    if (navigator.onLine) {
      const r = await Promise.race([
        rpc('gate_sync', { p_session: s.session, p_scans: [{ id, v, at }] }),
        new Promise((res) => setTimeout(() => res(null), 1500)),
      ]);
      const res = r && r.ok && r.results && r.results[0];
      if (res && res.result === 'already_in') {
        t.in = true; save(mKey(slug), manifest);
        verdict('bad', tr('Deja intrat'), res.at ? tr`Intrat pe altă poartă la ${fmtTime(res.at)}` : tr('Biletul a fost folosit deja.'));
        record('bad', tr`${t.serial} · deja intrat (altă poartă)`); return;
      }
      if (res && res.result === 'void') { t.void = true; save(mKey(slug), manifest); verdict('bad', tr('Bilet anulat'), tr('Biletul a fost rambursat și nu mai e valabil.')); record('bad', tr`${t.serial} · anulat`); return; }
      if (res && res.result === 'stale_version') { verdict('bad', tr('Bilet revândut'), tr('Acest cod a fost anulat la revânzare.')); record('bad', tr`${t.serial} · cod vechi (revândut)`); return; }
      if (res && res.result === 'ok') {
        verdict('ok', 'Valid', `${t.holder}${t.dob ? tr` · născut ${t.dob.split('-').reverse().join(lang === 'en' ? '/' : '.')}` : ''} · ${t.type}`);
        scans.push({ at, result: 'ok', label: `${t.serial} · ${t.holder}`, id, v, synced: true }); save(sKey(slug), scans); drawLog(); drawStatus();
        return;
      }
    }
    verdict('ok', 'Valid', `${t.holder}${t.dob ? tr` · născut ${t.dob.split('-').reverse().join(lang === 'en' ? '/' : '.')}` : ''} · ${t.type}`);
    scans.push({ at, result: 'ok', label: `${t.serial} · ${t.holder}`, id, v }); save(sKey(slug), scans); drawLog(); drawStatus();
  }

  $('#check', root).onclick = () => validate($('#manual', root).value);
  $('#sync', root).onclick = () => sync(false);
  const onNet = () => { drawStatus(); if (navigator.onLine) sync(true); };
  window.addEventListener('online', onNet); window.addEventListener('offline', onNet);
  ctx.onCleanup(() => { window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); });
  // (the server clock offset is restored by lib.js; re-applying the manifest's old timestamp here would shift the clock)
  drawStatus(); drawLog();
  if (navigator.onLine) await sync(true);
  ctx.interval(() => { if (navigator.onLine) sync(true); }, 10000);

  // camera
  let stream = null, lastText = '', lastAt = 0, scanning = false;
  $('#start', root).onclick = async () => {
    try {
      await loadJsQR();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      const vid = $('#vid', root); vid.srcObject = stream; await vid.play();
      $('#start', root).style.display = 'none';
      const cv = $('#cv', root), c2 = cv.getContext('2d', { willReadFrequently: true });
      ctx.interval(async () => {
        if (scanning || !vid.videoWidth) return;
        const w = 480, h = Math.round(vid.videoHeight * (480 / vid.videoWidth));
        cv.width = w; cv.height = h; c2.drawImage(vid, 0, 0, w, h);
        const code = window.jsQR(c2.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        if (code && code.data && (code.data !== lastText || Date.now() - lastAt > 3000)) {
          lastText = code.data; lastAt = Date.now(); scanning = true;
          await validate(code.data); setTimeout(() => { scanning = false; }, 1900);
        }
      }, 180);
    } catch (e) {
      toast(tr('Nu pot porni camera. Permite accesul la cameră sau lipește codul manual.'), 'bad');
    }
  };
  ctx.onCleanup(() => { if (stream) stream.getTracks().forEach((t) => t.stop()); });
}
