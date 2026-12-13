// UAN's document reader as an Edge Function (not deployed yet: locally, tools/dev-server.mjs runs the same reader.js on a timer).
// A schedule calls it every few seconds; it reads what waits (capture_take) with Claude and hands each reading back to the
// database (capture_read_done), which checks it, matches it and files it. Secrets: ANTHROPIC_API_KEY (already set for the
// agent function), READER_SECRET (sent by the schedule as x-reader-secret).
import Anthropic from 'npm:@anthropic-ai/sdk@1.20.0';
import { createReader } from './reader.js';

const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SECRET = Deno.env.get('READER_SECRET') ?? '';
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: KEY, authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(args ?? {}),
  });
  return r.json();
};
const reader = createReader({ client: new Anthropic(), rpc });

Deno.serve(async (req) => {
  if (!SECRET || req.headers.get('x-reader-secret') !== SECRET) return new Response('forbidden', { status: 403 });
  await rpc('reader_set', { p_on: true });
  const n = await reader.work(3);
  return new Response(JSON.stringify({ ok: true, read: n }), { headers: { 'content-type': 'application/json' } });
});
