import { $, tr, lang, setLang } from './lib.js';
import * as home from './views/home.js';
import * as event from './views/event.js';
import * as wallet from './views/wallet.js';
import * as resale from './views/resale.js';
import * as info from './views/info.js';
import * as demo from './views/demo.js';
import * as account from './views/account.js';
import * as credential from './views/credential.js';

// Fans see three places: the events, the resale market and their tickets. Info pages hang off the footer.
// Organizer tools (console, gate) live in their own area with their own header.
// the organizer console and the gate scanner live in UAN now (/uan/); their old addresses forward there
const toUan = (prefix) => ({ render: (root, params) => { location.replace(`/uan/#/${[...prefix, ...params].map(encodeURIComponent).join('/')}`); } });
const routes = { '': home, e: event, wallet, resale, console: toUan([]), gate: toUan(['gate']), info, demo, live: info, cont: account, acreditare: credential };
const AREA = {};
const NAV = {
  fan: [['#/', tr('Evenimente'), ['', 'e']], ['#/resale', tr('Revânzare'), ['resale']], ['#/wallet', tr('Biletele mele'), ['wallet', 'cont']]],
};
let cleanups = [];

function ctx() {
  return {
    interval(fn, ms) { const id = setInterval(fn, ms); cleanups.push(() => clearInterval(id)); return id; },
    timeout(fn, ms) { const id = setTimeout(fn, ms); cleanups.push(() => clearTimeout(id)); return id; },
    onCleanup(fn) { cleanups.push(fn); },
    alive: true,
  };
}

function chrome(key) {
  const area = AREA[key] || 'fan';
  document.body.classList.toggle('staff', area === 'staff');
  const tag = $('#area');
  tag.hidden = area !== 'staff';
  tag.textContent = tr('Organizatori');
  $('#nav').innerHTML = NAV[area].map(([href, label, keys]) =>
    `<a href="${href}" class="${keys.includes(key) ? 'on' : ''}">${label}</a>`).join('');
  // the way into the organizer platform, visible on every fan page (the footer link alone was too easy to miss)
  // (a button in the header on wider screens; on phones, where the three tabs fill the header, a row under it)
  const org = $('#orgbtn'), strip = $('#orgstrip');
  org.hidden = strip.hidden = area === 'staff';
  org.innerHTML = `${tr('Pentru organizatori')}<span aria-hidden="true">→</span>`;
  strip.innerHTML = `<span>${tr('Ești organizator?')}</span><b>${tr('Platforma de organizare')} <span aria-hidden="true">→</span></b>`;
}

let current;
async function render() {
  cleanups.forEach((f) => { try { f(); } catch (e) { console.warn(e); } });
  cleanups = [];
  if (current) current.alive = false;
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const key = routes[parts[0]] ? parts[0] : '';
  // old link to the simulation (#/live) now lives at #/info/simulare
  const params = key === 'live' ? ['simulare'] : parts.slice(1);
  chrome(key);
  const root = $('#app');
  root.innerHTML = '';
  window.scrollTo(0, 0);
  current = ctx();
  try {
    await routes[key].render(root, params, current);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="wrap page"><div class="card"><h3>${tr('Ceva nu a mers')}</h3><p>${tr('Reîncarcă pagina. Dacă problema continuă, încearcă din nou peste un minut.')}</p></div></div>`;
  }
}

// The page shell (prototype bar, footer, title) and the language switch in the header.
function shell() {
  document.title = tr('New Horizon · Bilete (prototip)');
  $('.brand').setAttribute('aria-label', tr('New Horizon, acasă'));
  $('.protobar a').innerHTML = tr`<b>Prototip</b> · plăți simulate, nu folosi carduri reale`;
  $('.foot .links').innerHTML = [['#/info', tr('Cum funcționează')], ['#/demo', tr('Ghid demo')], ['/uan/', tr('Pentru organizatori')], ['/uan/#/gate', tr('Scanner poartă')]]
    .map(([h, l]) => `<a href="${h}">${l}</a>`).join('');
  $('.foot .fine').textContent = tr('New Horizon este un prototip de platformă de ticketing. Plățile sunt simulate și niciun bilet nu este valabil la eveniment. Beach, Please! și NIBIRU sunt folosite doar ca exemple; acesta nu este magazinul lor oficial de bilete.');
  const sw = $('#lang');
  sw.setAttribute('aria-label', 'Limba / Language');
  sw.innerHTML = [['ro', 'RO', 'Română'], ['en', 'EN', 'English']] // i18n-ok: each language named in itself
    .map(([k, l, full]) => `<button type="button" data-lang="${k}" class="${k === lang ? 'on' : ''}" aria-pressed="${k === lang}" title="${full}" lang="${k}">${l}</button>`).join('');
  sw.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang]');
    if (b && b.dataset.lang !== lang) setLang(b.dataset.lang);
  });
}
shell();

window.addEventListener('hashchange', render);
render();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
