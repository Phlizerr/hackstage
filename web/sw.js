// Offline support: the app shell is cached so the gate scanner keeps working without internet.
const CACHE = 'newhorizon-v37';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/lib.js', '/i18n.js', '/i18n/en-site.js', '/i18n/en-info.js', '/i18n/en-console.js', '/i18n/en-data.js', '/config.js', '/sim-worker.js',
  '/views/home.js', '/views/event.js', '/views/wallet.js', '/views/resale.js', '/views/console.js', '/views/assistant.js', '/views/platform-console.js', '/views/credential.js', '/views/gate.js', '/views/eps.js', '/views/docs.js', '/views/docs-editor.js', '/views/docs-export.js', '/views/docs-db.js', '/views/docs-embeds.js', '/views/docs-icons.js', '/views/docs-io.js', '/views/teams.js', '/views/people.js', '/views/telegram.js', '/views/budget.js', '/views/crew.js', '/views/lineup.js', '/views/production.js', '/views/papers.js', '/views/show.js', '/views/partners.js', '/views/bank.js', '/views/docs-templates.js', '/views/live.js',
  '/views/info.js', '/views/platform.js', '/views/platform-data.js', '/admission.js', '/views/demo.js', '/views/signin.js', '/views/account.js', '/fonts/Geist-Variable.woff2', '/fonts/GeistMono-Variable.woff2', '/icon.svg', '/manifest.webmanifest',
  '/uan/', '/uan/index.html', '/uan/app.js', '/uan/uan.css', '/uan/icon.svg'];
const CDNS = ['https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js', 'https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.mjs'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL).then(() => Promise.all(CDNS.map((u) => c.add(new Request(u, { mode: 'cors' })).catch(() => {}))))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !CDNS.includes(u.href))) return;
  // network first (so updates arrive), cache as fallback when offline
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match(u.pathname.startsWith('/uan') ? '/uan/index.html' : '/index.html'))));
});
