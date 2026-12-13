/* 09 Asistent: Victor opens the assistant beside the edition's plan and asks what comes next for production in the next
   two weeks. The answer (captured live, streamed here faster than it came) names the steps, the people and the
   dates from the edition, then proposes changes as cards; each one waits for a person to apply it. */
(function () {
  const { E, p, el, kf } = FILM;
  const R = K.rc;
  SHOTS.ai2_tall.full = true; SHOTS.ai2_tall.docH = 2428;   // one tall screenshot of the panel after the answer
  const NAV = K.R('ai2_open', 'navAsk'), INPUT = K.R('ai2_open', 'input'), SEND = K.R('ai2_open', 'send');
  const QB = K.R('ai2_tall', 'q');
  const BEFORE = R(892, 1548, 358, 22), AFTER = R(893, 1590, 355, 39), BTNS = R(893, 1640, 240, 36), NOTE = R(873, 2398, 232, 18);
  const QTEXT = 'Ce urmează pentru Producție și site în următoarele două săptămâni?';
  // where the answer's lines end (from the screenshot), then the three next steps and the three proposals
  const STOPS = [190.5, 212.5, 233.5, 255.5, 277.5, 296, 344, 365.5, 386.5, 408.5, 429.5, 452.5, 473.5, 494.5, 514, 538.5, 559.5, 581.5, 603.5, 626.5, 647.5,
    668.5, 712.5, 734.5, 756.5, 777.5, 800.5, 821.5, 843.5, 864.5, 887.5, 908.5, 929.5, 973.5, 995.5, 1017.5, 1038.5, 1061.5, 1092];
  const S0 = 5.2, LINE = .105, BLOCKS = [[1206, 9.45], [1311, 9.6], [1422, 9.75], [1692, 10.05], [1990, 10.35], [2190, 10.65]];
  const ST = STOPS.map((y, i) => [S0 + (i + 1) * LINE, y]).concat(BLOCKS.map(([y, t]) => [t, y]));
  const revealAt = (t, smooth) => {   // the bottom of what has arrived (in steps, or smoothly for the camera)
    if (t < S0) return 150;
    let prev = [S0, 150];
    for (const s of ST) { if (t < s[0]) return smooth ? prev[1] + (s[1] - prev[1]) * (t - prev[0]) / (s[0] - prev[0]) : prev[1]; prev = s; }
    return prev[1];
  };
  const Z = 1.7, HH = 400 / Z;
  const S = {};
  K.chapter('c9', 'c9', { n: '09', label: 'Asistent AI', i: 8, head: ['Un asistent', 'care știe', 'festivalul.'],
    bullets: [['Știe planul, bugetul și oamenii ediției', 7.2], ['Propune pași concreți, cu termene', 11.0], ['Nu schimbă nimic fără tine', 15.0]] }, {
    build(X) {
      // ---- before sending: the plan, the panel sliding in, the question typed
      const A = S.A = K.layer(X.strip, 'ai2_open');
      S.closed = el('div', 'position:absolute;left:860px;top:0;width:420px;height:800px;background:#f7f7f4', A.el);
      S.panel = K.piece(A, 'ai2_open', R(860, 0, 420, 800));
      S.panel.box.style.boxShadow = '-12px 0 40px rgba(17,18,20,.08)';
      S.focus = K.piece(A, 'ai2_typed', R(875, 713, 288, 49));
      S.blank = el('div', 'position:absolute;left:880px;top:718px;width:276px;height:38px;background:#fff;display:none', A.el);
      S.tbox = el('div', 'position:absolute;left:889px;top:724px;width:262px;height:26px;overflow:hidden;display:none', A.el);
      S.tspan = el('div', `position:absolute;left:0;top:0;white-space:nowrap;font:400 16px/26px Geist;color:${K.C.ink}`, S.tbox);
      S.caret = el('div', `position:absolute;top:4px;width:2px;height:18px;background:${K.C.ink}`, S.tbox);
      const ctx = document.createElement('canvas').getContext('2d'); ctx.font = '400 16px Geist';
      S.adv = [...Array(QTEXT.length + 1).keys()].map((n) => ctx.measureText(QTEXT.slice(0, n)).width);
      S.T = FILM.cadence(QTEXT, 2.2, 3.7, 19);
      // ---- after sending: the tall panel, revealed as the answer arrives
      const B = S.B = K.layer(X.strip, 'ai2_tall', { sticky: false });
      S.cover = el('div', 'position:absolute;left:874px;top:70px;width:400px;height:2125px;background:#fafaf7', B.el);
      S.tail = el('div', 'position:absolute;left:879px;width:329.4px;height:14px;background:#f2f1ec;border-radius:0 0 16px 16px;display:none', B.el);
      S.sugg = el('div', 'position:absolute;left:874px;top:2195px;width:400px;height:118px;background:#fafaf7', B.el);
      S.q = K.piece(B, 'ai2_tall', QB, { r: 16 });
      S.dots = el('div', 'position:absolute;left:879px;top:156px;width:72px;height:40px;border-radius:16px;background:#f2f1ec;display:none', B.el,
        [0, 1, 2].map((k) => `<span style="position:absolute;left:${19 + k * 13}px;top:17px;width:7px;height:7px;border-radius:50%;background:#8b8a85"></span>`).join(''));
      S.dotEls = [...S.dots.children];
      S.head = K.piece(B, 'ai2_tall', R(860, 0, 420, 64));
      S.head.box.style.boxShadow = '0 6px 16px rgba(17,18,20,.06)';
      S.rBefore = K.ring(B, BEFORE, { pad: 4, r: 6, color: '#c9c6bd' }); S.rAfter = K.ring(B, AFTER, { pad: 4, r: 10 });
      S.rBtns = K.ring(B, BTNS, { pad: 6, r: 24 }); S.rNote = K.ring(B, NOTE, { pad: 6, r: 8 });
    },
    update(lt, X) {
      const A = S.A, B = S.B, onB = lt >= 4.3;
      A.show(!onB); B.show(onB);
      if (!onB) {
        K.camKF(A, lt, [[0, 640, 400, 1], [1.55, 640, 400, 1], [2.15, 904, 560, Z], [3.9, 904, 560, Z], [4.3, 904, HH, Z, E.inOut || E.smooth]]);
        const op = E.soft(p(lt, 1.0, 1.5));
        S.closed.style.display = op < 1 ? 'block' : 'none';
        S.panel.set(op > 0 ? 1 : 0, null, 'wipe'); S.panel.box.style.clipPath = 'none'; S.panel.box.style.transform = `translateX(${(1 - op) * 430}px)`;
        const foc = lt >= 1.95; S.focus.set(foc ? 1 : 0, null, 'wipe'); S.blank.style.display = foc ? 'block' : 'none';
        const n = FILM.typedN(S.T, lt), w = S.adv[n], sh = Math.min(0, 258 - w);
        S.tbox.style.display = foc && lt < 3.98 ? 'block' : 'none';
        S.tspan.textContent = QTEXT.slice(0, n); S.tspan.style.transform = `translateX(${sh}px)`;
        S.caret.style.left = (w + sh + 1) + 'px'; S.caret.style.display = lt < 3.95 && FILM.caretOn(lt, lt < 3.7 ? 1e9 : 3.7) ? 'block' : 'none';
        K.drive(X.cur, lt, [[0, () => [1500, 990]], [.85, X.ptc(A, NAV, .4, .5), .75], [1.85, X.ptc(A, INPUT, .3, .55), .8], [3.0, X.ptc(A, INPUT, .3, .55)],
          [3.8, X.ptc(A, SEND, .45, .55), .6], [4.25, X.ptc(A, SEND, .7, 1.6), .4]], [.9, 1.95, 3.88], [.2, 4.3]);
        return;
      }
      X.cur.set(0, 0, 0);
      // the camera follows the answer, then goes to the first proposal, then to the line under the input
      const follow = (t) => Math.max(HH, revealAt(t, true) - 130);
      if (lt < 10.0) B.set(904, follow(lt), Z);
      else K.camKF(B, lt, [[10.0, 904, follow(10.0), Z], [11.0, 1000, 1560, 2.3], [13.6, 1000, 1566, 2.36, E.glide], [14.45, 925, 2206, 1.8], [18, 925, 2206, 1.84, E.glide]]);
      const cy = B.cam.cy, hz = 400 / B.cam.z;
      S.head.set(1, null, 'wipe'); S.head.box.style.top = Math.max(0, cy - hz) + 'px';
      S.head.box.firstChild.style.top = '0px';
      const qn = E.soft(p(lt, 4.3, 4.75)); S.q.set(qn, [QB.x + QB.w, QB.y + QB.h]);
      S.dots.style.display = lt >= 4.75 && lt < S0 ? 'block' : 'none';
      S.dotEls.forEach((d, k) => { d.style.transform = `translateY(${-4 * Math.max(0, Math.sin((lt - 4.75) * 9 - k * .9))}px)`; });
      const ry = revealAt(lt, false);
      S.cover.style.top = (lt < S0 ? 150 : ry) + 'px'; S.cover.style.height = Math.max(0, 2195 - (lt < S0 ? 150 : ry)) + 'px';
      S.tail.style.display = lt >= S0 && ry < 1090 ? 'block' : 'none'; S.tail.style.top = (ry - 2) + 'px';
      const sg = E.smooth(p(lt, 10.8, 11.2)); S.sugg.style.clipPath = `inset(${sg * 100}% 0 0 0)`;
      K.ringAt(S.rBefore, lt, 11.35, 13.7); K.ringAt(S.rAfter, lt, 11.65, 13.7); K.ringAt(S.rBtns, lt, 12.45, 13.7); K.ringAt(S.rNote, lt, 14.6);
    },
  });
  const t0 = K.TL.c9[0];
  FILM.cue('c9', t0, 'whip'); [.9, 1.95, 3.88].forEach((c, i) => FILM.cue('c9-click' + i, t0 + c, 'click')); FILM.cue('c9-open', t0 + 1.0, 'swish');
  FILM.cue('c9-type', t0 + 2.2, 'type'); FILM.cue('c9-send', t0 + 4.3, 'pop'); FILM.cue('c9-stream', t0 + S0, 'riser');
  BLOCKS.forEach(([, c], i) => FILM.cue('c9-block' + i, t0 + c, 'tick')); FILM.cue('c9-card', t0 + 11.65, 'tick'); FILM.cue('c9-btns', t0 + 12.45, 'tick'); FILM.cue('c9-note', t0 + 14.6, 'success');
})();
