import { rpc, frontDoor, joinQueue, humanToken, signals, getSession, esc, eur, ro, num, fmtTime, fmtDate, mmss, now, deviceToken, toast, errText, coverHtml, ICON, FEATURED, $, tr, LOCALE } from '../lib.js';
import { signInForm } from './signin.js';

export async function render(root, [slug = FEATURED], ctx) {
  const token = deviceToken();
  root.innerHTML = `<div class="wrap page"><div class="cover lg" style="opacity:.25"></div></div>`;
  let [data, plan] = await Promise.all([rpc('public_event', { p_slug: slug }), rpc('public_sale_plan', { p_slug: slug })]);
  if (!data.ok) {
    root.innerHTML = `<div class="wrap page narrow"><a class="back" href="#/">${tr`${ICON.back} Evenimente`}</a>
      <div class="card center"><h3>${data.error === 'event_not_found' ? tr('Evenimentul nu mai există') : esc(errText(data))}</h3>
      <a class="btn mt" href="#/">${tr`Vezi evenimentele`}</a></div></div>`;
    return;
  }
  let ev = data.event;

  root.innerHTML = `
    <div class="wrap page">
      <a class="back" href="#/">${tr`${ICON.back} Evenimente`}</a>
      ${coverHtml(ev, 'lg')}
      <div class="narrow">
        <h1 class="sr">${esc(ev.name)}</h1>${ev.subtitle ? `<p class="lead mt" style="margin-bottom:0">${esc(ev.subtitle)}</p>` : ''}
        <div id="buy" class="card mt"></div>
        <a id="resale" class="erow mt" href="#/resale/${esc(slug)}" style="text-decoration:none"></a>
        <h2>${tr`Despre`}</h2>
        <p>${esc(ev.description || '')}</p>
        <div class="facts">
          <span class="chip">${tr`Bilet nominal`}</span>
          <span class="chip">${tr`Maximum ${ro(ev.max_per_person, 'bilet', 'bilete')} de persoană`}</span>
          <span class="chip">${tr`Prețul final, fără taxe adăugate`}</span>
          <span class="chip">${tr`Revânzare oficială, cu preț plafonat`}</span>
        </div>
      </div>
    </div>`;

  const buy = $('#buy', root);
  // When the buy card changes step, bring its top into view (the page may be scrolled down past a long pass list).
  const reveal = () => { const top = buy.getBoundingClientRect().top; if (top < 60 || top > innerHeight * 0.6) buy.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const holdKey = `hold:${slug}`;
  let selType = null, qty = 1, joining = false, lastState = null;

  const drawResale = () => {
    const n = data.resale_open;
    $('#resale', root).innerHTML = `<div class="grow"><h3>${tr`Bilete la revânzare`}</h3>
      <div class="m">${n ? tr`${ro(n, 'bilet', 'bilete')} de la alți fani` : tr('Niciun anunț acum. Poți lăsa o cerere și primești biletul automat.')}</div></div>${ICON.arrow}`;
  };
  drawResale();

  // a timed sale: how many are waiting, and the stock of each ticket type
  const waitingLine = () => (plan && plan.ok && plan.in_queue > 1 ? tr`${ro(plan.in_queue, 'persoană', 'persoane')} în sala de așteptare` : '');
  const stockLine = (t) => {
    const st = plan && plan.ok && plan.drop && plan.drop.stock[t.id];
    return st && st.of ? `<div class="stock"><div class="bar"><i style="width:${Math.round((st.left / st.of) * 100)}%"></i></div><span>${tr`mai sunt ${num(st.left)} din ${num(st.of)}`}</span></div>` : '';
  };
  ctx.interval(async () => {
    const [d, p] = await Promise.all([rpc('public_event', { p_slug: slug }), rpc('public_sale_plan', { p_slug: slug })]);
    if (!ctx.alive) return;
    if (p.ok) plan = p;
    if (d.ok) {
      // a new sale time (a timed sale starting again), or a ticket type the organizer planned that has just gone on sale
      const moved = d.event.golive_at !== ev.golive_at || d.types.map((t) => t.id).join() !== data.types.map((t) => t.id).join();
      data = d; ev = d.event; drawResale();
      // whoever is not in a queue or a checkout sees the new state; otherwise only the numbers move (stock, people waiting)
      if (lastState === 'join' && !joining && !sessionStorage.getItem(holdKey)) {
        if (moved) showJoin();
        else { const pl = $('#plist', buy); if (pl) pl.innerHTML = passList(false); }
      }
    }
    const w = $('#waiting', buy); if (w) w.textContent = waitingLine();
    const lq = $('#linenow', buy); if (lq) lq.textContent = plan && plan.waiting > 1 ? tr`${ro(plan.waiting, 'persoană', 'persoane')} la coadă acum.` : tr('Coada s-a terminat: intri direct.');
  }, 5000);

  // A price wave, in a fan's words: "Early bird · mai sunt 120 de bilete la acest preț, apoi 35 €"
  const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', timeZone: 'Europe/Bucharest' });
  const waveLine = (t) => {
    const w = t.wave;
    if (!w || w.next_price == null || t.available <= 0) return '';
    const day = w.until_on ? fmtDay(w.until_on) : '';
    const lim = w.left != null
      ? tr`mai sunt ${ro(Math.min(w.left, t.available), 'bilet', 'bilete')} la acest preț${day ? tr`, cel mult până pe ${day}` : ''}`
      : tr`acest preț până pe ${day}`;
    return `<div class="wave">${tr`${w.label ? `<b>${esc(w.label)}</b> · ` : ''}${lim}, apoi ${eur(w.next_price)}`}</div>`;
  };

  // Pass list. Read-only until the fan is admitted, then selectable.
  const passList = (selectable) => `<div class="passes">${data.types.map((t, i) => {
    const out = t.available <= 0;
    const tag = selectable ? 'button' : 'div';
    const grp = t.addon && !(data.types[i - 1] || {}).addon ? `<div class="grp">${tr`Extra`}</div>` : '';
    return `${grp}<${tag} class="pass ${selectable && t.id === selType ? 'sel' : ''} ${out ? 'out' : ''}" data-id="${t.id}" ${selectable && !out ? '' : 'tabindex="-1"'}>
      ${selectable ? '<span class="dot"></span>' : ''}
      <div class="grow"><div class="n">${esc(t.name)}</div><div class="d">${out ? tr('Epuizat') : esc(t.description || '')}</div>${out ? '' : waveLine(t)}${stockLine(t)}</div>
      <div class="pr">${eur(t.price)}</div></${tag}>`;
  }).join('')}</div>`;

  // ---------------------------------------------------------------- states
  let cdTimer = null;
  const showJoin = () => {
    lastState = 'join';
    if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
    const pre = Date.parse(ev.golive_at) > now();
    const passes = data.types.filter((t) => !t.addon);
    // every pass is planned for later: the day they go on sale, not "sold out"
    if (!passes.length && data.next_sale_at && !pre) {
      buy.innerHTML = `<h3>${tr`Biletele intră în vânzare pe ${esc(fmtDate(data.next_sale_at, { day: 'numeric', month: 'long', year: 'numeric' }))}, la ${esc(fmtDate(data.next_sale_at, { hour: '2-digit', minute: '2-digit' }))}`}</h3>
        <p class="small" style="margin-bottom:0">${tr`Pagina se actualizează singură la start.`}</p>`;
      return;
    }
    const soldOut = passes.every((t) => t.available <= 0);
    if (soldOut && !pre) {
      buy.innerHTML = `<h3>${tr`Epuizat`}</h3><p class="small">${tr`Toate biletele s-au vândut.`}</p>${passList(false)}
        <a class="btn primary block mt" href="#/resale/${esc(slug)}">${tr`Caută la revânzare`}</a>`;
      return;
    }
    buy.innerHTML = pre
      ? `<div class="row between"><h3>${tr`Vânzarea începe în curând`}</h3><span class="chip warn timer" id="cd">–</span></div>
         <p class="small">${tr`Start la ${esc(fmtTime(ev.golive_at))}. La start, locurile din coadă se trag la sorți.`}<br><b id="waiting">${waitingLine()}</b></p>
         <div id="plist">${passList(false)}</div>
         <button class="btn primary block mt sticky-cta" id="join">${tr`Intră în sala de așteptare`}</button>`
      : `<div class="row between"><h3>${tr`Bilete`}</h3>${plan && plan.ok && plan.drop && plan.waiting > 1 ? `<span class="chip warn">${tr`Mare cerere`}</span>` : ''}</div>
         ${plan && plan.ok && plan.drop ? `<p class="small" style="margin-top:0" id="linenow">${plan.waiting > 1 ? tr`${ro(plan.waiting, 'persoană', 'persoane')} la coadă acum.` : tr('Coada s-a terminat: intri direct.')}</p>` : ''}
         <div id="plist">${passList(false)}</div>
         <button class="btn primary block mt sticky-cta" id="join">${tr`Cumpără bilete`}</button>`;
    if (pre) {
      const at = ev.golive_at;
      const tick = () => {
        const el = $('#cd', buy); if (!el || ev.golive_at !== at) return;
        const left = Date.parse(at) - now();
        el.textContent = mmss(left);
        if (left <= 0 && lastState === 'join') showJoin();   // the start: the page turns into the sale
      };
      tick(); cdTimer = ctx.interval(tick, 500);
    }
    $('#join', buy).onclick = join;
  };

  async function join() {
    if (joining) return; joining = true;
    buy.innerHTML = `<div class="qbox"><div class="spinner"></div><h3>${tr`Un moment…`}</h3><p class="small">${tr`Îți pregătim locul în coadă.`}</p></div>`;
    const r = await joinQueue(slug, token);
    joining = false;
    if (!r.ok) { toast(errText(r), 'bad'); showJoin(); return; }
    onStatus(r); reveal();
  }

  function onStatus(s) {
    const was = lastState;
    lastState = s.state;
    if (s.state === 'not_in_queue') {
      // a timed sale that ended while this fan was still in it
      if (['pre_golive', 'waiting', 'admitted'].includes(was) && plan && plan.drop) toast(tr`Vânzarea s-a încheiat. Următoarea începe la ${fmtTime(plan.drop.next_golive)}.`, 'bad');
      return showJoin();
    }
    if (s.state === 'pre_golive') {
      buy.innerHTML = `<div class="qbox"><span class="chip">${tr`Sala de așteptare`}</span>
        <div class="qnum" id="cd">–</div><div class="small">${tr`până la start, ${esc(fmtTime(s.golive_at))}`}</div>
        <p class="small mt">${tr`Ești înăuntru. La start, fiecare primește un loc tras la sorți, deci nu contează cine a apăsat primul.`}
          <br><b id="inq">${s.in_queue > 1 ? `${ro(s.in_queue, 'persoană așteaptă', 'persoane așteaptă')}.` : ''}</b></p></div>`;
      const tick = () => { const el = $('#cd', buy); if (el) el.textContent = mmss(Date.parse(s.golive_at) - now()); };
      tick(); ctx.interval(tick, 500);
      return;
    }
    if (s.state === 'waiting') {
      const pct = Math.max(3, Math.min(97, 100 - (s.ahead / Math.max(s.position, 1)) * 100));
      buy.innerHTML = `<div class="qbox"><span class="chip">${tr`Ești în coadă`}</span>
        <div class="small mt">${tr`Locul tău`}</div><div class="qnum">${num(s.position)}</div>${plan && plan.ok && plan.in_queue > s.position ? `<div class="small">${tr`din ${num(plan.in_queue)}`}</div>` : ''}
        <div class="bar mt"><i style="width:${pct}%"></i></div>
        <p class="small mt">${tr`${ro(s.ahead, 'persoană', 'persoane')} înaintea ta · aproximativ ${mmss(s.eta_seconds * 1000)} min`}</p>
        <p class="tiny">${tr`Păstrează pagina deschisă. Îți ținem locul și dacă o reîncarci.`}</p></div>`;
      return;
    }
    if (s.state === 'admitted') return showPick();
  }

  function showPick() {
    const avail = data.types.filter((t) => t.available > 0);
    if (!avail.length) { showJoin(); return; }
    if (!selType || !avail.find((t) => t.id === selType)) selType = avail[0].id;
    buy.innerHTML = `
      <div class="row between"><h3>${tr`Alege biletele`}</h3><span class="chip ok">${tr`E rândul tău`}</span></div>
      <div id="tlist" class="mt"></div>
      <div class="row between mt"><span>${tr`Cantitate`}</span>
        <div class="qty"><button id="minus" aria-label="${tr`Mai puține`}">−</button><b id="q">${qty}</b><button id="plus" aria-label="${tr`Mai multe`}">+</button></div></div>
      <button class="btn primary block mt sticky-cta" id="hold">${tr`Continuă`}</button>`;
    const draw = () => {
      const t = data.types.find((x) => x.id === selType);
      qty = Math.max(1, Math.min(qty, ev.max_per_person, t.available));
      $('#tlist', buy).innerHTML = passList(true);
      buy.querySelectorAll('button.pass').forEach((el) => el.onclick = () => {
        const x = data.types.find((y) => y.id === el.dataset.id); if (x.available > 0) { selType = x.id; draw(); }
      });
      $('#q', buy).textContent = qty;
      $('#hold', buy).textContent = tr`Continuă · ${eur(t.price * qty)}`;
    };
    draw();
    $('#minus', buy).onclick = () => { qty = Math.max(1, qty - 1); draw(); };
    $('#plus', buy).onclick = () => { qty += 1; draw(); };
    $('#hold', buy).onclick = async (e) => {
      e.target.disabled = true;
      const r = await frontDoor('reserve', { slug, token, type: selType, qty });
      if (!r.ok) {
        e.target.disabled = false; toast(errText(r), 'bad');
        const d = await rpc('public_event', { p_slug: slug }); if (d.ok) { data = d; draw(); }
        return;
      }
      sessionStorage.setItem(holdKey, JSON.stringify(r));
      showCheckout(r); reveal();
    };
  }

  function showCheckout(h) {
    buy.innerHTML = `
      <div class="row between"><h3>${tr`Finalizează comanda`}</h3><span class="chip warn">${tr`Rezervat <span class="timer" id="hcd">10:00</span>`}</span></div>
      <div class="well mt">
        <div class="sumline"><span>${h.qty} × ${esc(h.type)}</span><span class="num">${eur(h.price * h.qty)}</span></div>
        <div class="sumline total"><span>Total</span><span class="num">${eur(h.total)}</span></div>
      </div>
      <label for="nm">${tr`Nume și prenume (apare pe bilet)`}</label><input id="nm" autocomplete="name" placeholder="${tr`Andrei Popescu`}" />
      <label for="dob">${tr`Data nașterii`}</label><input id="dob" type="date" autocomplete="bday" max="${new Date().toISOString().slice(0, 10)}" />
      <label for="em">Email</label><input id="em" type="email" autocomplete="email" inputmode="email" placeholder="${tr`andrei@exemplu.ro`}" />
      <label for="cc">${tr`Card · plată simulată`}</label><input id="cc" inputmode="numeric" autocomplete="off" value="4242 4242 4242 4242" class="mono" />
      <button class="btn primary block mt" id="pay">${tr`Plătește ${eur(h.total)}`}</button>
      <button class="btn ghost block" id="cancel" style="margin-top:6px">${tr`Renunță`}</button>`;
    const tick = () => {
      const left = Date.parse(h.expires_at) - now();
      const el = $('#hcd', buy); if (el) el.textContent = mmss(left);
      if (left <= 0) { sessionStorage.removeItem(holdKey); toast(errText({ error: 'hold_expired' }), 'bad'); refresh(); }
    };
    tick(); const tid = ctx.interval(tick, 1000);
    // Turnstile token fetched while the fan fills in the form; tokens are single-use and last 5 minutes
    let human = null, humanAt = 0;
    const prefetch = () => { humanAt = Date.now(); human = humanToken('checkout'); };
    prefetch();
    $('#cancel', buy).onclick = async () => {
      clearInterval(tid);
      await rpc('release_hold', { p_token: token, p_hold: h.hold_id });
      sessionStorage.removeItem(holdKey); refresh();
    };
    $('#pay', buy).onclick = async (e) => {
      if ($('#nm', buy).value.trim().length < 2) { toast(errText({ error: 'name_required' }), 'bad'); $('#nm', buy).focus(); return; }
      if (!$('#dob', buy).value) { toast(tr('Completează data nașterii.'), 'bad'); $('#dob', buy).focus(); return; }
      e.target.disabled = true; e.target.textContent = tr('Se procesează…');
      if (Date.now() - humanAt > 240000) prefetch();
      const turnstile = await human;
      prefetch(); // the token is used up by this attempt; get the next one ready in case the payment is retried
      const r = await frontDoor('checkout', { token, hold: h.hold_id, name: $('#nm', buy).value, email: $('#em', buy).value,
        card: $('#cc', buy).value, dob: $('#dob', buy).value, turnstile });
      if (!r.ok) {
        e.target.disabled = false; e.target.textContent = tr`Plătește ${eur(h.total)}`; toast(errText(r), 'bad');
        if (['hold_expired', 'hold_not_found', 'hold_converted'].includes(r.error)) { sessionStorage.removeItem(holdKey); refresh(); }
        return;
      }
      clearInterval(tid);
      sessionStorage.removeItem(holdKey);
      buy.innerHTML = `<div class="qbox"><div class="done-ico">${ICON.check}</div><h3>${tr`Plata a fost confirmată`}</h3>
        <p class="small">${tr`${r.qty === 1 ? tr('Biletul tău e gata') : tr`Cele ${r.qty} bilete sunt gata`}, pe numele tău.`}</p>
        <a class="btn primary block mt" href="#/wallet">${tr`Vezi biletele`}</a></div>`;
      reveal();
    };
  }

  // ---------------------------------------------------------------- big events: verified account + invitation
  const who = (email) => `<p class="tiny center" style="margin:12px 0 0">${tr`Conectat ca ${esc(email || '')} · <a class="link" href="#/cont">Contul meu</a>`}</p>`;
  function showSignIn() {
    lastState = 'signin';
    signInForm(buy, {
      title: tr('Intră în cont ca să cumperi'),
      lead: tr`La ${ev.name} biletele se vând fanilor cu cont verificat. Primești un cod pe email, fără parolă.`,
      onDone: () => { refresh(); reveal(); },
    });
  }
  function showRegistration(reg) {
    if (!reg.status) {
      lastState = 'register';
      buy.innerHTML = `<h3>${tr`Înscrie-te la vânzare`}</h3>
        <p class="small" style="margin-top:0">${tr`Biletele se vând fanilor înscriși. Invitațiile se trag la sorți, iar rezultatul apare aici.`}</p>
        ${passList(false)}
        <button class="btn primary block mt sticky-cta" id="reg">${tr`Înscrie-te`}</button>${who(reg.email)}`;
      $('#reg', buy).onclick = async (e) => {
        e.target.disabled = true; e.target.textContent = tr('Un moment…');
        const turnstile = await humanToken('register');
        const r = await frontDoor('register', { slug, token, signals: signals(), turnstile });
        if (!r.ok) { e.target.disabled = false; e.target.textContent = tr('Înscrie-te'); toast(errText(r), 'bad'); return; }
        toast(tr('Te-ai înscris la tragerea la sorți.'), 'ok');
        showRegistration(r); reveal();
      };
      return;
    }
    if (reg.status === 'registered') {
      lastState = 'registered';
      buy.innerHTML = `<div class="qbox"><span class="chip ok">${tr`Înscris`}</span>
        <div class="small mt">${tr`Următoarea tragere la sorți`}</div><div class="qnum" id="nd">–</div>
        <p class="small">${tr`Rezultatul apare aici. Poți închide pagina și reveni mai târziu.`}</p>${who(reg.email)}</div>`;
      const next = Date.parse(reg.next_draw_at);
      const tick = () => { const el = $('#nd', buy); if (el) el.textContent = next - now() > 0 ? mmss(next - now()) : tr('acum'); };
      tick(); ctx.interval(tick, 500);
      return;
    }
    lastState = 'not_selected';
    buy.innerHTML = `<h3>${tr`Nu ai fost selectat de data asta`}</h3>
      <p class="small" style="margin-top:0">${tr`Dacă se eliberează invitații, rezultatul apare aici. Între timp, poți căuta bilete la revânzare.`}</p>
      ${tr`<a class="btn block mt" href="#/resale/${esc(slug)}">Bilete la revânzare</a>${who(reg.email)}`}`;
  }
  // while waiting for the draw, check the result every few seconds
  ctx.interval(async () => {
    if (lastState !== 'registered') return;
    const r = await rpc('registration_status', { p_session: getSession(), p_slug: slug });
    if (!r.ok || !ctx.alive || lastState !== 'registered') return;
    if (r.status === 'invited') { toast(tr('Ai primit invitație. Poți cumpăra bilete.'), 'ok'); refresh(); reveal(); }
    else if (r.status === 'not_selected') showRegistration(r);
  }, 4000);

  async function refresh() {
    const saved = sessionStorage.getItem(holdKey);
    if (saved) {
      const h = JSON.parse(saved);
      if (Date.parse(h.expires_at) > now()) return showCheckout(h);
      sessionStorage.removeItem(holdKey);
    }
    const reg = await rpc('registration_status', { p_session: getSession(), p_slug: slug });
    if (reg.ok && reg.requires_account && !reg.signed_in) return showSignIn();
    if (reg.ok && reg.registration_required && reg.status !== 'invited') return showRegistration(reg);
    const s = await rpc('queue_status', { p_slug: slug, p_token: token });
    if (!s.ok) { buy.innerHTML = `<p>${esc(errText(s))}</p>`; return; }
    onStatus(s);
  }

  await refresh();
  // poll queue position while waiting
  ctx.interval(async () => {
    if (!['pre_golive', 'waiting'].includes(lastState) || sessionStorage.getItem(holdKey)) return;
    const s = await rpc('queue_status', { p_slug: slug, p_token: token });
    if (s.ok && ctx.alive) {
      const admittedNow = s.state === 'admitted' && lastState !== 'admitted';
      if (admittedNow) toast(tr('E rândul tău. Alege biletele.'), 'ok');
      if (s.state === 'pre_golive' && lastState === 'pre_golive') {
        const el = $('#inq', buy); if (el) el.textContent = s.in_queue > 1 ? `${ro(s.in_queue, 'persoană așteaptă', 'persoane așteaptă')}.` : '';
      } else if (s.state !== lastState || s.state === 'waiting') onStatus(s);
      if (admittedNow) reveal();
    }
  }, 2000 + Math.floor(Math.random() * 800));
}
