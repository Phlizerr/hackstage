// UAN's Telegram bot. It only carries messages (and, since 034, the photos and PDFs people send it, which the database can't fetch): every decision (who is linked, who may tick or approve, what reaches which
// group) is the database's (migration 028: tg_handle, the outbox, tg_tick). Plain JS, so the local dev server (long polling)
// and a Supabase Edge Function (a webhook, ./index.ts) share it.
//   createBot({ token, rpc, fetchImpl, log }) → { start, stop, handle, flush, fetchFiles, tick, pollOnce, api }
//   rpc(fn, args) calls a database function as the service role and returns its JSON result.

export const COMMANDS = {
  private: [
    { command: 'sarcini', description: 'Sarcinile tale deschise' },
    { command: 'saptamana', description: 'Ce ai de făcut în următoarele 7 zile' },
    { command: 'stop', description: 'Nu mai primi nimic de la UAN aici' },
    { command: 'ajutor', description: 'Ce poate face botul' },
  ],
  group: [
    { command: 'sarcini', description: 'Sarcinile deschise ale echipei' },
    { command: 'saptamana', description: 'Ce urmează în 7 zile' },
    { command: 'decizii', description: 'Ultimele decizii ale echipei' },
    { command: 'decizie', description: 'Înregistrează o decizie (sau răspunde cu ea la un mesaj)' },
    { command: 'sarcina', description: 'O sarcină nouă: /sarcina text până pe 20.12' },
    { command: 'ajutor', description: 'Comenzile echipei' },
  ],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// bytes → base64, in Node and in Deno
const b64 = (buf) => {
  if (typeof Buffer !== 'undefined') return Buffer.from(buf).toString('base64');
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};

export function createBot({ token, rpc, fetchImpl = fetch, log = console.log }) {
  if (!token) throw new Error('telegram: no bot token');
  const api = async (method, body) => {
    const r = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
    });
    const j = await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
    if (!j.ok) throw new Error(j.description || `telegram ${method} failed`);
    return j.result;
  };
  // the database's buttons → Telegram's inline keyboard
  const keyboard = (rows) => (Array.isArray(rows) && rows.length
    ? { inline_keyboard: rows.map((row) => row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data }))) }
    : undefined);

  async function handle(update) {
    const res = (await rpc('tg_handle', { p_update: update })) || {};
    const cq = update.callback_query;
    if (cq) await api('answerCallbackQuery', { callback_query_id: cq.id, text: res.answer || '', show_alert: !!res.alert }).catch((e) => log('telegram answer:', e.message));
    if (res.edit && cq && cq.message) {
      try {
        if (res.edit.text) await api('editMessageText', { chat_id: res.edit.chat_id, message_id: res.edit.message_id, text: res.edit.text, parse_mode: 'HTML' });
        else if (res.edit.append) await api('editMessageText', { chat_id: res.edit.chat_id, message_id: res.edit.message_id, text: `${cq.message.text || ''}\n${res.edit.append}` });
      } catch (e) { log('telegram edit:', e.message); }
    }
    return res;
  }

  async function flush() {
    const list = (await rpc('tg_outbox_take', { p_limit: 20 })) || [];
    for (const m of list) {
      try {
        const sent = await api('sendMessage', {
          chat_id: m.chat_id, text: m.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: keyboard(m.buttons),
          ...(m.reply_to ? { reply_parameters: { message_id: m.reply_to, allow_sending_without_reply: true } } : {}),
        });
        await rpc('tg_outbox_done', { p_id: m.id, p_message: sent.message_id, p_error: null });
      } catch (e) {
        await rpc('tg_outbox_done', { p_id: m.id, p_message: null, p_error: String(e.message || e) });
        log('telegram send:', e.message);
      }
    }
    return list.length;
  }
  // the files the database asked for (tg_fetch_take): downloaded from Telegram and handed over as base64
  async function fetchFiles() {
    const jobs = (await rpc('tg_fetch_take', { p_limit: 5 })) || [];
    for (const j of jobs) {
      try {
        const f = await api('getFile', { file_id: j.file_id });
        const r = await fetchImpl(`https://api.telegram.org/file/bot${token}/${f.file_path}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        await rpc('tg_fetch_done', { p_id: j.id, p_data: b64(await r.arrayBuffer()), p_mime: j.mime });
      } catch (e) {
        await rpc('tg_fetch_fail', { p_id: j.id, p_error: String(e.message || e) });
        log('telegram file:', e.message);
      }
    }
    return jobs.length;
  }
  const tick = () => rpc('tg_tick', {});

  let offset = 0, running = false, timer = null;
  async function pollOnce(timeout = 25) {
    const ups = await api('getUpdates', { offset, timeout, allowed_updates: ['message', 'callback_query', 'my_chat_member'] });
    for (const u of ups) {
      offset = u.update_id + 1;
      try { await handle(u); } catch (e) { log('telegram update:', e.message); }
    }
    return ups.length;
  }
  async function start({ every = 2000 } = {}) {
    const me = await api('getMe');
    await rpc('tg_bot_set', { p_username: me.username });
    await api('deleteWebhook', { drop_pending_updates: false });
    await api('setMyCommands', { commands: COMMANDS.private, scope: { type: 'all_private_chats' } });
    await api('setMyCommands', { commands: COMMANDS.group, scope: { type: 'all_group_chats' } });
    running = true;
    (async () => { while (running) { try { await pollOnce(); } catch (e) { log('telegram poll:', e.message); await sleep(5000); } } })();
    timer = setInterval(async () => { try { await tick(); await fetchFiles(); await flush(); } catch (e) { log('telegram tick:', e.message); } }, every);
    return me;
  }
  const stop = () => { running = false; if (timer) clearInterval(timer); };
  return { api, handle, flush, fetchFiles, tick, pollOnce, start, stop };
}
