// "Revânzare": a tab of its own. #/resale lists every event's resale market; #/resale/<slug> is one event's market.
// Written for someone who has never used a resale site: every screen says what it is, what happens next and what it costs.
import { rpc, frontDoor, humanToken, getSession, esc, eur, ro, num, deviceToken, toast, errText, modal, dayMonth, evStyle, ICON, $, tr, LOCALE } from '../lib.js';
import { signInForm } from './signin.js';
import { priceSheet } from './wallet.js';

const mult = (pct) => (Number(pct) === 100 ? tr('prețul oficial') : tr`${(Number(pct) / 100).toLocaleString(LOCALE)} × prețul oficial`);

// Questions a first-time buyer or seller asks, answered in one or two sentences each.
const FAQ = [
  [tr('Ce este revânzarea?'), tr('Locul oficial unde fanii care nu mai pot ajunge își vând biletele altor fani. Totul se face aici, în platformă, nu pe grupuri sau site-uri necunoscute.')],
  [tr('Cât plătesc?'), tr('Exact prețul afișat, fără taxe în plus. Comisioanele le plătește vânzătorul. Prețul are un plafon: cel mult de 1,5 ori prețul oficial, iar organizatorul îl poate coborî.')],
  [tr('Ce este o cerere?'), tr('Dacă biletele sunt prea scumpe sau nu există, spui cât ești dispus să dai, de exemplu „cel mult 200 €”. Când cineva vinde la prețul ăsta sau mai ieftin, biletul e cumpărat automat pentru tine. Până atunci nu plătești nimic și poți anula oricând din Biletele mele.')],
  [tr('Dacă mai mulți fani așteaptă același bilet?'), tr('Primul servit e cel care oferă mai mult. La aceeași sumă, cel care a cerut primul.')],
  [tr('De unde știu că biletul e bun?'), tr('La fiecare vânzare biletul e reemis: primești un cod nou, pe numele tău, iar codul vechi al vânzătorului nu mai merge la poartă. Un bilet nu poate fi vândut de două ori.')],
  [tr('Cum îmi vând biletul?'), tr('Apeși „Vinde” în piața evenimentului (sau „Revinde” pe bilet, în Biletele mele) și alegi prețul. Vezi pe loc cât primești după comisioane. Banii ajung în contul tău bancar la câteva zile după eveniment.')],
  [tr('Dacă evenimentul se anulează?'), tr('Cumpărătorul primește banii înapoi. De aceea vânzătorul e plătit abia după eveniment.')],
  [tr('Până când pot cumpăra sau vinde?'), tr('Revânzarea se închide cu 2 ore înainte de start, ca biletele să nu-și schimbe proprietarul chiar la porți.')],
];
const faq = () => `<h2>${tr`Întrebări frecvente`}</h2><div class="card faq">${FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>`;


const sellCard = (title, text) => `<div class="card mt">
  <h3>${title}</h3><p class="small" style="margin-bottom:0">${text}</p>
  <a class="btn block mt" href="#/wallet">${tr`Vinde din Biletele mele`}</a></div>`;

export async function render(root, [slug], ctx) {
  return slug ? market(root, slug, ctx) : hub(root, ctx);
}

// ---------------------------------------------------------------- #/resale: every event with a resale market
async function hub(root, ctx) {
  root.innerHTML = `
    <div class="wrap page"><div class="narrow">
      <h1>${tr`Revânzare`}</h1>
      <p class="lead" style="margin-top:0">${tr`Bilete de la fani care nu mai pot ajunge. Le cumperi aici, în siguranță, la un preț plafonat.`}</p>
      <div class="card mt">
        <ol class="steps" style="margin-bottom:-18px">
          <li>${tr`<b>Alegi un bilet.</b> De la alți fani, începând cu cel mai ieftin. Niciunul la prețul tău? Lași o cerere și îl primești automat.`}</li>
          <li>${tr`<b>Plătești prețul afișat.</b> Fără taxe în plus și niciodată peste plafonul pus de organizator.`}</li>
          <li>${tr`<b>Primești un bilet nou.</b> Pe numele tău, în Biletele mele. Biletul vânzătorului se anulează.`}</li>
        </ol>
      </div>
      <h2>${tr`Alege evenimentul`}</h2>
      <div class="elist one" id="evs"><div class="small">${tr`Se încarcă…`}</div></div>
      ${sellCard(tr('Ai un bilet pe care nu-l mai folosești?'), tr('Pune-l în vânzare din Biletele mele. Alegi prețul, vezi exact cât primești, iar banii vin în contul tău după eveniment.'))}
      ${faq()}
    </div></div>`;

  const draw = async () => {
    const events = await rpc('public_home');
    if (!ctx.alive) return;
    if (!Array.isArray(events)) { $('#evs', root).innerHTML = `<div class="card"><p class="small" style="margin:0">${tr`Evenimentele nu s-au încărcat. Verifică conexiunea și încearcă din nou.`}</p></div>`; return; }
    const upcoming = events.filter((e) => !e.starts_at || Date.parse(e.ends_at || e.starts_at) > Date.now() - 864e5);
    const token = deviceToken();
    const books = await Promise.all(upcoming.map((e) => rpc('resale_book', { p_slug: e.slug, p_token: token, p_session: getSession() })));
    if (!ctx.alive) return;
    $('#evs', root).innerHTML = upcoming.map((e, i) => {
      const b = books[i];
      const dm = dayMonth(e.starts_at);
      let line, has = false;
      if (!b.ok || !b.enabled) line = tr('Fără revânzare la acest eveniment');
      else if (b.closed) line = tr('Revânzarea s-a închis');
      else {
        const listed = b.types.reduce((s, t) => s + (t.cheapest ? Number(t.listed) - Number(t.mine_listed) : 0), 0);
        const prices = b.types.filter((t) => t.cheapest && !t.addon).map((t) => t.cheapest);
        const from = prices.length ? Math.min(...prices) : Math.min(...b.types.filter((t) => t.cheapest).map((t) => t.cheapest));
        const waiting = b.types.reduce((s, t) => s + Number(t.waiting || 0), 0);
        line = listed > 0 ? tr`${ro(listed, 'bilet', 'bilete')} de vânzare · de la <b>${eur(from)}</b>`
          : tr`Niciun bilet acum${waiting ? ` · ${ro(waiting, 'bilet căutat', 'bilete căutate')}` : ''} · poți lăsa o cerere`;
        has = listed > 0;
      }
      return `<a class="erow" href="#/resale/${esc(e.slug)}" style="${evStyle(e)}">
        <div class="dtile"><b>${esc(dm.d)}</b><span>${esc(dm.m)}</span></div>
        <div class="grow"><h3>${esc(e.name)}</h3><div class="m">${esc(e.venue || '')}</div><div class="p" style="font-weight:500${has ? ';color:var(--ok-ink)' : ''}">${line}</div></div>
        ${ICON.arrow}</a>`;
    }).join('') || `<div class="card"><p class="small" style="margin:0">${tr`Niciun eveniment acum.`}</p></div>`;
  };
  await draw();
  ctx.interval(draw, 8000);
}

// ---------------------------------------------------------------- #/resale/<slug>: one event's market
// Big events sell resale only to signed-in fans: ask for the account inside the same sheet, then carry on.
function ensureAccount(book) {
  if (!book.requires_account || getSession()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    const close = modal(`<div id="acct-box"></div><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m) => {
      signInForm($('#acct-box', m), { title: tr('Intră în cont ca să cumperi'), lead: tr('La acest eveniment cumperi doar cu un cont verificat. Primești un cod pe email, fără parolă.'),
        onDone: () => { done = true; close(); resolve(true); } });
    });
    const bgs = document.querySelectorAll('.modal-bg');
    const bg = bgs[bgs.length - 1];
    if (bg) new MutationObserver((_, obs) => { if (!document.body.contains(bg)) { obs.disconnect(); if (!done) resolve(false); } }).observe(document.body, { childList: true });
  });
}

const buyerFields = () => `
  <label for="nm">${tr`Nume și prenume (apare pe bilet)`}</label><input id="nm" autocomplete="name" placeholder="${tr`Andrei Popescu`}" />
  <label for="dob">${tr`Data nașterii`}</label><input id="dob" type="date" autocomplete="bday" max="${new Date().toISOString().slice(0, 10)}" />
  <label for="cc">${tr`Card · plată simulată`}</label><input id="cc" inputmode="numeric" class="mono" value="4242 4242 4242 4242" />`;
const buyerCheck = (m) => {
  if ($('#nm', m).value.trim().length < 2) { toast(errText({ error: 'name_required' }), 'bad'); $('#nm', m).focus(); return false; }
  if (!$('#dob', m).value) { toast(tr('Completează data nașterii.'), 'bad'); $('#dob', m).focus(); return false; }
  return true;
};

// The market reads top to bottom: who sells and who buys, then the two actions right under the list they act on
// (buy from the sellers, sell to the buyers), then one quiet line for a buy order at your own price.
async function market(root, slug, ctx) {
  const token = deviceToken();
  const evr = await rpc('public_event', { p_slug: slug });
  const ev = evr.ok ? evr.event : { name: '', max_per_person: 4 };
  root.innerHTML = `
    <div class="wrap page"><div class="narrow">
      <a class="back" href="#/resale">${tr`${ICON.back} Revânzare`}</a>
      <h1>${esc(ev.name || tr('Eveniment'))}</h1>
      <p class="small" id="lead" style="margin-top:0"></p>
      <div id="body" class="mt"></div>
      ${faq()}
      <p class="center mt"><a class="link small" href="#/e/${esc(slug)}">${tr`Pagina evenimentului`}</a></p>
    </div></div>`;
  let book = null, sel = null, seen = '';

  // one side of the book: up to 6 price levels, the best one outlined, then how many more there are
  const side = (levels, cls, total, emptyText, moreText) => {
    if (!levels.length) return `<div class="lvl empty"><span class="tiny">${emptyText}</span></div>`;
    const shown = levels.slice(0, 6);
    const more = total - shown.reduce((a, x) => a + Number(x.n), 0);
    return shown.map((x, i) => `<div class="lvl ${cls}${i === 0 ? ' best' : ''}"><span class="num"><b>${eur(x.price)}</b></span>
        <span class="tiny">${ro(Number(x.n), 'bilet', 'bilete')}</span></div>`).join('')
      + (more > 0 ? `<p class="tiny lvl-more">${tr`+ încă ${num(more)}, ${moreText}`}</p>` : '');
  };

  function draw() {
    const body = $('#body', root);
    $('#lead', root).textContent = tr`Bilete de la alți fani, la cel mult ${mult(book.cap_pct)}.`;
    if (!book.enabled || book.closed) {
      body.innerHTML = `<div class="card center"><h3>${book.closed ? tr('Revânzarea s-a închis') : tr('Fără revânzare la acest eveniment')}</h3>
        <p class="small">${book.closed ? tr('Revânzarea se închide cu 2 ore înainte de start, ca biletele să nu-și schimbe proprietarul chiar la porți.') : tr('Organizatorul a oprit revânzarea pentru acest eveniment.')}</p>
        <a class="btn mt" href="#/resale">${tr`Alte evenimente`}</a></div>`;
      return;
    }
    const types = book.types;
    if (!sel || !types.find((x) => x.id === sel)) sel = (types.find((x) => x.cheapest && !x.addon) || types.find((x) => x.cheapest) || types.find((x) => !x.addon) || types[0]).id;
    const t = types.find((x) => x.id === sel);
    const strip0 = $('#cats', root), keepX = strip0 ? strip0.scrollLeft : 0;   // keep the category strip where the fan left it
    const mine = [t.mine_listed ? ro(Number(t.mine_listed), 'bilet la vânzare', 'bilete la vânzare') : '',
      t.my_orders ? tr`o cerere pentru ${ro(Number(t.my_orders), 'bilet', 'bilete')}` : ''].filter(Boolean);
    body.innerHTML = `
      ${types.length > 1 ? `<div class="tabs" id="cats" style="margin-top:0">${types.map((x) => `<button data-t="${x.id}" class="${x.id === sel ? 'on' : ''}">${esc(x.name)}</button>`).join('')}</div>` : ''}
      <div class="card">
        <div class="row between"><h3 style="margin:0">${esc(t.name)}</h3><span class="chip">${tr`oficial ${eur(t.official)}`}</span></div>
        <div class="book mt">
          <div><h4>${tr`De vânzare`}</h4>${side(t.ladder, 'ask', Number(t.listed) - Number(t.mine_listed), tr('Niciun bilet acum'), tr('mai scumpe'))}</div>
          <div><h4>${tr`Se caută`}</h4>${side(t.bids, 'bid', Number(t.waiting), tr('Nicio cerere acum'), tr('mai ieftine'))}</div>
        </div>
        <div class="book acts">
          <div>${t.cheapest
            ? `<button class="btn primary block" id="buy-now">${tr`Cumpără · ${eur(t.cheapest)}`}</button><p class="tiny">${tr`cel mai ieftin bilet`}</p>`
            : `<button class="btn primary block" id="place">${tr`Lasă o cerere`}</button><p class="tiny">${tr`îl primești automat`}</p>`}</div>
          <div><button class="btn block" id="sell">${t.best_bid ? tr`Vinde · ${eur(t.best_bid)}` : tr('Vinde biletul')}</button>
            <p class="tiny">${t.best_bid ? tr('sau alegi tu prețul') : tr('alegi tu prețul')}</p></div>
        </div>
        ${t.cheapest ? `<button class="btn ghost block small" id="place" style="margin-top:6px">${tr`Prea scump? Lasă o cerere cu prețul tău`}</button>` : ''}
        ${mine.length ? `<div class="note mt">${tr`Ai aici ${mine.join(tr(' și '))}. <a class="link" href="#/wallet">Biletele mele</a>`}</div>` : ''}
        ${t.last.length ? `<p class="tiny" style="margin:12px 0 0">${tr`Vândute recent: ${t.last.map((p) => eur(p)).join(' · ')}`}</p>` : ''}
      </div>
      <p class="tiny" style="margin:10px 4px 0">${tr`Plătești exact prețul afișat: comisioanele (organizator ${num(book.fee_org_pct)}%, platformă ${num(book.fee_platform_pct)}%)
        le plătește vânzătorul. Nimeni nu poate cere peste ${eur(t.cap)} pe acest bilet. La fiecare vânzare biletul primește un cod nou, pe numele cumpărătorului.`}</p>`;
    const strip = $('#cats', root);
    root.querySelectorAll('#cats button').forEach((b) => b.onclick = () => { sel = b.dataset.t; draw(); });
    if (strip) strip.scrollLeft = keepX;
    const bn = $('#buy-now', root); if (bn) bn.onclick = () => buyNow(t);
    $('#place', root).onclick = () => placeOrder(t);
    $('#sell', root).onclick = () => sell(t);
  }

  async function load() {
    const r = await rpc('resale_book', { p_slug: slug, p_token: token, p_session: getSession() });
    if (!ctx.alive) return;
    if (!r.ok) { $('#body', root).innerHTML = `<div class="card">${esc(errText(r))}</div>`; return; }
    // redraw only when the market changed, so the page doesn't jump while someone is reading it
    const sig = JSON.stringify({ ...r, server_now: 0 });
    book = r;
    if (sig !== seen && !document.querySelector('.modal-bg')) { seen = sig; draw(); }
  }

  // "Vinde": one of your tickets for this event (the category on screen first), then the same sheet as in Biletele mele
  async function sell(t) {
    const r = await rpc('my_tickets', { p_token: token });
    if (!r.ok) { toast(errText(r), 'bad'); return; }
    const mine = r.tickets.filter((k) => k.event.slug === slug && (k.status === 'valid' || k.listing))
      .sort((a, b) => (b.type_id === t.id) - (a.type_id === t.id));
    if (!mine.length) {
      modal(`<h3>${tr`Nu ai bilete la acest eveniment`}</h3>
        <p class="small">${tr`Poți vinde un bilet cumpărat de pe acest telefon. Îl găsești în Biletele mele, unde apare și butonul „Revinde”.`}</p>
        <a class="btn block mt" href="#/wallet" data-close>${tr`Deschide Biletele mele`}</a>
        <button class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`);
      return;
    }
    const open = (k) => priceSheet(k, k.listing || null, load);
    if (mine.length === 1) { open(mine[0]); return; }
    modal(`<h3>${tr`Ce bilet vinzi?`}</h3>
      <div class="passes mt">${mine.map((k) => `<button class="pass" data-pick="${k.id}">
        <div class="grow"><div class="n">${esc(k.type)}</div>
          <div class="d"><span class="mono">${esc(k.serial)}</span>${k.listing ? tr` · la vânzare cu ${eur(k.listing.price)}` : ''}</div></div>
        <div class="pr">${eur(k.face_value)}</div></button>`).join('')}</div>
      <button class="btn ghost block mt" data-close>${tr`Anulează`}</button>`, (m, close) => {
      m.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => { close(); open(mine.find((k) => k.id === b.dataset.pick)); });
    });
  }

  async function buyNow(t) {
    if (!(await ensureAccount(book))) return;
    const price = t.cheapest;
    modal(`
      <h3>${tr`Cumperi 1 bilet · ${esc(t.name)}`}</h3>
      <div class="well mt"><div class="sumline total" style="border:0;margin:0;padding:0">${tr`<span>De plată</span><span class="num">${eur(price)}</span>`}</div>
        <div class="tiny" style="margin-top:4px">${tr`Prețul final, fără taxe în plus. Primești imediat un bilet nou, pe numele tău, în Biletele mele.`}</div></div>
      ${buyerFields()}
      <button class="btn primary block mt" id="pay">${tr`Plătește ${eur(price)}`}</button>
      <button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#pay', m).onclick = async (e) => {
        if (!buyerCheck(m)) return;
        e.target.disabled = true; e.target.textContent = tr('Se procesează…');
        const turnstile = await humanToken('buy');
        const r = await frontDoor('order', { slug, type: t.id, max: price, qty: 1, now: true, token, turnstile,
          name: $('#nm', m).value, dob: $('#dob', m).value, card: $('#cc', m).value });
        e.target.disabled = false; e.target.textContent = tr`Plătește ${eur(price)}`;
        if (!r.ok) { toast(errText(r), 'bad'); return; }
        close();
        if (r.filled > 0) { toast(tr`Biletul e al tău, cu ${eur(r.fills[0])}. Îl găsești în Biletele mele, cu cod nou.`, 'ok'); setTimeout(() => { location.hash = '#/wallet'; }, 1200); }
        else { toast(r.cheapest_now ? tr`Biletul tocmai a fost cumpărat de altcineva. Cel mai ieftin acum: ${eur(r.cheapest_now)}.` : tr('Biletul tocmai a fost cumpărat de altcineva.'), 'bad'); load(); }
      };
    });
  }

  async function placeOrder(t) {
    if (!(await ensureAccount(book))) return;
    const start = t.cheapest ? Math.max(1, Math.min(t.cap, t.cheapest - 5)) : Math.min(t.cap, t.official);
    const qtyMax = Math.max(1, ev.max_per_person || 4);
    modal(`
      <h3>${tr`Cerere · ${esc(t.name)}`}</h3>
      <p class="small" style="margin-top:0">${tr`Spune cât ești dispus să dai pe un bilet. Când cineva vinde la prețul ăsta sau mai ieftin, biletul e cumpărat automat pentru tine. Nu plătești niciodată mai mult decât suma aleasă.`}</p>
      <div class="field-row"><div><label for="mx">${tr`Cel mult, pe bilet (€)`}</label><input id="mx" type="number" inputmode="numeric" min="1" max="${t.cap}" value="${start}" /></div>
        <div><label for="qty">${tr`Câte bilete`}</label><select id="qty">${Array.from({ length: qtyMax }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}</select></div></div>
      <p class="tiny" id="mx-hint" style="margin:6px 0 0"></p>
      <div class="note mt">${tr`Acum nu plătești nimic: cardul e doar verificat și salvat. Plata se face automat când apare biletul, iar biletul trece pe numele tău abia după ce plata a reușit. Poți anula oricând din Biletele mele, până se închide revânzarea.`}</div>
      ${buyerFields()}
      <button class="btn primary block mt" id="go">${tr`Pune cererea`}</button>
      <button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      const hint = () => {
        const v = parseInt($('#mx', m).value, 10) || 0;
        $('#mx-hint', m).textContent = v > t.cap ? tr`Cel mult ${eur(t.cap)} pentru acest bilet: e plafonul stabilit de organizator.`
          : t.cheapest && v >= t.cheapest ? tr`Există deja un bilet la ${eur(t.cheapest)}: îl primești imediat, la ${eur(t.cheapest)}.`
          : t.best_bid ? tr`Alți fani așteaptă cu până la ${eur(t.best_bid)}. Cine oferă mai mult e servit primul.` : tr('Nimeni nu așteaptă încă: ești primul la rând.');
        $('#go', m).textContent = t.cheapest && v >= t.cheapest && v <= t.cap ? tr`Cumpără acum cu ${eur(t.cheapest)}` : tr('Pune cererea');
      };
      $('#mx', m).oninput = hint; hint();
      $('#go', m).onclick = async (e) => {
        if (!buyerCheck(m)) return;
        e.target.disabled = true;
        const turnstile = await humanToken('buy');
        const r = await frontDoor('order', { slug, type: t.id, max: parseInt($('#mx', m).value, 10), qty: parseInt($('#qty', m).value, 10), now: false,
          token, turnstile, name: $('#nm', m).value, dob: $('#dob', m).value, card: $('#cc', m).value });
        e.target.disabled = false;
        if (!r.ok) { toast(errText(r), 'bad'); return; }
        close();
        if (r.filled >= r.qty) { toast(tr`Gata: ${ro(r.filled, 'bilet cumpărat', 'bilete cumpărate')}. Le găsești în Biletele mele.`, 'ok'); setTimeout(() => { location.hash = '#/wallet'; }, 1200); }
        else toast(r.filled ? tr`${ro(r.filled, 'bilet cumpărat', 'bilete cumpărate')}; cererea pentru restul rămâne activă.` : tr('Cererea ta e activă. Când cineva vinde la prețul tău, biletul apare în Biletele mele.'), 'ok');
        load();
      };
    });
  }

  await load();
  ctx.interval(load, 4000);
}
