// New Horizon — on-sale front door (Supabase Edge Function). The logic lives in handler.js, shared with the local dev server.
// Secrets: TURNSTILE_SECRET (Cloudflare Turnstile secret key). Without it, the Turnstile layer is off and the rest still runs.
import { handle, clientIp } from './handler.js';
import * as webauthn from 'npm:@simplewebauthn/server@13.3.3';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const TURNSTILE_SECRET = Deno.env.get('TURNSTILE_SECRET') ?? '';
// Sign-in emails: simulated (shown on screen) until RESEND_API_KEY and MAIL_FROM are set; then they go out via Resend.
// MAIL_FROM must be an address on a domain verified in Resend, e.g. "New Horizon <cod@yourdomain.ro>".
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const MAIL_FROM = Deno.env.get('MAIL_FROM') ?? '';
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? 'https://nibiru-ticket-demo.vercel.app').split(',').map((s) => s.trim()).filter(Boolean);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-loadtest-key',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function rpc(fn: string, args: Record<string, unknown>) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) {
    console.warn('rpc', fn, r.status, (await r.text()).slice(0, 300));
    return { ok: false, error: 'server_error' };
  }
  return await r.json();
}

async function sendEmail(to: string, code: string) {
  if (!RESEND_API_KEY || !MAIL_FROM) return false;
  const text = `Codul tău New Horizon este ${code}.\nExpiră în 10 minute. Dacă nu l-ai cerut tu, ignoră mesajul.`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;color:#111214"><p>Codul tău New Horizon este</p>`
    + `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:8px 0">${code}</p>`
    + `<p style="color:#6b6a66">Expiră în 10 minute. Dacă nu l-ai cerut tu, ignoră mesajul.</p></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: MAIL_FROM, to: [to], subject: `${code} este codul tău New Horizon`, text, html }),
  });
  if (!r.ok) console.warn('email', r.status, (await r.text()).slice(0, 200));
  return r.ok;
}

async function verifyTurnstile(token: string, ip: string) {
  const form = new FormData();
  form.append('secret', TURNSTILE_SECRET);
  form.append('response', token);
  if (ip && ip !== 'unknown') form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  return await r.json();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  let payload: { action?: string; body?: unknown } = {};
  try { payload = await req.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const out = await handle(
    { action: String(payload.action ?? ''), body: payload.body, ip: clientIp(req.headers), ltKey: req.headers.get('x-loadtest-key'), origin: req.headers.get('origin') ?? '' },
    { rpc, verifyTurnstile, turnstileSecret: TURNSTILE_SECRET, sendEmail, webauthn, origins: ORIGINS, simulateEmail: !RESEND_API_KEY || !MAIL_FROM },
  );
  return json(out);
});
