/* The frame of the film from 6.5 s to the end: the UAN mark landing out of the hook's point, the background flooding to
   paper, the browser window growing out of the mark (Andreea's Home inside), the address bar that follows each chapter,
   and at the end the recap inside the window, which then collapses back into the mark (end card). */
(function () {
  const { E, el, p, clamp, lerp } = FILM;
  const T0 = K.TL.intro[0], C1 = K.TL.intro[1], OUT = K.TL.outro[0], END = K.TL.outro[1];
  const MS = 200, MX = 960, MY = 470;                       // the mark: size and centre (intro)
  const EY = 400;                                           // the mark's centre on the end card
  const GROW = [T0 + 4.0, T0 + 4.95], SHRINK = [OUT + 3.7, OUT + 4.6];
  const WIN = { x: K.WX, y: K.WY, w: K.VW, h: K.TB + K.VH, r: 16 };
  const lg = (a, b, q) => Math.exp(lerp(Math.log(a), Math.log(b), q));
  const morph = (q, cy) => {                                // mark (q=0) → window (q=1): size in log space, centre linear
    const w = lg(MS, WIN.w, q), h = lg(MS, WIN.h, q);
    const cx = lerp(MX, WIN.x + WIN.w / 2, q), c2 = lerp(cy, WIN.y + WIN.h / 2, q);
    return { x: cx - w / 2, y: c2 - h / 2, w, h, r: lerp(46, 16, q) };
  };
  // where the window is (and how much of a window it is: q) at film time t
  K.win = (t) => {
    if (t < GROW[0]) return Object.assign(morph(0, MY), { q: 0 });
    if (t < GROW[1]) { const q = E.smooth(p(t, GROW[0], GROW[1])); return Object.assign(morph(q, MY), { q }); }
    if (t < SHRINK[0]) return Object.assign({}, WIN, { q: 1 });
    const q = 1 - E.smooth(p(t, SHRINK[0], SHRINK[1])); return Object.assign(morph(q, EY), { q });
  };
  // the address bar, chapter by chapter
  const U = 'uan-nine.vercel.app/uan/#/';
  K.URL = [[T0, ''], [12.5, 'oameni'], [26.5, ''], [26.5 + 2.7, 'e/beach-please-2027'], [26.5 + 8.4, 'e/beach-please-2027/lineup'], [42, 'docs'], [42 + 1.85, 'docs/plan-de-siguranta'],
    [42 + 10.4, 'docs/contracte-furnizori'], [57, 'docs/sedinta-de-productie'], [74, 'e/beach-please-2027/buget'], [91, 'e/beach-please-2027/buget/contracte'], [91 + 9.0, 'e/beach-please-2027/buget/facturi'],
    [105, 'e/beach-please-2027/buget/facturi'], [105 + 12.85, 'e/beach-please-2027/buget/contracte'], [122, 'e/beach-please-2027/echipe/productie-si-site'], [137, 'e/beach-please-2027/plan'], [OUT, '']];
  const S = {};
  FILM.scene({
    id: 'frame', t0: T0, t1: END,
    zoom: (lt) => (lt < 1 ? FILM.zoom(lt, 0, .7, 6, 1, E.out(4)) : 1),
    build(root) {
      // ---- the window
      S.win = el('div', 'position:absolute;left:0;top:0;overflow:hidden;box-shadow:0 30px 80px rgba(17,18,20,.16),0 2px 6px rgba(17,18,20,.06);will-change:transform', root);
      S.inner = el('div', `position:absolute;left:0;top:0;width:${WIN.w}px;height:${WIN.h}px;transform-origin:0 0;background:${K.C.paper}`, S.win);
      S.bar = el('div', `position:absolute;left:0;top:0;width:${WIN.w}px;height:${K.TB}px;background:#efede7;border-bottom:1px solid #e2e0d9;box-sizing:border-box`, S.inner);
      el('div', 'position:absolute;left:20px;top:17px;display:flex;gap:8px', S.bar, '<i style="width:12px;height:12px;border-radius:50%;background:#dcd9d1"></i><i style="width:12px;height:12px;border-radius:50%;background:#dcd9d1"></i><i style="width:12px;height:12px;border-radius:50%;background:#dcd9d1"></i>');
      const pill = el('div', 'position:absolute;left:50%;top:8px;width:560px;margin-left:-280px;height:30px;border-radius:9px;background:#fff;border:1px solid #e2e0d9;box-sizing:border-box;display:flex;align-items:center;gap:9px;padding:0 14px;font:500 14.5px/1 Geist;color:#3a3b3f;white-space:nowrap;overflow:hidden', S.bar,
        '<svg width="11" height="13" viewBox="0 0 11 13"><rect x="1" y="5.5" width="9" height="7" rx="1.6" fill="#6b6a66"/><path d="M3 5.5 V3.8 a2.5 2.5 0 0 1 5 0 V5.5" fill="none" stroke="#6b6a66" stroke-width="1.5"/></svg>');
      S.url = el('span', '', pill);
      el('div', 'position:absolute;left:96px;top:9px;height:28px;display:flex;align-items:center;gap:8px;font:600 13.5px/1 Geist;color:#3a3b3f', S.bar,
        '<span style="width:18px;height:18px;border-radius:5px;background:#111214;color:#fafaf7;font:800 6.5px/18px Geist;text-align:center;letter-spacing:.2px">UAN</span>UAN');
      // the window's content area (Andreea's Home in the intro, the recap at the end)
      S.view = el('div', `position:absolute;left:0;top:${K.TB}px;width:${K.VW}px;height:${K.VH}px;overflow:hidden`, S.inner);
      S.introStrip = el('div', 'position:absolute;left:0;top:0;width:100%;height:100%', S.view);
      S.home = K.layer(S.introStrip, 'role_home_andreea');
      S.home.set(640, 400, 1);
      S.recap = el('div', 'position:absolute;left:0;top:0;width:100%;height:100%', S.view);
      S.tiles = buildRecap(S.recap);
      // the mark's colour and its letters (on top of the window while it is still a mark)
      S.fill = el('div', 'position:absolute;inset:0', S.win);
      S.letters = el('div', `position:absolute;left:50%;top:50%;font:800 70px/1 Geist;letter-spacing:2px;transform-origin:50% 50%;white-space:nowrap`, S.fill, 'UAN');
      S.glow = el('div', `position:absolute;left:${MX - 330}px;top:${MY - 330}px;width:660px;height:660px;border-radius:50%;background:radial-gradient(circle,rgba(255,90,31,.42),rgba(255,90,31,0) 62%);pointer-events:none`, root);
      root.insertBefore(S.glow, S.win);
      // ---- intro tagline (under the mark)
      S.tag = el('div', `position:absolute;left:0;width:1920px;top:${MY + MS / 2 + 70}px;text-align:center;font:600 40px/1.25 Geist;letter-spacing:-.02em`, root);
      S.tagL = ['Planul, bugetul, documentele și oamenii', 'festivalului, pe departamente.'].map((s) => FILM.glyphs(el('div', 'white-space:nowrap', S.tag), s));
      // ---- intro caption (left column, beside Andreea's Home)
      S.cap = K.caption(root, { n: 'UAN', label: 'pentru festivaluri', i: -1, head: ['Tot festivalul,', 'într-un singur loc.'], bullets: [],
        note: 'Fiecare om își vede departamentul: planul, banii, documentele și echipa.', noteAt: .55, top: 300 });
      // ---- outro caption and end card
      S.capO = K.caption(root, { n: 'UAN', label: 'recapitulare', i: -1, head: ['Un festival,', 'o singură', 'platformă.'], bullets: [],
        note: 'Nouă instrumente legate între ele, pe departamente, pe telefon și pe desktop.', noteAt: .7, top: 280 });
      S.end = el('div', `position:absolute;left:0;width:1920px;top:${EY + MS / 2 + 58}px;text-align:center`, root);
      S.endA = FILM.glyphs(el('div', 'font:650 64px/1.1 Geist;letter-spacing:-.035em;color:#111214;white-space:nowrap', S.end), 'Festivalul, într-un singur loc.');
      S.endB = el('div', 'display:inline-flex;align-items:center;gap:12px;margin-top:34px;height:58px;padding:0 26px;border-radius:29px;background:#111214;color:#fafaf7;font:600 26px/1 Geist;letter-spacing:-.01em', S.end,
        '<span style="width:10px;height:10px;border-radius:50%;background:#ff5a1f"></span>uan-nine.vercel.app');
    },
    update(lt, t) {
      // ---- the window / mark geometry
      const W = K.win(t), s = W.w / WIN.w;
      let land = t < T0 + 1 ? FILM.zoom(lt, 0, .7, 6, 1, E.out(4)) : 1;          // the mark lands, still moving out of the hook's implosion
      S.win.style.left = W.x + 'px'; S.win.style.top = W.y + 'px'; S.win.style.width = W.w + 'px'; S.win.style.height = W.h + 'px';
      S.win.style.borderRadius = W.r + 'px';
      S.win.style.transform = `scale(${land})`; S.win.style.transformOrigin = `${W.w / 2}px ${W.h / 2}px`;
      S.inner.style.transform = `translate(${(W.w - WIN.w * s) / 2}px,0) scale(${s})`;
      // the mark's colours: paper on the dark hook, ink once the background flooded to paper
      const dark = 1 - E.smooth(p(t, 9.05, 9.5));
      const mk = 1 - E.smooth(p(W.q, .05, .42));                                 // how much the rect is still the mark
      const cInk = [17, 18, 20], cPap = [250, 250, 247], mix = (a, b, q) => a.map((v, i) => Math.round(v + (b[i] - v) * q));
      const fillC = mix(cInk, cPap, dark), txtC = mix(cPap, cInk, dark);
      S.fill.style.background = `rgb(${fillC})`;
      // opening: the mark's ink wipes down off the window (title bar first), the letters going with it; closing: back up
      const fq = E.smooth(p(W.q, .08, .8));
      S.fill.style.display = fq < .999 ? 'block' : 'none'; S.fill.style.clipPath = `inset(${fq * 100}% 0 0 0)`;
      S.letters.style.color = `rgb(${txtC})`;
      S.letters.style.transform = `translate(-50%,-50%) translateY(${fq * 60}px) scale(${1 - .25 * fq})`;
      S.win.style.boxShadow = W.q > .2 ? '0 30px 80px rgba(17,18,20,.16),0 2px 6px rgba(17,18,20,.06)' : dark > .5 ? '0 0 0 1px rgba(255,255,255,.12),0 30px 80px rgba(0,0,0,.5)' : '0 24px 60px rgba(17,18,20,.22)';
      const g = t < 9.6 ? E.smooth(p(t, T0, T0 + .5)) * (1 - E.smooth(p(t, 9.0, 9.6))) : 0;
      S.glow.style.display = g > .01 ? 'block' : 'none'; S.glow.style.opacity = g; S.glow.style.transform = `scale(${.8 + .25 * Math.sin(lt * 1.3)})`;
      // ---- address bar
      let path = ''; for (const [tt, u] of K.URL) if (t >= tt) path = u; S.url.textContent = U + path;
      // ---- intro tagline: rises under the mark, falls back into its mask before the window opens
      const tagOut = E.in(2)(p(t, 9.85, 10.3));
      S.tagL.forEach((gl, i) => { FILM.riseGlyphs(gl, lt, .75 + i * .22, .012, .65, 112); if (tagOut > 0) gl.forEach((e) => { e.style.transform = `translateY(${tagOut * 112}%)`; }); });
      S.tag.style.color = `rgb(${mix([244, 242, 236], cInk, E.smooth(p(t, 9.3, 9.5)))})`; S.tag.style.display = t < 10.4 ? 'block' : 'none';
      S.tag.style.transform = `translateY(${(land - 1) * 40}px)`;
      // ---- the intro's Home, pushed out by chapter 1
      const off = t > C1 - K.HALF ? -K.slide(t, C1) : 0;
      S.introStrip.style.transform = `translateX(${off}px)`; S.introStrip.style.display = t < C1 + K.HALF ? 'block' : 'none';
      S.home.set(640, 400 + 40 * E.glide(p(t, GROW[1], C1)), 1);
      // ---- the recap, pushed in by the end of chapter 9
      const offR = t < OUT + K.HALF ? K.VW - K.slide(t, OUT) : 0;
      S.recap.style.transform = `translateX(${offR}px)`; S.recap.style.display = t > OUT - K.HALF ? 'block' : 'none';
      S.tiles.forEach((tl, i) => {
        const d = OUT + .35 + (i % 3) * .1 + Math.floor(i / 3) * .12, q = E.soft(p(t, d, d + .6));
        tl.style.transform = `translateY(${(1 - q) * 46}px) scale(${.96 + .04 * q})`;
        const sq = E.in(2)(p(t, SHRINK[0] - .1, SHRINK[0] + .55));            // the tiles sink into the mark as the window closes
        if (sq > 0) tl.style.transform = `scale(${1 - .5 * sq})`;
      });
      S.recap.style.opacity = 1;
      // ---- captions
      if (t >= GROW[1] - .4 && t < C1 + .5) { S.cap.box.style.display = 'block'; S.cap.set(t - (GROW[1] - .25), C1 - (GROW[1] - .25)); } else S.cap.box.style.display = 'none';
      if (t >= OUT - .2 && t < SHRINK[0] + .5) { S.capO.box.style.display = 'block'; S.capO.set(t - (OUT + .05), SHRINK[0] - (OUT + .05)); } else S.capO.box.style.display = 'none';
      // ---- end card
      S.end.style.display = t > SHRINK[1] - .3 ? 'block' : 'none';
      FILM.riseGlyphs(S.endA, t, SHRINK[1] - .05, .016, .7, 112);
      const bq = E.soft(p(t, SHRINK[1] + .55, SHRINK[1] + 1.2));
      S.endB.style.transform = `translateY(${(1 - bq) * 30}px) scale(${.9 + .1 * bq})`; S.endB.style.clipPath = `inset(${(1 - bq) * 100}% 0 0 0 round 29px)`;
    },
  });

  // the recap: nine tiles, each a real screen of its chapter
  function buildRecap(parent) {
    const T = [
      ['01', 'Organigramă', 'org_chart', [286, 120, 956, 560]],
      ['02', 'Acces pe rol', 'role_login_lineup', [430, 30, 840, 492]],
      ['03', 'Documente', 'docs_safety', [560, 60, 700, 410]],
      ['04', 'Sarcini', 'task_done', [560, 560, 700, 410]],
      ['05', 'Buget pe departamente', 'bud_overview', [286, 200, 956, 560]],
      ['06', 'Facturi și contracte', 'ct_sheet', [380, 100, 520, 305]],
      ['07', 'Facturi scanate', 'inv_capture_sheet', [120, 860, 1040, 610]],
      ['08', 'Telegram', 'after_team', [880, 1330, 380, 223]],
      ['09', 'Asistent AI', 'ai2_done', [860, 60, 420, 246]],
    ];
    const tw = 380, th = 226, gx = 18, gy = 18, x0 = (K.VW - 3 * tw - 2 * gx) / 2, y0 = (K.VH - 3 * th - 2 * gy) / 2;
    el('div', 'position:absolute;inset:0;background:#f3f1eb', parent);
    return T.map(([n, name, shot, c], i) => {
      const x = x0 + (i % 3) * (tw + gx), y = y0 + Math.floor(i / 3) * (th + gy);
      const tile = el('div', `position:absolute;left:${x}px;top:${y}px;width:${tw}px;height:${th}px;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 1px 0 rgba(17,18,20,.04),0 10px 28px rgba(17,18,20,.08);border:1px solid #e7e6e1;box-sizing:border-box;transform-origin:${K.VW / 2 - x}px ${K.VH / 2 - y}px`, parent);
      const j = K.S(shot), top = j.full ? 0 : (j.scrollY || 0), ih = j.full ? j.docH : 800, ah = th - 44, sc = Math.max(tw / c[2], ah / c[3]);
      el('div', `position:absolute;left:0;top:0;width:${tw}px;height:${ah}px;background:url(${K.SRC(shot)}) ${-c[0] * sc}px ${-(c[1] - top) * sc}px/${1280 * sc}px ${ih * sc}px no-repeat;border-bottom:1px solid #eeede8`, tile);
      el('div', `position:absolute;left:0;bottom:0;height:44px;display:flex;align-items:center;gap:10px;padding:0 14px;font:600 17px/1 Geist;color:#111214;letter-spacing:-.01em`, tile, `<span style="font:600 13px/1 'Geist Mono';color:#ff5a1f">${n}</span>${name}`);
      return tile;
    });
  }
  FILM.cue('mark', T0, 'hit'); FILM.cue('flood', 9.05, 'whoosh'); FILM.cue('window', GROW[0], 'whoosh');
  FILM.cue('recap', OUT, 'whip'); FILM.cue('close', SHRINK[0], 'whoosh'); FILM.cue('end', SHRINK[1], 'hit');
})();
