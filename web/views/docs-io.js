// Bringing documents in and taking a whole page tree out. In: Word (.docx, read with the browser's own deflate), Markdown,
// plain text and CSV (which becomes a database). Out: a page with its sub-pages and files as a ZIP of Markdown files.
import { rpc, tr } from '../lib.js';
import { uid, clean } from './docs-editor.js';
import { toMarkdown, zip, download } from './docs-export.js';

// ---------------------------------------------------------------- Markdown → blocks
const inlineMd = (t) => clean(String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<i>$2</i>').replace(/~~(.+?)~~/g, '<s>$1</s>')
  .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>'));
export function fromMarkdown(text) {
  const out = []; const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  let title = '';
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], l = raw.trimEnd(), ind = Math.min(4, Math.floor((raw.match(/^ */)[0].length) / 2)), t = l.trim();
    if (!t) continue;
    if (t.startsWith('```')) { const code = []; while (++i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i]); out.push({ id: uid(), t: 'code', x: code.join('\n') }); continue; }
    if (/^\|.*\|$/.test(t)) {
      const rows = []; let j = i;
      while (j < lines.length && /^\|.*\|$/.test(lines[j].trim())) { const cells = lines[j].trim().slice(1, -1).split('|').map((c) => c.trim()); if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells.map(inlineMd)); j++; }
      out.push({ id: uid(), t: 'table', rows }); i = j - 1; continue;
    }
    let m;
    if ((m = t.match(/^(#{1,4})\s+(.*)$/))) { if (m[1].length === 1 && !title && !out.length) { title = m[2]; continue; } out.push({ id: uid(), t: ['h1', 'h1', 'h2', 'h3'][m[1].length - 1] || 'h3', x: inlineMd(m[2]) }); continue; }
    if (/^(-{3,}|\*{3,})$/.test(t)) { out.push({ id: uid(), t: 'hr' }); continue; }
    if ((m = t.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/))) { out.push({ id: uid(), t: 'todo', c: m[1] !== ' ', x: inlineMd(m[2]), i: ind }); continue; }
    if ((m = t.match(/^[-*+]\s+(.*)$/))) { out.push({ id: uid(), t: 'ul', x: inlineMd(m[1]), i: ind }); continue; }
    if ((m = t.match(/^\d+[.)]\s+(.*)$/))) { out.push({ id: uid(), t: 'ol', x: inlineMd(m[1]), i: ind }); continue; }
    if ((m = t.match(/^>\s?(.*)$/))) { out.push({ id: uid(), t: 'quote', x: inlineMd(m[1]) }); continue; }
    out.push({ id: uid(), t: 'p', x: inlineMd(t) });
  }
  return { title, blocks: out };
}

// ---------------------------------------------------------------- Word (.docx) → blocks
async function unzipEntry(buf, name) {
  const dv = new DataView(buf); const u8 = new Uint8Array(buf); const dec = new TextDecoder();
  // the central directory tells where each file starts
  let e = buf.byteLength - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip');
  let p = dv.getUint32(e + 16, true); const n = dv.getUint16(e + 10, true);
  for (let k = 0; k < n; k++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const fname = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    if (fname === name) {
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const data = u8.subarray(start, start + csize);
      if (method === 0) return dec.decode(data);
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return dec.decode(await new Response(stream).arrayBuffer());
    }
    p += 46 + nl + xl + cl;
  }
  return null;
}
// an e-Factura as the SPV gives it: a ZIP with the invoice's XML and the ministry's signature beside it
export async function zipXml(buf) {
  const dv = new DataView(buf); const u8 = new Uint8Array(buf); const dec = new TextDecoder();
  let e = buf.byteLength - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) return null;
  let p = dv.getUint32(e + 16, true); const n = dv.getUint16(e + 10, true);
  for (let k = 0; k < n; k++) {
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const fname = dec.decode(u8.subarray(p + 46, p + 46 + nl));
    if (/\.xml$/i.test(fname) && !/(^|\/)semnatura/i.test(fname)) return { name: fname.split('/').pop(), text: await unzipEntry(buf, fname) };
    p += 46 + nl + xl + cl;
  }
  return null;
}
export async function fromDocx(buf) {
  const xml = await unzipEntry(buf, 'word/document.xml');
  if (!xml) throw new Error('docx');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const kids = (el, tag) => [...el.childNodes].filter((n) => n.localName === tag);
  const runsHtml = (p) => [...p.getElementsByTagNameNS(W, 'r')].map((r) => {
    const rp = kids(r, 'rPr')[0]; const has = (t) => rp && kids(rp, t).length && kids(rp, t)[0].getAttributeNS(W, 'val') !== '0' && kids(rp, t)[0].getAttributeNS(W, 'val') !== 'false';
    let t = [...r.childNodes].map((n) => (n.localName === 't' ? n.textContent : n.localName === 'tab' ? ' ' : n.localName === 'br' ? '\n' : '')).join('');
    if (!t) return ''; t = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
    if (has('b')) t = `<b>${t}</b>`; if (has('i')) t = `<i>${t}</i>`; if (has('u')) t = `<u>${t}</u>`; if (has('strike')) t = `<s>${t}</s>`;
    return t;
  }).join('');
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  const out = []; let title = '';
  for (const el of [...body.childNodes]) {
    if (el.localName === 'tbl') {
      out.push({ id: uid(), t: 'table', rows: kids(el, 'tr').map((tr0) => kids(tr0, 'tc').map((tc) => kids(tc, 'p').map(runsHtml).join('<br>'))) }); continue;
    }
    if (el.localName !== 'p') continue;
    const pp = kids(el, 'pPr')[0]; const st = pp && kids(pp, 'pStyle')[0] ? kids(pp, 'pStyle')[0].getAttributeNS(W, 'val') : '';
    const list = pp && kids(pp, 'numPr').length; const lvl = list ? Number((kids(kids(pp, 'numPr')[0], 'ilvl')[0] || { getAttributeNS: () => 0 }).getAttributeNS(W, 'val') || 0) : 0;
    const x = clean(runsHtml(el)); if (!x && !list) continue;
    if (/^Title$/i.test(st) && !title) { title = x.replace(/<[^>]+>/g, ''); continue; }
    const h = st.match(/heading\s?(\d)|Heading(\d)|Titlu(\d)/i);
    if (h) { const n = Number(h[1] || h[2] || h[3]); out.push({ id: uid(), t: n <= 1 ? 'h1' : n === 2 ? 'h2' : 'h3', x }); continue; }
    if (list) { out.push({ id: uid(), t: /number|decimal/i.test(st) ? 'ol' : 'ul', x, i: Math.min(4, lvl) }); continue; }
    if (/quote|citat/i.test(st)) { out.push({ id: uid(), t: 'quote', x }); continue; }
    // lists written as text ("•  ", "1.  ", "☐  "), as UAN's own Word export and many generated files do
    let mm;
    if ((mm = x.match(/^[•▪◦-]\s+(.*)$/))) { out.push({ id: uid(), t: 'ul', x: mm[1] }); continue; }
    if ((mm = x.match(/^\d+[.)]\s+(.*)$/))) { out.push({ id: uid(), t: 'ol', x: mm[1] }); continue; }
    if ((mm = x.match(/^([☐☑])\s+(.*)$/))) { out.push({ id: uid(), t: 'todo', c: mm[1] === '☑', x: mm[2] }); continue; }
    out.push({ id: uid(), t: 'p', x });
  }
  return { title, blocks: out };
}

// ---------------------------------------------------------------- CSV → a database
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [';', ',', '\t'].map((ch) => [ch, first.split(ch).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; } else cell += ch;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
// the first column names the rows; the others become text, number or date properties by what they hold
export function csvToDatabase(text) {
  const rows = parseCsv(text); const head = rows[0] || []; const data = rows.slice(1);
  const schema = head.slice(1).map((h, k) => {
    const vals = data.map((r) => (r[k + 1] || '').trim()).filter(Boolean);
    const type = vals.length && vals.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) || /^\d{1,2}[./]\d{1,2}[./]\d{4}$/.test(v)) ? 'date'
      : vals.length && vals.every((v) => /^-?[\d.\s]*,?\d+$/.test(v) || /^-?\d+(\.\d+)?$/.test(v)) ? 'number' : 'text';
    return { id: `c${k + 1}`, name: h.trim() || tr`Coloana ${k + 2}`, type };
  });
  const norm = (p, v) => { v = (v || '').trim(); if (!v) return null;
    if (p.type === 'number') return Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
    if (p.type === 'date') { const m = v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v; }
    return v; };
  return { schema, rows: data.map((r) => ({ title: (r[0] || '').trim(), props: Object.fromEntries(schema.map((p, k) => [p.id, norm(p, r[k + 1])]).filter(([, v]) => v != null)) })) };
}

// ---------------------------------------------------------------- a page and its sub-pages as a ZIP of Markdown (with files)
export async function zipTree(s, rootId, onProgress) {
  const files = {}; let n = 0;
  const safe = (t) => (String(t || tr('Fără titlu')).replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 80) || 'pagina');
  const walk = async (id, dir) => {
    const d = await rpc('docs_page', { p_session: s.session, p_id: id });
    if (!d.ok) return;
    n++; if (onProgress) onProgress(n);
    const name = safe(d.page.title), base = dir ? `${dir}/${name}` : name;
    const meta = { title: d.page.title, version: d.page.version, updated_at: d.page.updated_at, by: String(s.name || '').split(' ·')[0], url: `${location.origin}/uan/#/docs/${id}` };
    let md = toMarkdown(d.page.content, meta);
    if (d.page.kind === 'database') {
      const sch = d.page.schema || [];
      md += `\n\n| ${[tr('Nume'), ...sch.map((p) => p.name)].join(' | ')} |\n|${[0, ...sch].map(() => ' --- ').join('|')}|\n${(d.rows || []).map((r) => `| ${[r.title, ...sch.map((p) => (r.props[p.id] == null ? '' : Array.isArray(r.props[p.id]) ? r.props[p.id].join(', ') : String(r.props[p.id])))].join(' | ')} |`).join('\n')}\n`;
    }
    files[`${base}.md`] = md;
    for (const f of d.files || []) {
      const x = await rpc('docs_file_get', { p_session: s.session, p_file: f.id, p_version: null });
      if (x.ok) files[`${base}/${safe(x.name)}`] = Uint8Array.from(atob(x.data), (ch) => ch.charCodeAt(0));
    }
    for (const c of d.children || []) await walk(c.id, base);
    for (const r of d.page.kind === 'database' ? d.rows || [] : []) await walk(r.id, base);
  };
  await walk(rootId, '');
  return zip(files);
}
export { download };
