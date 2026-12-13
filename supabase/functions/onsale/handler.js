// New Horizon — the on-sale front door.
// Every purchase step (puzzle, queue, hold, payment, resale bid) arrives here. This handler reads the caller's IP,
// verifies the Cloudflare Turnstile token, and calls the fd_* database functions with the service role.
// The database decides everything else (limits, risk, queue). Plain JavaScript with no runtime-specific APIs:
// the Supabase Edge Function (Deno, index.ts) and tools/dev-server.mjs (Node) both import this file.

const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
const int = (v) => (Number.isInteger(v) ? v : null);
const signalsOf = (s) => {
  // keep only small scalar fields, so the signal bundle can't be used to push large payloads into the database
  if (!s || typeof s !== 'object' || Array.isArray(s)) return {};
  const out = {};
  for (const [k, v] of Object.entries(s).slice(0, 20)) {
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k.slice(0, 12)] = v;
    else if (typeof v === 'string') out[k.slice(0, 12)] = v.slice(0, 200);
  }
  return out;
};

// The caller's address. On Supabase the platform proxy sets these headers; a client can add its own
// X-Forwarded-For entries in front, so the right-most entry (added by the proxy) is the one trusted.
export function clientIp(headers) {
  const get = (h) => (headers.get ? headers.get(h) : headers[h]) || '';
  const cf = get('cf-connecting-ip').trim();
  if (cf) return cf;
  const real = get('x-real-ip').trim();
  if (real) return real;
  const xff = get('x-forwarded-for').split(',').map((x) => x.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : 'unknown';
}

// Turnstile tokens are single-use, bound to an action name, and checked on Cloudflare's side.
async function turnstileStatus(token, action, ip, deps) {
  if (!deps.turnstileSecret) return 'disabled';
  if (!token) return 'missing';
  if (typeof token !== 'string' || token.length > 4096) return 'fail';
  try {
    const r = await deps.verifyTurnstile(token, ip);
    if (!r || !r.success) return 'fail';
    if (r.action && r.action !== action) return 'fail';
    return 'ok';
  } catch {
    return 'missing'; // Cloudflare unreachable: don't fail every fan, the rest of the risk score still applies
  }
}

// base64url helpers that work in Deno and Node alike
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const randomChallenge = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

export async function handle({ action, body, ip, ltKey, origin }, deps) {
  const b = body && typeof body === 'object' ? body : {};
  const lt = str(ltKey, 200);
  const session = str(b.session, 64);
  // passkeys are bound to the site's own address: requests from any other origin are refused
  const rp = () => (deps.origins && deps.origins.includes(origin) ? { origin, rpID: new URL(origin).hostname } : null);
  const wa = deps.webauthn;
  switch (action) {
    // ---- verified fan accounts: email code
    case 'email_start': {
      const ts = await turnstileStatus(b.turnstile, 'signin', ip, deps);
      const r = await deps.rpc('fd_email_start', { p_email: str(b.email, 200), p_device: str(b.token, 128), p_ip: ip, p_turnstile: ts });
      if (!r.ok) return r;
      // Prototype: no email provider is wired, so the message is "delivered" on screen, clearly marked as simulated
      // (like the payments). With a real provider configured, the code goes only by email and never to the browser.
      if (deps.simulateEmail) return { ok: true, simulated: true, to: r.email, code: r.code };
      const sent = await deps.sendEmail(r.email, r.code);
      return sent ? { ok: true } : { ok: false, error: 'email_unavailable' };
    }
    case 'email_verify':
      return deps.rpc('fd_email_verify', { p_email: str(b.email, 200), p_code: str(b.code, 12), p_device: str(b.token, 128), p_ip: ip });
    // ---- passkeys (WebAuthn): the private key never leaves the phone; we store and check only the public key
    case 'passkey_register_options': {
      const x = rp(); if (!x || !wa) return { ok: false, error: 'passkey_unavailable' };
      const challenge = randomChallenge();
      const begin = await deps.rpc('fd_webauthn_begin', { p_session: session, p_kind: 'register', p_challenge: challenge });
      if (!begin.ok) return begin;
      const options = await wa.generateRegistrationOptions({
        rpName: 'New Horizon', rpID: x.rpID, userName: begin.email, userDisplayName: begin.email,
        userID: new TextEncoder().encode(begin.account_id), challenge: fromB64url(challenge), attestationType: 'none',
        excludeCredentials: (begin.exclude || []).map((id) => ({ id })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      });
      return { ok: true, challenge_id: begin.id, options };
    }
    case 'passkey_register': {
      const x = rp(); if (!x || !wa) return { ok: false, error: 'passkey_unavailable' };
      const take = await deps.rpc('fd_webauthn_take', { p_id: str(b.challenge_id, 64) });
      if (!take.ok || take.kind !== 'register') return { ok: false, error: 'passkey_failed' };
      let v;
      try {
        v = await wa.verifyRegistrationResponse({ response: b.response, expectedChallenge: take.challenge, expectedOrigin: x.origin, expectedRPID: x.rpID, requireUserVerification: false });
      } catch { return { ok: false, error: 'passkey_failed' }; }
      if (!v.verified) return { ok: false, error: 'passkey_failed' };
      const c = v.registrationInfo.credential;
      return deps.rpc('fd_passkey_save', { p_account: take.account_id, p_cred_id: c.id, p_public_key: b64url(c.publicKey), p_counter: c.counter, p_transports: c.transports && c.transports.length ? c.transports : null });
    }
    case 'passkey_login_options': {
      const x = rp(); if (!x || !wa) return { ok: false, error: 'passkey_unavailable' };
      const challenge = randomChallenge();
      const begin = await deps.rpc('fd_webauthn_begin', { p_session: null, p_kind: 'login', p_challenge: challenge });
      if (!begin.ok) return begin;
      const options = await wa.generateAuthenticationOptions({ rpID: x.rpID, challenge: fromB64url(challenge), userVerification: 'preferred', allowCredentials: [] });
      return { ok: true, challenge_id: begin.id, options };
    }
    case 'passkey_login': {
      const x = rp(); if (!x || !wa) return { ok: false, error: 'passkey_unavailable' };
      const resp = b.response && typeof b.response === 'object' ? b.response : {};
      const take = await deps.rpc('fd_webauthn_take', { p_id: str(b.challenge_id, 64) });
      if (!take.ok || take.kind !== 'login') return { ok: false, error: 'passkey_failed' };
      const key = await deps.rpc('fd_passkey_lookup', { p_cred_id: str(resp.id, 512) });
      if (!key.ok) return { ok: false, error: 'passkey_unknown' };
      let v;
      try {
        v = await wa.verifyAuthenticationResponse({
          response: resp, expectedChallenge: take.challenge, expectedOrigin: x.origin, expectedRPID: x.rpID, requireUserVerification: false,
          credential: { id: resp.id, publicKey: fromB64url(key.public_key), counter: Number(key.counter), transports: key.transports || undefined },
        });
      } catch { return { ok: false, error: 'passkey_failed' }; }
      if (!v.verified) return { ok: false, error: 'passkey_failed' };
      return deps.rpc('fd_passkey_login', { p_cred_id: resp.id, p_counter: v.authenticationInfo.newCounter, p_device: str(b.token, 128) });
    }
    // ---- Verified Fan registration
    case 'register': {
      const ts = await turnstileStatus(b.turnstile, 'register', ip, deps);
      return deps.rpc('fd_register', { p_session: session, p_slug: str(b.slug, 120), p_device: str(b.token, 128), p_ip: ip, p_signals: signalsOf(b.signals), p_turnstile: ts });
    }
    case 'whoami':
      return { ok: true, ip };
    case 'challenge':
      return deps.rpc('fd_acct_challenge', { p_slug: str(b.slug, 120), p_token: str(b.token, 128), p_ip: ip, p_signals: signalsOf(b.signals), p_lt: lt, p_session: session });
    case 'join': {
      const ts = await turnstileStatus(b.turnstile, 'join', ip, deps);
      return deps.rpc('fd_acct_join', {
        p_slug: str(b.slug, 120), p_token: str(b.token, 128), p_challenge: str(b.challenge, 64), p_nonce: str(b.nonce, 32),
        p_ip: ip, p_signals: signalsOf(b.signals), p_turnstile: ts, p_lt: lt, p_session: session,
      });
    }
    case 'reserve':
      return deps.rpc('fd_acct_reserve', { p_slug: str(b.slug, 120), p_token: str(b.token, 128), p_type: str(b.type, 64), p_qty: int(b.qty), p_ip: ip, p_lt: lt, p_session: session });
    case 'checkout': {
      const ts = await turnstileStatus(b.turnstile, 'checkout', ip, deps);
      return deps.rpc('fd_acct_checkout', {
        p_token: str(b.token, 128), p_hold: str(b.hold, 64), p_name: str(b.name, 120), p_email: str(b.email, 200),
        p_card: str(b.card, 40), p_dob: str(b.dob, 20), p_ip: ip, p_turnstile: ts, p_lt: lt, p_session: session,
      });
    }
    // ---- resale: a buy order ("up to X €") that waits, or buy-now (the same order, dropped if not filled at once)
    case 'order': {
      const ts = await turnstileStatus(b.turnstile, 'buy', ip, deps);
      return deps.rpc('fd_resale_order', {
        p_slug: str(b.slug, 120), p_type: str(b.type, 64), p_max: int(b.max), p_qty: int(b.qty), p_name: str(b.name, 120),
        p_dob: str(b.dob, 20), p_card: str(b.card, 40), p_now: b.now === true, p_token: str(b.token, 128), p_session: session,
        p_ip: ip, p_turnstile: ts,
      });
    }
    default:
      return { ok: false, error: 'unknown_action' };
  }
}
