// UAN's vendors and partners for an edition (migration 037). Comercianți: who sells on site, on which pitch, on what terms
// (rent and a commission on takings), their papers, their staff's credentials, their takings per day and what they owe;
// the pitches by area. Sponsori: what each sponsor pays in cash and in kind, and what the festival promised them, each
// deliverable with a team, an owner, a date and the proof it was done. The database decides who sees amounts and who edits.
import { rpc, esc, num, eur, toast, errText, modal, $, $$, tr, LOCALE } from '../lib.js';

const TST = { applied: [tr('Aplicat'), ''], accepted: [tr('Acceptat'), 'sun'], contracted: [tr('Contractat'), 'ok'], on_site: [tr('Pe site'), 'ok'], settled: [tr('Decontat'), ''], declined: [tr('Refuzat'), 'bad'] };
const KIND = { food: tr('Mâncare'), drinks: tr('Băuturi'), merch: tr('Merch'), services: tr('Servicii') };
const SST = { talks: [tr('În discuții'), 'sun'], signed: [tr('Semnat'), 'ok'], cancelled: [tr('Anulat'), 'bad'] };
const IKIND = { branding: tr('Branding'), activation: tr('Activare'), digital: tr('Digital'), hospitality: tr('Ospitalitate'), tickets: tr('Bilete'), other: tr('Altele') };
const chip = (m, k) => (m[k] ? `<span class="chip ${m[k][1]}">${m[k][0]}</span>` : '');
const money = (v) => eur(Math.round(Number(v) || 0));
const dayLabel = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' });

async function load(box, s, slug) {
  const r = await rpc('console_partners', { p_session: s.session, p_slug: slug });
  if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return null; }
  return r;
}
// the papers a trader still owes before going on site
const missing = (t) => [t.kind === 'food' || t.kind === 'drinks' ? !t.food_permit && tr('aviz sanitar') : null, !t.fiscal && tr('casă de marcat'), !t.insurance && tr('asigurare')].filter(Boolean);

// ---------------------------------------------------------------- traders and pitches
export async function tradersSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const P = await load(box, s, d.event.slug); if (!P) return;
  const reload = () => tradersSec(box, s, d, ctx);
  let st = '';
  const live = P.traders.filter((t) => ['contracted', 'on_site', 'settled'].includes(t.status));
  const draw = () => {
    const list = P.traders.filter((t) => !st || t.status === st);
    const owed = live.reduce((a, t) => a + Number(t.money ? t.money.owed : 0), 0), got = live.reduce((a, t) => a + Number(t.money ? t.money.received : 0), 0);
    box.innerHTML = `
      <div class="row between mt" style="gap:8px;align-items:center"><h2 style="margin:0">${tr`Comercianți`}</h2>${P.can.vendors ? `<button class="btn small dark" id="tr-new">${tr`+ Comerciant`}</button>` : ''}</div>
      <div class="kpis mt">
        <div class="kpi">${tr`<b>${num(live.length)}</b><span>cu contract din ${num(P.traders.filter((t) => t.status !== 'declined').length)}</span>`}</div>
        <div class="kpi">${tr`<b>${num(P.pitches.filter((p) => p.trader).length)} / ${num(P.pitches.length)}</b><span>locuri ocupate</span>`}</div>
        ${P.can.vendor_money ? `<div class="kpi">${tr`<b>${money(owed)}</b><span>de încasat: chirii și comision</span>`}</div>
          <div class="kpi ${got < owed ? 'warn' : ''}">${tr`<b>${money(got)}</b><span>încasat</span>`}</div>` : ''}
      </div>
      <div class="row mt" style="gap:6px;flex-wrap:wrap"><button class="chipbtn ${st ? '' : 'on'}" data-st="">${tr`Toți`} <span class="tiny">${num(P.traders.length)}</span></button>
        ${Object.entries(TST).filter(([k]) => P.traders.some((t) => t.status === k)).map(([k, v]) => `<button class="chipbtn ${st === k ? 'on' : ''}" data-st="${k}">${v[0]} <span class="tiny">${num(P.traders.filter((t) => t.status === k).length)}</span></button>`).join('')}</div>
      <div class="card mt">${list.map((t) => { const miss = missing(t); return `<button class="vrow" data-tr="${esc(t.id)}">
          <div class="grow"><b>${esc(t.name)}</b> <span class="tiny">${esc(KIND[t.kind] || t.kind)}${t.pitch_code ? ` · ${esc(t.pitch_code)}` : ''}${t.staff_count ? ` · ${tr`${num(t.staff_count)} oameni`}` : ''}</span>
            ${miss.length && !['declined', 'settled'].includes(t.status) ? `<div class="tiny warn-ink">${tr`lipsește: ${esc(miss.join(', '))}`}</div>` : ''}</div>
          ${t.money ? `<span class="num tiny">${money(t.money.received)} / ${money(t.money.owed)}</span>` : ''}${chip(TST, t.status)}</button>`; }).join('') || `<p class="small" style="margin:0">${tr`Niciun comerciant.`}</p>`}</div>
      <div class="row between mt" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Locuri`}</h3>${P.can.vendors ? `<button class="btn small ghost" id="pt-new">${tr`+ Loc`}</button>` : ''}</div>
      ${P.areas.filter((a) => P.pitches.some((p) => p.area === a.key)).map((a) => `<h4 style="margin:10px 0 6px">${esc(a.name)}</h4><div class="pitches">${P.pitches.filter((p) => p.area === a.key).map((p) => `<button class="pitch ${p.trader ? 'taken' : ''}" data-pt="${esc(p.id)}" ${P.can.vendors ? '' : 'disabled'}>
          <b>${esc(p.code)}</b><span>${p.trader ? esc(p.trader.name) : tr('liber')}</span><em>${esc([p.size, p.power_kw ? `${num(p.power_kw)} kW` : '', p.rent != null ? money(p.rent) : ''].filter(Boolean).join(' · '))}</em></button>`).join('')}</div>`).join('')
        || `<div class="card"><p class="small" style="margin:0">${tr`Niciun loc încă. Adaugă locurile din planul site-ului, cu chiria fiecăruia.`}</p></div>`}`;
    $$('[data-st]', box).forEach((b) => b.onclick = () => { st = b.dataset.st; draw(); });
    $$('[data-tr]', box).forEach((b) => b.onclick = () => traderModal(s, d, P, P.traders.find((t) => t.id === b.dataset.tr), reload));
    const nw = $('#tr-new', box); if (nw) nw.onclick = () => traderModal(s, d, P, null, reload);
    const pn = $('#pt-new', box); if (pn) pn.onclick = () => pitchModal(s, d, P, null, reload);
    $$('[data-pt]', box).forEach((b) => b.onclick = () => pitchModal(s, d, P, P.pitches.find((p) => p.id === b.dataset.pt), reload));
  };
  draw();
}

function pitchModal(s, d, P, p, reload) {
  modal(`<h3>${p ? tr`Locul ${esc(p.code)}` : tr`Loc nou`}</h3>
    <div class="field-row"><div><label for="pt-a">${tr`Zona`}</label><select id="pt-a">${P.areas.map((a) => `<option value="${esc(a.key)}" ${p && p.area === a.key ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
      <div><label for="pt-c">${tr`Cod`}</label><input id="pt-c" maxlength="20" value="${esc(p ? p.code : '')}" placeholder="F-13"></div></div>
    <div class="field-row"><div><label for="pt-s">${tr`Mărime`}</label><input id="pt-s" maxlength="20" value="${esc(p && p.size ? p.size : '')}" placeholder="3x3 m"></div>
      <div><label for="pt-k">${tr`Curent (kW)`}</label><input id="pt-k" type="number" min="0" step="0.5" value="${esc(p && p.power_kw != null ? p.power_kw : '')}"></div></div>
    <label for="pt-r">${tr`Chiria pe ediție (€)`}</label><input id="pt-r" type="number" min="0" step="100" value="${esc(p && p.rent != null ? p.rent : '')}">
    ${p && p.trader ? `<p class="tiny">${tr`Ocupat de ${esc(p.trader.name)}. Chiria lor rămâne cea din fișa lor.`}</p>` : ''}
    <button class="btn primary block mt" id="pt-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#pt-go', m).onclick = async () => {
      const x = await rpc('pitch_set', { p_session: s.session, p_slug: d.event.slug, p: { id: p ? p.id : '', area: $('#pt-a', m).value, code: $('#pt-c', m).value, size: $('#pt-s', m).value, power_kw: $('#pt-k', m).value, rent: $('#pt-r', m).value } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); reload();
    };
  });
}

function traderModal(s, d, P, t, reload) {
  const ed = P.can.vendors, dis = ed ? '' : 'disabled', M = t && t.money;
  const free = P.pitches.filter((p) => !p.trader || (t && p.trader.id === t.id));
  const days = (P.days || []).map(String);
  modal(`<h3>${t ? esc(t.name) : tr`Comerciant nou`}</h3>
    ${t ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin:-4px 0 8px">${chip(TST, t.status)}${t.pitch_code ? `<span class="chip">${esc(t.pitch_code)}</span>` : ''}</div>` : ''}
    <div class="field-row"><div><label for="tm-n">${tr`Nume`}</label><input id="tm-n" maxlength="120" value="${esc(t ? t.name : '')}" ${dis}></div>
      <div><label for="tm-k">${tr`Ce vinde`}</label><select id="tm-k" ${dis}>${Object.entries(KIND).map(([k, v]) => `<option value="${k}" ${t && t.kind === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div></div>
    <div class="field-row"><div><label for="tm-c">${tr`Persoana de contact`}</label><input id="tm-c" maxlength="120" value="${esc(t && t.contact ? t.contact : '')}" ${dis}></div>
      <div><label for="tm-x">${tr`CUI`}</label><input id="tm-x" maxlength="20" value="${esc(t && t.tax_id ? t.tax_id : '')}" ${dis}></div></div>
    ${P.can.vendor_money ? `<div class="field-row"><div><label for="tm-p">${tr`Telefon`}</label><input id="tm-p" type="tel" maxlength="30" value="${esc(t && t.phone ? t.phone : '')}" ${dis}></div>
      <div><label for="tm-e">${tr`Email`}</label><input id="tm-e" type="email" maxlength="120" value="${esc(t && t.email ? t.email : '')}" ${dis}></div></div>` : ''}
    <div class="field-row"><div><label for="tm-st">${tr`Stare`}</label><select id="tm-st" ${dis}>${Object.entries(TST).map(([k, v]) => `<option value="${k}" ${(t ? t.status : 'applied') === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
      <div><label for="tm-pt">${tr`Locul`}</label><select id="tm-pt" ${dis}><option value="">${tr`fără loc`}</option>${free.map((p) => `<option value="${esc(p.id)}" ${t && t.pitch === p.id ? 'selected' : ''}>${esc(p.code)} · ${esc(p.area_name)}${p.rent != null ? ` · ${money(p.rent)}` : ''}</option>`).join('')}</select></div></div>
    ${P.can.vendor_money ? `<div class="field-row"><div><label for="tm-r">${tr`Chirie (€)`}</label><input id="tm-r" type="number" min="0" step="100" value="${esc(M ? M.rent : '')}" placeholder="${tr`a locului`}" ${dis}></div>
      <div><label for="tm-cm">${tr`Comision (%)`}</label><input id="tm-cm" type="number" min="0" max="50" step="0.5" value="${esc(M ? M.commission : '')}" ${dis}></div></div>` : ''}
    <div class="field-row"><div><label for="tm-s">${tr`Oameni la stand`}</label><input id="tm-s" type="number" min="0" value="${esc(t ? t.staff_count : '')}" ${dis}></div>
      <div><label for="tm-w">${tr`Curent cerut (kW)`}</label><input id="tm-w" type="number" min="0" step="0.5" value="${esc(t && t.power_kw != null ? t.power_kw : '')}" ${dis}></div></div>
    <div class="checks vchecks mt"><label><input type="checkbox" id="tm-fp" ${t && t.food_permit ? 'checked' : ''} ${dis}> ${tr`Aviz sanitar`}</label>
      <label><input type="checkbox" id="tm-fi" ${t && t.fiscal ? 'checked' : ''} ${dis}> ${tr`Casă de marcat`}</label>
      <label><input type="checkbox" id="tm-in" ${t && t.insurance ? 'checked' : ''} ${dis}> ${tr`Asigurare`}</label></div>
    <label for="tm-no">${tr`Notă`}</label><input id="tm-no" maxlength="300" value="${esc(t && t.note ? t.note : '')}" ${dis}>
    ${ed ? `<button class="btn primary block mt" id="tm-go">${tr`Salvează`}</button>` : ''}
    ${t && M ? `<h4 class="mt" style="margin-bottom:4px">${tr`Vânzări pe zile`}</h4>
      <p class="tiny" style="margin:0 0 6px">${tr`Declarate de comerciant sau din raportul cashless. Comisionul se calculează din ele.`}</p>
      <div class="sdays">${days.map((dy) => { const v = M.days.find((x) => String(x.day).slice(0, 10) === dy.slice(0, 10)); return `<div><label for="sd-${esc(dy)}">${esc(dayLabel(dy))}</label>
          <input id="sd-${esc(dy)}" data-sd="${esc(dy)}" type="number" min="0" step="10" value="${esc(v ? v.amount : '')}" ${ed && dy.slice(0, 10) <= today() ? '' : 'disabled'}>${v && v.source === 'cashless' ? `<span class="tiny">cashless</span>` : ''}</div>`; }).join('')}</div>
      <div class="sumline mt"><span>${tr`Vânzări`}</span><b>${money(M.sales)}</b></div>
      <div class="sumline"><span>${tr`Chirie + comision ${num(M.commission)}%`}</span><b>${money(M.owed)}</b></div>
      <div class="sumline"><span>${tr`Încasat`}</span><b>${money(M.received)}</b></div>
      <div class="sumline ${M.owed - M.received > 0 ? 'warn-ink' : ''}"><span>${tr`Rest de încasat`}</span><b>${money(Math.max(0, M.owed - M.received))}</b></div>
      ${P.can.pay ? `<div class="row mt" style="gap:6px"><input id="tp-a" type="number" min="1" step="1" placeholder="${tr`Suma încasată (€)`}" aria-label="${tr`Suma încasată (€)`}"><button class="btn small dark" id="tp-go">${tr`Înregistrează încasarea`}</button></div>` : ''}` : ''}
    ${t && ed && ['contracted', 'on_site'].includes(t.status) ? `<h4 class="mt" style="margin-bottom:4px">${tr`Acreditări pentru oamenii de la stand`}</h4>
      <p class="tiny" style="margin:0 0 6px">${tr`${num(t.credentials)} cerute până acum. Câte un nume pe rând; merg la biroul de acreditări.`}</p>
      <textarea id="tc-n" rows="3" placeholder="${tr`Nume Prenume`}"></textarea><button class="btn small mt" id="tc-go">${tr`Cere acreditări`}</button>` : ''}
    <button class="btn ghost block mt" data-close>${tr`Închide`}</button>`, (m, close) => {
    const go = $('#tm-go', m);
    if (go) go.onclick = async () => {
      const p = { id: t ? t.id : '', name: $('#tm-n', m).value, kind: $('#tm-k', m).value, contact: $('#tm-c', m).value, tax_id: $('#tm-x', m).value,
        status: $('#tm-st', m).value, pitch: $('#tm-pt', m).value, staff_count: $('#tm-s', m).value, power_kw: $('#tm-w', m).value,
        food_permit: $('#tm-fp', m).checked, fiscal: $('#tm-fi', m).checked, insurance: $('#tm-in', m).checked, note: $('#tm-no', m).value };
      if ($('#tm-p', m)) { p.phone = $('#tm-p', m).value; p.email = $('#tm-e', m).value; }
      if ($('#tm-r', m)) { p.rent = $('#tm-r', m).value; p.commission = $('#tm-cm', m).value; }
      const x = await rpc('trader_set', { p_session: s.session, p_slug: d.event.slug, p });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr('Salvat.'), 'ok'); reload();
    };
    $$('[data-sd]', m).forEach((i) => i.onchange = async () => {
      const x = await rpc('trader_sales_set', { p_session: s.session, p_trader: t.id, p_day: i.dataset.sd.slice(0, 10), p_amount: Number(i.value || 0), p_source: 'declared' });
      if (!x.ok) return toast(errText(x), 'bad');
      toast(tr('Salvat.'), 'ok'); reload();
    });
    const tp = $('#tp-go', m);
    if (tp) tp.onclick = async () => {
      const x = await rpc('partner_payment', { p_session: s.session, p_kind: 'trader', p_id: t.id, p_amount: Number($('#tp-a', m).value), p_on: today() });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr('Încasare înregistrată.'), 'ok'); reload();
    };
    const tc = $('#tc-go', m);
    if (tc) tc.onclick = async () => {
      const names = $('#tc-n', m).value.split('\n').map((x) => x.trim()).filter((x) => x.length >= 3);
      if (!names.length) return toast(tr('Scrie cel puțin un nume.'), 'bad');
      const x = await rpc('trader_credentials', { p_session: s.session, p_trader: t.id, p_names: names });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); toast(tr`${num(x.requested)} cerute; aprobă ${x.approver}.`, 'ok'); reload();
    };
  });
}

// ---------------------------------------------------------------- sponsors and what they were promised
export async function sponsorsSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const P = await load(box, s, d.event.slug); if (!P) return;
  const reload = () => sponsorsSec(box, s, d, ctx);
  let mine = false;
  const signed = P.sponsors.filter((x) => x.status === 'signed');
  const items = P.sponsors.filter((x) => x.status !== 'cancelled').flatMap((x) => x.items);
  const draw = () => {
    box.innerHTML = `
      <div class="row between mt" style="gap:8px;align-items:center"><h2 style="margin:0">${tr`Sponsori`}</h2>${P.can.partners ? `<button class="btn small dark" id="sp-new">${tr`+ Sponsor`}</button>` : ''}</div>
      <div class="kpis mt">
        ${P.can.partner_money ? `<div class="kpi">${tr`<b>${money(signed.reduce((a, x) => a + Number(x.money.cash), 0))}</b><span>bani, din contracte semnate</span>`}</div>
          <div class="kpi">${tr`<b>${money(signed.reduce((a, x) => a + Number(x.money.received), 0))}</b><span>încasat</span>`}</div>` : ''}
        <div class="kpi">${tr`<b>${num(items.filter((i) => i.done).length)} / ${num(items.length)}</b><span>promisiuni livrate</span>`}</div>
        <div class="kpi ${items.some((i) => i.late) ? 'bad' : ''}">${tr`<b>${num(items.filter((i) => i.late).length)}</b><span>întârziate</span>`}</div>
      </div>
      ${items.some((i) => i.mine) ? `<div class="row mt" style="gap:6px"><button class="chipbtn ${mine ? '' : 'on'}" data-mine="0">${tr`Toate`}</button><button class="chipbtn ${mine ? 'on' : ''}" data-mine="1">${tr`Ale mele`} <span class="tiny">${num(items.filter((i) => i.mine && !i.done).length)}</span></button></div>` : ''}
      ${P.sponsors.map((x) => { const its = x.items.filter((i) => !mine || i.mine); if (mine && !its.length) return '';
        return `<div class="card mt spc ${x.status === 'cancelled' ? 'muted' : ''}"><div class="row between" style="gap:8px;align-items:flex-start">
          <div class="grow"><h3 style="margin:0">${esc(x.name)}</h3><div class="tiny">${esc([x.tier, x.owner_name ? tr`ține legătura ${x.owner_name}` : ''].filter(Boolean).join(' · '))}</div>
            ${x.money ? `<div class="small" style="margin-top:4px">${esc([Number(x.money.cash) ? tr`${money(x.money.cash)} bani` : '', Number(x.money.in_kind) ? tr`${money(x.money.in_kind)} în natură${x.money.in_kind_note ? `: ${x.money.in_kind_note}` : ''}` : '', Number(x.money.cash) ? tr`încasat ${money(x.money.received)}` : ''].filter(Boolean).join(' · '))}</div>` : ''}</div>
          <div class="row" style="gap:6px;align-items:center">${chip(SST, x.status)}${P.can.partners ? `<button class="btn small ghost" data-spe="${esc(x.id)}">${tr`Editează`}</button>` : ''}${P.can.pay && x.status === 'signed' && Number(x.money.cash) ? `<button class="btn small ghost" data-spp="${esc(x.id)}">${tr`Încasare`}</button>` : ''}</div></div>
          <div class="spi">${its.map((i) => `<div class="spr ${i.done ? 'done' : ''} ${i.late ? 'late' : ''}"><input type="checkbox" data-it="${esc(i.id)}" ${i.done ? 'checked' : ''} ${P.can.partners || i.mine ? '' : 'disabled'} aria-label="${esc(i.title)}">
              <div class="grow"><b>${esc(i.title)}</b><div class="tiny">${esc([IKIND[i.kind], i.due_on ? tr`până pe ${dayLabel(i.due_on)}` : '', i.team_name, i.owner_name].filter(Boolean).join(' · '))}${i.late ? ` · <span class="bad-ink">${tr`întârziat`}</span>` : ''}</div>
                ${i.done ? `<div class="tiny ok-ink">${esc([tr`livrat de ${i.done_by || ''}`, i.proof].filter(Boolean).join(' · '))}</div>` : ''}</div>
              ${P.can.partners ? `<button class="linkbtn" data-ite="${esc(i.id)}|${esc(x.id)}">${tr`Schimbă`}</button>` : ''}</div>`).join('') || `<p class="tiny" style="margin:8px 0 0">${tr`Nicio promisiune scrisă încă.`}</p>`}</div>
          ${P.can.partners && x.status !== 'cancelled' ? `<button class="linkbtn mt" data-itn="${esc(x.id)}">${tr`+ Ce i-am promis`}</button>` : ''}</div>`; }).join('')
        || `<div class="card mt"><p class="small" style="margin:0">${tr`Niciun sponsor încă.`}</p></div>`}`;
    $$('[data-mine]', box).forEach((b) => b.onclick = () => { mine = b.dataset.mine === '1'; draw(); });
    $$('[data-it]', box).forEach((c) => c.onchange = () => {
      const it = items.find((i) => i.id === c.dataset.it);
      if (!c.checked) return tick(it, false, '');
      c.checked = false;
      modal(`<h3>${tr`Livrat: ${esc(it.title)}`}</h3><label for="pf-t">${tr`Dovada (link, fotografie, unde se vede)`}</label><input id="pf-t" maxlength="300">
        <button class="btn primary block mt" id="pf-go">${tr`Marchează livrat`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
        $('#pf-go', m).onclick = async () => { if (await tick(it, true, $('#pf-t', m).value)) close(); };
      });
    });
    const tick = async (it, done, proof) => {
      const x = await rpc('sponsor_item_set', { p_session: s.session, p_slug: d.event.slug, p: { id: it.id, done, proof } });
      if (!x.ok) { toast(errText(x), 'bad'); return false; }
      reload(); return true;
    };
    const nw = $('#sp-new', box); if (nw) nw.onclick = () => sponsorModal(s, d, P, null, reload);
    $$('[data-spe]', box).forEach((b) => b.onclick = () => sponsorModal(s, d, P, P.sponsors.find((x) => x.id === b.dataset.spe), reload));
    $$('[data-spp]', box).forEach((b) => b.onclick = () => {
      const sp = P.sponsors.find((x) => x.id === b.dataset.spp);
      modal(`<h3>${tr`Încasare de la ${esc(sp.name)}`}</h3><p class="small" style="margin-top:0">${tr`Contract ${money(sp.money.cash)}; încasat ${money(sp.money.received)}.`}</p>
        <div class="field-row"><div><label for="sp-a">${tr`Suma (€)`}</label><input id="sp-a" type="number" min="1" step="1"></div><div><label for="sp-d">${tr`Data`}</label><input id="sp-d" type="date" value="${today()}"></div></div>
        <button class="btn primary block mt" id="sp-go">${tr`Înregistrează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
        $('#sp-go', m).onclick = async () => {
          const x = await rpc('partner_payment', { p_session: s.session, p_kind: 'sponsor', p_id: sp.id, p_amount: Number($('#sp-a', m).value), p_on: $('#sp-d', m).value });
          if (!x.ok) return toast(errText(x), 'bad');
          close(); toast(tr('Încasare înregistrată.'), 'ok'); reload();
        };
      });
    });
    $$('[data-itn]', box).forEach((b) => b.onclick = () => itemModal(s, d, P, b.dataset.itn, null, reload));
    $$('[data-ite]', box).forEach((b) => b.onclick = () => { const [iid, sid] = b.dataset.ite.split('|'); itemModal(s, d, P, sid, items.find((i) => i.id === iid), reload); });
  };
  draw();
}

function sponsorModal(s, d, P, x, reload) {
  const M = x && x.money;
  modal(`<h3>${x ? esc(x.name) : tr`Sponsor nou`}</h3>
    <div class="field-row"><div><label for="so-n">${tr`Nume`}</label><input id="so-n" maxlength="120" value="${esc(x ? x.name : '')}"></div>
      <div><label for="so-t">${tr`Nivel`}</label><input id="so-t" maxlength="40" value="${esc(x && x.tier ? x.tier : '')}" placeholder="${tr`Partener oficial`}"></div></div>
    <div class="field-row"><div><label for="so-c">${tr`Bani (€)`}</label><input id="so-c" type="number" min="0" step="1000" value="${esc(M ? M.cash : '')}"></div>
      <div><label for="so-k">${tr`În natură (€)`}</label><input id="so-k" type="number" min="0" step="1000" value="${esc(M ? M.in_kind : '')}"></div></div>
    <label for="so-kn">${tr`Ce aduc în natură`}</label><input id="so-kn" maxlength="200" value="${esc(M && M.in_kind_note ? M.in_kind_note : '')}">
    <div class="field-row"><div><label for="so-s">${tr`Stare`}</label><select id="so-s">${Object.entries(SST).map(([k, v]) => `<option value="${k}" ${(x ? x.status : 'talks') === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
      <div><label for="so-o">${tr`Ține legătura`}</label><select id="so-o"><option value="">—</option>${P.people.map((p) => `<option value="${esc(p.id)}" ${x && x.owner === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></div>
    <label for="so-ct">${tr`Contact la sponsor`}</label><input id="so-ct" maxlength="120" value="${esc(x && x.contact ? x.contact : '')}">
    <button class="btn primary block mt" id="so-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#so-go', m).onclick = async () => {
      const r = await rpc('sponsor_set', { p_session: s.session, p_slug: d.event.slug, p: { id: x ? x.id : '', name: $('#so-n', m).value, tier: $('#so-t', m).value, cash: $('#so-c', m).value, in_kind: $('#so-k', m).value,
        in_kind_note: $('#so-kn', m).value, status: $('#so-s', m).value, owner: $('#so-o', m).value, contact: $('#so-ct', m).value } });
      if (!r.ok) return toast(errText(r), 'bad');
      close(); reload();
    };
  });
}

function itemModal(s, d, P, sid, it, reload) {
  modal(`<h3>${it ? tr`Promisiune` : tr`Ce i-am promis`}</h3>
    <label for="it-t">${tr`Ce`}</label><input id="it-t" maxlength="200" value="${esc(it ? it.title : '')}" placeholder="${tr`Ex: Logo pe ecranele de lângă scenă`}">
    <div class="field-row"><div><label for="it-k">${tr`Fel`}</label><select id="it-k">${Object.entries(IKIND).map(([k, v]) => `<option value="${k}" ${it && it.kind === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
      <div><label for="it-d">${tr`Până pe`}</label><input id="it-d" type="date" value="${esc(it && it.due_on ? String(it.due_on).slice(0, 10) : '')}"></div></div>
    <div class="field-row"><div><label for="it-tm">${tr`Echipa`}</label><select id="it-tm"><option value="">—</option>${P.teams.map((t) => `<option value="${esc(t.id)}" ${it && it.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
      <div><label for="it-o">${tr`Cine se ocupă`}</label><select id="it-o"><option value="">—</option>${P.people.map((p) => `<option value="${esc(p.id)}" ${it && it.owner === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div></div>
    <button class="btn primary block mt" id="it-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#it-go', m).onclick = async () => {
      const r = await rpc('sponsor_item_set', { p_session: s.session, p_slug: d.event.slug, p: { id: it ? it.id : '', sponsor: sid, title: $('#it-t', m).value, kind: $('#it-k', m).value,
        due_on: $('#it-d', m).value, team: $('#it-tm', m).value, owner: $('#it-o', m).value } });
      if (!r.ok) return toast(errText(r), 'bad');
      close(); reload();
    };
  });
}
