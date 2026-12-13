// UAN's Telegram bot as a webhook (not deployed yet: locally, tools/dev-server.mjs polls Telegram with the same bot.js).
// Telegram calls it with every update; it answers through the database and sends what the outbox holds. A schedule must also
// call it with ?tick=1 every few seconds, so decisions and the morning summary leave without a Telegram update.
// Secrets: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET (set on setWebhook as secret_token).
import { createBot } from './bot.js';

const SB_URL = Deno.env.get('SUPABASE_URL') ?? '';
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SECRET = Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? '';
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: KEY, authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(args ?? {}),
  });
  return r.json();
};
const bot = createBot({ token: Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '', rpc });

Deno.serve(async (req) => {
  if (!SECRET || req.headers.get('x-telegram-bot-api-secret-token') !== SECRET) return new Response('forbidden', { status: 403 });
  if (new URL(req.url).searchParams.has('tick')) await bot.tick();
  else await bot.handle(await req.json());
  await bot.fetchFiles();
  await bot.flush();
  return new Response('ok');
});
