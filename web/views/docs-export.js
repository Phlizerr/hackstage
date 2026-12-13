// Exports of a UAN page, built in the browser from what the person sees (the database already left out what they may not):
// PDF (the browser's print, laid out for paper), Word (.docx, editable), Markdown and HTML. Every file carries the page's
// version and date and a footer with the link to the latest version, so an old copy is easy to spot.
import { esc, tr, fmtDate } from '../lib.js';
import { clean, plainText } from './docs-editor.js';

const slugName = (t) => (String(t || 'document').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'document');
export function download(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const stamp = (m) => tr`Versiunea ${m.version} · ${fmtDate(m.updated_at)} · exportat de ${m.by} pe ${fmtDate(new Date().toISOString())}`;
const latest = (m) => tr`Ultima versiune: ${m.url}`;

// a link to a screen or page of UAN leaves as a full address
const abs = (h) => (String(h || '').startsWith('#/') ? `${location.origin}/uan/${h}` : h);
const absHtml = (html) => html.replace(/href="(#\/[^"]*)"/g, (_, h) => `href="${abs(h)}"`);

// ---------------------------------------------------------------- Markdown
function mdInline(html) {
  const d = document.createElement('div'); d.innerHTML = clean(html);
  const walk = (n) => [...n.childNodes].map((c) => {
    if (c.nodeType === 3) return c.textContent.replace(/([*_`[\]])/g, '\\$1');
    const t = walk(c);
    return { B: `**${t}**`, I: `*${t}*`, U: t, S: `~~${t}~~`, CODE: `\`${c.textContent}\``, A: `[${t}](${abs(c.getAttribute('href'))})`, BR: '  \n' }[c.tagName] ?? t;
  }).join('');
  return walk(d);
}
export function toMarkdown(blocks, m) {
  const out = [`# ${m.title || ''}`, '', `_${stamp(m)}_`, ''];
  blocks.forEach((b, i) => {
    const pad = '  '.repeat(b.i || 0), x = mdInline(b.x);
    if (b.t === 'h1') out.push(`## ${x}`); else if (b.t === 'h2') out.push(`### ${x}`); else if (b.t === 'h3') out.push(`#### ${x}`);
    else if (b.t === 'ul' || b.t === 'toggle') out.push(`${pad}- ${x}`);
    else if (b.t === 'ol') { let n = 1; for (let j = i - 1; j >= 0 && blocks[j].t === 'ol' && (blocks[j].i || 0) === (b.i || 0); j--) n++; out.push(`${pad}${n}. ${x}`); }
    else if (b.t === 'todo') out.push(`${pad}- [${b.c ? 'x' : ' '}] ${x}`);
    else if (b.t === 'quote' || b.t === 'callout') out.push(`> ${x}`);
    else if (b.t === 'decision') out.push(`> **${tr('Decizie')}:** ${x}`);
    else if (b.t === 'code') out.push('```', b.x || '', '```');
    else if (b.t === 'hr') out.push('---');
    else if (b.t === 'table') { const rows = b.rows || []; rows.forEach((r, ri) => { out.push(`| ${r.map(mdInline).join(' | ')} |`); if (!ri) out.push(`|${r.map(() => ' --- ').join('|')}|`); }); }
    else out.push(`${pad}${x}`);
    out.push('');
  });
  out.push('---', `_${latest(m)}_`);
  return out.join('\n');
}

// ---------------------------------------------------------------- HTML (also the PDF, through print)
export function toHtml(blocks, m) {
  const body = [];
  let list = null;
  const close = () => { if (list) { body.push(`</${list}>`); list = null; } };
  blocks.forEach((b) => {
    const tag = b.t === 'ul' || b.t === 'todo' || b.t === 'toggle' ? 'ul' : b.t === 'ol' ? 'ol' : null;
    if (tag !== list) { close(); if (tag) { body.push(`<${tag}>`); list = tag; } }
    const x = absHtml(clean(b.x)), ind = b.i ? ` style="margin-left:${b.i * 1.5}em"` : '';
    if (tag) body.push(`<li${ind}${b.t === 'todo' ? ` class="todo${b.c ? ' done' : ''}"` : ''}>${b.t === 'todo' ? (b.c ? '☑ ' : '☐ ') : ''}${x}</li>`);
    else if (/^h[123]$/.test(b.t)) body.push(`<h${Number(b.t[1]) + 1}>${x}</h${Number(b.t[1]) + 1}>`);
    else if (b.t === 'quote') body.push(`<blockquote${ind}>${x}</blockquote>`);
    else if (b.t === 'callout') body.push(`<div class="callout"${ind}>${x}</div>`);
    else if (b.t === 'decision') body.push(`<div class="callout decision"${ind}><b>${esc(tr('Decizie'))}:</b> ${x}</div>`);
    else if (b.t === 'code') body.push(`<pre>${esc(b.x || '')}</pre>`);
    else if (b.t === 'hr') body.push('<hr>');
    else if (b.t === 'table') body.push(`<table>${(b.rows || []).map((r, ri) => `<tr>${r.map((c) => `<${ri ? 'td' : 'th'}>${clean(c)}</${ri ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>`);
    else body.push(`<p${ind}>${x || '&nbsp;'}</p>`);
  });
  close();
  return `<!doctype html><html lang="ro"><head><meta charset="utf-8"><title>${esc(m.title)}</title><style>
    @page { size: A4; margin: 18mm 16mm 20mm; }
    body { font: 11pt/1.5 Geist, "Helvetica Neue", Arial, sans-serif; color: #111214; max-width: 760px; margin: 0 auto; padding: 24px; }
    header { border-bottom: 2px solid #111214; padding-bottom: 8px; margin-bottom: 18px; } header .org { font-weight: 800; letter-spacing: .08em; }
    header .meta, footer { font-size: 9pt; color: #6b6a66; } h1 { font-size: 22pt; margin: 6px 0 0; } h2 { font-size: 16pt; margin: 18px 0 6px; } h3 { font-size: 13pt; } h4 { font-size: 11.5pt; }
    blockquote { border-left: 3px solid #d6d4cc; margin: 8px 0; padding-left: 12px; color: #3a3b3f; } .callout { background: #f2f1ec; border-radius: 8px; padding: 10px 12px; margin: 8px 0; } .decision { border-left: 3px solid #111214; }
    pre { background: #f2f1ec; padding: 10px; border-radius: 6px; white-space: pre-wrap; font: 9.5pt/1.45 "Geist Mono", Menlo, monospace; }
    table { border-collapse: collapse; width: 100%; margin: 8px 0; } th, td { border: 1px solid #d6d4cc; padding: 5px 8px; text-align: left; vertical-align: top; } th { background: #f2f1ec; }
    li.todo { list-style: none; margin-left: -1.2em; } li.done { color: #6b6a66; text-decoration: line-through; } .mention { font-weight: 600; } a { color: #111214; }
    footer { border-top: 1px solid #d6d4cc; margin-top: 28px; padding-top: 8px; word-break: break-all; }
  </style></head><body><header><div class="org">UAN</div><div class="meta">${esc(m.place || '')}</div><h1>${esc(m.title || '')}</h1><div class="meta">${esc(stamp(m))}</div></header>
  ${body.join('\n')}<footer>${esc(latest(m))}</footer></body></html>`;
}
export function printPdf(blocks, m) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(toHtml(blocks, m)); f.contentDocument.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 2000); }, 300);
}

// ---------------------------------------------------------------- Word (.docx): the document's XML in a zip
const xe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function runs(html, base = {}) {
  const d = document.createElement('div'); d.innerHTML = clean(html);
  const out = [];
  const walk = (n, f) => [...n.childNodes].forEach((c) => {
    if (c.nodeType === 3) { if (c.textContent) out.push({ t: c.textContent, ...f }); return; }
    if (c.tagName === 'BR') { out.push({ br: true }); return; }
    walk(c, { ...f, b: f.b || c.tagName === 'B', i: f.i || c.tagName === 'I', u: f.u || c.tagName === 'U' || c.tagName === 'A', s: f.s || c.tagName === 'S', code: f.code || c.tagName === 'CODE' });
  });
  walk(d, base);
  return out.map((r) => (r.br ? '<w:r><w:br/></w:r>' : `<w:r><w:rPr>${r.b ? '<w:b/>' : ''}${r.i ? '<w:i/>' : ''}${r.u ? '<w:u w:val="single"/>' : ''}${r.s ? '<w:strike/>' : ''}${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ''}${r.color ? `<w:color w:val="${r.color}"/>` : ''}${r.sz ? `<w:sz w:val="${r.sz}"/>` : ''}</w:rPr><w:t xml:space="preserve">${xe(r.t)}</w:t></w:r>`)).join('');
}
const para = (inner, { style, ind = 0, shade, border } = {}) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${border ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D6D4CC"/></w:pBdr>' : ''}${shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F1EC"/>' : ''}${ind ? `<w:ind w:left="${ind * 360}"/>` : ''}</w:pPr>${inner}</w:p>`;
const textRun = (t, f = {}) => `<w:r><w:rPr>${f.b ? '<w:b/>' : ''}${f.color ? `<w:color w:val="${f.color}"/>` : ''}${f.sz ? `<w:sz w:val="${f.sz}"/>` : ''}${f.mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ''}</w:rPr><w:t xml:space="preserve">${xe(t)}</w:t></w:r>`;
export function toDocx(blocks, m) {
  const body = [para(textRun('UAN', { b: true, sz: 18 })), para(textRun(m.place || '', { color: '6B6A66', sz: 18 })), para(textRun(m.title || ''), { style: 'Title' }),
    para(textRun(stamp(m), { color: '6B6A66', sz: 18 }), { border: true })];
  blocks.forEach((b, i) => {
    const ind = b.i || 0;
    if (/^h[123]$/.test(b.t)) body.push(para(runs(b.x), { style: `Heading${b.t[1]}` }));
    else if (b.t === 'ul' || b.t === 'toggle') body.push(para(textRun('•  ') + runs(b.x), { ind: ind + 1 }));
    else if (b.t === 'ol') { let n = 1; for (let j = i - 1; j >= 0 && blocks[j].t === 'ol' && (blocks[j].i || 0) === ind; j--) n++; body.push(para(textRun(`${n}.  `) + runs(b.x), { ind: ind + 1 })); }
    else if (b.t === 'todo') body.push(para(textRun(b.c ? '☑  ' : '☐  ') + runs(b.x, b.c ? { s: true } : {}), { ind: ind + 1 }));
    else if (b.t === 'quote') body.push(para(runs(b.x, { i: true }), { ind: ind + 1 }));
    else if (b.t === 'callout') body.push(para(runs(b.x), { shade: true, ind }));
    else if (b.t === 'decision') body.push(para(textRun(`${tr('Decizie')}: `, { b: true }) + runs(b.x), { shade: true, ind }));
    else if (b.t === 'code') (b.x || '').split('\n').forEach((l) => body.push(para(textRun(l || ' ', { mono: true, sz: 19 }), { shade: true })));
    else if (b.t === 'hr') body.push(para('', { border: true }));
    else if (b.t === 'table') {
      const rows = b.rows || [], cols = Math.max(1, ...rows.map((r) => r.length)), w = Math.floor(9000 / cols);
      body.push(`<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:color="D6D4CC"/>`).join('')}</w:tblBorders></w:tblPr>
        <w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>
        ${rows.map((r, ri) => `<w:tr>${Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${ri ? '' : '<w:shd w:val="clear" w:color="auto" w:fill="F2F1EC"/>'}</w:tcPr>${para(runs(r[ci] || '', ri ? {} : { b: true }))}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`, para(''));
    } else body.push(para(runs(b.x), { ind }));
  });
  body.push(para(textRun(latest(m), { color: '6B6A66', sz: 16 })));
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const style = (id, name, sz, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="240" w:after="80"/>${extra}</w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="ro-RO"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
    ${style('Title', 'Title', 44)}${style('Heading1', 'heading 1', 32, '<w:outlineLvl w:val="0"/>')}${style('Heading2', 'heading 2', 27, '<w:outlineLvl w:val="1"/>')}${style('Heading3', 'heading 3', 24, '<w:outlineLvl w:val="2"/>')}</w:styles>`;
  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'word/document.xml': doc,
    'word/styles.xml': styles,
  };
  return new Blob([zip(files)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

// ---------------------------------------------------------------- a zip with stored (uncompressed) files: enough for .docx and folder exports
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let off = 0;
  for (const [name, content] of Object.entries(files)) {
    const nm = enc.encode(name), data = typeof content === 'string' ? enc.encode(content) : content, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + data.length;
  }
  const size = central.reduce((a, x) => a + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, Object.keys(files).length, true); e.setUint16(10, Object.keys(files).length, true);
  e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)]);
}

export function exportPage(fmt, blocks, m) {
  const base = slugName(m.title);
  if (fmt === 'pdf') return printPdf(blocks, m);
  if (fmt === 'docx') return download(`${base}.docx`, toDocx(blocks, m));
  if (fmt === 'md') return download(`${base}.md`, new Blob([toMarkdown(blocks, m)], { type: 'text/markdown' }));
  if (fmt === 'html') return download(`${base}.html`, new Blob([toHtml(blocks, m)], { type: 'text/html' }));
  return null;
}
export { plainText };
