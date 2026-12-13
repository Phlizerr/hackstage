import { rpc, esc, eur, mmss, now, coverHtml, evStyle, dayMonth, FEATURED, ICON, $$, tr } from '../lib.js';

// each render owns its timers; a newer render (or leaving the page) retires the older ones
let homeGen = 0;
export async function render(root, params, ctx) {
  const gen = ++homeGen;
  root.innerHTML = `<div class="wrap page"><div class="cover lg" style="opacity:.25"></div></div>`;
  const r = await rpc('public_home');
  if (gen !== homeGen) return;
  if (!Array.isArray(r)) {
    root.innerHTML = `<div class="wrap page"><div class="card center"><h3>${tr`Evenimentele nu s-au încărcat`}</h3>
      <p class="small">${tr`Verifică conexiunea și încearcă din nou.`}</p><button class="btn" onclick="location.reload()">${tr`Reîncarcă`}</button></div></div>`;
    return;
  }
  const upcoming = r.filter((e) => !e.starts_at || Date.parse(e.ends_at || e.starts_at) > Date.now() - 864e5);
  // The headline event: Beach, Please! when listed, otherwise the largest event.
  const feat = upcoming.find((e) => e.slug === FEATURED) || [...upcoming].sort((a, b) => b.capacity - a.capacity)[0];
  const rest = upcoming.filter((e) => e !== feat);
  // a sale that starts within the hour, or started in the last few minutes: it gets a banner with its countdown
  const soon = (e) => { const t = Date.parse(e.golive_at) - now(); return t > -6 * 60e3 && t < 60 * 60e3; };
  const drops = upcoming.filter(soon).sort((a, b) => Date.parse(a.golive_at) - Date.parse(b.golive_at));

  const row = (e) => {
    const dm = dayMonth(e.starts_at);
    const pre = Date.parse(e.golive_at) > now();
    return `<a class="erow" href="#/e/${esc(e.slug)}" style="${evStyle(e)}">
      <div class="dtile"><b>${esc(dm.d)}</b><span>${esc(dm.m)}</span></div>
      <div class="grow"><h3>${esc(e.name)}</h3><div class="m">${esc(e.venue || '')}</div>
        <div class="p">${pre && soon(e) ? tr`Start vânzare în <b data-cd="${esc(e.golive_at)}">–</b>` : e.available > 0 ? tr`de la ${eur(e.min_price)}` : `<span class="chip bad">${tr`Epuizat`}</span>`}</div></div>
      ${ICON.arrow}</a>`;
  };
  const banner = (e) => {
    const pre = Date.parse(e.golive_at) > now();
    return `<a class="dropbar" href="#/e/${esc(e.slug)}" style="${evStyle(e)}">
      <span class="live ${pre ? '' : 'on'}"></span>
      <div class="grow"><b>${esc(e.name)}</b>
        <span>${pre ? tr`Vânzarea începe în <b data-cd="${esc(e.golive_at)}">–</b> · sala de așteptare e deschisă` : tr('Vânzarea a început · coada se mișcă acum')}</span></div>
      <span class="btn small primary">${pre ? tr('Intră în sala de așteptare') : tr('Cumpără bilete')}</span></a>`;
  };

  root.innerHTML = `<div class="wrap page">
    ${drops.map(banner).join('')}
    ${feat ? `<section class="feature">
      <a href="#/e/${esc(feat.slug)}" style="text-decoration:none">${coverHtml(feat, 'lg')}</a>
      <div class="side">
        <div><h1 class="sr">${esc(feat.name)}</h1><p class="lead" style="margin:0">${esc(feat.subtitle || '')}</p></div>
        <div class="buy"><span class="price">${feat.available > 0 ? tr`de la <b>${eur(feat.min_price)}</b>` : tr('Epuizat')}</span>
          <a class="btn primary" href="#/e/${esc(feat.slug)}">${tr`Cumpără bilete`}</a></div>
      </div></section>` : ''}
    ${rest.length ? `<h2>${tr`În curând`}</h2><div class="elist">${rest.map(row).join('')}</div>` : ''}
    ${!feat ? `<div class="card center mt2"><h3>${tr`Niciun eveniment în vânzare acum`}</h3><p class="small">${tr`Revino curând: evenimentele noi apar aici imediat ce sunt publicate.`}</p></div>` : ''}
  </div>`;
  // countdowns; when one reaches the start, the page redraws (the banner turns into "the sale has started")
  if (ctx) {
    const tick = () => {
      if (gen !== homeGen) return;
      let passed = false;
      $$('[data-cd]', root).forEach((el) => { const left = Date.parse(el.dataset.cd) - now(); el.textContent = mmss(left); if (left <= 0) passed = true; });
      if (passed && ctx.alive) render(root, params, ctx);
    };
    tick(); ctx.interval(tick, 1000);
    // a new timed sale appears without a reload
    ctx.interval(async () => {
      if (gen !== homeGen) return;
      const x = await rpc('public_home');
      if (!ctx.alive || gen !== homeGen || !Array.isArray(x)) return;
      const sig = (a) => a.filter(soon).map((e) => `${e.slug}@${e.golive_at}`).join();
      if (sig(x) !== sig(upcoming)) render(root, params, ctx);
    }, 30000);
  }
}
