// Language: Romanian (the site's own language, the default) or English.
// The choice is kept on the device; ?lang=en or ?lang=ro in the address sets it (handy for sharing a link).
//
// Text is written in Romanian in the code and wrapped:  tr`Biletele intră în vânzare pe ${d}`  or  tr('Acasă').
// The Romanian text is the key: the English dictionaries (web/i18n/en-*.js) map it to English, with {0}, {1} … for the
// values, in their own order. Whitespace inside a key does not matter. A key with no English entry shows in Romanian,
// and tools/check-i18n.mjs lists every such key.
// Text that comes from the database (seeded descriptions, audit lines, notifications) goes through trd(): an exact
// entry first, then the patterns in web/i18n/en-data.js; anything else (what an organizer typed) shows as written.
const KEY = 'nh_lang';
const q = new URLSearchParams(location.search).get('lang');
if (q === 'en' || q === 'ro') {
  localStorage.setItem(KEY, q);
  history.replaceState(null, '', location.pathname + location.hash);
}
export const lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'ro';
export const LOCALE = lang === 'en' ? 'en-GB' : 'ro-RO';
document.documentElement.lang = lang;

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const EN = new Map(); // the interface
const DATA = new Map(); // text stored in the database
const PATTERNS = [];
if (lang === 'en') {
  const [site, info, cons, data] = await Promise.all([import('./i18n/en-site.js'), import('./i18n/en-info.js'), import('./i18n/en-console.js'), import('./i18n/en-data.js')]);
  for (const m of [site, info, cons]) for (const [k, v] of Object.entries(m.default)) EN.set(norm(k), v);
  for (const [k, v] of Object.entries(data.default)) DATA.set(norm(k), v);
  PATTERNS.push(...data.patterns);
}

const fill = (tpl, vals) => tpl.replace(/\{(\d+)\}/g, (all, i) => (vals[i] !== undefined ? vals[i] : all));
// the spaces around a piece of text ("de la ") are kept around its translation
const edges = (first, last, v) => first.match(/^\s*/)[0] + v + last.match(/\s*$/)[0];

// tr`…${x}…` or tr('…'). Returns the English text when the site is in English and an entry exists.
export function tr(s, ...vals) {
  if (typeof s === 'string') {
    if (lang !== 'en') return s;
    const v = EN.get(norm(s));
    return v === undefined ? s : edges(s, s, v);
  }
  if (lang === 'en') {
    let key = s[0];
    for (let i = 1; i < s.length; i++) key += `{${i - 1}}${s[i]}`;
    const v = EN.get(norm(key));
    if (v !== undefined) return edges(s[0], s[s.length - 1], fill(v, vals));
  }
  let out = s[0];
  for (let i = 1; i < s.length; i++) out += String(vals[i - 1] ?? '') + s[i];
  return out;
}

// Text from the database: an exact entry, else the first pattern that matches, else, for text joined from pieces
// ("Halloween la NIBIRU · VIP Lounge 40 → 45 €"), each piece on its own; else the text as it is (what someone typed).
export function trd(s) {
  if (lang !== 'en' || s == null || s === '') return s;
  const str = String(s), k = norm(str);
  const v = DATA.get(k) ?? EN.get(k);
  if (v !== undefined) return v;
  for (const [re, out] of PATTERNS) {
    const m = k.match(re);
    if (m) return typeof out === 'function' ? out(m, trd) : out.replace(/\$(\d)/g, (_, i) => trd(m[i] ?? ''));
  }
  for (const sep of [' · ', ': ', '; ', ' → ']) {
    const i = k.indexOf(sep);
    if (i < 0) continue;
    const a = k.slice(0, i), b = k.slice(i + sep.length), ta = trd(a), tb = trd(b);
    if (ta !== a || tb !== b) return ta + sep + tb;
  }
  return str;
}

export function setLang(l) {
  localStorage.setItem(KEY, l === 'en' ? 'en' : 'ro');
  location.reload();
}
