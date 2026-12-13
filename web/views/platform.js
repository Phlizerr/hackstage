// "Cum funcționează" → Platforma: the build spec explained, one page per feature and integration, every page with its
// own diagram. Diagrams come from a few data-driven templates (chain, tree, io, grid, timeline) so they stay consistent
// and fit a 375 px phone. Routes: #/info/platforma (overview) and #/info/f/<id> (a feature or an integration).
import { esc, $, $$, tr } from '../lib.js';
import { PHASES, GROUPS, FEATURES, INTEGRATIONS, CHANGE_PATH, OBJECTS, FLOWS, FR, QUALITY, ALL, byId } from './platform-data.js';
import { decide, SAMPLE } from '../admission.js';

const ST = { da: [tr('în prototip'), 'ok'], concept: ['concept', 'sun'], plan: ['planificat', ''] };
const FST = { live: [tr('Există și funcționează'), 'ok'], concept: [tr('Concept în prototip'), 'sun'], plan: [tr('Planificat'), ''] };
const link = (id) => `#/info/f/${id}`;

// ---------------------------------------------------------------- diagram kit
let uid = 0;
const marker = (id, cls = 'f-ink') => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="${cls}"/></marker>`;
// split into lines that fit a width (approximate glyph widths for Geist)
function wrap(text, w, px, bold) {
  const cw = px * (bold ? 0.56 : 0.53), max = Math.max(4, Math.floor((w - 14) / cw));
  const out = []; let cur = '';
  for (const word of String(text || '').split(' ')) {
    if (!cur) cur = word; else if ((cur + ' ' + word).length <= max) cur += ' ' + word; else { out.push(cur); cur = word; }
  }
  if (cur) out.push(cur);
  return out;
}
const tx = (s) => esc(s);
// a box with centred title lines (13 px bold) and subtitle lines (11 px)
function box(x, y, w, it, o = {}) {
  const tl = wrap(it.t, w, o.tp || 13, true), sl = it.s ? wrap(it.s, w, 11) : [];
  const h = o.h || 14 + tl.length * 16 + sl.length * 14;
  const top = y + (h - (tl.length * 16 + sl.length * 14)) / 2 + 12;
  const tc = it.tc || '';
  const body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" class="${it.c || 'b'}"/>
    ${tl.map((l, i) => `<text x="${x + w / 2}" y="${top + i * 16}" text-anchor="middle" class="t-b ${tc}" ${o.tp ? `style="font-size:${o.tp}px"` : ''}>${tx(l)}</text>`).join('')}
    ${sl.map((l, i) => `<text x="${x + w / 2}" y="${top + tl.length * 16 + i * 14}" text-anchor="middle" class="t-s ${tc}">${tx(l)}</text>`).join('')}`;
  return { h, svg: it.href ? `<a href="${it.href}" class="dg-link">${body}</a>` : body };
}
const svgWrap = (h, inner, title, defs = '') => `<svg viewBox="0 0 340 ${Math.ceil(h)}" role="img"><title>${tx(title)}</title><defs>${defs}</defs>${inner}</svg>`;

// vertical steps with arrows; optional side box (k: ok | bad | d) and label on the incoming arrow (via)
function chain(items, title, o = {}) {
  const id = `c${++uid}`, side = items.some((i) => i.side || i.tag);
  const X = 8, W = side ? (o.mainW || 214) : 324, SX = X + W + 16, SW = 340 - 8 - SX;
  let y = 6; const parts = [];
  items.forEach((it, i) => {
    if (i > 0) {
      const gap = it.via ? 30 : 20;
      parts.push(`<path d="M${X + W / 2} ${y}V${y + gap - 2}" class="ln" marker-end="url(#${id})"/>`);
      if (it.via) parts.push(`<text x="${X + W / 2 + 8}" y="${y + gap / 2 + 4}" class="t-s">${tx(it.via)}</text>`);
      y += gap;
    }
    const b = box(X, y, W, it);
    parts.push(b.svg);
    if (it.side) {
      const sb = box(SX, 0, SW, it.side, { tp: 12 });
      const sy = y + b.h / 2 - sb.h / 2;
      const s2 = box(SX, sy, SW, it.side, { tp: 12 });
      const cls = it.side.k === 'bad' ? 'ln-bad' : it.side.k === 'ok' ? 'ln-ok' : 'ln-d';
      parts.push(`<path d="M${X + W} ${y + b.h / 2}H${SX - 2}" class="${cls}" marker-end="url(#${id}${it.side.k === 'bad' ? 'b' : ''})"/>`, s2.svg);
    }
    if (it.tag) {
      const tl = wrap(it.tag, SW, 11);
      const th = 10 + tl.length * 13, ty = y + b.h / 2 - th / 2;
      parts.push(`<rect x="${SX}" y="${ty}" width="${SW}" height="${th}" rx="9" class="b-s"/>`,
        ...tl.map((l, j) => `<text x="${SX + SW / 2}" y="${ty + 15 + j * 13}" text-anchor="middle" class="t-m">${tx(l)}</text>`),
        `<path d="M${X + W} ${y + b.h / 2}H${SX}" class="ln-d"/>`);
    }
    y += b.h;
  });
  return svgWrap(y + 6, parts.join(''), title, marker(id) + marker(`${id}b`, 'f-bad'));
}

// root → up to 3–4 children → stacked grandchildren
function tree(d, title) {
  const kids = d.kids || [], n = kids.length, gap = 8, kw = (324 - gap * (n - 1)) / n;
  const r = box(70, 6, 200, d.root);
  const ky = r.h + 6 + 34;
  const kb = kids.map((k, i) => box(8 + i * (kw + gap), ky, kw, k, { tp: 12 }));
  const kh = Math.max(...kb.map((b) => b.h));
  const parts = [r.svg, `<path d="M170 ${6 + r.h}V${ky - 16}M${8 + kw / 2} ${ky - 16}H${8 + (n - 1) * (kw + gap) + kw / 2}" class="ln"/>`];
  let maxY = ky + kh;
  kids.forEach((k, i) => {
    const x = 8 + i * (kw + gap);
    parts.push(`<path d="M${x + kw / 2} ${ky - 16}V${ky}" class="ln"/>`, box(x, ky, kw, k, { tp: 12, h: kh }).svg);
    let gy = ky + kh + 12;
    (k.kids || []).forEach((g, j) => {
      const gb = box(x + 8, gy, kw - 16, { c: 'b', ...g }, { tp: 11 });
      parts.push(`<path d="M${x + 4} ${j === 0 ? ky + kh : gy - 12}V${gy + gb.h / 2}H${x + 8}" class="ln-d"/>`, gb.svg);
      gy += gb.h + 8;
    });
    maxY = Math.max(maxY, gy);
  });
  return svgWrap(maxY + 4, parts.join(''), title);
}

// in → center → out (also used for the links graph: depends on → feature → feeds)
function io(d, title) {
  const id = `i${++uid}`, LX = 8, LW = 100, CX = 124, CW = 92, RX = 232, RW = 100, top = d.lt || d.rt ? 24 : 6;
  const col = (items, x, w) => { let y = top; return items.map((it) => { const b = box(x, y, w, { c: 'b', ...it }, { tp: 12 }); const r = { ...b, y }; y += b.h + 8; return r; }); };
  const L = col(d.left || [], LX, LW), R = col(d.right || [], RX, RW);
  const end = Math.max(top + 50, ...[...L, ...R].map((b) => b.y + b.h));
  const c = box(CX, top, CW, d.center, { h: end - top });
  const parts = [d.lt ? `<text x="${LX + LW / 2}" y="14" text-anchor="middle" class="t-s">${tx(d.lt)}</text>` : '',
    d.rt ? `<text x="${RX + RW / 2}" y="14" text-anchor="middle" class="t-s">${tx(d.rt)}</text>` : '', c.svg,
    ...L.map((b) => `${b.svg}<path d="M${LX + LW} ${b.y + b.h / 2}H${CX - 2}" class="ln" marker-end="url(#${id})"/>`),
    ...R.map((b) => `<path d="M${CX + CW} ${b.y + b.h / 2}H${RX - 2}" class="ln" marker-end="url(#${id})"/>${b.svg}`)];
  if (!(d.left || []).length) parts.push(`<text x="${LX + LW / 2}" y="${top + 30}" text-anchor="middle" class="t-s">${tx(d.lempty || '—')}</text>`);
  if (!(d.right || []).length) parts.push(`<text x="${RX + RW / 2}" y="${top + 30}" text-anchor="middle" class="t-s">${tx(d.rempty || '—')}</text>`);
  return svgWrap(end + 6, parts.join(''), title, marker(id));
}

// rows × columns of small verdict cells
const CELL = { ok: 'b-ok', bad: 'b-bad', warn: 'b-warn', s: 'b-s' };
function grid(d, title) {
  const LW = 104, n = d.cols.length, cw = (340 - 8 - LW - 8 - (n - 1) * 4) / n, x0 = 8 + LW + 4;
  const hl = d.cols.map((c) => wrap(c, cw + 6, 11, true)), hh = 10 + Math.max(...hl.map((l) => l.length)) * 13;
  const parts = d.cols.map((c, i) => hl[i].map((l, j) => `<text x="${x0 + i * (cw + 4) + cw / 2}" y="${14 + j * 13}" text-anchor="middle" class="t-s t-b">${tx(l)}</text>`).join(''));
  let y = hh;
  d.rows.forEach(([label, ...cells]) => {
    const ll = wrap(label, LW, 12, true), rh = Math.max(30, 10 + ll.length * 14);
    parts.push(...ll.map((l, j) => `<text x="8" y="${y + rh / 2 + 4 - (ll.length - 1) * 7 + j * 14}" class="t-b" style="font-size:12px">${tx(l)}</text>`));
    cells.forEach(([k, t], i) => {
      const x = x0 + i * (cw + 4);
      parts.push(`<rect x="${x}" y="${y + 3}" width="${cw}" height="${rh - 6}" rx="8" class="${CELL[k] || 'b'}"/>
        <text x="${x + cw / 2}" y="${y + rh / 2 + 4}" text-anchor="middle" class="t-s" style="fill:var(--ink)">${tx(t)}</text>`);
    });
    y += rh;
  });
  return svgWrap(y + 4, parts.join(''), title);
}

// bars on a shared axis (memberships, shifts, plan steps)
function timeline(d, title) {
  const LW = 96, X = 8 + LW + 8, W = 340 - 8 - X, n = d.axis.length;
  const parts = d.axis.map((a, i) => `<text x="${X + (W * i) / (n - 1)}" y="12" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" class="t-s">${tx(a)}</text>
    <path d="M${X + (W * i) / (n - 1)} 18V${22 + d.rows.length * 40}" class="ln-d"/>`);
  d.rows.forEach(([label, note, from, to, cls], i) => {
    const y = 24 + i * 40;
    parts.push(`<text x="8" y="${y + 14}" class="t-b" style="font-size:12px">${tx(label)}</text>
      <rect x="${X + W * from}" y="${y}" width="${Math.max(8, W * (to - from))}" height="18" rx="9" class="${cls}"/>
      <text x="${X + W * from}" y="${y + 31}" class="t-s">${tx(note)}</text>`);
  });
  return svgWrap(24 + d.rows.length * 40 + 2, parts.join(''), title);
}

const DG = { chain: (d, t) => chain(d.items, t), tree, io, grid, timeline };
const diagram = (f) => (f.dg ? DG[f.dg.type](f.dg, f.name) : f.in ? io({ lt: tr('Intră în platformă'), rt: tr('Iese din platformă'),
  center: { t: 'New Horizon', s: f.code, c: 'b-ink', tc: 't-w' }, left: f.in[0] === tr('Nimic') ? [] : [{ t: f.in[0], s: f.in[1] }],
  right: f.out[0] === tr('Nimic') ? [] : [{ t: f.out[0], s: f.out[1], c: 'b-sun' }], lempty: tr('nimic'), rempty: tr('nimic') }, f.name) : '');

// the links graph of a feature: what it depends on → it → what it feeds (each box opens that page)
function linksGraph(f) {
  const item = (id) => { const x = byId(id); return x ? { t: x.code, s: x.name, href: link(id), c: 'b' } : null; };
  const left = f.deps.includes('*') ? [{ t: 'toate', s: tr('datele fiecărei funcții') }] : f.deps.map(item).filter(Boolean);
  const right = (f.feeds || []).includes('*') ? [{ t: 'toate', s: tr('fiecare funcție') }] : (f.feeds || []).map(item).filter(Boolean);
  return io({ lt: tr('Depinde de'), rt: tr('Alimentează'), center: { t: f.code, s: f.name, c: 'b-sun' }, left, right, lempty: tr('nimic'), rempty: tr('nimic') }, tr`Legăturile ${f.code}`);
}

// the feature map: four phases, every feature and integration a clickable chip coloured by its state
function featureMap() {
  const CH = { live: 'b-ok', concept: 'b-sun', plan: 'b' };
  const W = 76, H = 52, G = 6, perRow = 4;
  let y = 4; const parts = [];
  [1, 2, 3, 4].forEach((p) => {
    const items = ALL.filter((f) => f.phase === p);
    parts.push(`<text x="8" y="${y + 14}" class="t-b">${tx(PHASES[p][0])}</text><text x="70" y="${y + 14}" class="t-s">${tx(PHASES[p][1])}</text>`);
    y += 22;
    items.forEach((f, i) => {
      const x = 8 + (i % perRow) * (W + G), yy = y + Math.floor(i / perRow) * (H + G);
      const nl = wrap(f.name, W + 6, 9);
      const nm = nl.slice(0, 2).map((l, j) => (j === 1 && nl.length > 2 ? `${l}…` : l));
      parts.push(`<a href="${link(f.id)}" class="dg-link"><rect x="${x}" y="${yy}" width="${W}" height="${H}" rx="10" class="${CH[f.status]}${f.group === 'integrari' ? ' dg-int' : ''}"/>
        <text x="${x + W / 2}" y="${yy + 17}" text-anchor="middle" class="t-m t-b">${tx(f.code)}</text>
        ${nm.map((l, j) => `<text x="${x + W / 2}" y="${yy + 31 + j * 11}" text-anchor="middle" class="t-s" style="font-size:9px">${tx(l)}</text>`).join('')}</a>`);
    });
    y += Math.ceil(items.length / perRow) * (H + G) + 10;
  });
  return svgWrap(y, parts.join(''), tr('Harta funcțiilor, pe faze'));
}

// the one path every change takes
function changePath() {
  return chain(CHANGE_PATH.map(([t, s, id, no], i) => ({ t, s, c: i === 4 ? 'b-ink' : id ? 'b' : 'b-ok', tc: i === 4 ? 't-w' : '', href: id ? link(id) : null,
    side: no ? { t: no, c: i === 3 ? 'b-warn' : 'b-bad', k: i === 3 ? 'd' : 'bad' } : null })), tr('Drumul fiecărei schimbări'), { mainW: 200 });
}

const reqList = (reqs) => `<ul class="reqs">${reqs.map(([c, t, s]) => `<li><span class="rcode">${esc(c)}</span><span class="grow">${esc(t)}</span><span class="chip ${ST[s][1]}">${ST[s][0]}</span></li>`).join('')}</ul>`;
const legend = () => `<div class="row legend">${tr`<span class="chip ok">în prototip</span><span class="chip sun">concept</span><span class="chip">planificat</span>`}</div>`;

// ---------------------------------------------------------------- the admission simulator (ADM page and console)
export function admissionSim(el, site = SAMPLE) {
  let history = [], item = site.items[0].key, gate = site.gates[0].key, day = 2, dir = 'in', offline = false;
  const log = [];
  const draw = () => {
    el.innerHTML = `<div class="sim">
      <div class="field-row"><div><label for="as-i">${tr`Bilet sau acreditare`}</label><select id="as-i">${site.items.map((x) => `<option value="${x.key}" ${x.key === item ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <div><label for="as-g">${tr`Poarta`}</label><select id="as-g">${site.gates.map((x) => `<option value="${x.key}" ${x.key === gate ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div></div>
      <div class="field-row"><div><label for="as-d">${tr`Ziua`}</label><select id="as-d">${site.days.map((x) => `<option value="${x.no}" ${x.no === day ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>
        <div><label>${tr`Sensul`}</label><div class="seg2"><button data-dir="in" class="${dir === 'in' ? 'on' : ''}">${tr`Intrare`}</button><button data-dir="out" class="${dir === 'out' ? 'on' : ''}">${tr`Ieșire`}</button></div></div></div>
      <label class="check"><input type="checkbox" id="as-off" ${offline ? 'checked' : ''}/> ${tr`Telefonul e offline`}</label>
      <button class="btn dark block mt" id="as-go">${tr`Scanează`}</button>
      <div id="as-v"></div>
      ${log.length ? `<div class="tiny mt">${tr`Scanările acestui bilet sau acreditări, în ordine`}</div><div class="slog">${log.map((l) => `<div class="${l.ok ? 'ok' : 'bad'}"><b>${esc(l.verdict)}</b> · ${esc(l.where)}</div>`).join('')}</div>
        <button class="btn small ghost mt" id="as-reset">${tr`Începe din nou`}</button>` : ''}
    </div>`;
    $('#as-i', el).onchange = (e) => { item = e.target.value; history = []; log.length = 0; draw(); };
    $('#as-g', el).onchange = (e) => { gate = e.target.value; draw(); };
    $('#as-d', el).onchange = (e) => { day = Number(e.target.value); draw(); };
    $('#as-off', el).onchange = (e) => { offline = e.target.checked; };
    $$('[data-dir]', el).forEach((b) => b.onclick = () => { dir = b.dataset.dir; draw(); });
    const rs = $('#as-reset', el); if (rs) rs.onclick = () => { history = []; log.length = 0; draw(); };
    $('#as-go', el).onclick = () => {
      const it = site.items.find((x) => x.key === item), g = site.gates.find((x) => x.key === gate);
      const v = decide(it, { gate: g, day, dir, history }, site);
      history.push({ day, dir, ok: v.ok });
      log.unshift({ ok: v.ok, verdict: v.verdict, where: `${g.name} · ${site.days.find((x) => x.no === day).label} · ${dir === 'in' ? 'intrare' : tr('ieșire')}${offline ? ' · offline' : ''}` });
      draw();
      $('#as-v', el).innerHTML = `<div class="verdict-card ${v.ok ? 'ok' : 'bad'}"><div class="vt">${v.ok ? '✓' : '✕'} ${esc(v.verdict)}</div>
        <div class="small">${esc(v.why)}</div><div class="tiny" style="margin-top:6px">${tr`<b>Ce faci:</b> ${esc(v.todo)}${v.left != null ? tr` · mai are ${v.left} intrări azi` : ''}`}</div>
        ${offline ? `<div class="tiny" style="margin-top:6px">${tr`Decis pe telefon, fără server: aceleași reguli, același răspuns. Scanarea se trimite la sincronizare.`}</div>` : ''}</div>`;
    };
  };
  draw();
}

// ---------------------------------------------------------------- pages
export function render(root, params, ctx, nav = '') {
  const [sub, id] = params;
  if (sub === 'f' && byId(id)) return featurePage(root, byId(id), nav);
  return overview(root, nav);
}

function overview(root, nav) {
  const n = (s) => ALL.filter((f) => f.status === s).length;
  root.innerHTML = `<div class="wrap page plat">
    <span class="eyebrow">${tr`Cum funcționează`}</span>
    ${nav}
    <a class="back mt" href="#/info/organizatori">${tr`← Platforma organizatorului`}</a>
    <h1 style="margin-top:6px">${tr`Toate funcțiile`}</h1>
    <p class="lead" style="max-width:660px">${tr`New Horizon devine sursa de adevăr pentru bilete, fani, acreditări, accesul pe teren și banii din bilete,
      și se conectează la instrumentele care conduc restul festivalului. Asta înseamnă 26 de funcții în patru faze, plus 6 integrări.`}</p>
    <div class="grid2 mt">
      <div class="card"><h3 style="margin:0">${tr`Platforma ține`}</h3><p class="small" style="margin:6px 0 0">${tr`Evenimentele și configurarea lor, biletele și prețurile, vânzarea și revânzarea, conturile fanilor și ale staff-ului, permisiunile, acreditările pentru toți cei de pe teren, porțile și admiterea, aprobările și auditul pentru toate acestea, decontul biletelor.`}</p></div>
      <div class="card"><h3 style="margin:0">${tr`Se conectează, nu construiește`}</h3><p class="small" style="margin:6px 0 0">${tr`Managementul proiectelor, bugetele și achizițiile, turele și HR-ul echipelor de dincolo de porți, salariile, contabilitatea și calendarul companiei.`}</p></div>
    </div>

    <section class="sec"><h2>${tr`Harta funcțiilor`}</h2>
      <p>${tr`Se citește de sus în jos: motorul de vânzare funcționează deja, iar fiecare fază se sprijină pe cea de deasupra. Apasă pe o funcție ca să vezi pagina ei.`}</p>
      <div class="row legend">${tr`<span class="chip ok">există și funcționează (${n('live')})</span><span class="chip sun">concept în prototip (${n('concept')})</span><span class="chip">planificat (${n('plan')})</span>`}</div>
      <figure class="dg">${featureMap()}<figcaption>${tr`Verde: există azi și rămâne. Portocaliu: arătat ca un concept funcțional în acest prototip. Alb: explicat, de construit.`}</figcaption></figure>
    </section>

    ${Object.entries(GROUPS).map(([g, title]) => `<section class="sec"><h2>${esc(title)}</h2>
      <div class="fcards">${ALL.filter((f) => f.group === g).map((f) => `<a class="fcard" href="${link(f.id)}">
        <div class="row between"><span class="fcode">${esc(f.code)}</span><span class="tiny st-${f.status}">${FST[f.status][0]}</span></div>
        <b>${esc(f.name)}</b><span class="small">${esc(f.purpose)}</span><span class="tiny">${f.phase ? PHASES[f.phase][0] : ''}</span></a>`).join('')}</div></section>`).join('')}

    <section class="sec"><h2>${tr`Drumul fiecărei schimbări`}</h2>
      <p>${tr`Funcțiile împart aceleași obiecte și același drum pentru fiecare schimbare: identitate, permisiune, reguli, aprobare, apoi schimbarea, rândul de audit și notificările. Dacă un pas cade, nu se schimbă nimic.`}</p>
      <figure class="dg">${changePath()}<figcaption>${tr`Un refuz se înregistrează la fel de atent ca o schimbare. Cine nu are dreptul poate cere: cererea merge la cel mai apropiat om care îl are.`}</figcaption></figure>
    </section>

    <section class="sec"><h2>${tr`Cum se leagă, în șase povești`}</h2>
      <p>${tr`Fiecare poveste trece prin mai multe funcții. Codurile din dreapta arată care cerință face pasul posibil.`}</p>
      ${FLOWS.map((fl, i) => `<details class="flow" ${i === 0 ? 'open' : ''}><summary>${esc(fl.t)}</summary>
        <figure class="dg">${chain(fl.steps.map(([t, s, tag], j) => ({ t, s, tag, c: j === fl.steps.length - 1 ? 'b-ok' : 'b' })), fl.t, { mainW: 220 })}</figure></details>`).join('')}
    </section>

    <section class="sec"><h2>${tr`Obiectele comune`}</h2>
      <p>${tr`Toate funcțiile lucrează pe aceleași obiecte. Apasă pe un obiect ca să vezi funcția care îl ține.`}</p>
      <div class="card scroll"><table><tr><th>${tr`Obiect`}</th><th>${tr`Ce ține`}</th><th>${tr`Se leagă de`}</th></tr>
        ${OBJECTS.map(([o, h, t, id]) => `<tr><td><a class="link" href="${link(id)}"><b>${esc(o)}</b></a></td><td class="small">${esc(h)}</td><td class="small">${esc(t)}</td></tr>`).join('')}</table></div>
    </section>

    <section class="sec"><h2>${tr`Cerințe pentru toată platforma`}</h2>
      <p>${tr`Aceste comportamente trebuie să țină în fiecare funcție și pe fiecare rută: ecran, asistent, API și poartă.`}</p>
      ${legend()}
      ${FR.map(([g, list]) => `<h3 class="mt">${esc(g)}</h3>${reqList(list)}`).join('')}
    </section>

    <section class="sec"><h2>${tr`Cerințe de calitate`}</h2>
      <div class="card scroll"><table>${QUALITY.map(([a, r]) => `<tr><td><b>${esc(a)}</b></td><td class="small">${esc(r)}</td></tr>`).join('')}</table></div>
      <p class="small">${tr`Cifrele sunt propuneri; cele două marcate „de stabilit” au nevoie de date de la echipa NIBIRU înainte de construcție.`}</p>
    </section>
    <div class="row mt2">${tr`<a class="btn" href="#/info/organizatori">Platforma organizatorului</a><a class="btn ghost" href="#/demo">Ghid demo</a>`}</div>
  </div>`;
}

function featurePage(root, f, nav) {
  const order = ALL, i = order.indexOf(f), prev = order[i - 1], next = order[i + 1];
  root.innerHTML = `<div class="wrap page plat">
    <span class="eyebrow">${tr`Cum funcționează`}</span>
    ${nav}
    <a class="back mt" href="#/info/platforma">${tr`← Toate funcțiile`}</a>
    <span class="eyebrow">${f.phase ? `${PHASES[f.phase][0]} · ` : ''}${esc(GROUPS[f.group])}</span>
    <h1 class="fh1"><span class="fcode big">${esc(f.code)}</span>${esc(f.name)}</h1>
    <p class="lead" style="max-width:660px">${esc(f.purpose)}</p>
    <div class="row" style="gap:8px;flex-wrap:wrap"><span class="chip ${FST[f.status][1]}">${FST[f.status][0]}</span>
      ${f.try ? `<a class="btn small dark" href="${f.try[0]}">${tr`Încearcă în prototip: ${esc(f.try[1])}`}</a>` : ''}</div>
    <figure class="dg mt">${diagram(f)}${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ''}</figure>
    ${f.sim ? `<section class="sec"><h2>${tr`Încearcă: simulatorul de poartă`}</h2><p>${tr`Alege un bilet sau o acreditare, o poartă, ziua și sensul, apoi scanează de mai multe ori. Aceleași reguli rulează și în telefonul porții.`}</p><div class="card" id="sim"></div></section>` : ''}
    ${f.keep ? `<div class="card keep mt"><b>${tr`Ce rămâne neschimbat`}</b><p class="small" style="margin:6px 0 0">${esc(f.keep)}</p></div>` : ''}
    <section class="sec"><h2>${tr`Ce face`}</h2>${legend()}${reqList(f.reqs)}</section>
    <section class="sec"><h2>${tr`Cum se leagă`}</h2><p>${tr`Apasă pe o funcție ca să mergi la pagina ei.`}</p><figure class="dg">${linksGraph(f)}</figure></section>
    <section class="sec"><h2>${tr`Înainte și acum`}</h2><div class="grid2">
      ${f.before ? `<div class="card"><span class="eyebrow">${tr`Înainte de această etapă`}</span><p class="small" style="margin:6px 0 0">${esc(f.before)}</p></div>` : ''}
      <div class="card now"><span class="eyebrow">${tr`Ce arată prototipul acum`}</span><p class="small" style="margin:6px 0 0">${esc(f.now)}</p>
        ${f.try ? `<a class="btn small mt" href="${f.try[0]}">${esc(f.try[1])}</a>` : ''}</div></div></section>
    <nav class="fnav mt2">${prev ? `<a class="btn ghost" href="${link(prev.id)}">← ${esc(prev.code)} · ${esc(prev.name)}</a>` : '<span></span>'}
      ${next ? `<a class="btn ghost" href="${link(next.id)}">${esc(next.code)} · ${esc(next.name)} →</a>` : '<span></span>'}</nav>
  </div>`;
  if (f.sim) admissionSim($('#sim', root));
}

export const COUNTS = { features: FEATURES.length, integrations: INTEGRATIONS.length };
