// UAN: the organizer's workspace for running a festival. Its own entry and shell; the pages are the console's views
// (views/console.js and the modules it loads) and the gate scanner (views/gate.js), on the same database functions.
import { $, tr } from '../lib.js';
import * as workspace from '../views/console.js';
import * as gate from '../views/gate.js';

let cleanups = [];
let current;
function ctx() {
  return {
    interval(fn, ms) { const id = setInterval(fn, ms); cleanups.push(() => clearInterval(id)); return id; },
    timeout(fn, ms) { const id = setTimeout(fn, ms); cleanups.push(() => clearTimeout(id)); return id; },
    onCleanup(fn) { cleanups.push(fn); },
    alive: true,
  };
}

// the fan site's own pages (a credential's holder page, the demo guide, how it works) live at the site's root, served as /index.html
const FAN = ['acreditare', 'demo', 'info', 'resale', 'wallet'];

async function render() {
  const first = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (FAN.includes(first)) { location.replace(`/index.html${location.hash}`); return; }
  cleanups.forEach((f) => { try { f(); } catch (e) { console.warn(e); } });
  cleanups = [];
  if (current) current.alive = false;
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const root = $('#app');
  root.innerHTML = '';
  window.scrollTo(0, 0);
  current = ctx();
  const onGate = parts[0] === 'gate';
  document.body.classList.toggle('u-gate', onGate);
  try {
    if (onGate) {
      // the scanner fills the phone; a slim bar leads back to the workspace
      root.innerHTML = `<div class="u-gbar"><a class="u-mark" href="#/">UAN</a><a class="btn small ghost" href="#/">${tr`Înapoi`}</a></div><div id="gapp"></div>`;
      await gate.render($('#gapp', root), parts.slice(1), current);
    } else {
      await workspace.render(root, parts, current);
    }
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="wrap page"><div class="card"><h3>${tr('Ceva nu a mers')}</h3><p>${tr('Reîncarcă pagina. Dacă problema continuă, încearcă din nou peste un minut.')}</p></div></div>`;
  }
}

document.title = 'UAN';
window.addEventListener('hashchange', render);
render();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
