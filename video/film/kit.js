/* UAN demo film: shared parts. The browser window, its screens (real UAN screenshots, camera inside them), highlights,
   the cursor, typing, popovers growing from where they are clicked, the phone with the Telegram chat, and the captions.
   Everything is a pure function of t (FILM engine). Screens come from ../shots (captured from UAN), with their element
   rectangles in SHOTS (data.js). */
(function () {
  const { E, el, p, clamp, lerp, kf } = FILM;
  const K = window.K = {};
  // ---------------------------------------------------------------- timeline (seconds)
  K.TL = { hook: [0, 6.5], intro: [6.5, 12.5], c1: [12.5, 26.5], c2: [26.5, 42], c3: [42, 57], c4: [57, 74], c5: [74, 91],
    c6: [91, 105], c7: [105, 122], c8: [122, 137], c9: [137, 155], outro: [155, 164] };
  K.DUR = 164;
  // ---------------------------------------------------------------- window geometry (film px)
  K.WX = 640; K.WY = 122; K.VW = 1224; K.TB = 46; K.VY = K.WY + K.TB; K.VH = Math.round(K.VW * 800 / 1280);
  K.k = K.VW / 1280;
  K.C = { ink: '#111214', ink2: '#3a3b3f', muted: '#6b6a66', line: '#e7e6e1', paper: '#fafaf7', sun: '#ff5a1f', sunSoft: '#ffe9df', ok: '#1f9d55' };
  K.SRC = (n) => `../shots/${n}.png`;
  K.S = (n) => { const j = SHOTS[n]; if (!j) throw new Error('no shot ' + n); return j; };
  K.R = (n, key) => { const r = K.S(n).rects[key]; if (!r) throw new Error(`no rect ${n}.${key}`); return r; };
  K.rc = (x, y, w, h) => ({ x, y, w, h });
  K.pad = (r, a, b = a) => ({ x: r.x - a, y: r.y - b, w: r.w + 2 * a, h: r.h + 2 * b });
  K.mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];

  // the push between chapters: one strip that moves left, fastest on the cut
  K.HALF = .42;
  K.slide = (t, cut) => K.VW * E.needle(p(t, cut - K.HALF, cut + K.HALF));
  // offset of a chapter's content: entering from the right before its start, leaving to the left at its end
  K.offset = (t, t0, t1) => (t < t0 + K.HALF ? K.VW - K.slide(t, t0) : t > t1 - K.HALF ? -K.slide(t, t1) : 0);

  // ---------------------------------------------------------------- the viewport of a chapter (clip box inside the window)
  K.viewport = (root) => {
    const vp = el('div', `position:absolute;left:${K.WX}px;top:${K.VY}px;width:${K.VW}px;height:${K.VH}px;overflow:hidden;border-radius:0 0 16px 16px`, root);
    const strip = el('div', 'position:absolute;left:0;top:0;width:100%;height:100%', vp);
    return { vp, strip };
  };

  // ---------------------------------------------------------------- a screen: a screenshot in page coordinates with a camera
  K.layer = (parent, shot, opt = {}) => {
    const j = K.S(shot), full = !!j.full, top = full ? 0 : j.scrollY || 0, ih = full ? j.docH : 800;
    const L = { shot, j, top, ih, cam: { cx: 640, cy: top + 400, z: 1 }, items: [] };
    L.el = el('div', `position:absolute;left:0;top:0;width:1280px;height:${top + ih}px;transform-origin:0 0;background:${opt.bg || K.C.paper}`, parent);
    L.img = el('img', `position:absolute;left:0;top:${top}px;width:1280px;height:${ih}px;display:block`, L.el); L.img.src = K.SRC(shot);
    if (full && j.docH > 820 && opt.sticky !== false) {   // the fixed side column, kept on screen while the page scrolls
      const sw = opt.sideW || 248;
      L.side = el('div', `position:absolute;left:0;top:0;width:${sw}px;height:700px;background:url(${K.SRC(shot)}) 0 0/1280px ${j.docH}px no-repeat`, L.el);
      L.sideB = el('div', `position:absolute;left:0;top:0;width:${sw}px;height:86px;background:url(${K.SRC(shot)}) 0 ${-(j.docH - 86)}px/1280px ${j.docH}px no-repeat`, L.el);
    }
    L.set = (cx, cy, z = 1, dx = 0, dy = 0) => {
      L.cam = { cx, cy, z, dx, dy };
      L.el.style.transform = `translate(${K.VW / 2 + dx}px,${K.VH / 2 + dy}px) scale(${K.k * z}) translate(${-cx}px,${-cy}px)`;
      if (L.side) { const s = clamp(cy - 400, 0, j.docH - 800); L.side.style.top = s + 'px'; L.sideB.style.top = (s + 800 - 86) + 'px'; L.side.style.display = L.sideB.style.display = s > 2 ? 'block' : 'none'; }
      L.items.forEach((f) => f(L.cam));
    };
    L.show = (v) => { L.el.style.display = v ? 'block' : 'none'; };
    L.set(640, top + 400, 1);
    return L;
  };
  // page point → film point (through the layer camera and the strip offset)
  K.map = (L, x, y, off = 0) => { const c = L.cam; return [K.WX + off + K.VW / 2 + (c.dx || 0) + K.k * c.z * (x - c.cx), K.VY + K.VH / 2 + (c.dy || 0) + K.k * c.z * (y - c.cy)]; };
  // camera keys: [[t, cx, cy, z], …] (eases per key, default smooth)
  K.camKF = (L, lt, keys) => { const v = kf(lt, keys.map(([t, cx, cy, z, e]) => [t, [cx, cy, z], e])); L.set(v[0], v[1], v[2]); return v; };

  // ---------------------------------------------------------------- highlights (drawn on, retracted; constant line width)
  const NS = 'http://www.w3.org/2000/svg';
  K.ring = (L, r, o = {}) => {
    const pad = o.pad == null ? 6 : o.pad, rr = K.pad(r, pad), rad = o.r == null ? 10 : o.r;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', rr.w + 40); svg.setAttribute('height', rr.h + 40);
    svg.style.cssText = `position:absolute;left:${rr.x - 20}px;top:${rr.y - 20}px;overflow:visible;pointer-events:none`;
    const glow = document.createElementNS(NS, 'rect'), line = document.createElementNS(NS, 'rect');
    for (const q of [glow, line]) { q.setAttribute('x', 20); q.setAttribute('y', 20); q.setAttribute('width', rr.w); q.setAttribute('height', rr.h); q.setAttribute('rx', rad); q.setAttribute('fill', 'none'); q.setAttribute('vector-effect', 'non-scaling-stroke'); svg.appendChild(q); }
    glow.setAttribute('stroke', 'rgba(255,90,31,.22)'); line.setAttribute('stroke', o.color || K.C.sun);
    if (o.fill) { line.setAttribute('fill', o.fill); }
    L.el.appendChild(svg);
    const per = 2 * (rr.w + rr.h);
    const R = { svg, set(q, out = 0) {   // q 0→1 draws it, out 0→1 takes it back
      const v = clamp(q) - clamp(out); svg.style.display = v <= .001 ? 'none' : 'block';
      for (const s of [glow, line]) { s.style.strokeDasharray = `${per * v} ${per}`; s.style.strokeDashoffset = `${-per * clamp(out)}`; }
      glow.setAttribute('stroke-width', 9); line.setAttribute('stroke-width', o.w || 3);
    } };
    R.set(0); return R;
  };
  // a ring between t0 (draw) and t1 (retract)
  K.ringAt = (R, lt, t0, t1 = 99) => R.set(E.smooth(p(lt, t0, t0 + .55)), E.smooth(p(lt, t1, t1 + .4)));

  // ---------------------------------------------------------------- the cursor (film coordinates)
  K.cursor = (root) => {
    const c = el('div', 'position:absolute;left:0;top:0;width:34px;height:40px;pointer-events:none;z-index:50;transform-origin:4px 3px', root,
      `<svg width="34" height="40" viewBox="0 0 34 40"><path d="M4 3 L4 30 L11 23.5 L15.6 34 L20.4 31.9 L15.9 21.6 L25 21.6 Z" fill="#111214" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>`);
    const rip = el('div', 'position:absolute;left:0;top:0;width:60px;height:60px;margin:-30px 0 0 -30px;border-radius:50%;border:3px solid #ff5a1f;pointer-events:none;z-index:49', root);
    return { c, rip, set(x, y, vis = 1, click = -1) {
      c.style.display = vis ? 'block' : 'none';
      const sq = click >= 0 && click < .22 ? 1 - .14 * Math.sin(Math.PI * click / .22) : 1;
      c.style.transform = `translate(${x - 4}px,${y - 3}px) scale(${sq})`;
      if (vis && click >= 0 && click < .6) { const q = click / .6; rip.style.display = 'block'; rip.style.left = x + 'px'; rip.style.top = y + 'px'; rip.style.transform = `scale(${.3 + 1.1 * E.out(2)(q)})`; rip.style.opacity = (1 - q) * .9; }
      else rip.style.display = 'none';
    } };
  };
  // a cursor path: keys [t, pointFn] (pointFn() → [x,y] in film px, evaluated each frame so it follows the camera); clicks: [t…]
  K.drive = (cur, lt, keys, clicks = [], vis = [0, 99]) => {
    const V = Array.isArray(vis[0]) ? vis : [vis];
    if (!V.some(([a, b]) => lt >= a && lt <= b) || !keys.length) { cur.set(0, 0, 0); return; }
    let a = keys[0], b = keys[0];
    for (let i = 0; i < keys.length; i++) { if (keys[i][0] <= lt) a = keys[i]; if (keys[i][0] >= lt) { b = keys[i]; break; } b = keys[i]; }
    const pa = a[1](), pb = b[1]();
    let x = pa[0], y = pa[1];
    if (b !== a && b[0] > a[0]) {
      const d = b[0] - a[0], mv = Math.min(d, b[2] || .75), q = E.smooth(p(lt, b[0] - mv, b[0]));
      const dx = pb[0] - pa[0], dy = pb[1] - pa[1], len = Math.hypot(dx, dy), arc = Math.sin(Math.PI * q) * Math.min(60, len * .12);
      x = pa[0] + dx * q - (dy / (len || 1)) * arc; y = pa[1] + dy * q + (dx / (len || 1)) * arc;
    }
    let ck = -1; for (const c of clicks) if (lt >= c && lt < c + .6) ck = lt - c;
    cur.set(x, y, 1, ck);
  };

  // ---------------------------------------------------------------- swapping states of a screen
  // states: [[t, shot], …] — layers built once, the one whose t has passed is shown (a page change is instant, like the app)
  K.states = (parent, list, opt = {}) => {
    const S = list.map(([t, shot]) => ({ t, L: K.layer(parent, shot, opt) }));
    return { S, at(lt) { let cur = S[0]; for (const s of S) if (lt >= s.t) cur = s; S.forEach((s) => s.L.show(s === cur)); return cur.L; } };
  };

  // ---------------------------------------------------------------- an overlay piece of another screenshot (same page coords)
  // shows shot's rectangle r on top of layer L, revealed by q (mode 'grow' from a point, 'wipe' left→right, 'drop' from above)
  K.piece = (L, shot, r, o = {}) => {
    const j = K.S(shot), top = j.full ? 0 : j.scrollY || 0, ih = j.full ? j.docH : 800;
    const box = el('div', `position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;overflow:hidden;${o.shadow ? 'box-shadow:0 18px 50px rgba(17,18,20,.18);' : ''}border-radius:${o.r || 0}px`, L.el);
    const img = el('img', `position:absolute;left:${-r.x}px;top:${top - r.y}px;width:1280px;height:${ih}px;max-width:none`, box); img.src = K.SRC(shot);
    return { box, set(q, from = null, mode = 'grow') {
      if (q <= 0) { box.style.display = 'none'; return; } box.style.display = 'block';
      if (mode === 'wipe') { box.style.clipPath = `inset(0 ${(1 - q) * 100}% 0 0)`; box.style.transform = ''; return; }
      if (mode === 'drop') { box.style.clipPath = `inset(0 0 ${(1 - q) * 100}% 0)`; box.style.transform = `translateY(${(1 - q) * -10}px)`; return; }
      const [fx, fy] = from || [r.x + r.w / 2, r.y + r.h / 2], s = .82 + .18 * q;
      box.style.transformOrigin = `${fx - r.x}px ${fy - r.y}px`; box.style.transform = `scale(${s})`;
      const ix = (1 - q) * 50, iy = (1 - q) * 50;
      box.style.clipPath = q >= 1 ? 'none' : `inset(${iy * ((fy - r.y) / r.h) * 2}% ${ix * (1 - (fx - r.x) / r.w) * 2}% ${iy * (1 - (fy - r.y) / r.h) * 2}% ${ix * ((fx - r.x) / r.w) * 2}% round 14px)`;
    } };
  };
  // a modal: the backdrop dims, the modal grows from the click point
  K.modal = (L, shot, rKey, o = {}) => {
    const dim = el('div', `position:absolute;left:0;top:0;width:1280px;height:${L.top + L.ih}px;background:#111214;pointer-events:none`, L.el);
    const r = typeof rKey === 'string' ? K.R(shot, rKey) : rKey;
    const pc = K.piece(L, shot, r, { r: o.r == null ? 22 : o.r });
    return { pc, set(q, from) { dim.style.display = q > 0 ? 'block' : 'none'; dim.style.opacity = .42 * E.smooth(clamp(q * 1.4)); pc.set(E.soft(clamp(q)), from); } };
  };

  // ---------------------------------------------------------------- typing: reveals the typed screenshot's text, character by character
  // r: the text's box in page coords (x0..x1 = the text's ink), cover: the box to blank once typing starts (placeholder), bg colour
  K.typer = (L, shot, r, text, o = {}) => {
    const cover = o.cover ? el('div', `position:absolute;left:${o.cover.x}px;top:${o.cover.y}px;width:${o.cover.w}px;height:${o.cover.h}px;background:${o.bg || '#fff'}`, L.el) : null;
    const pc = K.piece(L, shot, { x: r.x - 2, y: r.y, w: r.w + 6, h: r.h });
    const caret = el('div', `position:absolute;top:${r.y + r.h * .18}px;width:2px;height:${r.h * .64}px;background:${K.C.ink}`, L.el);
    const ctx = document.createElement('canvas').getContext('2d'); ctx.font = `${o.font || '500 16px Geist'}`;
    const full = ctx.measureText(text).width || 1;
    const adv = [...Array(text.length + 1).keys()].map((n) => ctx.measureText(text.slice(0, n)).width / full);
    const T = FILM.cadence(text, 0, 1, o.seed || 7);
    return { set(lt, t0, t1, caretTill = t1 + .8) {
      const u = (lt - t0) / (t1 - t0), n = lt < t0 ? 0 : FILM.typedN(T, u);
      if (cover) cover.style.display = lt >= t0 ? 'block' : 'none';
      const f = n >= text.length ? 1 : adv[n];
      pc.box.style.display = n > 0 ? 'block' : 'none';
      pc.box.style.width = (2 + r.w * f + (n >= text.length ? 6 : 0)) + 'px';
      caret.style.left = (r.x + r.w * f + 1) + 'px';
      caret.style.display = lt >= t0 - .3 && lt < caretTill && FILM.caretOn(lt, lt < t1 ? 1e9 : t1) ? 'block' : 'none';
    } };
  };

  // ---------------------------------------------------------------- captions (left column)
  K.caption = (root, o) => {
    const box = el('div', `position:absolute;left:96px;top:${o.top || 168}px;width:${o.w || 470}px;color:${K.C.ink}`, root);
    const lab = el('div', 'font:600 19px/1 "Geist Mono";letter-spacing:.06em;text-transform:uppercase;color:#6b6a66;display:flex;align-items:center;gap:14px;height:24px;overflow:hidden', box);
    const labIn = el('div', 'display:flex;align-items:center;gap:14px', lab, `<span style="color:${K.C.sun}">${o.n}</span><span>${o.label}</span>`);
    const bar = el('div', 'display:flex;gap:6px;margin-top:22px', box);
    const segs = [...Array(9).keys()].map((i) => el('div', `height:4px;width:40px;border-radius:2px;background:${i < o.i ? K.C.ink : '#dcdad3'};position:relative;overflow:hidden`, bar));
    const fill = o.i >= 0 ? el('div', `position:absolute;left:0;top:0;height:100%;width:0;background:${K.C.sun}`, segs[o.i]) : null;
    if (o.i < 0) bar.style.display = 'none';
    const head = el('div', 'font:650 60px/1.04 Geist;letter-spacing:-.035em;margin-top:40px', box);
    const lines = o.head.map((s) => { const ln = el('div', 'white-space:nowrap', head); return FILM.glyphs(ln, s); });
    const maxW = Math.max(...[...head.children].map((c) => c.scrollWidth)), fitW = 505;   // keep the headline left of the window
    if (maxW > fitW) head.style.fontSize = (60 * fitW / maxW).toFixed(1) + 'px';
    const ul = el('div', 'margin-top:44px;display:flex;flex-direction:column;gap:22px', box);
    const B = o.bullets.map(([s]) => {
      const row = el('div', 'display:flex;gap:16px;align-items:flex-start;font:500 25px/1.3 Geist;letter-spacing:-.01em', ul);
      const dot = el('div', 'flex:none;width:30px;height:30px;border-radius:50%;border:2px solid #cfccc4;position:relative;margin-top:1px;box-sizing:border-box', row,
        `<svg width="30" height="30" viewBox="0 0 30 30" style="position:absolute;left:-2px;top:-2px"><circle cx="15" cy="15" r="15" fill="${K.C.sun}"/><path d="M8.5 15.5 l4.2 4.2 l8.8-9.2" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
      const svg = dot.querySelector('svg'), ck = dot.querySelector('path'), circ = dot.querySelector('circle');
      const tx = el('div', 'color:#8b8a85', row, s);
      return { row, dot, svg, ck, circ, tx };
    });
    const note = o.note ? el('div', `margin-top:40px;font:500 18px/1.45 Geist;color:#6b6a66;max-width:430px;padding-left:14px;border-left:3px solid ${K.C.sun}`, box, o.note) : null;
    return { box, set(lt, dur) {
      const out = p(lt, dur - .34, dur);   // leaving: everything slides up out of its own mask, fast into the cut
      const inQ = (d) => E.soft(p(lt, d, d + .6));
      labIn.style.transform = `translateY(${(1 - inQ(.05)) * 110 - E.in(2)(out) * 110}%)`;
      bar.style.transform = `translateY(${-E.in(2)(out) * 40}px)`; bar.style.clipPath = out > 0 ? `inset(0 0 ${out * 100}% 0)` : 'none';
      box.style.display = out >= 1 || lt < -.05 ? 'none' : 'block';
      lines.forEach((g, i) => { FILM.riseGlyphs(g, lt, .12 + i * .16, .018, .6, 112); if (out > 0) g.forEach((e) => { e.style.transform = `translateY(${-E.in(2)(out) * 175}%)`; }); });
      if (fill) fill.style.width = (100 * p(lt, .2, dur - .5)) + '%';
      B.forEach((b, i) => {
        const d = .45 + i * .12, q = inQ(d);
        b.row.style.transform = `translateY(${(1 - q) * 28 - E.in(2)(out) * 50}px)`; b.row.style.clipPath = `inset(${out * 100}% -40px -20px -40px)`;
        b.row.style.opacity = q < .02 ? 0 : 1;
        const tk = o.bullets[i][1], k = E.back(1.6)(p(lt, tk, tk + .38)), kd = E.smooth(p(lt, tk + .1, tk + .45));
        b.circ.setAttribute('r', 15 * clamp(k, 0, 1.2)); b.ck.style.strokeDasharray = '22 22'; b.ck.style.strokeDashoffset = 22 * (1 - kd);
        b.svg.style.display = lt >= tk ? 'block' : 'none';
        b.tx.style.color = lt >= tk ? K.C.ink : '#8b8a85';
      });
      if (note) { const q = inQ(o.noteAt || 1); note.style.transform = `translateY(${(1 - q) * 24 - E.in(2)(out) * 60}px)`; note.style.opacity = q < .02 ? 0 : 1; note.style.clipPath = `inset(${out * 100}% -20px -20px -20px)`; }
    } };
  };

  // ---------------------------------------------------------------- a phone with a Telegram chat
  // msgs: [{t, who:'bot'|'me'|'other', name?, html, buttons?:[[label]], tap?:{t, i}, edit?:{t, html}, photo?:src, caption?, reply?:text}]
  K.esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  K.tg = (s) => s.replace(/<a href="tg:\/\/user\?id=\d+">([^<]+)<\/a>/g, '<span style="color:#2a7fd4">$1</span>').replace(/\n/g, '<br>');
  K.phone = (root, o) => {
    const W = 380, H = 800, ph = el('div', `position:absolute;left:0;top:0;width:${W}px;height:${H}px;border-radius:56px;background:#0d0d0f;box-shadow:0 40px 90px rgba(17,18,20,.32),inset 0 0 0 2px #2a2a2e;transform-origin:50% 50%;z-index:30`, root);
    const sc = el('div', `position:absolute;left:12px;top:12px;width:${W - 24}px;height:${H - 24}px;border-radius:45px;overflow:hidden;background:#dfe6d5`, ph);
    el('div', 'position:absolute;left:50%;top:10px;width:110px;height:32px;margin-left:-55px;border-radius:20px;background:#0d0d0f;z-index:5', sc);
    const st = el('div', 'position:absolute;left:0;right:0;top:0;height:48px;font:600 15px/48px Geist;padding:0 30px;color:#111;display:flex;justify-content:space-between;z-index:4', sc, `<span>${o.clock || '09:41'}</span><span style="letter-spacing:2px">▮▮▮</span>`);
    const hd = el('div', 'position:absolute;left:0;right:0;top:48px;height:62px;background:rgba(255,255,255,.96);border-bottom:1px solid #e3e3e3;display:flex;align-items:center;gap:12px;padding:0 16px;z-index:3', sc,
      `<span style="font:400 26px/1 Geist;color:#2a7fd4;margin-right:2px">‹</span><div style="width:40px;height:40px;border-radius:50%;background:${o.avBg || K.C.ink};color:#fff;font:700 ${o.avFont || 12}px/40px Geist;text-align:center;letter-spacing:.06em;flex:none">${o.av}</div>
       <div style="min-width:0"><div style="font:600 16px/1.2 Geist;color:#111;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${o.title}</div><div style="font:400 13px/1.3 Geist;color:#8a8a8a">${o.sub}</div></div>`);
    const chat = el('div', 'position:absolute;left:0;right:0;top:110px;bottom:58px;overflow:hidden', sc);
    // a soft pattern on the chat background
    el('div', 'position:absolute;inset:0;opacity:.35;background-image:radial-gradient(#b9c7a6 1.2px,transparent 1.3px);background-size:22px 22px', chat);
    const col = el('div', 'position:absolute;left:0;right:0;bottom:0;padding:10px 10px 12px;display:flex;flex-direction:column;gap:8px', chat);
    el('div', 'position:absolute;left:0;right:0;bottom:0;height:58px;background:#fff;border-top:1px solid #e6e6e6;display:flex;align-items:center;gap:10px;padding:0 14px', sc,
      '<div style="flex:1;height:36px;border-radius:18px;background:#f1f1f1;font:400 15px/36px Geist;color:#9a9a9a;padding:0 14px">Mesaj</div><div style="width:36px;height:36px;border-radius:50%;background:#2a7fd4"></div>');
    const M = o.msgs.map((m) => {
      const mine = m.who === 'me';
      const wrap = el('div', `display:none;flex-direction:column;align-items:${mine ? 'flex-end' : 'flex-start'};max-width:100%`, col);
      const b = el('div', `max-width:${m.photo ? 250 : 282}px;background:${mine ? '#e3f7d0' : '#fff'};border-radius:16px;${mine ? 'border-bottom-right-radius:5px' : 'border-bottom-left-radius:5px'};padding:${m.photo ? '4px' : '8px 12px 7px'};font:400 15px/1.36 Geist;color:#111;box-shadow:0 1px 1px rgba(0,0,0,.08)`, wrap);
      if (m.name) el('div', `font:600 14px/1.3 Geist;color:${m.nameColor || '#d0702a'};margin-bottom:2px`, b, m.name);
      if (m.reply) el('div', 'border-left:3px solid #2a7fd4;padding:2px 8px;margin:2px 0 6px;font:400 13.5px/1.3 Geist;color:#555;background:rgba(42,127,212,.07);border-radius:4px', b, `<b style="color:#2a7fd4;font-weight:600">${m.reply[0]}</b><br>${m.reply[1]}`);
      let img = null;
      if (m.photo) { img = el('img', 'display:block;width:242px;height:322px;object-fit:cover;border-radius:12px', b); img.src = m.photo; }
      const tx = el('div', m.photo ? 'padding:6px 8px 3px' : '', b, m.html || '');
      const meta = el('div', 'font:400 11.5px/1 Geist;color:#8aa27a;text-align:right;margin-top:3px', b, `${m.time || '09:41'}${mine ? ' ✓✓' : ''}`);
      if (!mine) meta.style.color = '#a0a0a0';
      const btns = (m.buttons || []).map((row) => { const r = el('div', 'display:flex;gap:6px;margin-top:4px;width:282px', wrap);
        return row.map((lab) => el('div', 'flex:1;text-align:center;font:600 14.5px/38px Geist;color:#fff;background:rgba(80,104,64,.55);border-radius:10px;position:relative;overflow:hidden', r, lab)); });
      return { m, wrap, b, tx, img, btns: btns.flat(), h: 0 };
    });
    // measure heights (the phone is visible while building)
    M.forEach((x) => { x.wrap.style.display = 'flex'; }); M.forEach((x) => { x.h = x.wrap.offsetHeight + 8; }); M.forEach((x) => { x.wrap.style.display = 'none'; });
    if (o.owner) el('div', `position:absolute;left:50%;top:-58px;transform:translateX(-50%);height:40px;padding:0 18px;border-radius:20px;background:#fff;border:1px solid ${K.C.line};display:flex;align-items:center;gap:9px;font:600 17px/1 Geist;color:${K.C.ink};white-space:nowrap;box-shadow:0 8px 24px rgba(17,18,20,.1)`, ph,
      `<svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#2a9fd8"/><path d="M5.5 11.8 L17.6 7 L15.6 17.4 L11.6 14.6 L9.6 16.6 L9.9 13.4 L15.4 8.8 L8.6 12.9 Z" fill="#fff"/></svg>${o.owner}`);
    const toast = el('div', 'position:absolute;left:50%;top:124px;transform:translateX(-50%);padding:10px 18px;border-radius:12px;background:rgba(30,30,32,.9);color:#fff;font:500 15px/1.2 Geist;white-space:nowrap;z-index:6;display:none', sc);
    const P = { ph, sc, chat, col, M, W, H, set(lt) {
      let tq = 0; for (const [tt, tx] of (o.toasts || [])) if (lt >= tt && lt < tt + 1.6) { toast.textContent = tx; tq = Math.min(E.soft(p(lt, tt, tt + .35)), 1 - E.smooth(p(lt, tt + 1.25, tt + 1.6))); }
      toast.style.display = tq > 0 ? 'block' : 'none'; toast.style.transform = `translateX(-50%) translateY(${(1 - tq) * -16}px) scale(${.92 + .08 * tq})`; toast.style.opacity = tq;
      let last = null;
      M.forEach((x) => { const on = lt >= x.m.t; x.wrap.style.display = on ? 'flex' : 'none'; if (on) last = x;
        if (x.m.edit && lt >= x.m.edit.t) x.tx.innerHTML = x.m.edit.html; else x.tx.innerHTML = x.m.html || '';
        if (x.m.edit && x.m.edit.hideButtons && lt >= x.m.edit.t) x.btns.forEach((bb) => { bb.parentNode.style.display = 'none'; }); else x.btns.forEach((bb) => { bb.parentNode.style.display = 'flex'; });
        x.btns.forEach((bb, i) => { const tp = x.m.tap && x.m.tap.i === i ? lt - x.m.tap.t : -1; bb.style.background = tp >= 0 && tp < .5 ? 'rgba(42,127,212,.85)' : 'rgba(80,104,64,.55)'; });
      });
      if (last) { const q = E.soft(p(lt, last.m.t, last.m.t + .45)); col.style.transform = `translateY(${(1 - q) * last.h}px)`; last.wrap.style.transform = `scale(${.94 + .06 * q})`; last.wrap.style.transformOrigin = last.m.who === 'me' ? '100% 100%' : '0 100%'; }
    } };
    return P;
  };
  // where a phone message's button is, in film px (the phone's own transform applied by the caller's placement)
  K.btnPos = (P, mi, bi, place) => { const b = P.M[mi].btns[bi]; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
})();
/* a chapter: the viewport pushed in from the right and out to the left, its caption, a cursor on top */
(function () {
  K.chapter = (id, key, capOpt, def) => {
    const [t0, t1] = K.TL[key], dur = t1 - t0, X = { t0, t1, dur };
    FILM.scene({ id, t0, t1, pre: K.HALF, post: K.HALF,
      build(root) { X.root = root; const v = K.viewport(root); X.vp = v.vp; X.strip = v.strip; X.cap = K.caption(root, capOpt); def.build(X); X.cur = K.cursor(root); },
      update(lt, t) {
        X.off = K.offset(t, t0, t1); X.strip.style.transform = `translateX(${X.off}px)`; X.cap.set(lt, dur);
        def.update(lt, X, t);
        if (Math.abs(X.off) > 1) X.cur.set(0, 0, 0);   // no cursor while the chapter is pushed in or out
      } });
    // a point of a layer, in film px, read each frame (follows the camera and the push)
    X.pt = (L, x, y) => () => K.map(L, x, y, X.off);
    X.ptc = (L, r, fx = .5, fy = .5) => () => K.map(L, r.x + r.w * fx, r.y + r.h * fy, X.off);
    return X;
  };
})();
