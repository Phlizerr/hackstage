// Checks the English translation of the site (static, no browser):
//  1. every tr`…` / tr('…') / ro(n, '…', '…') text in web/ has an English entry in web/i18n/en-*.js;
//  2. no Romanian text (letters with diacritics) is left outside tr() in the code, comments aside;
//  3. dictionary entries that no code uses (web/i18n/en-data.js is left out: it is for database text);
//  4. every {0}, {1} … of a key appears in its English text.
// node check-i18n.mjs [--list]   (--list prints every missing key)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const files = [...readdirSync(WEB).filter((f) => f.endsWith('.js') && f !== 'i18n.js' && f !== 'sw.js' && f !== 'sim-worker.js'),
  ...readdirSync(WEB + 'views').filter((f) => f.endsWith('.js')).map((f) => 'views/' + f),
  ...readdirSync(WEB + 'uan').filter((f) => f.endsWith('.js')).map((f) => 'uan/' + f)];
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
// the same in both languages: names, brands, codes
const ALLOW = new Set(['Beach, Please!', 'NIBIRU', 'NIBIRU Group', 'New Horizon', 'Sunset Session', 'Brand', 'Incident', 'Live', 'Site', 'Demo',
  'VIP', 'PIN', 'QR', 'OK', 'API', 'CSV', 'URL', 'HMAC', 'Turnstile', 'Cloudflare', 'Supabase', 'Vercel', 'Stripe', 'Email', 'Camping', 'Bot',
  'Golden Circle', 'General Access', 'Early bird', 'Final', 'Total', 'Status', 'Passkey', 'Admin', 'Manager', 'Staff', 'Check-in', 'Stand-up',
  'Silent Disco', 'Wallet', 'Apple Wallet', 'Google Wallet', 'Instagram', 'TikTok', 'Facebook', 'Spotify', 'Slack', 'Excel', 'Ultra VIP',
  'Andreea Marin', 'Bianca Stan', 'Mihai Dobre', 'Radu Ionescu', 'Ioana Petrescu', 'RPC', 'Postgres', 'Claude', 'Server', 'Export CSV', 'Extra', 'extra',
  'Real', 'Online', 'Browser', 'Calendar', 'Valid', 'Test', 'Import', '· extra',
  'Word', 'Markdown', 'Calibri', 'Consolas', 'Title', 'Normal', 'Files']); // Word's own style and font names in the .docx export
const LIST = process.argv.includes('--list');

function unescape(src, i) { // src[i] === '\\' → [cooked text, next index]
  const c = src[i + 1];
  const map = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
  if (c in map) return [map[c], i + 2];
  if (c === 'u') {
    if (src[i + 2] === '{') { const j = src.indexOf('}', i); return [String.fromCodePoint(parseInt(src.slice(i + 3, j), 16)), j + 1]; }
    return [String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)), i + 6];
  }
  if (c === 'x') return [String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16)), i + 4];
  if (c === '\n') return ['', i + 2];
  return [c, i + 2];
}
function skipString(src, i) { // src[i] is a quote → index after the closing quote
  const q = src[i]; let j = i + 1;
  while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1;
  return j + 1;
}
function readString(src, i) {
  const q = src[i]; let j = i + 1, out = '';
  while (src[j] !== q) { if (src[j] === '\\') { const [c, n] = unescape(src, j); out += c; j = n; } else out += src[j++]; }
  return [out, j + 1];
}
function skipExpr(src, i) { // after '${' → index after the matching '}'
  let depth = 1, j = i;
  while (j < src.length) {
    const c = src[j];
    if (c === '`') { j = readTemplate(src, j)[1]; continue; }
    if (c === "'" || c === '"') { j = skipString(src, j); continue; }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return j + 1;
    j++;
  }
  return j;
}
function readTemplate(src, i) { // src[i] === '`' → [key with {0}…, index after the closing backtick]
  let j = i + 1, key = '', n = 0;
  while (j < src.length && src[j] !== '`') {
    if (src[j] === '\\') { const [c, nx] = unescape(src, j); key += c; j = nx; continue; }
    if (src[j] === '$' && src[j + 1] === '{') { key += `{${n++}}`; j = skipExpr(src, j + 2); continue; }
    key += src[j++];
  }
  return [key, j + 1];
}

const used = new Map(); // key → [file:line]
const spans = {}; // file → [[start, end]]
let unwrapped = [];
for (const f of files) {
  const src = readFileSync(WEB + f, 'utf8');
  const line = (i) => src.slice(0, i).split('\n').length;
  spans[f] = [];
  const add = (k, i) => { k = norm(k); if (!k) return; if (!used.has(k)) used.set(k, []); used.get(k).push(`${f}:${line(i)}`); };
  for (const m of src.matchAll(/(^|[^\w$.])trd?(`|\(\s*['"])/g)) {
    const at = m.index + m[0].length - m[2].length;
    if (m[2] === '`') { const [k, end] = readTemplate(src, at); add(k, at); spans[f].push([at, end]); }
    else { const q = src.indexOf(m[2].trim().slice(-1), at); const [k, end] = readString(src, q); add(k, q); spans[f].push([q, end]); }
  }
  for (const m of src.matchAll(/\bro\([^,()]+(?:\([^()]*\))?[^,()]*,\s*(['"])((?:\\.|(?!\1).)*)\1\s*,\s*(['"])((?:\\.|(?!\3).)*)\3\s*\)/g)) {
    add(m[2], m.index); add(m[4], m.index); spans[f].push([m.index, m.index + m[0].length]);
  }
  // Romanian left outside t(): characters with diacritics in code that is not a comment or a wrapped span
  const mask = new Uint8Array(src.length);
  for (const [a, b] of spans[f]) mask.fill(1, a, b);
  for (let i = 0; i < src.length; i++) {
    if (mask[i]) continue;
    if (src[i] === '/' && src[i + 1] === '/' && !/https?:$/.test(src.slice(Math.max(0, i - 6), i))) { const e = src.indexOf('\n', i); mask.fill(1, i, e < 0 ? src.length : e); i = e < 0 ? src.length : e; continue; }
    // a comment opens with /* and closes; a lone /* (as in accept="image/*") is not one
    if (src[i] === '/' && src[i + 1] === '*') { const c = src.indexOf('*/', i + 2); if (c < 0) continue; const e = c + 2; mask.fill(1, i, e); i = e - 1; }
  }
  const lines = src.split('\n'); let pos = 0;
  lines.forEach((l, n) => {
    let rest = '';
    for (let i = 0; i < l.length; i++) rest += mask[pos + i] ? '\u0000' : l[i];
    pos += l.length + 1;
    if (/i18n-ok/.test(l)) return;
    if (/[ăâîșțşţĂÂÎȘȚŞŢ]/.test(rest)) { unwrapped.push(`${f}:${n + 1}: ${l.trim().slice(0, 150)}`); return; }
    // words without diacritics: text between HTML tags, and quoted labels that start with a capital letter
    for (const m of rest.matchAll(/>([^<>{}$`'"\u0000=;|&]*[A-Za-z]{2,}[^<>{}$`'"\u0000=;|&]*)</g)) {
      if (!ALLOW.has(m[1].trim()) && !/\w\(|=>|^[\w.]+$/.test(m[1].trim())) { unwrapped.push(`${f}:${n + 1}: text "${m[1].trim()}"`); return; }
    }
    for (const m of rest.matchAll(/(?<![\w$])(['"])([A-Z][a-z]+(?: [a-z]+)*)\1(?!\s*:)/g)) {
      if (!ALLOW.has(m[2]) && !/^(Bearer|Authorization|Content|Europe|Escape|Enter|Tab|Backspace|Arial|Inter|Geist)/.test(m[2])) { unwrapped.push(`${f}:${n + 1}: label '${m[2]}'`); return; }
    }
  });
}

const EN = new Map(), owner = new Map();
for (const d of readdirSync(WEB + 'i18n').filter((x) => x.endsWith('.js'))) {
  const mod = await import(pathToFileURL(WEB + 'i18n/' + d).href);
  for (const [k, v] of Object.entries(mod.default || {})) {
    const nk = norm(k);
    if (EN.has(nk) && EN.get(nk) !== v && d !== 'en-data.js' && owner.get(nk) !== 'en-data.js') console.log(`DIFFERENT DUPLICATE ${d} / ${owner.get(nk)}: ${nk.slice(0, 100)}`); // en-data is a separate map
    EN.set(nk, v); owner.set(nk, d);
  }
}
const missing = [...used.keys()].filter((k) => !EN.has(k));
const unused = [...EN.keys()].filter((k) => !used.has(k) && owner.get(k) !== 'en-data.js');
const badParams = [...used.keys()].filter((k) => EN.has(k)).filter((k) => {
  const want = (k.match(/\{\d+\}/g) || []).sort().join(); const got = (String(EN.get(k)).match(/\{\d+\}/g) || []);
  return want !== [...new Set(got)].sort().join();
});

const J = process.argv.indexOf('--json'); // for tooling: every key with where it is used, and the keys that have English
if (J > 0) writeFileSync(process.argv[J + 1], JSON.stringify({ used: Object.fromEntries(used), have: [...EN.keys()] }));
console.log(`${used.size} texts wrapped in ${files.length} files; ${EN.size} English entries`);
console.log(`missing English: ${missing.length}`);
if (LIST) missing.forEach((k) => console.log(`  ${used.get(k)[0]}  ${k.slice(0, 200)}`));
else missing.slice(0, 15).forEach((k) => console.log(`  ${used.get(k)[0]}  ${k.slice(0, 140)}`));
console.log(`Romanian outside tr(): ${unwrapped.length}`);
(LIST ? unwrapped : unwrapped.slice(0, 25)).forEach((x) => console.log('  ' + x));
console.log(`unused English entries: ${unused.length}`);
unused.slice(0, 15).forEach((k) => console.log(`  ${owner.get(k)}  ${k.slice(0, 120)}`));
console.log(`placeholders that don't match: ${badParams.length}`);
badParams.forEach((k) => console.log(`  ${used.get(k)[0]}  ${k.slice(0, 120)}  →  ${String(EN.get(k)).slice(0, 120)}`));
const fails = missing.length + unwrapped.length + badParams.length;
console.log(fails ? '\nTRANSLATION INCOMPLETE' : '\nALL TRANSLATION CHECKS PASSED');
process.exitCode = fails ? 1 : 0;
