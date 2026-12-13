// UAN on Telegram, on UAN's side (migration 028): a person links their Telegram (one-time link to the bot) and chooses whether
// what UAN tells them reaches them there; a team's lead links the team's group (a code; /leaga in the group). The bot itself
// is supabase/functions/telegram/bot.js; what it sends and who may act from Telegram is the database's.
import { rpc, esc, toast, errText, $, tr, fmtDate, qrSvg } from '../lib.js';

const first = (n) => String(n || '').split(' ·')[0];
const day = (iso) => fmtDate(iso, { day: 'numeric', month: 'short', year: 'numeric' });
const NO_BOT = () => `<p class="small" style="margin:6px 0 0">${tr`Botul UAN pentru Telegram nu e pornit pe acest server.`}</p>`;
// a code and the way to use it, after "Leagă"
const codeBox = (c, group) => `<div class="tgcode">
  <div class="tgqr" aria-hidden="true">${c.link ? qrSvg(c.link) : ''}</div>
  <div class="grow">${group
    ? `<ol class="small tgsteps"><li>${tr`Deschide linkul și alege grupul echipei: botul intră în grup și îl leagă.`}</li>
        <li>${tr`Dacă botul e deja în grup, scrie acolo:`} <code>/leaga ${esc(c.code)}</code></li></ol>`
    : `<p class="small" style="margin:0 0 8px">${tr`Deschide linkul pe telefon (sau scanează codul) și apasă „Start” în Telegram.`}</p>`}
    ${c.link ? `<a class="btn small dark" href="${esc(c.link)}" target="_blank" rel="noopener">${group ? tr`Adaugă botul în grup` : tr`Deschide în Telegram`}</a>` : ''}
    <p class="tiny" style="margin:8px 0 0">${tr`Codul ${esc(c.code)} e valabil până la ${esc(fmtDate(c.expires_at, { hour: '2-digit', minute: '2-digit' }))}.`}</p></div></div>`;

// ---------------------------------------------------------------- Integrări: the person's Telegram, the teams' groups
export async function telegramCard(box, s) {
  const r = await rpc('tg_status', { p_session: s.session });
  if (!r.ok) { box.innerHTML = ''; return; }
  const me = r.me;
  box.innerHTML = `<div class="card mt tgcard"><div class="row between" style="gap:10px;flex-wrap:wrap;align-items:flex-start">
      <div class="grow"><h3 style="margin:0">Telegram</h3>
        <p class="small" style="margin:4px 0 0">${tr`Sarcinile date ție, mențiunile și aprobările ajung pe Telegram, cu butoane: bifezi sau aprobi de acolo, cu drepturile tale din UAN.`}</p></div>
      ${r.bot ? `<span class="chip ok">@${esc(r.bot)}</span>` : ''}</div>
    ${!r.bot ? NO_BOT() : me ? `<div class="tgme"><div class="grow"><b>${tr`Legat`}${me.username ? ` · @${esc(me.username)}` : ''}</b><div class="tiny">${tr`din ${esc(day(me.linked_at))}`}</div></div>
        <label class="row tiny" style="gap:6px;align-items:center"><input type="checkbox" id="tg-on" ${me.notify ? 'checked' : ''}> ${tr`Primesc notificările acolo`}</label>
        <button class="btn small ghost" id="tg-off">${tr`Dezleagă`}</button></div>`
      : `<div id="tg-link" class="mt"><button class="btn small dark" id="tg-go">${tr`Leagă Telegram`}</button></div>`}
    ${r.groups.length ? `<h4 style="margin:16px 0 4px">${tr`Grupurile echipelor`}</h4><div class="tdocs">${r.groups.map((g) => `<a href="#/e/${esc(g.slug)}/echipe/${esc(g.team)}">
        <span class="grow"><b>${esc(g.name)}</b> <span class="tiny">· ${esc(g.event)}</span><div class="tiny">${esc(g.title || tr('grup'))} · ${tr`legat de ${esc(first(g.by))}`}</div></span></a>`).join('')}</div>` : ''}
    ${r.bot ? `<p class="tiny" style="margin:12px 0 0">${tr`Fiecare echipă își leagă grupul de pe pagina ei, din Echipă › Echipe.`}</p>` : ''}</div>`;
  const go = $('#tg-go', box);
  if (go) go.onclick = async () => {
    const c = await rpc('tg_link_code', { p_session: s.session, p_team: null });
    if (!c.ok) return toast(errText(c), 'bad');
    $('#tg-link', box).innerHTML = `${codeBox(c, false)}<button class="btn small ghost mt" id="tg-done">${tr`Am apăsat Start`}</button>`;
    $('#tg-done', box).onclick = () => telegramCard(box, s);
  };
  const on = $('#tg-on', box);
  if (on) on.onchange = async () => { const x = await rpc('tg_notify_set', { p_session: s.session, p_on: on.checked }); toast(x.ok ? tr('Salvat.') : errText(x), x.ok ? 'ok' : 'bad'); };
  const off = $('#tg-off', box);
  if (off) off.onclick = async () => { const x = await rpc('tg_unlink', { p_session: s.session, p_team: null }); if (!x.ok) return toast(errText(x), 'bad'); toast(tr('Dezlegat.'), 'ok'); telegramCard(box, s); };
}

// ---------------------------------------------------------------- a team's page: its group
export function teamTelegramHtml(r) {
  const T = r.telegram || {}, g = T.group;
  if (!T.bot && !g) return r.can.manage ? `<div class="card mt"><h3 style="margin:0">${tr`Grupul pe Telegram`}</h3>${NO_BOT()}</div>` : '';
  return `<div class="card mt" id="tgteam"><h3 style="margin:0">${tr`Grupul pe Telegram`}</h3>
    ${g ? `<div class="tgme"><div class="grow"><b>${esc(g.title || tr('grup'))}</b><div class="tiny">${tr`legat de ${esc(first(g.by))}, ${esc(day(g.linked_at))}`}</div></div>
        ${r.can.manage ? `<button class="btn small ghost" data-tgx>${tr`Dezleagă`}</button>` : ''}</div>
        <p class="tiny" style="margin:8px 0 0">${tr`În grup ajung sarcinile noi ale echipei, ce se bifează, deciziile și, dimineața, ce urmează. Acolo: /sarcini, /decizie, /sarcina.`}</p>`
      : T.via ? `<p class="small" style="margin:6px 0 0">${tr`Folosește grupul echipei ${esc(T.via.team)}${T.via.title ? ` („${esc(T.via.title)}”)` : ''}.`}</p>`
      : `<p class="small" style="margin:6px 0 0">${tr`Echipa nu are încă un grup legat.`}</p>`}
    ${r.can.manage && !g && T.bot ? `<div id="tglink" class="mt"><button class="btn small dark" data-tgl>${T.via ? tr`Leagă un grup al ei` : tr`Leagă grupul echipei`}</button></div>` : ''}</div>`;
}
export function wireTeamTelegram(box, s, teamId, reload) {
  const l = $('[data-tgl]', box);
  if (l) l.onclick = async () => {
    const c = await rpc('tg_link_code', { p_session: s.session, p_team: teamId });
    if (!c.ok) return toast(errText(c), 'bad');
    $('#tglink', box).innerHTML = `${codeBox(c, true)}<button class="btn small ghost mt" data-tgr>${tr`Am legat grupul`}</button>`;
    $('[data-tgr]', box).onclick = () => reload();
  };
  const x = $('[data-tgx]', box);
  if (x) x.onclick = async () => { const y = await rpc('tg_unlink', { p_session: s.session, p_team: teamId }); if (!y.ok) return toast(errText(y), 'bad'); toast(tr('Dezlegat.'), 'ok'); reload(); };
}
