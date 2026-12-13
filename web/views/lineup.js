// UAN's lineup for an edition (migration 031): the artists from idea to signed contract, the running order by stage and day,
// each artist's advancing (nine items, the party's accreditation, travel and hotel) and a sheet to send the agent. The booker
// (the lineup lead, or who runs the edition) makes offers and signs; an offer above the fee ceiling goes to the owner; a
// signature commits the fee on a budget line. The artist liaisons keep advancing and travel and never see a fee.
import { rpc, esc, eur, num, toast, errText, modal, $, $$, tr, LOCALE, fmtDate } from '../lib.js';
import { printPdf } from './docs-export.js';

const ST = { idea: [tr('Idee'), ''], offer: [tr('Ofertă trimisă'), 'sun'], negotiating: [tr('În negociere'), 'warn'], agreed: [tr('De acord'), 'ok'], signed: [tr('Semnat'), 'ok'],
  declined: [tr('A refuzat'), 'bad'], cancelled: [tr('Anulat'), 'bad'] };
const COLS = ['idea', 'offer', 'negotiating', 'agreed', 'signed'];
const first = (n) => String(n || '').split(' ·')[0];
const dayLabel = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
const when = (iso) => (iso ? fmtDate(iso, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const toInput = (iso) => (iso ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)).replace(' ', 'T') : '');
const fromInput = (v) => { if (!v) return ''; const utc = new Date(`${v}:00Z`); const off = new Date(`${toInput(utc.toISOString())}:00Z`) - utc; return new Date(utc - off).toISOString(); };

async function load(box, s, slug) {
  const r = await rpc('console_lineup', { p_session: s.session, p_slug: slug });
  if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return null; }
  return r;
}
const slots = (L, a) => L.performances.filter((p) => p.artist === a.id).map((p) => `${(L.stages.find((x) => x.id === p.stage) || {}).name} · ${dayLabel((L.days.find((d) => d.no === p.day) || {}).day)} · ${p.starts}`);
// a festival night runs past midnight: 00:30 comes after 23:00
const nightKey = (t) => (t < '06:00' ? `3${t}` : t);
const adv = (a) => `${a.advance.filter((i) => i.done).length}/${a.advance.length}`;
const feeHtml = (L, a) => (L.can.fees ? (a.fee != null ? esc(eur(a.fee)) : `<span class="tiny">${tr`fără onorariu`}</span>`) : `<span class="tiny">${tr`onorariu ascuns`}</span>`);

// ---------------------------------------------------------------- the artists: the booking pipeline
export async function artistsSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const L = await load(box, s, d.event.slug); if (!L) return;
  const signed = L.artists.filter((a) => a.status === 'signed');
  const out = L.artists.filter((a) => ['declined', 'cancelled'].includes(a.status));
  const reload = () => artistsSec(box, s, d, ctx);
  box.innerHTML = `
    <div class="kpis mt">
      <div class="kpi">${tr`<b>${num(signed.length)}</b><span>artiști semnați</span>`}</div>
      <div class="kpi">${tr`<b>${num(L.artists.filter((a) => ['offer', 'negotiating', 'agreed'].includes(a.status)).length)}</b><span>în discuție</span>`}</div>
      ${L.can.fees ? `<div class="kpi">${tr`<b>${eur(signed.reduce((x, a) => x + Number(a.fee || 0), 0))}</b><span>onorarii semnate</span>`}</div>` : ''}
      <div class="kpi ${L.artists.some((a) => a.pending) ? 'warn' : ''}">${tr`<b>${num(L.artists.filter((a) => a.pending).length)}</b><span>oferte care așteaptă aprobarea</span>`}</div>
    </div>
    <div class="row between mt2" style="gap:8px;align-items:center"><h2 style="margin:0">${tr`Artiști`}</h2>
      ${L.can.edit ? `<button class="btn small dark" id="ar-new">${tr`+ Artist`}</button>` : ''}</div>
    <div class="board mt">${COLS.map((k) => { const list = L.artists.filter((a) => a.status === k);
      return `<div class="bcol"><div class="bcol-h"><b>${ST[k][0]}</b><span class="tiny">${num(list.length)}</span></div>
        ${list.map((a) => `<button type="button" class="artc" data-a="${esc(a.id)}"><b>${esc(a.name)}</b>
          <span class="tiny">${esc(a.agency || tr('fără agenție'))}</span>
          <span class="arow">${feeHtml(L, a)}${a.pending ? `<span class="chip warn">${tr`la ${esc(a.pending_to || '')}`}</span>` : ''}</span>
          ${slots(L, a).map((x) => `<span class="tiny">${esc(x)}</span>`).join('')}
          ${['agreed', 'signed'].includes(a.status) ? `<span class="advb"><i style="width:${Math.round((a.advance.filter((i) => i.done).length / 9) * 100)}%"></i></span><span class="tiny">${tr`advancing ${adv(a)}`}</span>` : ''}</button>`).join('')
          || `<p class="tiny" style="padding:6px">—</p>`}</div>`; }).join('')}</div>
    ${out.length ? `<p class="tiny mt">${tr`În afara line-up-ului:`} ${out.map((a) => `<button class="linkbtn" data-a="${esc(a.id)}">${esc(a.name)}</button> (${ST[a.status][0].toLowerCase()})`).join(', ')}</p>` : ''}`;
  $$('[data-a]', box).forEach((b) => b.onclick = () => artistSheet(s, d, L, L.artists.find((a) => a.id === b.dataset.a), reload));
  const nw = $('#ar-new', box); if (nw) nw.onclick = () => artistEdit(s, d, L, null, reload);
}

function artistSheet(s, d, L, a, done) {
  const book = L.can.book && !['cancelled'].includes(a.status);
  modal(`<h3>${esc(a.name)}</h3><p class="small" style="margin-top:0">${esc([a.agency, a.agent_name].filter(Boolean).join(' · '))}${a.agent_email ? ` · <a href="mailto:${esc(a.agent_email)}">${esc(a.agent_email)}</a>` : ''}${a.agent_phone ? ` · ${esc(a.agent_phone)}` : ''}</p>
    <dl class="bf"><dt>${tr`Stare`}</dt><dd><span class="chip ${ST[a.status][1]}">${ST[a.status][0]}</span>${a.pending ? ` <span class="tiny">${tr`o ofertă așteaptă aprobarea lui ${esc(a.pending_to || '')}`}</span>` : ''}</dd>
      <dt>${tr`Onorariu`}</dt><dd>${feeHtml(L, a)}${L.can.fees && a.fee_note ? ` <span class="tiny">· ${esc(a.fee_note)}</span>` : ''}</dd>
      ${a.po ? `<dt>${tr`Comanda`}</dt><dd><a class="xref" href="#/e/${esc(d.event.slug)}/comenzi?po=${esc(a.po.id)}">${esc(a.po.number)}</a> <span class="tiny">${tr`plătit ${eur(a.po.paid)} din ${eur(a.fee)}`}</span></dd>` : ''}
      <dt>${tr`Concerte`}</dt><dd>${slots(L, a).map(esc).join('<br>') || '—'}</dd>
      <dt>${tr`Artist liaison`}</dt><dd>${esc(first(a.liaison_name) || '—')}</dd>
      <dt>Advancing</dt><dd>${adv(a)}</dd></dl>
    ${book && a.status !== 'signed' && !a.pending ? `<h4 class="mt" style="margin-bottom:4px">${tr`Ofertă`}</h4><div class="field-row"><div><label for="of-f">${tr`Onorariu (€)`}</label><input id="of-f" type="number" min="0" step="1000" value="${esc(a.fee ?? '')}"></div>
        <div><label for="of-n">${tr`Condiții`}</label><input id="of-n" maxlength="200" value="${esc(a.fee_note || '')}" placeholder="${tr`Ex: 50% la semnare`}"></div></div>
      <p class="tiny">${tr`Peste ${eur(L.ceiling)}, oferta ajunge întâi la proprietar.`}</p>
      <button class="btn small dark" id="of-go">${tr`Trimite oferta`}</button>` : ''}
    ${book ? `<div class="row mt" style="gap:6px;flex-wrap:wrap">${['negotiating', 'agreed', 'declined'].filter((k) => k !== a.status && a.status !== 'signed').map((k) => `<button class="btn small" data-st="${k}">${ST[k][0]}</button>`).join('')}
        ${a.status !== 'signed' && a.fee != null ? `<button class="btn small dark" id="ar-sign">${tr`Semnat`}</button>` : ''}
        ${a.status !== 'cancelled' ? `<button class="btn small ghost" data-st="cancelled">${tr`Anulează`}</button>` : ''}</div>
      <div id="ar-signbox"></div>` : ''}
    ${L.can.edit ? `<button class="btn block mt" id="ar-ed">${tr`Detalii și agent`}</button><a class="btn block" style="margin-top:6px" href="#/e/${esc(d.event.slug)}/advancing?a=${esc(a.id)}">Advancing</a>` : ''}
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`, (m, close) => {
    const go = $('#of-go', m);
    if (go) go.onclick = async () => {
      const x = await rpc('artist_offer', { p_session: s.session, p_artist: a.id, p_fee: $('#of-f', m).value, p_note: $('#of-n', m).value });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(x.status === 'pending' ? tr`Peste plafon: trimisă lui ${first(x.approver)} spre aprobare.` : tr('Oferta e trimisă.'), 'ok'); done();
    };
    $$('[data-st]', m).forEach((b) => b.onclick = async () => {
      const x = await rpc('artist_status', { p_session: s.session, p_artist: a.id, p_status: b.dataset.st, p_line: null });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr('Salvat.'), 'ok'); done();
    });
    const sg = $('#ar-sign', m);
    if (sg) sg.onclick = () => {
      const deps = [...new Set((L.lines || []).map((l) => l.department))];
      const pre = (L.lines || []).find((l) => /artist/i.test(l.department) && /onorar/i.test(l.name));
      $('#ar-signbox', m).innerHTML = `<label for="sg-l">${tr`Linia de buget a onorariului`}</label><select id="sg-l">${deps.map((dep) => `<optgroup label="${esc(dep)}">${L.lines.filter((l) => l.department === dep)
        .map((l) => `<option value="${esc(l.id)}" ${pre && pre.id === l.id ? 'selected' : ''}>${esc(l.name)} · ${tr`rămân ${eur(l.left)}`}</option>`).join('')}</optgroup>`).join('')}</select>
        <p class="tiny">${tr`Semnarea angajează onorariul pe linie: o comandă aprobată, pe care vin facturile artistului.`}</p><button class="btn small dark" id="sg-go">${tr`Confirmă semnarea`}</button>`;
      $('#sg-go', m).onclick = async () => {
        const x = await rpc('artist_status', { p_session: s.session, p_artist: a.id, p_status: 'signed', p_line: $('#sg-l', m).value });
        if (!x.ok) return toast(errText(x), 'bad');
        close(); toast(tr`Semnat · ${x.po}.`, 'ok'); done();
      };
    };
    const ed = $('#ar-ed', m); if (ed) ed.onclick = () => { close(); artistEdit(s, d, L, a, done); };
  });
}

function artistEdit(s, d, L, a, done) {
  modal(`<h3>${a ? esc(a.name) : tr`Artist nou`}</h3>
    <label for="ae-n">${tr`Nume`}</label><input id="ae-n" maxlength="80" value="${esc(a ? a.name : '')}">
    <div class="field-row"><div><label for="ae-ag">${tr`Agenția`}</label><input id="ae-ag" maxlength="80" value="${esc(a ? a.agency || '' : '')}"></div>
      <div><label for="ae-an">${tr`Agentul`}</label><input id="ae-an" maxlength="80" value="${esc(a ? a.agent_name || '' : '')}"></div></div>
    <div class="field-row"><div><label for="ae-ae">Email</label><input id="ae-ae" type="email" maxlength="120" value="${esc(a ? a.agent_email || '' : '')}"></div>
      <div><label for="ae-ap">${tr`Telefon`}</label><input id="ae-ap" maxlength="30" value="${esc(a ? a.agent_phone || '' : '')}"></div></div>
    <label for="ae-l">${tr`Artist liaison`}</label><select id="ae-l"><option value="">—</option>${L.liaisons.map((x) => `<option value="${esc(x.id)}" ${a && a.liaison === x.id ? 'selected' : ''}>${esc(first(x.name))}</option>`).join('')}</select>
    <label for="ae-no">${tr`Notă`}</label><input id="ae-no" maxlength="500" value="${esc(a ? a.note || '' : '')}">
    <button class="btn primary block mt" id="ae-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#ae-go', m).onclick = async () => {
      const x = await rpc('artist_set', { p_session: s.session, p_slug: d.event.slug, p_artist: { id: a ? a.id : '', name: $('#ae-n', m).value, agency: $('#ae-ag', m).value, agent_name: $('#ae-an', m).value,
        agent_email: $('#ae-ae', m).value, agent_phone: $('#ae-ap', m).value, liaison: $('#ae-l', m).value, note: $('#ae-no', m).value } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr('Salvat.'), 'ok'); done();
    };
  });
}

// ---------------------------------------------------------------- the running order, a day at a time
export async function programSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const L = await load(box, s, d.event.slug); if (!L) return;
  let dn = (L.days[0] || {}).no || 1;
  const draw = () => {
    const byId = Object.fromEntries(L.artists.map((a) => [a.id, a]));
    box.innerHTML = `
      <div class="row between mt" style="gap:8px;flex-wrap:wrap;align-items:center">
        <div class="row" style="gap:6px;flex-wrap:wrap">${L.days.map((x) => `<button class="chipbtn ${dn === x.no ? 'on' : ''}" data-day="${x.no}">${esc(dayLabel(x.day))} <span class="tiny">${num(L.performances.filter((p) => p.day === x.no).length)}</span></button>`).join('')}</div>
        ${L.can.edit ? `<button class="btn small dark" id="pf-new">${tr`+ Concert`}</button>` : ''}</div>
      <div class="ro mt" style="--n:${Math.max(1, L.stages.length)}">${L.stages.map((st) => { const ps = L.performances.filter((p) => p.stage === st.id && p.day === dn).sort((x, y) => nightKey(x.starts).localeCompare(nightKey(y.starts)));
        return `<div class="card rocol"><h3 style="margin:0 0 8px">${esc(st.name)}</h3>${ps.map((p) => { const a = byId[p.artist] || {};
          return `<div class="roslot"><span class="rot">${esc(p.starts)}<em>${esc(p.ends)}</em></span><div class="grow"><b>${esc(a.name)}</b>
            <div class="tiny"><span class="chip ${ST[a.status][1]}">${ST[a.status][0]}</span> ${['agreed', 'signed'].includes(a.status) ? tr`advancing ${adv(a)}` : ''}</div></div>
            ${L.can.edit ? `<button class="x" data-rm="${esc(p.id)}" aria-label="${tr`Scoate din program`}">×</button>` : ''}</div>`; }).join('') || `<p class="tiny">${tr`Niciun concert.`}</p>`}</div>`; }).join('')
        || `<div class="card"><p class="small" style="margin:0">${tr`Nicio scenă. Cine conduce ediția adaugă scenele.`}</p></div>`}</div>
      ${L.can.stages ? `<button class="linkbtn mt" id="st-new">${tr`+ Scenă`}</button>` : ''}`;
    $$('[data-day]', box).forEach((b) => b.onclick = () => { dn = Number(b.dataset.day); draw(); });
    $$('[data-rm]', box).forEach((b) => b.onclick = async () => { const x = await rpc('performance_remove', { p_session: s.session, p_perf: b.dataset.rm }); if (!x.ok) return toast(errText(x), 'bad'); programSec(box, s, d, ctx); });
    const nw = $('#pf-new', box);
    if (nw) nw.onclick = () => modal(`<h3>${tr`Concert`}</h3>
      <label for="pf-a">${tr`Artist`}</label><select id="pf-a">${L.artists.filter((a) => !['declined', 'cancelled'].includes(a.status)).map((a) => `<option value="${esc(a.id)}">${esc(a.name)} · ${ST[a.status][0]}</option>`).join('')}</select>
      <div class="field-row"><div><label for="pf-s">${tr`Scena`}</label><select id="pf-s">${L.stages.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></div>
        <div><label for="pf-d">${tr`Ziua`}</label><select id="pf-d">${L.days.map((x) => `<option value="${x.no}" ${x.no === dn ? 'selected' : ''}>${esc(dayLabel(x.day))}</option>`).join('')}</select></div></div>
      <div class="field-row"><div><label for="pf-1">${tr`Urcă pe scenă`}</label><input id="pf-1" type="time" value="21:00"></div><div><label for="pf-2">${tr`Coboară`}</label><input id="pf-2" type="time" value="22:15"></div></div>
      <button class="btn primary block mt" id="pf-go">${tr`Pune în program`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#pf-go', m).onclick = async () => {
        const x = await rpc('performance_set', { p_session: s.session, p_slug: d.event.slug, p_perf: { artist: $('#pf-a', m).value, stage: $('#pf-s', m).value, day: $('#pf-d', m).value, starts: $('#pf-1', m).value, ends: $('#pf-2', m).value } });
        if (!x.ok) return toast(x.error === 'overlap' ? tr`Scena e ocupată: ${x.with}.` : errText(x), 'bad');
        close(); programSec(box, s, d, ctx);
      };
    });
    const sn = $('#st-new', box);
    if (sn) sn.onclick = () => modal(`<h3>${tr`Scenă nouă`}</h3><label for="sn-n">${tr`Nume`}</label><input id="sn-n" maxlength="60">
      <button class="btn primary block mt" id="sn-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#sn-go', m).onclick = async () => { const x = await rpc('lineup_stage_set', { p_session: s.session, p_slug: d.event.slug, p_stage: { name: $('#sn-n', m).value } }); if (!x.ok) return toast(errText(x), 'bad'); close(); programSec(box, s, d, ctx); };
    });
  };
  draw();
}

// ---------------------------------------------------------------- advancing: every agreed and signed artist, and one artist's sheet
export async function advancingSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const L = await load(box, s, d.event.slug); if (!L) return;
  const firstDay = (a) => Math.min(...L.performances.filter((p) => p.artist === a.id).map((p) => p.day), 99);
  const list = L.artists.filter((a) => ['agreed', 'signed'].includes(a.status)).sort((a, b) => firstDay(a) - firstDay(b) || a.name.localeCompare(b.name));
  const want = new URLSearchParams(location.hash.split('?')[1] || '').get('a');
  let cur = want && list.find((a) => a.id === want) ? want : null;
  const draw = () => {
    const a = cur && L.artists.find((x) => x.id === cur);
    box.innerHTML = `<div class="advgrid mt">
      <div class="card advl">${list.map((x) => `<button type="button" class="advrow ${x.id === cur ? 'on' : ''}" data-a="${esc(x.id)}"><div class="grow"><b>${esc(x.name)}</b><span class="tiny">${esc(slots(L, x)[0] || tr('fără concert'))}</span></div>
          <span class="advb sm"><i style="width:${Math.round((x.advance.filter((i) => i.done).length / 9) * 100)}%"></i></span><span class="tiny num">${adv(x)}</span></button>`).join('')
        || `<p class="small" style="margin:0">${tr`Niciun artist de acord sau semnat.`}</p>`}</div>
      <div class="advs">${a ? sheetHtml(L, a) : `<div class="card"><p class="small" style="margin:0">${tr`Alege un artist.`}</p></div>`}</div></div>`;
    $$('[data-a]', box).forEach((b) => b.onclick = () => { cur = b.dataset.a; draw(); });
    if (a) wireSheet(s, d, L, a, async () => { const x = await load(box, s, d.event.slug); if (x && ctx.alive) { Object.assign(L, x); draw(); } });
  };
  draw();
}
const sheetHtml = (L, a) => `<div class="card"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${esc(a.name)}</h3><span class="tiny">${tr`advancing ${adv(a)}`}</span></div>
    <p class="tiny" style="margin:4px 0 10px">${esc(slots(L, a).join(' · ') || tr('fără concert'))}${a.liaison_name ? ` · ${esc(first(a.liaison_name))}` : ''}</p>
    <div class="advit">${a.advance.map((i) => `<div class="advi ${i.done ? 'done' : ''}"><input type="checkbox" data-k="${esc(i.key)}" ${i.done ? 'checked' : ''} ${L.can.edit && i.key !== 'contract' ? '' : 'disabled'} aria-label="${esc(i.label)}">
        <div class="grow"><b>${esc(i.label)}</b>${i.key === 'contract' ? `<span class="tiny"> · ${tr`se bifează la semnare`}</span>` : ''}
          <input class="advn" data-n="${esc(i.key)}" value="${esc(i.note || '')}" placeholder="${tr`notă`}" maxlength="300" ${L.can.edit ? '' : 'disabled'}>
          ${i.by ? `<span class="tiny">${esc(first(i.by))}</span>` : ''}</div></div>`).join('')}</div>
    ${a.status === 'signed' && L.can.edit ? `<h4 class="mt" style="margin-bottom:4px">${tr`Acreditările echipei artistului`}</h4>
      <p class="tiny" style="margin:0 0 6px">${tr`${num(a.credentials)} cerute până acum. Câte un nume pe rând; merg la biroul de acreditări.`}</p>
      <textarea id="ac-n" rows="3" placeholder="${tr`Nume Prenume`}"></textarea><button class="btn small mt" id="ac-go">${tr`Cere acreditări`}</button>` : ''}
    <h4 class="mt" style="margin-bottom:4px">${tr`Călătorie și cazare`}</h4>
    <div class="field-row"><div><label for="tv-a">${tr`Sosește`}</label><input id="tv-a" type="datetime-local" value="${esc(toInput(a.arrive_at))}" ${L.can.edit ? '' : 'disabled'}></div>
      <div><label for="tv-d">${tr`Pleacă`}</label><input id="tv-d" type="datetime-local" value="${esc(toInput(a.depart_at))}" ${L.can.edit ? '' : 'disabled'}></div></div>
    <div class="field-row"><div><label for="tv-h">${tr`Hotel`}</label><input id="tv-h" maxlength="120" value="${esc(a.hotel || '')}" ${L.can.edit ? '' : 'disabled'}></div>
      <div class="field-row"><div><label for="tv-r">${tr`Camere`}</label><input id="tv-r" type="number" min="0" value="${esc(a.rooms ?? '')}" ${L.can.edit ? '' : 'disabled'}></div>
        <div><label for="tv-p">${tr`Oameni`}</label><input id="tv-p" type="number" min="1" value="${esc(a.party_size ?? '')}" ${L.can.edit ? '' : 'disabled'}></div></div></div>
    <label for="tv-g">${tr`Transport local`}</label><input id="tv-g" maxlength="300" value="${esc(a.ground || '')}" ${L.can.edit ? '' : 'disabled'}>
    <div class="row mt" style="gap:6px">${L.can.edit ? `<button class="btn small dark" id="tv-go">${tr`Salvează`}</button>` : ''}<button class="btn small ghost" id="adv-pdf">${tr`Fișa pentru agent (PDF)`}</button></div></div>`;
function wireSheet(s, d, L, a, reload) {
  const box = document;
  $$('[data-k]', box).forEach((c) => c.onchange = async () => { const x = await rpc('advance_set', { p_session: s.session, p_artist: a.id, p_key: c.dataset.k, p_done: c.checked, p_note: null }); if (!x.ok) { toast(errText(x), 'bad'); c.checked = !c.checked; return; } reload(); });
  $$('[data-n]', box).forEach((i) => i.onchange = async () => { const x = await rpc('advance_set', { p_session: s.session, p_artist: a.id, p_key: i.dataset.n, p_done: null, p_note: i.value }); if (!x.ok) toast(errText(x), 'bad'); else toast(tr('Salvat.'), 'ok'); });
  const ac = $('#ac-go', box);
  if (ac) ac.onclick = async () => {
    const names = $('#ac-n', box).value.split('\n').map((x) => x.trim()).filter((x) => x.length >= 3);
    if (!names.length) return toast(tr('Scrie cel puțin un nume.'), 'bad');
    const x = await rpc('artist_credentials', { p_session: s.session, p_artist: a.id, p_names: names });
    if (!x.ok) return toast(errText(x), 'bad');
    toast(tr`${num(x.requested)} cerute; aprobă ${x.approver}.`, 'ok'); reload();
  };
  const tv = $('#tv-go', box);
  if (tv) tv.onclick = async () => {
    const x = await rpc('artist_set', { p_session: s.session, p_slug: d.event.slug, p_artist: { id: a.id, arrive_at: fromInput($('#tv-a', box).value), depart_at: fromInput($('#tv-d', box).value),
      hotel: $('#tv-h', box).value, rooms: $('#tv-r', box).value, party_size: $('#tv-p', box).value, ground: $('#tv-g', box).value } });
    if (!x.ok) return toast(errText(x), 'bad');
    toast(tr('Salvat.'), 'ok'); reload();
  };
  // the advancing sheet, as a page the agent can read
  $('#adv-pdf', box).onclick = () => printPdf([
    { t: 'h2', x: tr('Concerte') }, ...(slots(L, a).length ? slots(L, a).map((x) => ({ t: 'ul', x: esc(x) })) : [{ t: 'p', x: '—' }]),
    { t: 'h2', x: tr('Advancing') }, ...a.advance.map((i) => ({ t: 'todo', c: i.done, x: esc(i.label) + (i.note ? ` — ${esc(i.note)}` : '') })),
    { t: 'h2', x: tr('Călătorie și cazare') },
    { t: 'table', rows: [[tr('Sosește'), tr('Pleacă'), tr('Hotel'), tr('Camere'), tr('Oameni')], [esc(when(a.arrive_at)), esc(when(a.depart_at)), esc(a.hotel || ''), esc(a.rooms ?? ''), esc(a.party_size ?? '')]] },
    ...(a.ground ? [{ t: 'p', x: `${tr('Transport local')}: ${esc(a.ground)}` }] : []),
    { t: 'p', x: `Artist liaison: ${esc(first(a.liaison_name) || '—')}` },
  ], { title: `${a.name} · advancing`, version: 1, updated_at: new Date().toISOString(), by: first(s.name), place: d.event.name, url: `${location.origin}/uan/#/e/${d.event.slug}/advancing?a=${a.id}` });
}

// ---------------------------------------------------------------- travel and hotels, by arrival
export async function travelSec(box, s, d) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const L = await load(box, s, d.event.slug); if (!L) return;
  const list = L.artists.filter((a) => ['agreed', 'signed'].includes(a.status)).sort((a, b) => String(a.arrive_at || '9').localeCompare(String(b.arrive_at || '9')));
  const rooms = list.reduce((x, a) => x + Number(a.rooms || 0), 0), people = list.reduce((x, a) => x + Number(a.party_size || 0), 0);
  box.innerHTML = `
    <div class="kpis mt"><div class="kpi">${tr`<b>${num(list.filter((a) => a.arrive_at).length)}</b><span>din ${num(list.length)} cu sosirea știută</span>`}</div>
      <div class="kpi">${tr`<b>${num(rooms)}</b><span>camere de hotel</span>`}</div><div class="kpi">${tr`<b>${num(people)}</b><span>oameni în echipele artiștilor</span>`}</div></div>
    <div class="card mt trv">${list.map((a) => `<a class="trow3" href="#/e/${esc(d.event.slug)}/advancing?a=${esc(a.id)}"><div class="grow"><b>${esc(a.name)}</b><div class="tiny">${esc(slots(L, a)[0] || '')}</div></div>
        <div class="tiny">${a.arrive_at ? tr`sosește ${esc(when(a.arrive_at))}` : `<span class="warn-ink">${tr`sosirea nu e știută`}</span>`}${a.depart_at ? `<br>${tr`pleacă ${esc(when(a.depart_at))}`}` : ''}</div>
        <div class="tiny">${esc([a.hotel, a.rooms ? tr`${num(a.rooms)} camere` : '', a.party_size ? tr`${num(a.party_size)} oameni` : ''].filter(Boolean).join(' · ') || '—')}</div></a>`).join('')
      || `<p class="small" style="margin:0">${tr`Niciun artist de acord sau semnat.`}</p>`}</div>`;
}
