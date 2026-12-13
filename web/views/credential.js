// A credential on its holder's phone (spec CRD-2, CRD-3): crew, press, security, medical. The link is the credential, like
// the fan's wallet; the QR rotates every 15 s on the same engine as tickets (prefix NC1), so a screenshot stops working.
import { rpc, esc, syncClock, ticketCode, currentWindow, qrSvg, WINDOW_MS, now, $, tr } from '../lib.js';

export async function render(root, [token], ctx) {
  root.innerHTML = `<div class="wrap page"><div class="small">${tr`Se încarcă…`}</div></div>`;
  const r = await rpc('credential_view', { p_token: token || '' });
  if (!r.ok) {
    root.innerHTML = `<div class="wrap page narrow"><div class="card"><h3 style="margin:0">${tr`Acreditare negăsită`}</h3><p class="small">${tr`Linkul nu e valid. Cere-i coordonatorului unul nou.`}</p></div></div>`;
    return;
  }
  if (r.server_now) syncClock(r.server_now);
  const on = r.status === 'issued' && r.seed;
  root.innerHTML = `<div class="wrap page narrow">
    <span class="eyebrow">${tr`Acreditare · ${esc(r.event)}`}</span>
    <div class="cred mt" style="--cc:${esc(r.color || '#111214')}">
      <div class="cred-band"><b>${esc(r.type)}</b><span>${on ? tr('activă') : r.status === 'revoked' ? tr('retrasă') : tr('în așteptare')}</span></div>
      <div class="cred-body">
        <h2 style="margin:0">${esc(r.holder)}</h2><div class="small">${esc(r.company || '')}</div>
        <div class="qrbox mt" id="cq">${on ? '' : `<div class="small bad-ink" style="padding:40px 10px">${r.status === 'revoked' ? tr('Acreditarea a fost retrasă: codul nu mai trece la nicio poartă.') : tr('Acreditarea nu a fost încă aprobată.')}</div>`}</div>
        ${on ? `<div class="tiny center">${tr`Codul se schimbă la 15 secunde · arată-l la poarta de staff`}</div>` : ''}
        <div class="kv mt">${tr`<span>Zile</span><span>${esc((r.days || []).join(', ') || '—')}</span><span>Zone</span><span>${esc((r.areas || []).join(', ') || '—')}</span>`}</div>
      </div></div>
  </div>`;
  if (!on) return;
  const draw = async () => {
    const win = currentWindow();
    const code = await ticketCode(r.id, r.version, r.seed, win);
    const el = $('#cq', root);
    if (el && ctx.alive) el.innerHTML = qrSvg(`NC1.${r.id}.${r.version}.${win}.${code}`);
  };
  await draw();
  const tick = () => { draw(); ctx.timeout(tick, WINDOW_MS - (now() % WINDOW_MS) + 50); };
  ctx.timeout(tick, WINDOW_MS - (now() % WINDOW_MS) + 50);
}
