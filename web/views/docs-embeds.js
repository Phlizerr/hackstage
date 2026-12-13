// What sits inside a page besides text: uploaded files (PDF, Excel, Word, images, with their versions) and live blocks that show
// the edition's own data (ticket sales, the plan, the team), read with the person's rights each time the page opens.
import { rpc, esc, eur, num, toast, errText, modal, $, $$, tr, fmtDate, ro, ROLE_RO } from '../lib.js';
import { icon } from './docs-icons.js';
import { download } from './docs-export.js';

const MAX = 8 * 1024 * 1024;
const first = (n) => String(n || '').split(' ·')[0];
const size = (b) => (b > 1048576 ? `${(b / 1048576).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const kindOf = (name, mime) => (/pdf/i.test(mime || '') || /\.pdf$/i.test(name) ? 'PDF' : /sheet|excel|csv/i.test(mime || '') || /\.(xlsx?|csv)$/i.test(name) ? 'Excel'
  : /word|document/i.test(mime || '') || /\.docx?$/i.test(name) ? 'Word' : /^image\//.test(mime || '') ? tr('Imagine') : tr('Fișier'));
const b64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const blobOf = (data, mime) => new Blob([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], { type: mime || 'application/octet-stream' });

// ---------------------------------------------------------------- upload: a new file on the page, or a new version of one
export async function uploadFile(s, pageId, file, fileId = null, note = '') {
  if (file.size > MAX) { toast(tr`${file.name} are ${size(file.size)}; limita e 8 MB.`, 'bad'); return null; }
  const r = await rpc('docs_file_put', { p_session: s.session, p_page: pageId, p_file: fileId, p_name: file.name, p_mime: file.type || '', p_data: b64(await file.arrayBuffer()), p_note: note });
  if (!r.ok) { toast(errText(r), 'bad'); return null; }
  return r;
}
export const pickFile = () => new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.onchange = () => res(i.files[0] || null); i.click(); });

async function openFile(s, f, version) {
  const r = await rpc('docs_file_get', { p_session: s.session, p_file: f.id, p_version: version || null });
  if (!r.ok) return toast(errText(r), 'bad');
  const blob = blobOf(r.data, r.mime);
  if (/pdf|^image\//.test(r.mime || '')) {
    const url = URL.createObjectURL(blob);
    modal(`<div class="fprev-h"><b>${esc(r.name)}</b> <span class="tiny">v${r.version}</span><button type="button" class="btn small" id="fp-dl">${tr`Descarcă`}</button></div>
      ${/^image\//.test(r.mime) ? `<img class="fprev-img" src="${url}" alt="${esc(r.name)}">` : `<iframe class="fprev" src="${url}" title="${esc(r.name)}"></iframe>`}
      <button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Închide`}</button>`, (m) => { m.classList.add('wide'); $('#fp-dl', m).onclick = () => download(r.name, blob); });
  } else download(r.name, blob);
}

// a file block's card
export async function mountFile(el, s, fileId, editable, onChanged) {
  const r = await rpc('docs_file', { p_session: s.session, p_file: fileId });
  if (!r.ok) { el.innerHTML = `<div class="fcard gone">${icon('file')}<span class="tiny">${tr`Fișierul nu mai e disponibil.`}</span></div>`; return; }
  const f = r.file;
  el.innerHTML = `<div class="fcard"><span class="fk k-${esc(kindOf(f.name, f.mime).toLowerCase())}">${esc(kindOf(f.name, f.mime))}</span>
    <div class="grow"><b class="fname">${esc(f.name)}</b><div class="tiny">${tr`v${f.version} · ${size(f.size)} · ${esc(first(f.by))} · ${esc(fmtDate(f.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}`}</div></div>
    <button type="button" class="btn small" data-fo>${/pdf|^image\//.test(f.mime || '') ? tr('Deschide') : tr('Descarcă')}</button>
    <button type="button" class="btn small ghost" data-fv>${tr`Versiuni`}${f.version > 1 ? ` · ${num(f.version)}` : ''}</button>
    ${r.can_edit ? `<button type="button" class="btn small ghost" data-fn>${tr`Versiune nouă`}</button>` : ''}</div>`;
  $('[data-fo]', el).onclick = () => openFile(s, f);
  $('[data-fv]', el).onclick = () => modal(`<h3>${esc(f.name)}</h3><p class="small" style="margin-top:0">${tr`Cea mai nouă e sus; cele vechi rămân păstrate.`}</p>
    ${r.versions.map((v) => `<div class="evrow"><div class="grow"><b>v${v.v}</b> ${esc(v.name)}<div class="tiny">${esc(first(v.by))} · ${esc(fmtDate(v.at))} · ${size(v.size)}${v.note ? ` · ${esc(v.note)}` : ''}</div></div>
      <button type="button" class="btn small" data-vv="${v.v}">${tr`Descarcă`}</button></div>`).join('')}
    <button type="button" class="btn ghost block mt" data-close>${tr`Închide`}</button>`, (m) => { $$('[data-vv]', m).forEach((b) => b.onclick = () => openFile(s, f, Number(b.dataset.vv))); });
  const nb = $('[data-fn]', el);
  if (nb) nb.onclick = () => modal(`<h3>${tr`Versiune nouă pentru ${esc(f.name)}`}</h3><label for="fn-n">${tr`Ce s-a schimbat (opțional)`}</label><input id="fn-n" maxlength="300">
    <button type="button" class="btn primary block mt" id="fn-go">${tr`Alege fișierul`}</button><button type="button" class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
    $('#fn-go', m).onclick = async () => { const file = await pickFile(); if (!file) return; close(); const x = await uploadFile(s, r.page_id || el.dataset.page, file, f.id, $('#fn-n', m).value); if (x) { toast(tr`Versiunea ${x.version} e acum cea curentă.`, 'ok'); mountFile(el, s, fileId, editable, onChanged); if (onChanged) onChanged(); } };
  });
}

// ---------------------------------------------------------------- live blocks: the edition's data, as it is now
export const LIVE = { tickets: [tr('Vânzări pe tipuri'), tr('Bilete vândute din fiecare tip, acum')], plan: [tr('Pașii deschiși din plan'), tr('Ce e de făcut, cu responsabil și termen')],
  team: [tr('Echipa ediției'), tr('Cine lucrează la ediție, pe roluri')] };
const cache = new Map();
export async function mountLive(el, s, src, slug) {
  if (!slug) { el.innerHTML = `<div class="lcard"><span class="tiny">${tr`Blocurile din ediție merg doar în paginile unei ediții.`}</span></div>`; return; }
  const key = `${slug}`;
  let d = cache.get(key);
  if (!d || Date.now() - d.at > 20000) { const r = await rpc('console_event', { p_session: s.session, p_slug: slug }); if (!r.ok) { el.innerHTML = `<div class="lcard"><span class="tiny">${esc(errText(r))}</span></div>`; return; } d = { r, at: Date.now() }; cache.set(key, d); }
  const r = d.r, head = `<div class="lhead">${icon('live', 16)}<b>${esc(LIVE[src] ? LIVE[src][0] : '')}</b><span class="tiny">${esc(r.event.name)} · ${tr`acum`}</span></div>`;
  let body = '';
  if (src === 'tickets') {
    const types = (r.types || []).filter((t) => !t.addon);
    const sold = types.reduce((a, t) => a + Number(t.sold || 0), 0), cap = types.reduce((a, t) => a + Number(t.capacity || 0), 0);
    body = `<div class="lbig">${num(sold)} <span class="tiny">${tr`din ${num(cap)} vândute`}</span></div>${(r.types || []).map((t) => `<div class="lrow"><span class="grow">${esc(t.name)}</span>
      <span class="lbar"><i style="width:${t.capacity ? Math.min(100, (t.sold / t.capacity) * 100) : 0}%"></i></span><span class="tiny num">${num(t.sold)} / ${num(t.capacity)}</span></div>`).join('')}`;
  } else if (src === 'plan') {
    const open = (r.plan || []).filter((t) => !t.done).slice(0, 8);
    body = open.map((t) => `<div class="lrow"><span class="grow">${esc(t.title)}</span><span class="tiny">${esc(first(t.assignee_name) || ROLE_RO[t.role] || '')}${t.due_on ? ` · ${esc(fmtDate(t.due_on, { day: 'numeric', month: 'short' }))}` : ''}</span></div>`).join('')
      || `<p class="tiny">${tr`Niciun pas deschis.`}</p>`;
    if ((r.plan || []).filter((t) => !t.done).length > 8) body += `<a class="tiny" href="#/e/${esc(slug)}/plan">${tr`Tot planul`}</a>`;
  } else if (src === 'team') {
    const by = {}; (r.team || []).forEach((m) => { (by[m.role] = by[m.role] || []).push(first(m.name)); });
    body = Object.entries(by).map(([role, names]) => `<div class="lrow"><b class="lrole">${esc(ROLE_RO[role] || role)} · ${num(names.length)}</b><span class="grow tiny">${esc(names.slice(0, 8).join(', '))}${names.length > 8 ? ` ${tr`și încă ${num(names.length - 8)}`}` : ''}</span></div>`).join('');
  }
  el.innerHTML = `<div class="lcard">${head}${body}</div>`;
}
export { eur, ro, size };
