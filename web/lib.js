// Shared helpers: backend calls, device identity, server clock, crypto, UI bits.
import { CONFIG } from './config.js';
import { tr, trd, lang, LOCALE } from './i18n.js';
export { tr, trd, lang, LOCALE, setLang } from './i18n.js';
import qrcode from 'https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.mjs';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Money: Romanian "179 €" / "169,15 €", English "€179" / "€169.15". Whole euros print without cents.
const money = (s) => (lang === 'en' ? `€${s}` : `${s} €`);
export const eur = (n) => { const v = Number(n || 0); return money(Number.isInteger(v) ? v.toLocaleString(LOCALE) : v.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })); };
// fees and payouts always show cents: "2,00 €", "36,80 €"
export const eurc = (n) => money(Number(n || 0).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const pct = (n) => `${Number(n || 0).toLocaleString(LOCALE)}%`;
// Counts. Romanian: 1 bilet, 2 bilete, 20 de bilete, 101 bilete, 120 de bilete. English: the two forms from the dictionary.
export const ro = (n, one, many) => (lang === 'en'
  ? `${Number(n || 0).toLocaleString(LOCALE)} ${n === 1 ? tr(one) : tr(many)}`
  : (n === 1 ? `1 ${one}` : `${Number(n || 0).toLocaleString('ro-RO')} ${n % 100 >= 20 || (n > 0 && n % 100 === 0) ? 'de ' : ''}${many}`));
export const FEATURED = 'beach-please-2027';
export const num = (n) => Number(n || 0).toLocaleString(LOCALE);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- server clock (ticket codes and countdowns use server time, not the phone's clock)
// The last known offset is kept on the device, so the wallet and the gate stay on server time when they open offline.
let clockOffset = Number(localStorage.getItem('nt_clock_offset')) || 0;
export const syncClock = (serverNow) => {
  if (!serverNow) return;
  clockOffset = Date.parse(serverNow) - Date.now();
  localStorage.setItem('nt_clock_offset', String(clockOffset));
};
export const now = () => Date.now() + clockOffset;

// ---------- backend
// Text stored in the database (seeded descriptions, plan steps, audit lines…) is shown in English when the site is in
// English: these fields of every answer go through trd(). The stored text stays under raw(obj, field), for edit forms,
// so saving a form never writes the English version back.
const DB_TEXT = new Set(['name', 'title', 'label', 'venue', 'why', 'note', 'notes', 'description', 'subtitle', 'goals', 'audience', 'action',
  'detail', 'body', 'kind', 'group_name', 'type_name', 'what', 'reason', 'post', 'scope', 'scope_label', 'principles', 'fees', 'sub', 'caption', 'msg',
  'progress', 'event', 'group', 'gate', 'grant', 'type', 'category', 'team_name', 'gate_names', 'from_dept', 'to_dept', 'dept', 'before', 'after', 'area_name']);
function localize(x, depth = 0) {
  if (lang !== 'en' || !x || typeof x !== 'object' || depth > 12) return x;
  if (Array.isArray(x)) { x.forEach((y) => localize(y, depth + 1)); return x; }
  for (const [k, v] of Object.entries(x)) {
    if (typeof v === 'string' || (Array.isArray(v) && v.length && v.every((s) => typeof s === 'string'))) {
      if (!DB_TEXT.has(k)) continue;
      const e = Array.isArray(v) ? v.map(trd) : trd(v);
      if (Array.isArray(v) ? e.every((s, i) => s === v[i]) : e === v) continue;
      if (!Object.prototype.hasOwnProperty.call(x, '_ro')) Object.defineProperty(x, '_ro', { value: {}, enumerable: false });
      x._ro[k] = v; x[k] = e;
    } else if (v && typeof v === 'object') localize(v, depth + 1);
  }
  return x;
}
export const raw = (obj, k) => (obj && obj._ro && k in obj._ro ? obj._ro[k] : obj && obj[k]);

export async function rpc(fn, args = {}) {
  const headers = { apikey: CONFIG.key, 'Content-Type': 'application/json' };
  if (!CONFIG.key.startsWith('sb_')) headers.Authorization = `Bearer ${CONFIG.key}`;
  let res;
  try {
    res = await fetch(`${CONFIG.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) });
  } catch (e) {
    return { ok: false, error: 'network' };
  }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    console.warn('rpc', fn, res.status, t);
    return { ok: false, error: res.status === 429 ? 'rate_limited' : 'server_error', status: res.status };
  }
  const data = await res.json();
  if (data && data.server_now) syncClock(data.server_now);
  return localize(data);
}

// ---------- on-sale front door (Edge Function `onsale`): every purchase step goes through it
// The fan's account session (big events). Sent with every front-door call; ignored where no account is needed.
export const getSession = () => localStorage.getItem('nh_session') || null;
export const setSession = (s) => (s ? localStorage.setItem('nh_session', s) : localStorage.removeItem('nh_session'));

export async function frontDoor(action, body) {
  body = { session: getSession(), ...body };
  const headers = { apikey: CONFIG.key, 'Content-Type': 'application/json' };
  if (!CONFIG.key.startsWith('sb_')) headers.Authorization = `Bearer ${CONFIG.key}`;
  let res;
  try {
    res = await fetch(`${CONFIG.url}/functions/v1/onsale`, { method: 'POST', headers, body: JSON.stringify({ action, body }) });
  } catch (e) {
    return { ok: false, error: 'network' };
  }
  if (!res.ok) return { ok: false, error: res.status === 429 ? 'rate_limited' : 'server_error', status: res.status };
  const data = await res.json();
  if (data && data.server_now) syncClock(data.server_now);
  return localize(data);
}

// ---------- browser and behaviour signals (one input to the server's risk score, never a decision on its own)
const SIG = { t0: performance.now(), ptr: 0, keys: 0, touch: 0, scroll: 0 };
const bump = (k) => () => { if (SIG[k] < 9999) SIG[k]++; };
addEventListener('pointerdown', bump('ptr'), { passive: true, capture: true });
addEventListener('pointermove', bump('ptr'), { passive: true, capture: true });
addEventListener('keydown', bump('keys'), { passive: true, capture: true });
addEventListener('touchstart', bump('touch'), { passive: true, capture: true });
addEventListener('scroll', bump('scroll'), { passive: true, capture: true });
export function signals() {
  return {
    wd: navigator.webdriver === true, hl: /Headless/i.test(navigator.userAgent),
    age: Math.round(performance.now() - SIG.t0), ptr: SIG.ptr, keys: SIG.keys, touch: SIG.touch, scroll: SIG.scroll,
    langs: (navigator.languages || []).length, tp: navigator.maxTouchPoints || 0, sw: screen.width, sh: screen.height,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
  };
}

// ---------- Cloudflare Turnstile: invisible human check. The widget only appears if Cloudflare wants an interaction.
let tsScript = null, tsWidget = null;
const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve();
  if (!tsScript) tsScript = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true;
    s.onload = res; s.onerror = () => { tsScript = null; rej(new Error('turnstile')); };
    document.head.appendChild(s);
  });
  return tsScript;
}
export async function humanToken(action) {
  if (!CONFIG.turnstile) return null;
  try {
    await within(loadTurnstile(), 8000);
    let box = $('#ts-box');
    if (!box) {
      box = document.createElement('div'); box.id = 'ts-box'; box.className = 'ts-box';
      box.innerHTML = `<div class="ts-card"><h3>${tr('Confirmă că ești om')}</h3><div id="ts-widget"></div></div>`;
      document.body.appendChild(box);
    }
    if (tsWidget !== null) { try { window.turnstile.remove(tsWidget); } catch { /* already gone */ } tsWidget = null; }
    return await within(new Promise((resolve) => {
      const done = (t) => { box.classList.remove('on'); resolve(t); };
      tsWidget = window.turnstile.render('#ts-widget', {
        sitekey: CONFIG.turnstile, action, appearance: 'interaction-only', theme: 'light', language: lang,
        callback: (t) => done(t), 'error-callback': () => { done(null); return true; }, 'expired-callback': () => done(null),
        'before-interactive-callback': () => box.classList.add('on'), 'after-interactive-callback': () => box.classList.remove('on'),
      });
    }), 60000);
  } catch {
    return null;
  } finally {
    // one token per attempt: close the widget so a late or repeated challenge can't stay over the page
    const box = $('#ts-box'); if (box) box.classList.remove('on');
    if (tsWidget !== null && window.turnstile) { try { window.turnstile.remove(tsWidget); } catch { /* already gone */ } tsWidget = null; }
  }
}

// ---------- passkeys (WebAuthn): the private key stays in the phone's secure chip; the server keeps only the public key
export const passkeysSupported = () => !!(window.PublicKeyCredential && PublicKeyCredential.parseCreationOptionsFromJSON && PublicKeyCredential.parseRequestOptionsFromJSON);
export async function addPasskey() {
  const o = await frontDoor('passkey_register_options', {});
  if (!o.ok) return o;
  let cred;
  try { cred = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(o.options) }); }
  catch (e) { return { ok: false, error: e && e.name === 'NotAllowedError' ? 'passkey_cancelled' : 'passkey_failed' }; }
  return frontDoor('passkey_register', { challenge_id: o.challenge_id, response: cred.toJSON() });
}
export async function passkeySignIn() {
  const o = await frontDoor('passkey_login_options', {});
  if (!o.ok) return o;
  let cred;
  try { cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o.options) }); }
  catch (e) { return { ok: false, error: e && e.name === 'NotAllowedError' ? 'passkey_cancelled' : 'passkey_failed' }; }
  const r = await frontDoor('passkey_login', { challenge_id: o.challenge_id, response: cred.toJSON(), token: deviceToken() });
  if (r.ok) setSession(r.session);
  return r;
}

// Joining the queue: a fresh one-time puzzle from the server, solved on the phone, plus the Turnstile token.
export async function joinQueue(slug, token) {
  const human = humanToken('join');
  const ch = await frontDoor('challenge', { slug, token, signals: signals() });
  if (!ch.ok) return ch;
  const nonce = await proofOfWork(`${ch.salt}:${token}`, ch.difficulty);
  const turnstile = await human;
  return frontDoor('join', { slug, token, challenge: ch.challenge_id, nonce, turnstile, signals: signals() });
}

// The AI planner (Edge Function `agent`), streamed: onDelta gets the answer's text as it is written (server-sent events),
// the promise resolves to the whole reply (message, quick replies, next steps, proposals). Errors before the answer are JSON.
export async function agentStream(session, body, onDelta) {
  const headers = { apikey: CONFIG.key, 'Content-Type': 'application/json' };
  if (!CONFIG.key.startsWith('sb_')) headers.Authorization = `Bearer ${CONFIG.key}`;
  let res;
  try {
    res = await fetch(`${CONFIG.url}/functions/v1/agent`, { method: 'POST', headers, body: JSON.stringify({ session, stream: true, lang, ...body }) });
  } catch (e) {
    return { ok: false, error: 'network' };
  }
  if (!(res.headers.get('content-type') || '').includes('text/event-stream') || !res.body) {
    try { return await res.json(); } catch (e) { return { ok: false, error: 'agent_unavailable' }; }
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', final = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).split('\n').find((l) => l.startsWith('data: '));
        buf = buf.slice(i + 2);
        if (!line) continue;
        let m;
        try { m = JSON.parse(line.slice(6)); } catch (e) { continue; }
        if (m.t === 'd') { if (onDelta) onDelta(m.x); } else if (m.t === 'done') { const { t, ...rest } = m; final = rest; } else if (m.t === 'error') final = { ok: false, error: m.error || 'agent_unavailable' };
      }
    }
  } catch (e) {
    if (!final) return { ok: false, error: 'network' };
  }
  return final || { ok: false, error: 'agent_unavailable' };
}

export async function agentCall(session, messages, extra = {}) {
  const headers = { apikey: CONFIG.key, 'Content-Type': 'application/json' };
  if (!CONFIG.key.startsWith('sb_')) headers.Authorization = `Bearer ${CONFIG.key}`;
  try {
    const res = await fetch(`${CONFIG.url}/functions/v1/agent`, { method: 'POST', headers, body: JSON.stringify({ session, messages, lang, ...extra }) });
    return await res.json();
  } catch (e) {
    return { ok: false, error: 'network' };
  }
}

// ---------- device identity (this phone = this fan's wallet)
export function deviceToken() {
  let t = localStorage.getItem('nt_token');
  if (!t) {
    const b = crypto.getRandomValues(new Uint8Array(16));
    t = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('nt_token', t);
  }
  return t;
}

// ---------- crypto
const enc = new TextEncoder();
export const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const unhex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));

// Bot check: proof of work. Finds a nonce so that sha256(base:nonce) starts with `difficulty` zeros.
// The base is `salt:token`, with a salt the server issues once per attempt, so answers can't be prepared in advance.
export async function proofOfWork(token, difficulty, onProgress) {
  const prefix = '0'.repeat(difficulty);
  const batch = 512;
  for (let start = 0; ; start += batch) {
    const jobs = [];
    for (let n = start; n < start + batch; n++) jobs.push(crypto.subtle.digest('SHA-256', enc.encode(`${token}:${n}`)));
    const hashes = await Promise.all(jobs);
    for (let i = 0; i < hashes.length; i++) if (hex(hashes[i]).startsWith(prefix)) return String(start + i);
    if (onProgress) onProgress(start + batch);
  }
}

// Rotating ticket code: HMAC(seed, id.version.window) — changes every 15 s, so a screenshot dies quickly.
export const WINDOW_MS = 15000;
const keyCache = new Map();
async function hmacKey(seed) {
  if (!keyCache.has(seed)) keyCache.set(seed, crypto.subtle.importKey('raw', unhex(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
  return keyCache.get(seed);
}
export async function ticketCode(id, version, seed, win) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(seed), enc.encode(`${id}.${version}.${win}`));
  return hex(sig).slice(0, 12);
}
export const currentWindow = () => Math.floor(now() / WINDOW_MS);
export async function ticketPayload(t) {
  const win = currentWindow();
  return `NT1.${t.id}.${t.version}.${win}.${await ticketCode(t.id, t.version, t.seed, win)}`;
}

// ---------- QR
export function qrSvg(text, ecc = 'M') {
  const q = qrcode(0, ecc);
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}

// ---------- UI
let toastTimer;
export function toast(msg, kind = '') {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.className = `toast ${kind}`;
  el.innerHTML = esc(msg);
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, kind === 'bad' ? 6000 : 3500);
}

export function modal(html, onMount) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">${html}</div>`;
  const close = () => bg.remove();
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.body.appendChild(bg);
  $$('[data-close]', bg).forEach((b) => b.addEventListener('click', close));
  if (onMount) onMount(bg.firstElementChild, close);
  return close;
}

const MESSAGES = {
  network: tr('Fără conexiune la server. Verifică internetul și încearcă din nou.'),
  server_error: tr('Serverul nu a răspuns corect. Încearcă din nou.'),
  rate_limited: tr('Prea multe cereri. Încearcă din nou în câteva secunde.'),
  event_not_found: tr('Evenimentul nu există.'),
  bot_check_failed: tr('Nu am putut verifica sesiunea. Reîncarcă pagina și încearcă din nou.'),
  sale_paused: tr('Intrarea în coadă e oprită pentru câteva momente. Încearcă din nou în curând.'),
  hold_limit: tr('Ai renunțat de prea multe ori la rezervare. Încearcă din nou peste câteva minute.'),
  account_required: tr('Intră în cont ca să cumperi bilete la acest eveniment.'),
  not_invited: tr('Biletele se vând fanilor invitați. Înscrie-te ca să intri la tragerea la sorți.'),
  account_in_queue: tr('Ești deja în coadă de pe alt telefon sau browser.'),
  email_invalid: tr('Adresa de email nu e validă.'),
  code_wrong: tr('Cod greșit. Verifică emailul și încearcă din nou.'),
  code_expired: tr('Codul a expirat. Cere unul nou.'),
  email_unavailable: tr('Nu putem trimite emailuri acum. Încearcă din nou în câteva minute.'),
  passkey_failed: tr('Passkey-ul nu a putut fi verificat.'),
  passkey_unknown: tr('Passkey-ul nu e legat de niciun cont. Intră cu emailul.'),
  passkey_unavailable: tr('Passkey-urile nu sunt disponibile aici.'),
  too_many_passkeys: tr('Ai deja prea multe passkey-uri.'),
  registration_closed: tr('Înscrierile sunt închise.'),
  not_admitted: tr('Încă nu ai fost admis din coadă.'),
  qty_limit: tr('Poți cumpăra maximum {max} bilete pe persoană.'),
  limit_reached: tr('Ai atins limita de {max} bilete pe persoană pentru acest eveniment.'),
  sold_out: tr('Epuizat. Caută bilete la revânzare: prețul nu poate depăși valoarea biletului.'),
  not_on_sale_yet: tr('Biletele de acest tip nu sunt încă în vânzare.'),
  already_selling: tr('Tipul acesta se vinde deja, deci nu poate fi mutat mai târziu.'),
  hold_expired: tr('Rezervarea de 10 minute a expirat, iar biletele s-au întors în stoc.'),
  hold_not_found: tr('Rezervarea nu mai există.'),
  hold_converted: tr('Comanda a fost deja plătită.'),
  card_declined: tr('Plata a fost refuzată de bancă. Încearcă alt card.'),
  card_invalid: tr('Număr de card invalid.'),
  name_required: tr('Completează numele de pe bilet.'),
  dob_invalid: tr('Data nașterii nu este validă.'),
  price_out_of_range: tr('Prețul trebuie să fie între 1 € și {cap} €, plafonul acestei categorii.'),
  listing_closed: tr('Anunțul nu mai e activ.'),
  order_closed: tr('Cererea nu mai e activă.'),
  resale_disabled: tr('Revânzarea e oprită pentru acest eveniment.'),
  type_not_found: tr('Categoria de bilet nu există.'),
  ticket_not_listable: tr('Biletul nu poate fi pus la revânzare acum.'),
  resale_closed: tr('Revânzarea pentru acest eveniment s-a închis.'),
  permission_denied: tr('Rolul tău nu permite această acțiune.'),
  event_settled: tr('Evenimentul e decontat: detaliile lui nu se mai schimbă.'),
  bad_dates: tr('Verifică datele: sfârșitul după început, startul vânzării înainte de eveniment.'),
  invalid_pin: tr('PIN greșit.'),
  not_logged_in: tr('Sesiunea a expirat. Autentifică-te din nou.'),
  invalid_draft: tr('Ciorna evenimentului nu este completă.'),
  invalid_price: tr('Preț invalid.'),
  daily_limit: tr('Limita zilnică a agentului AI a fost atinsă.'),
  too_many_events_today: tr('Ai atins limita de evenimente noi pentru azi.'),
  agent_unavailable: tr('Agentul AI nu este disponibil momentan.'),
  event_required: tr('Alege cel puțin un eveniment pentru acest rol.'),
  team_full: tr('Echipa a ajuns la numărul maxim de membri.'),
  bad_request: tr('Cererea nu e completă. Verifică și încearcă din nou.'),
  can_apply: tr('Poți face singur această schimbare: apasă „Aplică”.'),
  too_many_requests: tr('Ai prea multe cereri deschise. Așteaptă răspunsul la cele trimise.'),
  no_approver: tr('Nu am găsit pe nimeni care să poată aproba această schimbare.'),
  request_not_found: tr('Cererea nu mai există.'),
  request_closed: tr('Cererea a fost deja decisă.'),
  too_soon: tr('Ai trimis o alertă acum mai puțin de un minut. A ajuns.'),
  org_rule: tr('Regulile organizației permit cel mult {max}% la revânzare.'),
  has_waves: tr('Prețul acestui tip îl mută valurile de preț. Schimbă valurile sau scoate-le.'),
  capacity_below_sold: tr('Nu poți coborî sub {min} locuri: atâtea sunt vândute sau rezervate.'),
  too_many_steps: tr('Planul ediției are deja 200 de pași.'),
  no_edition: tr('O pagină a organizației nu are un plan: sarcinile intră în planul unei ediții.'),
  cannot_see_page: tr('Omul ales nu poate deschide pagina. Dă-i acces întâi sau alege pe altcineva.'),
  not_on_event: tr('Omul ales nu lucrează la această ediție.'),
  not_in_team: tr('Omul ales nu e în echipă.'),
  too_many_types: tr('Evenimentul are deja 12 tipuri de bilete.'),
  needs_approval: tr('Schimbarea trece de pragul brandului ({threshold}%): am trimis-o spre aprobare lui {approver}.'),
  too_many_attempts: tr('Prea multe PIN-uri greșite din această rețea. Încearcă din nou peste 15 minute.'),
  quota: tr('Cota firmei e aproape plină: mai sunt {left} locuri din {quota}.'),
  not_closed: tr('Decontul se îngheață după ultima zi a evenimentului.'),
  has_sales: tr('Evenimentul are deja bilete vândute.'),
  daily_limit_person: tr('Ai folosit azi toate cele 60 de întrebări pentru asistent. Mâine o iei de la capăt.'),
  has_orders: tr('Linia are comenzi, deci rămâne.'),
  has_invoices: tr('Comanda are facturi, deci nu se mai anulează.'),
  po_not_approved: tr('Factura se înregistrează pe o comandă aprobată.'),
  not_confirmed: tr('Plata se înregistrează după ce departamentul confirmă livrarea.'),
  duplicate: tr('Factura asta e deja înregistrată.'),
  papers_missing: tr('Pe site intră doar cu aviz sanitar (mâncare, băuturi), casă de marcat și asigurare.'),
  pitch_taken: tr('Locul e deja dat altui comerciant.'),
  code_taken: tr('Există deja un loc cu codul ăsta.'),
  not_contracted: tr('Acreditările se cer după ce comerciantul are contract.'),
  amount_mismatch: tr('Suma liniei nu e exact totalul facturii, cu TVA.'),
  already_matched: tr('Linia e deja lămurită.'),
  file_type: tr('Trimite o poză, un PDF sau XML-ul unei facturi e-Factura.'),
  file_too_big: tr('Fișierul e prea mare: cel mult 10 MB.'),
  event_over: tr('Ediția s-a încheiat: jurnalul ei rămâne cum a fost.'),
  budget_approved: tr('Bugetul e aprobat: de acum sumele se schimbă doar prin mutări.'),
  use_move: tr('După aprobare, suma unei linii se schimbă doar printr-o mutare de bani.'),
  not_enough: tr('Nu sunt destui bani acolo.'),
  over_envelope: tr('Depășește plafonul departamentului.'),
  no_envelope: tr('Departamentul nu are încă un plafon de la finanțe.'),
  below_lines: tr('Plafonul nu poate fi mai mic decât liniile departamentului.'),
  below_committed: tr('Linia nu poate coborî sub ce au angajat comenzile aprobate.'),
  other_department: tr('După aprobare, o linie rămâne în departamentul ei.'),
  not_found: tr('Nu am găsit.'),
};
export function errText(r) {
  const code = (r && r.error) || 'server_error';
  let m = MESSAGES[code] || tr('Ceva nu a mers. Încearcă din nou.');
  return m.replace(/\{(\w+)\}/g, (_, k) => (r && r[k] != null ? r[k] : ''));
}

export function fmtDate(iso, opts = { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(LOCALE, { timeZone: 'Europe/Bucharest', ...opts });
}
export const fmtTime = (iso) => fmtDate(iso, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function mmss(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export const ROLE_RO = { owner: tr('Proprietar'), manager: tr('Manager eveniment'), finance: tr('Finanțe'), ops: tr('Coordonator acces'), gate: tr('Personal poartă') };

// Date range for one- or multi-day events: "sâm. 17 iulie 2027, 19:00" or "7–11 iulie 2027".
export function fmtWhen(start, end) {
  if (!start) return '';
  if (!end) return fmtDate(start, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const p = (iso, o) => new Date(iso).toLocaleString(LOCALE, { timeZone: 'Europe/Bucharest', ...o });
  const sameMonth = p(start, { month: 'numeric', year: 'numeric' }) === p(end, { month: 'numeric', year: 'numeric' });
  return sameMonth ? `${p(start, { day: 'numeric' })}–${p(end, { day: 'numeric', month: 'long', year: 'numeric' })}`
    : `${p(start, { day: 'numeric', month: 'short' })} – ${p(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}
export const dayMonth = (iso) => ({
  d: iso ? new Date(iso).toLocaleString(LOCALE, { timeZone: 'Europe/Bucharest', day: 'numeric' }) : '–',
  m: iso ? new Date(iso).toLocaleString(LOCALE, { timeZone: 'Europe/Bucharest', month: 'short' }).replace('.', '') : '',
});

// Each event carries its own accent colour. Only a plain hex value is let through into a style attribute.
// links stored in the database before UAN (notifications) point at the old #/console area; UAN serves them from its own root
export const uanLink = (h) => String(h || '').replace(/^#\/console(\/|$)/, '#/');
export const evStyle = (ev) => `--ev:${/^#[0-9a-f]{6}$/i.test((ev && ev.accent) || '') ? ev.accent : '#ff5a1f'}`;
export function coverHtml(ev, size = '') {
  return `<div class="cover ${size}" style="${evStyle(ev)}">
    ${ev.kind ? `<span class="k">${esc(trd(ev.kind))}</span>` : '<span></span>'}
    <div><div class="t">${esc(ev.name)}</div>
      <div class="m">${esc(fmtWhen(ev.starts_at, ev.ends_at))}${ev.venue ? ` · ${esc(ev.venue)}` : ''}</div></div>
  </div>`;
}
export const ICON = {
  check: '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  arrow: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
};
