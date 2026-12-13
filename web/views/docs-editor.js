// The block editor of UAN's docs. A page is a list of blocks: { id, t, x, i, c, rows, open }
//   t   p · h1 · h2 · h3 · ul · ol · todo · toggle · quote · callout · code · hr · table
//   x   the block's text as a small, sanitized HTML (b, i, u, s, code, a, br, and @mentions); code blocks hold plain text
//   i   indent 0–4 (a toggle folds the blocks indented under it), c  a to-do's tick, rows  a table's cells
//   task  a to-do given to someone: the id of its step in the edition's plan (the plan holds who, when and the tick)
//   who, team  a decision's author and the team it is for (it is a record of the edition, migration 027)
// Links to UAN's screens and pages ("#/…") are chips that open them.
// Typing: "/" opens the block menu, "@" mentions a person; Markdown starts ("# ", "- ", "1. ", "[] ", "> ", "```", "---")
// turn the block; Enter splits, Backspace at the start joins or un-indents, Tab indents; ⌘/Ctrl B, I, U, E (code), K (link).
// Blocks move by dragging their handle. The editor reports every change; the page saves it.
import { esc, $, $$, tr } from '../lib.js';
import { icon } from './docs-icons.js';

export const TYPES = [
  ['p', tr('Text'), tr('Un paragraf')], ['h1', tr('Titlu 1'), tr('Titlu de secțiune')], ['h2', tr('Titlu 2'), tr('Subtitlu')], ['h3', tr('Titlu 3'), tr('Titlu mic')],
  ['ul', tr('Listă'), tr('Listă cu puncte')], ['ol', tr('Listă numerotată'), tr('1, 2, 3')], ['todo', tr('De făcut'), tr('Listă cu bife')],
  ['toggle', tr('Pliabil'), tr('Ascunde ce e indentat sub el')], ['quote', tr('Citat'), tr('Un citat')], ['callout', tr('Notă'), tr('Un bloc scos în evidență')],
  ['code', tr('Cod'), tr('Text cu spațiere fixă')], ['table', tr('Tabel'), tr('Rânduri și coloane')], ['hr', tr('Separator'), tr('O linie')],
  ['decision', tr('Decizie'), tr('Rămâne în evidența ediției și a echipei')],
];
// the "/" menu: [key, label, sub, icon, group]
const MENU = [
  ...[['p', 'doc'], ['h1', 'doc'], ['h2', 'doc'], ['h3', 'doc'], ['quote', 'megaphone'], ['callout', 'star'], ['code', 'doc']].map(([k, ic]) => [k, ic, tr('Text')]),
  ...[['ul', 'check'], ['ol', 'check'], ['todo', 'check'], ['toggle', 'doc']].map(([k, ic]) => [k, ic, tr('Liste')]),
  ...[['table', 'table'], ['hr', 'doc']].map(([k, ic]) => [k, ic, tr('Structură')]),
  ['decision', 'check', tr('Pentru echipă')],
].map(([k, ic, g]) => { const t = TYPES.find((x) => x[0] === k); return { key: k, label: t[1], sub: t[2], icon: ic, group: g }; });
const EMBEDS = [{ key: 'file', label: tr('Fișier'), sub: tr('PDF, Excel, Word sau o imagine, cu versiuni'), icon: 'file', group: tr('Fișiere') },
  { key: 'live:tickets', label: tr('Vânzări pe tipuri'), sub: tr('Din ediție, mereu la zi'), icon: 'ticket', group: tr('Din ediție') },
  { key: 'live:plan', label: tr('Pașii deschiși din plan'), sub: tr('Din ediție, mereu la zi'), icon: 'check', group: tr('Din ediție') },
  { key: 'live:team', label: tr('Echipa ediției'), sub: tr('Din ediție, mereu la zi'), icon: 'people', group: tr('Din ediție') }];
const LINK = { key: 'link', label: tr('Link spre un ecran sau o pagină'), sub: tr('Planul, o echipă, harta, un pas, o altă pagină'), icon: 'map', group: tr('Pentru echipă') };
const TEXTUAL = new Set(['p', 'h1', 'h2', 'h3', 'ul', 'ol', 'todo', 'toggle', 'quote', 'callout', 'code', 'decision']);
export const uid = () => Math.random().toString(36).slice(2, 10);

// ---------------------------------------------------------------- the inline HTML a block may hold
const ALLOWED = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's', CODE: 'code', A: 'a', BR: 'br', SPAN: 'span' };
export function clean(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const walk = (node) => [...node.childNodes].map((n) => {
    if (n.nodeType === 3) return esc(n.textContent);
    if (n.nodeType !== 1) return '';
    const tag = ALLOWED[n.tagName];
    if (n.tagName === 'SPAN' && n.dataset.p) return `<span class="mention" data-p="${esc(n.dataset.p)}" contenteditable="false">${esc(n.textContent)}</span>`;
    if (!tag || tag === 'span') return walk(n);
    if (tag === 'br') return '<br>';
    if (tag === 'a') {
      const h = n.getAttribute('href') || '';
      // a link inside UAN is a chip: it opens the screen or the page
      if (/^#\/[\w/?=&.-]*$/.test(h)) return `<a href="${esc(h)}" class="xref" contenteditable="false">${esc(n.textContent)}</a>`;
      return /^(https?:|mailto:)/i.test(h) ? `<a href="${esc(h)}" target="_blank" rel="noopener">${walk(n)}</a>` : walk(n);
    }
    return `<${tag}>${walk(n)}</${tag}>`;
  }).join('');
  return walk(doc.body.firstChild).replace(/(<br>)+$/, '');
}
export const plainText = (html) => { const d = document.createElement('div'); d.innerHTML = html || ''; return d.textContent || ''; };

// ---------------------------------------------------------------- the caret
function caretOffset(el) {
  const sel = getSelection(); if (!sel.rangeCount) return 0;
  const r = sel.getRangeAt(0); if (!el.contains(r.startContainer)) return 0;
  const pre = r.cloneRange(); pre.selectNodeContents(el); pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}
function setCaret(el, pos) {
  el.focus();
  const sel = getSelection(), r = document.createRange();
  let left = Math.max(0, pos), node = null;
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (tw.nextNode()) { const n = tw.currentNode; if (left <= n.length) { node = n; break; } left -= n.length; }
  if (node) r.setStart(node, left); else { r.selectNodeContents(el); r.collapse(false); }
  r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
}
const atStart = (el) => caretOffset(el) === 0 && getSelection().isCollapsed;
const atEnd = (el) => caretOffset(el) >= (el.textContent || '').length;

// ---------------------------------------------------------------- the editor
// mountEditor(box, { blocks, editable, people, onChange, onComment, comments, … }) → { get(), set(blocks), refresh(), … }
// The page lends what it knows about the edition: taskChip(b) / isDone(b) / canTick(b) for to-dos given to someone,
// onTask(b, anchor, commit), onTick(b, done, revert), decisionLabel(b) and onDecision(b, anchor, commit), onLink(done).
export function mountEditor(box, opt) {
  let blocks = (opt.blocks || []).map((b) => ({ ...b, id: b.id || uid() }));
  if (!blocks.length) blocks = [{ id: uid(), t: 'p', x: '' }];
  const editable = !!opt.editable;
  let menu = null, drag = null;
  const changed = () => opt.onChange && opt.onChange(blocks);
  const commit = () => { render(); changed(); };
  const idx = (id) => blocks.findIndex((b) => b.id === id);
  const elOf = (id) => box.querySelector(`[data-id="${CSS.escape(id)}"] .bc`);
  // the blocks a block carries with it: those after it indented deeper
  const span = (i) => { let j = i + 1; while (j < blocks.length && (blocks[j].i || 0) > (blocks[i].i || 0)) j++; return j; };
  const hidden = () => { const h = new Set(); blocks.forEach((b, i) => { if (b.t === 'toggle' && !b.open) for (let j = i + 1; j < span(i); j++) h.add(blocks[j].id); }); return h; };
  const counts = () => Object.fromEntries((opt.comments || []).filter((c) => !c.resolved && c.block).reduce((m, c) => m.set(c.block, (m.get(c.block) || 0) + 1), new Map()));

  // a to-do given to someone is done when its step in the plan is
  const done = (b) => (opt.isDone ? opt.isDone(b) : !!b.c);
  function olNo(i) { let n = 1; for (let j = i - 1; j >= 0 && blocks[j].t === 'ol' && (blocks[j].i || 0) === (blocks[i].i || 0); j--) n++; return n; }
  function blockHtml(b, i, hide, cc) {
    const ce = editable ? 'contenteditable="true" spellcheck="true"' : '';
    let inner;
    if (b.t === 'hr') inner = '<hr>';
    else if (b.t === 'file') inner = `<div class="embed" data-embed="file" data-ref="${esc(b.fid || '')}"></div>`;
    else if (b.t === 'live') inner = `<div class="embed" data-embed="live" data-ref="${esc(b.src || '')}"></div>`;
    else if (b.t === 'decision') inner = `<div class="dec"><button type="button" class="dec-h" data-dec ${editable ? '' : 'disabled'} contenteditable="false">${icon('check', 14)}<b>${tr`Decizie`}</b>
        <span>${esc(opt.decisionLabel ? opt.decisionLabel(b) : '')}</span></button><div class="bc" ${ce} data-ph="${tr`Ce s-a hotărât`}">${clean(b.x)}</div></div>`;
    else if (b.t === 'table') {
      const rows = b.rows && b.rows.length ? b.rows : [['', ''], ['', '']];
      inner = `<div class="dtable"><table>${rows.map((r, ri) => `<tr>${r.map((c, ci) => `<${ri ? 'td' : 'th'} class="bc-cell" data-r="${ri}" data-c="${ci}" ${ce}>${clean(c)}</${ri ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>
        ${editable ? `<div class="dt-acts"><button type="button" class="linkbtn" data-tadd="row">${tr`+ rând`}</button><button type="button" class="linkbtn" data-tadd="col">${tr`+ coloană`}</button></div>` : ''}</div>`;
    } else {
      const lead = b.t === 'todo' ? `<input type="checkbox" class="bk" ${done(b) ? 'checked' : ''} ${editable || (opt.canTick && opt.canTick(b)) ? '' : 'disabled'} aria-label="${tr`Făcut`}">`
        : b.t === 'ul' ? '<span class="bul">•</span>' : b.t === 'ol' ? `<span class="bul">${olNo(i)}.</span>`
        : b.t === 'toggle' ? `<button type="button" class="tg ${b.open ? 'open' : ''}" aria-label="${tr`Pliază`}">▸</button>` : '';
      const ph = { h1: tr('Titlu'), h2: tr('Titlu'), h3: tr('Titlu'), todo: tr('De făcut'), toggle: tr('Pliabil'), code: tr('Cod') }[b.t] || (editable ? tr('Scrie, sau „/” pentru blocuri') : '');
      inner = `${lead}<div class="bc" ${ce} data-ph="${esc(ph)}">${b.t === 'code' ? esc(b.x || '') : clean(b.x)}</div>${b.t === 'todo' && opt.taskChip ? opt.taskChip(b) : ''}`;
    }
    return `<div class="blk t-${b.t}${b.t === 'todo' && done(b) ? ' done' : ''}" data-id="${esc(b.id)}" style="--i:${b.i || 0}" ${hide.has(b.id) ? 'hidden' : ''}>
      ${editable ? `<span class="bh" draggable="true" title="${tr`Trage ca să muți · click pentru meniu`}">⋮⋮</span>` : ''}${inner}
      ${cc[b.id] ? `<button type="button" class="bcom" data-com="${esc(b.id)}" title="${tr`Comentarii`}">${cc[b.id]}</button>` : ''}</div>`;
  }
  function render(focusId, pos) {
    const hide = hidden(), cc = counts();
    box.innerHTML = `<div class="dedit${editable ? ' on' : ''}">${blocks.map((b, i) => blockHtml(b, i, hide, cc)).join('')}</div>`;
    if (opt.onEmbeds) opt.onEmbeds(box);
    if (focusId) { const el = elOf(focusId); if (el) setCaret(el, pos == null ? (el.textContent || '').length : pos); }
  }
  const readBlock = (id) => { const b = blocks[idx(id)], el = elOf(id); if (b && el) b.x = b.t === 'code' ? el.innerText.replace(/\n$/, '') : clean(el.innerHTML); };
  function setType(b, t) {
    b.t = t;
    if (t === 'table' && !b.rows) b.rows = [['', '', ''], ['', '', ''], ['', '', '']];
    if (t === 'code') b.x = plainText(b.x);
  }
  function insertAfter(i, b) { blocks.splice(i + 1, 0, b); return b; }

  // ---------------------------------------------------------------- menus: "/" for blocks, "@" for people, the handle's menu
  function closeMenu() { if (menu) { menu.el.remove(); menu = null; } }
  function openMenu(anchor, items, onPick, kind) {
    closeMenu();
    const el = document.createElement('div'); el.className = 'dmenu';
    const r = anchor.getBoundingClientRect();
    el.style.top = `${Math.min(innerHeight - 280, r.bottom + 4) + scrollY}px`; el.style.left = `${Math.min(innerWidth - 270, r.left) + scrollX}px`;
    document.body.appendChild(el);
    menu = { el, items, onPick, kind, q: '', sel: 0 };
    drawMenu();
  }
  function drawMenu() {
    const list = menu.items.filter((x) => !menu.q || x.label.toLowerCase().includes(menu.q.toLowerCase()) || (x.key || '').startsWith(menu.q.toLowerCase()));
    menu.list = list; menu.sel = Math.min(menu.sel, Math.max(0, list.length - 1));
    let g = null;
    menu.el.innerHTML = list.length ? list.map((x, k) => { const head = x.group && x.group !== g ? `<div class="dmg">${esc(x.group)}</div>` : ''; g = x.group || g;
      return `${head}<button type="button" data-k="${k}" class="${k === menu.sel ? 'on' : ''}">${x.icon ? `<i class="dmi">${icon(x.icon, 18)}</i>` : ''}<span class="dmt"><b>${esc(x.label)}</b>${x.sub ? `<span>${esc(x.sub)}</span>` : ''}</span></button>`; }).join('')
      : `<div class="tiny" style="padding:8px">${tr`Nimic găsit.`}</div>`;
    $$('[data-k]', menu.el).forEach((b) => b.onmousedown = (e) => { e.preventDefault(); const x = menu.list[Number(b.dataset.k)]; const f = menu.onPick; closeMenu(); f(x); });
  }
  const blockItems = () => [...MENU, ...(opt.onLink ? [LINK] : []), ...(opt.onFile ? EMBEDS.slice(0, 1) : []), ...(opt.live ? EMBEDS.slice(1) : [])];

  function slashPick(b) {
    return (x) => {
      const el = elOf(b.id);
      // drop the "/query" that opened the menu
      if (el) { el.innerHTML = el.innerHTML.replace(/\/[^/<]*$/, ''); readBlock(b.id); }
      if (x.key === 'file') { opt.onFile(b, (fid) => { b.t = 'file'; b.fid = fid; b.x = ''; const nb = insertAfter(idx(b.id), { id: uid(), t: 'p', x: '' }); render(nb.id, 0); changed(); }); return; }
      if (x.key === 'link') { opt.onLink((href, label) => { b.x = `${b.x || ''}<a href="${esc(href)}" class="xref">${esc(label)}</a>&nbsp;`; render(b.id); changed(); }); return; }
      if (x.key.startsWith('live:')) { b.t = 'live'; b.src = x.key.slice(5); b.x = ''; const nb = insertAfter(idx(b.id), { id: uid(), t: 'p', x: '' }); render(nb.id, 0); changed(); return; }
      setType(b, x.key);
      if (x.key === 'hr') { const nb = insertAfter(idx(b.id), { id: uid(), t: 'p', x: '' }); render(nb.id, 0); }
      else render(b.id);
      changed();
    };
  }
  function mentionPick(b) {
    return (x) => {
      const el = elOf(b.id); if (!el) return;
      el.focus();
      const sel = getSelection(); const r = sel.getRangeAt(0);
      // remove the "@query" before the caret, then put the person in
      const pre = r.cloneRange(); pre.selectNodeContents(el); pre.setEnd(r.startContainer, r.startOffset);
      const typed = (pre.toString().match(/@[^@\s]*$/) || [''])[0];
      for (let k = 0; k < typed.length; k++) document.execCommand('delete');
      document.execCommand('insertHTML', false, `<span class="mention" data-p="${esc(x.key)}" contenteditable="false">@${esc(x.label)}</span>&nbsp;`);
      readBlock(b.id); changed();
    };
  }
  function handleMenu(b, anchor) {
    const items = [...(TEXTUAL.has(b.t) ? MENU.filter((x) => x.key !== b.t && TEXTUAL.has(x.key)).map((x) => ({ key: `to:${x.key}`, label: tr`Transformă în ${x.label.toLowerCase()}`, icon: x.icon })) : []),
      { key: 'dup', label: tr('Duplică') }, { key: 'del', label: tr('Șterge') }, ...(opt.onComment ? [{ key: 'com', label: tr('Comentează') }] : [])];
    openMenu(anchor, items, (x) => {
      const i = idx(b.id);
      if (x.key.startsWith('to:')) setType(b, x.key.slice(3));
      // a copy is a new line: it is not the same task as the original
      else if (x.key === 'dup') blocks.splice(span(i), 0, ...blocks.slice(i, span(i)).map((y) => { const c = { ...JSON.parse(JSON.stringify(y)), id: uid() }; delete c.task; return c; }));
      else if (x.key === 'del') { blocks.splice(i, span(i) - i); if (!blocks.length) blocks.push({ id: uid(), t: 'p', x: '' }); }
      else if (x.key === 'com') { opt.onComment(b.id); return; }
      render(); changed();
    }, 'block');
  }

  // ---------------------------------------------------------------- typing
  const MD = [[/^#\s$/, 'h1'], [/^##\s$/, 'h2'], [/^###\s$/, 'h3'], [/^[-*]\s$/, 'ul'], [/^1[.)]\s$/, 'ol'], [/^\[\s?\]\s$/, 'todo'], [/^>\s$/, 'quote'], [/^```$/, 'code'], [/^---$/, 'hr']];
  box.addEventListener('input', (e) => {
    const cell = e.target.closest('.bc-cell');
    const row = e.target.closest('.blk'); if (!row) return;
    const b = blocks[idx(row.dataset.id)]; if (!b) return;
    if (cell) { b.rows[Number(cell.dataset.r)][Number(cell.dataset.c)] = clean(cell.innerHTML); changed(); return; }
    const el = e.target.closest('.bc'); if (!el) return;
    const txt = el.textContent.replace(/ /g, ' ');
    if (b.t === 'p') {
      const hit = MD.find(([re]) => re.test(txt));
      if (hit) { b.x = ''; setType(b, hit[1]); if (hit[1] === 'hr') { const nb = insertAfter(idx(b.id), { id: uid(), t: 'p', x: '' }); render(nb.id, 0); } else render(b.id, 0); changed(); return; }
    }
    readBlock(b.id);
    if (menu && menu.kind !== 'block') {
      const m = (menu.kind === 'slash' ? txt.match(/\/([^/]*)$/) : txt.slice(0, caretOffset(el)).match(/@([^@\s]*)$/));
      if (!m) closeMenu(); else { menu.q = m[1]; drawMenu(); }
    } else if (e.data === '/' && b.t !== 'code') openMenu(el, blockItems(), slashPick(b), 'slash');
    else if (e.data === '@' && (opt.people || []).length && b.t !== 'code') openMenu(el, opt.people.map((p) => ({ key: p.id, label: p.name, sub: p.title || '' })), mentionPick(b), 'mention');
    changed();
  });
  box.addEventListener('keydown', (e) => {
    if (menu && menu.kind !== 'block') {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); menu.sel = (menu.sel + (e.key === 'ArrowDown' ? 1 : -1) + menu.list.length) % Math.max(1, menu.list.length); drawMenu(); return; }
      if (e.key === 'Enter' && menu.list.length) { e.preventDefault(); const x = menu.list[menu.sel], f = menu.onPick; closeMenu(); f(x); return; }
      if (e.key === 'Escape') { closeMenu(); return; }
    }
    const el = e.target.closest('.bc'); if (!el) return;
    const row = el.closest('.blk'), b = blocks[idx(row.dataset.id)], i = idx(b.id);
    const mod = e.metaKey || e.ctrlKey;
    if (mod && ['b', 'i', 'u'].includes(e.key.toLowerCase()) && b.t !== 'code') { e.preventDefault(); document.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]); readBlock(b.id); changed(); return; }
    if (mod && e.key.toLowerCase() === 'e' && b.t !== 'code') { e.preventDefault(); const t = getSelection().toString(); if (t) { document.execCommand('insertHTML', false, `<code>${esc(t)}</code>`); readBlock(b.id); changed(); } return; }
    if (mod && e.key.toLowerCase() === 'k' && b.t !== 'code') { e.preventDefault(); linkAt(b); return; }
    if (e.key === 'Tab') { e.preventDefault(); readBlock(b.id); const end = span(i), d = e.shiftKey ? -1 : 1, pos = caretOffset(el);
      if (!e.shiftKey && i > 0 && (b.i || 0) > (blocks[i - 1].i || 0)) return;
      for (let j = i; j < end; j++) blocks[j].i = Math.max(0, Math.min(4, (blocks[j].i || 0) + d));
      render(b.id, pos); changed(); return; }
    if (e.key === 'Enter' && !e.shiftKey) {
      if (b.t === 'code') return;   // a new line inside the code
      e.preventDefault();
      readBlock(b.id);
      const cont = ['ul', 'ol', 'todo'].includes(b.t);
      if (cont && !el.textContent.trim()) { if (b.i) b.i--; else b.t = 'p'; render(b.id, 0); changed(); return; }
      // split at the caret: what follows goes to the new block
      const sel = getSelection(), r = sel.getRangeAt(0), tail = r.cloneRange();
      tail.selectNodeContents(el); tail.setStart(r.startContainer, r.startOffset);
      const holder = document.createElement('div'); holder.appendChild(tail.extractContents());
      b.x = clean(el.innerHTML);
      const nb = insertAfter(b.t === 'toggle' && b.open ? i : span(i) - 1, { id: uid(), t: cont ? b.t : 'p', x: clean(holder.innerHTML), i: b.t === 'toggle' ? (b.i || 0) + (b.open ? 1 : 0) : (b.i || 0) });
      render(nb.id, 0); changed(); return;
    }
    if (e.key === 'Backspace' && atStart(el) && getSelection().isCollapsed) {
      if (b.t !== 'p') { e.preventDefault(); readBlock(b.id); b.t = 'p'; render(b.id, 0); changed(); return; }
      if (b.i) { e.preventDefault(); b.i--; render(b.id, 0); changed(); return; }
      const prev = blocks.slice(0, i).reverse().find((x) => !hidden().has(x.id));
      if (prev && TEXTUAL.has(prev.t)) {
        e.preventDefault(); readBlock(b.id);
        const join = plainText(prev.x).length;
        prev.x = prev.t === 'code' ? prev.x + plainText(b.x) : clean(prev.x + b.x);
        blocks.splice(i, 1); render(prev.id, join); changed(); return;
      }
      if (prev && !TEXTUAL.has(prev.t) && !el.textContent) { e.preventDefault(); blocks.splice(idx(prev.id), 1); render(b.id, 0); changed(); }
      return;
    }
    if ((e.key === 'ArrowUp' && atStart(el)) || (e.key === 'ArrowDown' && atEnd(el))) {
      const vis = blocks.filter((x) => !hidden().has(x.id) && TEXTUAL.has(x.t)); const k = vis.findIndex((x) => x.id === b.id) + (e.key === 'ArrowUp' ? -1 : 1);
      if (vis[k]) { e.preventDefault(); const t = elOf(vis[k].id); setCaret(t, e.key === 'ArrowUp' ? t.textContent.length : 0); }
    }
  });
  function linkAt(b) {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const bar = document.createElement('div'); bar.className = 'dmenu dlink';
    const r = range.getBoundingClientRect();
    bar.style.top = `${r.bottom + 6 + scrollY}px`; bar.style.left = `${Math.min(innerWidth - 300, r.left) + scrollX}px`;
    bar.innerHTML = `<input type="url" placeholder="https://" aria-label="${tr`Adresa linkului`}"><button type="button" class="btn small dark">${tr`Pune`}</button>`;
    document.body.appendChild(bar);
    const inp = $('input', bar); inp.focus();
    const done = (ok) => { const u = inp.value.trim(); bar.remove(); sel.removeAllRanges(); sel.addRange(range);
      if (ok && /^(https?:\/\/|mailto:)/i.test(u)) { document.execCommand('createLink', false, u); readBlock(b.id); changed(); } };
    $('button', bar).onclick = () => done(true);
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done(true); } if (e.key === 'Escape') done(false); };
  }

  // ---------------------------------------------------------------- clicks: ticks, toggles, table, handle menu, comments, links
  box.addEventListener('click', (e) => {
    const row = e.target.closest('.blk'); if (!row) return;
    const b = blocks[idx(row.dataset.id)];
    if (e.target.matches('.bk')) {
      const was = done(b);
      b.c = e.target.checked; row.classList.toggle('done', b.c);
      if (opt.onTick) opt.onTick(b, b.c, () => { b.c = was; e.target.checked = was; row.classList.toggle('done', was); });
      if (editable) changed();
      return;
    }
    if (e.target.closest('[data-task]') && opt.onTask) { opt.onTask(b, e.target.closest('[data-task]'), commit); return; }
    if (e.target.closest('[data-dec]') && opt.onDecision) { opt.onDecision(b, e.target.closest('[data-dec]'), commit); return; }
    const xr = e.target.closest('a.xref');
    if (xr) { e.preventDefault(); location.hash = xr.getAttribute('href'); return; }
    if (e.target.closest('.tg')) { b.open = !b.open; render(); if (editable) changed(); return; }
    if (e.target.closest('[data-com]') && opt.onComment) { opt.onComment(b.id); return; }
    const ta = e.target.closest('[data-tadd]');
    if (ta) { if (ta.dataset.tadd === 'row') b.rows.push(b.rows[0].map(() => '')); else b.rows.forEach((r) => r.push('')); render(); changed(); return; }
    if (e.target.closest('.bh')) { handleMenu(b, e.target.closest('.bh')); return; }
    const a = e.target.closest('a[href]');
    if (a && (!editable || e.metaKey || e.ctrlKey)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener'); }
  });
  box.addEventListener('paste', (e) => {
    const el = e.target.closest('.bc, .bc-cell'); if (!el) return;
    e.preventDefault();
    const html = e.clipboardData.getData('text/html'), text = e.clipboardData.getData('text/plain');
    const row = el.closest('.blk'), b = blocks[idx(row.dataset.id)];
    if (b.t === 'code' || !html) document.execCommand('insertText', false, text);
    else document.execCommand('insertHTML', false, clean(html));
  });
  document.addEventListener('mousedown', (e) => { if (menu && !menu.el.contains(e.target)) closeMenu(); }, true);

  // ---------------------------------------------------------------- dragging blocks by their handle
  box.addEventListener('dragstart', (e) => { const h = e.target.closest('.bh'); if (!h) return; drag = h.closest('.blk').dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag); });
  box.addEventListener('dragover', (e) => { if (!drag) return; const row = e.target.closest('.blk'); if (!row) return; e.preventDefault();
    $$('.blk.dropb, .blk.dropa', box).forEach((x) => x.classList.remove('dropb', 'dropa'));
    const r = row.getBoundingClientRect(); row.classList.add(e.clientY < r.top + r.height / 2 ? 'dropb' : 'dropa'); });
  box.addEventListener('drop', (e) => {
    if (!drag) return; e.preventDefault();
    const row = e.target.closest('.blk'); const from = idx(drag); drag = null;
    $$('.blk.dropb, .blk.dropa', box).forEach((x) => x.classList.remove('dropb', 'dropa'));
    if (!row || from < 0) return;
    const before = e.clientY < row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2;
    const moving = blocks.splice(from, span(from) - from);
    let to = idx(row.dataset.id);
    if (to < 0) { blocks.splice(from, 0, ...moving); return; }
    if (!before) to = span(to);
    blocks.splice(to, 0, ...moving); render(); changed();
  });
  box.addEventListener('dragover', (e) => { if (!drag && opt.onDropFiles && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); box.classList.add('dropping'); } });
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('dropping'); });
  box.addEventListener('drop', (e) => {
    if (drag || !opt.onDropFiles || !e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault(); box.classList.remove('dropping');
    const row = e.target.closest('.blk'); const at = row ? idx(row.dataset.id) : blocks.length - 1;
    opt.onDropFiles([...e.dataTransfer.files], (fids) => { blocks.splice(at + 1, 0, ...fids.map((fid) => ({ id: uid(), t: 'file', fid }))); render(); changed(); });
  });
  box.addEventListener('dragend', () => { drag = null; $$('.blk.dropb, .blk.dropa', box).forEach((x) => x.classList.remove('dropb', 'dropa')); });

  // ---------------------------------------------------------------- the format bar over selected text
  let fbar = null;
  const hideBar = () => { if (fbar) { fbar.remove(); fbar = null; } };
  const showBar = () => {
    if (!editable) return;
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return hideBar();
    const r = sel.getRangeAt(0), el = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
    const bc = el && el.closest('.bc'); if (!bc || !box.contains(bc) || bc.closest('.t-code')) return hideBar();
    const rect = r.getBoundingClientRect();
    if (!fbar) {
      fbar = document.createElement('div'); fbar.className = 'fbar';
      fbar.innerHTML = [['bold', '<b>B</b>', tr('Îngroșat')], ['italic', '<i>I</i>', tr('Cursiv')], ['underline', '<u>U</u>', tr('Subliniat')], ['strikeThrough', '<s>S</s>', tr('Tăiat')],
        ['code', '<code>&lt;/&gt;</code>', tr('Cod')], ['link', tr('Link'), tr('Link')], ...(opt.onComment ? [['comment', tr('Comentează'), tr('Comentează')]] : [])]
        .map(([k, l, t]) => `<button type="button" data-fx="${k}" title="${esc(t)}">${l}</button>`).join('');
      document.body.appendChild(fbar);
      fbar.addEventListener('mousedown', (e) => e.preventDefault());
      fbar.addEventListener('click', (e) => {
        const k = e.target.closest('[data-fx]'); if (!k) return;
        const s2 = getSelection(); const cell = s2.rangeCount && s2.getRangeAt(0).startContainer.parentElement.closest('.blk'); const b = cell && blocks[idx(cell.dataset.id)];
        if (!b) return;
        if (k.dataset.fx === 'link') { hideBar(); linkAt(b); return; }
        if (k.dataset.fx === 'comment') { hideBar(); opt.onComment(b.id); return; }
        if (k.dataset.fx === 'code') { const t = s2.toString(); if (t) document.execCommand('insertHTML', false, `<code>${esc(t)}</code>`); }
        else document.execCommand(k.dataset.fx);
        readBlock(b.id); changed();
      });
    }
    fbar.style.top = `${rect.top + scrollY - 44}px`; fbar.style.left = `${Math.max(8, rect.left + scrollX + rect.width / 2 - 150)}px`;
  };
  const onSel = () => setTimeout(showBar, 0);
  document.addEventListener('selectionchange', onSel);
  render();
  return {
    destroy: () => { document.removeEventListener('selectionchange', onSel); hideBar(); closeMenu(); },
    get: () => blocks,
    set: (bl) => { blocks = (bl && bl.length ? bl : [{ id: uid(), t: 'p', x: '' }]).map((b) => ({ ...b, id: b.id || uid() })); render(); },
    setComments: (c) => { opt.comments = c; render(); },
    refresh: () => render(),
    focusEnd: () => { const last = blocks[blocks.length - 1]; const el = last && elOf(last.id); if (el) setCaret(el, el.textContent.length); },
    busy: () => !!menu || box.contains(document.activeElement),
  };
}

// ---------------------------------------------------------------- comparing two versions: one line per block, words marked
const PREFIX = { h1: '# ', h2: '## ', h3: '### ', ul: '• ', ol: '1. ', quote: '> ', callout: '! ', code: '` ', toggle: '▸ ', decision: '◆ ' };
export const blockLine = (b) => (b.t === 'hr' ? '———' : b.t === 'table' ? (b.rows || []).map((r) => r.map(plainText).join(' | ')).join(' / ')
  : `${'  '.repeat(b.i || 0)}${b.t === 'todo' ? (b.c ? '☑ ' : '☐ ') : PREFIX[b.t] || ''}${b.t === 'code' ? b.x || '' : plainText(b.x)}`);
function lcs(a, b) {
  const n = a.length, m = b.length, dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) { if (a[i] === b[j]) { out.push(['=', a[i]]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push(['-', a[i++]]); else out.push(['+', b[j++]]); }
  while (i < n) out.push(['-', a[i++]]); while (j < m) out.push(['+', b[j++]]);
  return out;
}
// → HTML: unchanged lines plain, removed struck, added marked; a changed line shows its words
export function diffHtml(oldBlocks, newBlocks) {
  const a = oldBlocks.map(blockLine), b = newBlocks.map(blockLine);
  const ops = lcs(a, b), out = [];
  for (let k = 0; k < ops.length; k++) {
    const [o, line] = ops[k];
    if (o === '-' && ops[k + 1] && ops[k + 1][0] === '+') {
      const w = lcs(line.split(/(\s+)/), ops[k + 1][1].split(/(\s+)/));
      out.push(`<div class="dl ch">${w.map(([q, t]) => (q === '=' ? esc(t) : q === '-' ? `<del>${esc(t)}</del>` : `<ins>${esc(t)}</ins>`)).join('')}</div>`); k++;
    } else out.push(`<div class="dl ${o === '-' ? 'rm' : o === '+' ? 'add' : ''}">${o === '-' ? `<del>${esc(line) || '&nbsp;'}</del>` : o === '+' ? `<ins>${esc(line) || '&nbsp;'}</ins>` : esc(line) || '&nbsp;'}</div>`);
  }
  return out.join('');
}
