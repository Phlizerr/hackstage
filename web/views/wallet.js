import { rpc, getSession, esc, eur, eurc, pct, ro, fmtWhen, fmtTime, deviceToken, ticketPayload, currentWindow, qrSvg, toast, errText, modal, evStyle, $, tr, lang } from '../lib.js';

const dobRo = (d) => (d ? d.split('-').reverse().join(lang === 'en' ? '/' : '.') : ''); // 12.04.2000 · 12/04/2000

export async function render(root, _params, ctx) {
  const token = deviceToken();
  root.innerHTML = `
    <div class="wrap page"><div class="narrow">
      <div class="row between"><h1 style="margin:0">${tr`Biletele mele`}</h1>${tr`<span id="offline"></span><a class="btn small" href="#/cont">Contul meu</a>`}</div>
      <div id="list" class="mt"><div class="card small">${tr`Se încarcă…`}</div></div>
      <div id="orders"></div>
      <div id="sold"></div>
    </div></div>`;
  const list = $('#list', root);
  let tickets = [], books = {}, lastSig = '';
  const shown = new Map(); // id -> window drawn
  // A copy of the last wallet stays on this phone, so tickets still open at a gate with no signal.
  const cacheKey = `nt_wallet:${token}`;
  const marketOf = (t) => { const b = books[t.event.slug]; return b && b.types ? b.types.find((x) => x.id === t.type_id) : null; };

  async function load() {
    let r = await rpc('my_tickets', { p_token: token });
    const off = $('#offline', root);
    if (r.ok) {
      localStorage.setItem(cacheKey, JSON.stringify({ tickets: r.tickets, sold: r.sold, orders: r.orders, at: new Date().toISOString() }));
      if (off) off.innerHTML = '';
      // market context for tickets on resale (cheapest competing listing, best waiting buyer)
      const slugs = [...new Set(r.tickets.filter((t) => t.listing).map((t) => t.event.slug))];
      const fetched = await Promise.all(slugs.map((s) => rpc('resale_book', { p_slug: s, p_token: token, p_session: getSession() })));
      books = Object.fromEntries(slugs.map((s, i) => [s, fetched[i]]));
    } else {
      const cached = r.error === 'network' && JSON.parse(localStorage.getItem(cacheKey) || 'null');
      if (!cached) { if (!tickets.length) list.innerHTML = `<div class="card">${esc(errText(r))}</div>`; return; }
      r = { ok: true, tickets: cached.tickets, sold: cached.sold, orders: cached.orders || [] };
      if (off) off.innerHTML = `<span class="chip">${tr`Offline · actualizat la ${esc(fmtTime(cached.at).slice(0, 5))}`}</span>`;
    }
    if (!ctx.alive) return;
    tickets = r.tickets;
    const sig = JSON.stringify(tickets.map((t) => { const m = marketOf(t); return [t.id, t.version, t.status, t.listing && t.listing.price, m && m.cheapest, m && m.best_bid]; }));
    if (sig !== lastSig) { lastSig = sig; shown.clear(); draw(); }
    drawOrders(r.orders || []);
    drawSold(r.sold);
  }

  function listedNote(t) {
    const m = marketOf(t), p = t.listing.price;
    if (!m) return '';
    const lead = !m.cheapest ? tr('Ești singurul anunț din categorie.') : m.cheapest > p ? tr('Ești cel mai ieftin anunț din categorie.')
      : m.cheapest === p ? tr('Mai e un anunț la același preț: are prioritate cine a listat primul.') : tr`Există anunțuri mai ieftine, de la ${eur(m.cheapest)}.`;
    return `${lead}${m.best_bid ? tr` Cea mai bună cerere: ${eur(m.best_bid)}.` : ''}`;
  }

  function draw() {
    if (!tickets.length) {
      list.innerHTML = `<div class="card center mt"><h3>${tr`Încă nu ai bilete`}</h3>
        <p class="small">${tr`Biletele cumpărate de pe acest telefon apar aici, gata de scanat la intrare.`}</p>
        <a class="btn primary mt" href="#/">${tr`Vezi evenimentele`}</a></div>`;
      return;
    }
    list.innerHTML = tickets.map((t) => {
      const L = t.listing;
      const status = t.status === 'checked_in' ? `<span class="chip ok">${tr`Intrat ${esc(fmtTime(t.checked_in_at))}`}</span>`
        : t.status === 'listed' ? `<span class="chip warn">${tr`La revânzare`}</span>` : '';
      return `
      <article class="ticket mt" data-id="${t.id}" style="${evStyle(t.event)}">
        <div class="tb"><div class="row between" style="align-items:flex-start"><div class="ttl grow">${esc(t.event.name)}</div>${status}</div>
          <div class="m">${esc(fmtWhen(t.event.starts_at, t.event.ends_at))} · ${esc(t.event.venue || '')}</div></div>
        <div class="tbody">
          <div class="qr ${t.status !== 'valid' ? 'dim' : ''}" id="qr-${t.id}">
            ${t.status === 'listed' ? `<div class="over">${tr`Codul e blocat cât timp biletul e la revânzare`}</div>` : ''}
            ${t.status === 'checked_in' ? `<div class="over">${tr`Bilet folosit la intrare`}</div>` : ''}
          </div>
          ${t.status === 'valid' ? `<p class="live">${tr`Bilet activ`}</p>` : ''}
          <div class="perf"></div>
          <dl class="kv"><dt>${tr`Nume`}</dt><dd>${esc(t.holder)}</dd>
            ${t.dob ? `<dt>${tr`Data nașterii`}</dt><dd>${esc(dobRo(t.dob))}</dd>` : ''}
            <dt>${tr`Bilet`}</dt><dd>${esc(t.type)}</dd><dt>${tr`Preț`}</dt><dd>${eur(t.face_value)}</dd>
            <dt>${tr`Serie`}</dt><dd class="mono">${esc(t.serial)} · v${t.version}</dd></dl>
          ${L ? `<div class="well mt">
              <div class="row between">${tr`<b>La revânzare cu ${eur(L.price)}</b><span class="chip warn">Activ</span>`}</div>
              <p class="small" style="margin:6px 0 10px">${esc(listedNote(t))}</p>
              <div class="row"><button class="btn small" data-reprice="${t.id}">${tr`Modifică prețul`}</button>
                <button class="btn small ghost" data-withdraw="${L.id}">${tr`Retrage`}</button></div></div>`
            : t.status === 'valid' && t.event.resale_enabled !== false ? `<button class="btn block mt" data-sell="${t.id}">${tr`Revinde`}</button>` : ''}
        </div>
      </article>`;
    }).join('');
    list.querySelectorAll('[data-sell]').forEach((b) => b.onclick = () => priceSheet(tickets.find((t) => t.id === b.dataset.sell), null, load));
    list.querySelectorAll('[data-reprice]').forEach((b) => b.onclick = () => { const t = tickets.find((x) => x.id === b.dataset.reprice); priceSheet(t, t.listing, load); });
    list.querySelectorAll('[data-withdraw]').forEach((b) => b.onclick = async () => {
      const r = await rpc('resale_withdraw', { p_token: token, p_listing: b.dataset.withdraw });
      toast(r.ok ? tr('Biletul a fost retras de la revânzare. Codul QR e din nou activ.') : errText(r), r.ok ? 'ok' : 'bad'); load();
    });
    tickQr();
  }

  function drawOrders(orders) {
    const box = $('#orders', root);
    if (!orders.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<h2>${tr`Cereri de cumpărare`}</h2>` + orders.map((o) => {
      const open = o.status === 'open';
      return `<div class="card"><div class="row between"><b>${esc(o.event)} · ${esc(o.type)}</b>
          <span class="chip ${open ? 'warn' : 'ok'}">${open ? tr('Activă') : tr('Îndeplinită')}</span></div>
        <p class="small" style="margin:6px 0">${open
          ? tr`Până la ${eur(o.max_price)} · ${ro(o.qty - o.filled, 'bilet', 'bilete')} de primit${o.filled ? ` · ${ro(o.filled, 'bilet primit', 'bilete primite')}` : ''}. Nu ai plătit nimic încă: cardul se debitează doar când se potrivește un anunț.`
          : tr`Ai primit ${ro(o.filled, 'bilet', 'bilete')}, cu cod nou pe numele tău. ${o.filled === 1 ? tr('Îl găsești') : tr('Le găsești')} mai sus.`}</p>
        ${open ? `<button class="btn small" data-ocancel="${o.id}">${tr`Retrage cererea`}</button>` : ''}
        ${open ? `<a class="btn small ghost" href="#/resale/${esc(o.slug)}">${tr`Vezi piața`}</a>` : ''}</div>`;
    }).join('');
    box.querySelectorAll('[data-ocancel]').forEach((b) => b.onclick = async () => {
      const r = await rpc('resale_order_cancel', { p_token: token, p_order: b.dataset.ocancel, p_session: getSession() });
      toast(r.ok ? tr('Cererea a fost retrasă.') : errText(r), r.ok ? 'ok' : 'bad'); load();
    });
  }

  function drawSold(sold) {
    const box = $('#sold', root);
    if (!sold || !sold.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<h2>${tr`Vândute`}</h2>` + sold.map((s) => `
      <div class="card"><div class="row between">${tr`<b>${esc(s.event)} · ${esc(s.type)}</b><span class="chip ok">Vândut</span>`}</div>
        <div class="mt">
          <div class="sumline">${tr`<span>Preț de vânzare</span><span class="num">${eur(s.final_price)}</span>`}</div>
          <div class="sumline small">${tr`<span>Comision organizator</span><span class="num">− ${eurc(s.fee_org)}</span>`}</div>
          <div class="sumline small">${tr`<span>Comision platformă</span><span class="num">− ${eurc(s.fee_platform)}</span>`}</div>
          <div class="sumline total">${tr`<span>Primești</span><span class="num">${eurc(s.seller_payout)}</span>`}</div></div>
        <p class="small" style="margin:8px 0 0">${tr`Plata: în contul tău bancar (IBAN), la câteva zile după eveniment.`}</p>
        <p class="tiny">${tr`Biletul ${esc(s.serial)} are acum un cod nou, pe numele cumpărătorului. Codul tău vechi nu mai deschide poarta.`}</p></div>`).join('');
  }

  async function tickQr() {
    const win = currentWindow();
    for (const t of tickets) {
      if (t.status !== 'valid') {
        if (!shown.has(t.id)) {
          const el = $(`#qr-${t.id}`, root);
          if (el) { el.insertAdjacentHTML('afterbegin', qrSvg(`NT1.${t.id}.blocked`)); shown.set(t.id, -1); }
        }
        continue;
      }
      if (shown.get(t.id) !== win) {
        const payload = await ticketPayload(t);
        const el = $(`#qr-${t.id}`, root);
        if (el) { el.innerHTML = qrSvg(payload); shown.set(t.id, win); }
      }
    }
  }

  await load();
  ctx.interval(tickQr, 1000);
  ctx.interval(load, 4000);
}

// Sell sheet (new listing) or reprice sheet (existing listing), with live market context and payout.
// Shared by the wallet ("Revinde") and the resale market ("Vinde"); onDone refreshes whichever page opened it.
export async function priceSheet(t, listing = null, onDone = () => {}) {
  const token = deviceToken();
  const book = await rpc('resale_book', { p_slug: t.event.slug, p_token: token, p_session: getSession() });
  if (!book.ok) { toast(errText(book), 'bad'); return; }
  if (!book.enabled || book.closed) { toast(errText({ error: book.closed ? 'resale_closed' : 'resale_disabled' }), 'bad'); return; }
  const m = book.types.find((x) => x.id === t.type_id);
  const cap = m.cap, fo = Number(book.fee_org_pct), fp = Number(book.fee_platform_pct);
  const suggest = listing ? listing.price : m.best_bid ? m.best_bid : m.cheapest ? Math.max(1, Math.min(cap, m.cheapest - 1)) : Math.min(cap, m.official);
  modal(`
    <h3>${listing ? tr('Modifică prețul') : tr('Revinde')} · ${esc(t.type)}</h3>
    <div class="row" style="gap:6px">${tr`<span class="chip">oficial ${eur(m.official)}</span><span class="chip">max ${eur(cap)}</span>`}</div>
    <div class="well mt">
      <div class="sumline small">${tr`<span>Cel mai ieftin anunț acum</span><span class="num">${m.cheapest ? eur(m.cheapest) : '—'}</span>`}</div>
      <div class="sumline small">${tr`<span>Cea mai bună cerere</span><span class="num">${m.best_bid ? `${eur(m.best_bid)} · ${ro(m.waiting, 'bilet', 'bilete')}` : '—'}</span>`}</div>
    </div>
    <label for="rp">${tr`Prețul tău (€)`}</label><input id="rp" type="number" inputmode="numeric" min="1" max="${cap}" value="${suggest}" />
    <p class="tiny" id="rp-hint" style="margin:6px 0 0"></p>
    <div class="well mt" id="rp-sum"></div>
    <button class="btn primary block mt" id="go"></button>
    <button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (mm, close) => {
    const upd = () => {
      const p = parseInt($('#rp', mm).value, 10) || 0;
      const ok = p >= 1 && p <= cap;
      const instant = ok && m.best_bid && p <= m.best_bid;
      const sale = instant ? Math.min(m.best_bid, cap) : p;
      // fees in cents, rounded like the server (half up), so the preview matches the payout to the cent
      const foc = Math.round(sale * fo), fpc = Math.round(sale * fp);
      $('#rp-hint', mm).textContent = !ok ? tr`Prețul trebuie să fie între 1 € și ${eur(cap)}.`
        : instant ? tr`Se vinde imediat, cu ${eur(sale)}: un cumpărător așteaptă la acest preț.`
        : !m.cheapest ? tr('Vei fi primul anunț din categorie. Se vinde când cineva cumpără la prețul tău.')
        : p < m.cheapest ? tr('Vei fi cel mai ieftin anunț din categorie.')
        : p === m.cheapest ? tr('La același preț cu alt anunț: are prioritate cine a listat primul.')
        : tr`Există anunțuri mai ieftine, de la ${eur(m.cheapest)}. Se vinde după ele, la prețul tău.`;
      $('#rp-sum', mm).innerHTML = ok ? `
        <div class="sumline"><span>${instant ? tr('Preț de vânzare') : tr('Dacă se vinde cu')}</span><span class="num">${eur(sale)}</span></div>
        <div class="sumline small">${tr`<span>Comision organizator ${pct(fo)}</span><span class="num">− ${eurc(foc / 100)}</span>`}</div>
        <div class="sumline small">${tr`<span>Comision platformă ${pct(fp)}</span><span class="num">− ${eurc(fpc / 100)}</span>`}</div>
        <div class="sumline total">${tr`<span>Primești</span><span class="num">${eurc((sale * 100 - foc - fpc) / 100)}</span>`}</div>
        <p class="tiny" style="margin:8px 0 0">${tr`Banii ajung în contul tău bancar (IBAN) la câteva zile după eveniment. Până atunci îi păstrează procesatorul de plăți, ca să poată fi returnați cumpărătorului dacă evenimentul se anulează.`}</p>` : '<span class="small">—</span>';
      const go = $('#go', mm);
      go.disabled = !ok;
      go.textContent = instant ? tr`Vinde acum cu ${eur(sale)}` : listing ? tr`Salvează prețul de ${eur(p || 0)}` : tr`Pune la revânzare cu ${eur(p || 0)}`;
    };
    $('#rp', mm).oninput = upd; upd();
    $('#go', mm).onclick = async (e) => {
      e.target.disabled = true;
      const p = parseInt($('#rp', mm).value, 10);
      const r = listing ? await rpc('resale_reprice', { p_token: token, p_listing: listing.id, p_price: p })
        : await rpc('resale_offer', { p_token: token, p_ticket: t.id, p_price: p });
      e.target.disabled = false;
      if (!r.ok) { toast(errText(r), 'bad'); return; }
      close();
      toast(r.sold ? tr`Vândut cu ${eur(r.price)}. Primești ${eurc(r.payout)} după eveniment.` : listing ? tr`Prețul e acum ${eur(p)}.` : tr('Biletul e la revânzare. Codul QR rămâne blocat cât timp e listat.'), 'ok');
      onDone();
    };
  });
}
