// UAN's production for an edition (migration 032): the build calendar (the production team's dated tasks and the deliveries,
// day by day), the docks' slots for suppliers' trucks (one at a time per dock, linked to their purchase order, checked in at
// the dock) and the equipment on site. The production team keeps it; the gate teams' leads see the deliveries.
import { rpc, esc, num, toast, errText, modal, $, $$, tr, LOCALE } from '../lib.js';

const DST = { booked: [tr('Programat'), ''], arrived: [tr('A sosit'), 'sun'], done: [tr('Descărcat'), 'ok'], cancelled: [tr('Anulat'), 'bad'] };
const EST = { ordered: [tr('Comandat'), ''], on_site: [tr('Pe site'), 'ok'], in_use: [tr('Folosit'), 'sun'], returned: [tr('Returnat'), ''], missing: [tr('Lipsește'), 'bad'] };
const first = (n) => String(n || '').split(' ·')[0];
const dayLabel = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' });
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function load(box, s, slug) {
  const r = await rpc('console_production', { p_session: s.session, p_slug: slug });
  if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return null; }
  return r;
}
const dock = (P, id) => (P.docks.find((x) => x.id === id) || {}).name || '';
const dlRow = (P, x, can) => `<div class="dlrow ${x.late ? 'late' : ''} st-${x.status}"><span class="rot">${esc(x.starts)}<em>${esc(x.ends)}</em></span>
    <div class="grow"><b>${esc(x.supplier)}</b>${x.what ? ` · ${esc(x.what)}` : ''}
      <div class="tiny">${esc([dock(P, x.dock), x.trucks > 1 ? tr`${num(x.trucks)} camioane` : tr('un camion'), x.po, x.plates].filter(Boolean).join(' · '))}${x.driver_phone ? ` · <a href="tel:${esc(x.driver_phone.replace(/\s/g, ''))}">${esc(x.driver_phone)}</a>` : ''}${x.late ? ` · <span class="warn-ink">${tr`întârzie`}</span>` : ''}</div></div>
    <span class="chip ${DST[x.status][1]}">${DST[x.status][0]}</span>
    ${can ? `<div class="row" style="gap:4px">${x.status === 'booked' ? `<button class="btn small dark" data-ds="${esc(x.id)}|arrived">${tr`A sosit`}</button>` : ''}${x.status === 'arrived' ? `<button class="btn small dark" data-ds="${esc(x.id)}|done">${tr`Descărcat`}</button>` : ''}
      ${['booked', 'arrived'].includes(x.status) ? `<button class="btn small ghost" data-ds="${esc(x.id)}|cancelled">${tr`Anulează`}</button>` : ''}${x.status === 'booked' ? `<button class="btn small ghost" data-de="${esc(x.id)}">${tr`Mută`}</button>` : ''}</div>` : ''}</div>`;
function wireDl(box, s, d, P, reload) {
  $$('[data-ds]', box).forEach((b) => b.onclick = async () => { const [id, st] = b.dataset.ds.split('|'); const x = await rpc('delivery_status', { p_session: s.session, p_delivery: id, p_status: st }); if (!x.ok) return toast(errText(x), 'bad'); reload(); });
  $$('[data-de]', box).forEach((b) => b.onclick = () => slotModal(s, d, P, P.deliveries.find((x) => x.id === b.dataset.de), null, reload));
}

// ---------------------------------------------------------------- the build: tasks and deliveries, day by day
export async function buildSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const P = await load(box, s, d.event.slug); if (!P) return;
  const dates = [...P.deliveries.filter((x) => x.status !== 'cancelled').map((x) => x.day), ...P.tasks.map((t) => t.due_on)].filter((x) => x >= addDays(P.event.starts, -30));
  const from = dates.length ? dates.sort()[0] : addDays(P.event.starts, -9), to = P.event.ends;
  const days = []; for (let x = from; x <= to && days.length < 60; x = addDays(x, 1)) days.push(x);
  const T = today();
  box.innerHTML = `
    <div class="kpis mt">
      <div class="kpi">${tr`<b>${num(P.deliveries.filter((x) => x.status !== 'cancelled').length)}</b><span>livrări programate</span>`}</div>
      <div class="kpi ${P.deliveries.some((x) => x.late) ? 'bad' : ''}">${tr`<b>${num(P.deliveries.filter((x) => x.late).length)}</b><span>întârzie acum</span>`}</div>
      <div class="kpi">${tr`<b>${num(P.tasks.filter((t) => !t.done).length)}</b><span>repere de montaj deschise</span>`}</div>
    </div>
    <div class="build mt">${days.map((dy) => {
      const ts = P.tasks.filter((t) => t.due_on === dy), ds = P.deliveries.filter((x) => x.day === dy && x.status !== 'cancelled');
      const show = dy >= P.event.starts;
      if (!ts.length && !ds.length && !show) return '';
      return `<div class="bday ${dy === T ? 'today' : ''} ${show ? 'show' : ''}"><div class="bdh"><b>${esc(dayLabel(dy))}</b>${show ? `<span class="chip sun">${tr`ziua de festival`}</span>` : ''}</div>
        ${ts.map((t) => `<div class="bt ${t.done ? 'done' : ''}"><span>${t.done ? '✓' : '◆'}</span><div class="grow"><b>${esc(t.title)}</b><div class="tiny">${esc([first(t.assignee_name), t.team_name].filter(Boolean).join(' · '))}</div></div></div>`).join('')}
        ${ds.map((x) => dlRow(P, x, false)).join('')}</div>`; }).join('') || `<div class="card"><p class="small" style="margin:0">${tr`Nimic programat încă.`}</p></div>`}</div>`;
}

// ---------------------------------------------------------------- the docks: a day's slots
export async function deliveriesSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  let P = await load(box, s, d.event.slug); if (!P) return;
  const days = () => [...new Set(P.deliveries.map((x) => x.day))].sort();
  let dy = days().find((x) => x >= today()) || days()[0] || today();
  const draw = () => {
    const list = P.deliveries.filter((x) => x.day === dy).sort((a, b) => a.starts.localeCompare(b.starts));
    box.innerHTML = `
      <div class="row between mt" style="gap:8px;flex-wrap:wrap;align-items:center">
        <div class="row" style="gap:6px;flex-wrap:wrap">${days().map((x) => `<button class="chipbtn ${x === dy ? 'on' : ''}" data-day="${x}">${esc(dayLabel(x))} <span class="tiny">${num(P.deliveries.filter((y) => y.day === x && y.status !== 'cancelled').length)}</span></button>`).join('')}</div>
        ${P.can.edit ? `<button class="btn small dark" id="dl-new">${tr`+ Programează`}</button>` : ''}</div>
      <div class="docks mt">${P.docks.map((k) => { const ds = list.filter((x) => x.dock === k.id);
        return `<div class="card"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${esc(k.name)}</h3><span class="tiny">${esc(k.note || '')}</span></div>
          ${ds.map((x) => dlRow(P, x, P.can.edit)).join('') || `<p class="tiny" style="margin:8px 0 0">${tr`Liber toată ziua.`}</p>`}</div>`; }).join('')
        || `<div class="card"><p class="small" style="margin:0">${tr`Niciun dock încă.`}</p></div>`}</div>
      ${P.can.edit ? `<button class="linkbtn mt" id="dk-new">${tr`+ Dock`}</button>` : ''}
      <p class="tiny mt">${tr`Un dock primește un singur camion odată. Liderii echipelor de la porți văd livrările: camioanele intră pe la ei.`}</p>`;
    $$('[data-day]', box).forEach((b) => b.onclick = () => { dy = b.dataset.day; draw(); });
    wireDl(box, s, d, P, reload);
    const nw = $('#dl-new', box); if (nw) nw.onclick = () => slotModal(s, d, P, null, dy, reload);
    const dk = $('#dk-new', box);
    if (dk) dk.onclick = () => modal(`<h3>${tr`Dock nou`}</h3><label for="dk-n">${tr`Nume`}</label><input id="dk-n" maxlength="40" placeholder="Dock 3"><label for="dk-o">${tr`Unde`}</label><input id="dk-o" maxlength="120">
      <button class="btn primary block mt" id="dk-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#dk-go', m).onclick = async () => { const x = await rpc('dock_set', { p_session: s.session, p_slug: d.event.slug, p_dock: { name: $('#dk-n', m).value, note: $('#dk-o', m).value } }); if (!x.ok) return toast(errText(x), 'bad'); close(); reload(); };
    });
  };
  const reload = async () => { const x = await load(box, s, d.event.slug); if (x && ctx.alive) { P = x; draw(); } };
  draw();
}

function slotModal(s, d, P, x, dy, done) {
  modal(`<h3>${x ? tr`Mută livrarea` : tr`Livrare nouă`}</h3>
    <label for="sl-o">${tr`Comanda`}</label><select id="sl-o"><option value="">${tr`fără comandă`}</option>${P.orders.map((o) => `<option value="${esc(o.id)}" ${x && x.po_id === o.id ? 'selected' : ''}>${esc(o.number)} · ${esc(o.supplier)}</option>`).join('')}</select>
    <label for="sl-s">${tr`Furnizor (fără comandă)`}</label><input id="sl-s" maxlength="120" value="${esc(x ? x.supplier : '')}">
    <label for="sl-w">${tr`Ce aduce`}</label><input id="sl-w" maxlength="200" value="${esc(x ? x.what || '' : '')}">
    <div class="field-row"><div><label for="sl-k">Dock</label><select id="sl-k">${P.docks.map((k) => `<option value="${esc(k.id)}" ${x && x.dock === k.id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></div>
      <div><label for="sl-d">${tr`Ziua`}</label><input id="sl-d" type="date" value="${esc(x ? x.day : dy || '')}"></div></div>
    <div class="field-row"><div><label for="sl-1">${tr`De la`}</label><input id="sl-1" type="time" value="${esc(x ? x.starts : '08:00')}"></div><div><label for="sl-2">${tr`Până la`}</label><input id="sl-2" type="time" value="${esc(x ? x.ends : '10:00')}"></div></div>
    <div class="field-row"><div><label for="sl-t">${tr`Camioane`}</label><input id="sl-t" type="number" min="1" max="50" value="${esc(x ? x.trucks : 1)}"></div><div><label for="sl-p">${tr`Numere de înmatriculare`}</label><input id="sl-p" maxlength="120" value="${esc(x ? x.plates || '' : '')}"></div></div>
    <label for="sl-f">${tr`Telefonul șoferului`}</label><input id="sl-f" maxlength="30" value="${esc(x ? x.driver_phone || '' : '')}">
    <button class="btn primary block mt" id="sl-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#sl-go', m).onclick = async () => {
      const y = await rpc('delivery_set', { p_session: s.session, p_slug: d.event.slug, p_dl: { id: x ? x.id : '', po: $('#sl-o', m).value, supplier: $('#sl-s', m).value, what: $('#sl-w', m).value, dock: $('#sl-k', m).value,
        day: $('#sl-d', m).value, starts: $('#sl-1', m).value, ends: $('#sl-2', m).value, trucks: $('#sl-t', m).value, plates: $('#sl-p', m).value, driver_phone: $('#sl-f', m).value } });
      if (!y.ok) return toast(y.error === 'overlap' ? tr`Dock-ul e ocupat: ${y.with}.` : errText(y), 'bad');
      close(); toast(tr('Programată.'), 'ok'); done();
    };
  });
}

// ---------------------------------------------------------------- equipment
export async function equipmentSec(box, s, d, ctx) {
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  const P = await load(box, s, d.event.slug); if (!P) return;
  const reload = () => equipmentSec(box, s, d, ctx);
  const cats = [...new Set(P.equipment.map((q) => q.category || tr('Altele')))];
  box.innerHTML = `
    <div class="row between mt" style="gap:8px;align-items:center"><h2 style="margin:0">${tr`Echipamente`}</h2>${P.can.edit ? `<button class="btn small dark" id="eq-new">${tr`+ Echipament`}</button>` : ''}</div>
    ${cats.map((c) => `<h3 class="phase">${esc(c)}</h3><div class="card">${P.equipment.filter((q) => (q.category || tr('Altele')) === c).map((q) => `<div class="eqrow">
        <div class="grow"><b>${esc(q.name)}</b> <span class="num">× ${num(q.quantity)}</span><div class="tiny">${esc([q.supplier, q.po, q.location].filter(Boolean).join(' · '))}</div></div>
        ${P.can.edit ? `<select data-eq="${esc(q.id)}" aria-label="${tr`Stare`}">${Object.entries(EST).map(([k, v]) => `<option value="${k}" ${q.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>` : `<span class="chip ${EST[q.status][1]}">${EST[q.status][0]}</span>`}
      </div>`).join('')}</div>`).join('') || `<div class="card mt"><p class="small" style="margin:0">${tr`Niciun echipament încă.`}</p></div>`}`;
  $$('[data-eq]', box).forEach((sel) => sel.onchange = async () => {
    const q = P.equipment.find((x) => x.id === sel.dataset.eq);
    const x = await rpc('equipment_set', { p_session: s.session, p_slug: d.event.slug, p_eq: { id: q.id, quantity: q.quantity, status: sel.value } });
    toast(x.ok ? tr('Salvat.') : errText(x), x.ok ? 'ok' : 'bad');
  });
  const nw = $('#eq-new', box);
  if (nw) nw.onclick = () => modal(`<h3>${tr`Echipament`}</h3>
    <label for="eq-n">${tr`Ce`}</label><input id="eq-n" maxlength="120" placeholder="${tr`Ex: Frigider bar`}">
    <div class="field-row"><div><label for="eq-c">${tr`Categoria`}</label><input id="eq-c" list="eq-cl" maxlength="60"><datalist id="eq-cl">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div>
      <div><label for="eq-q">${tr`Câte`}</label><input id="eq-q" type="number" min="1" value="1"></div></div>
    <label for="eq-o">${tr`Comanda`}</label><select id="eq-o"><option value="">${tr`fără comandă`}</option>${P.orders.map((o) => `<option value="${esc(o.id)}">${esc(o.number)} · ${esc(o.supplier)}</option>`).join('')}</select>
    <label for="eq-l">${tr`Unde stă`}</label><input id="eq-l" maxlength="120">
    <button class="btn primary block mt" id="eq-go">${tr`Adaugă`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#eq-go', m).onclick = async () => {
      const x = await rpc('equipment_set', { p_session: s.session, p_slug: d.event.slug, p_eq: { name: $('#eq-n', m).value, category: $('#eq-c', m).value, quantity: $('#eq-q', m).value, po: $('#eq-o', m).value, location: $('#eq-l', m).value } });
      if (!x.ok) return toast(errText(x), 'bad');
      close(); reload();
    };
  });
}
