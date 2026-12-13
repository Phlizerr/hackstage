/* 04 Sarcini: a to-do written in the production meeting's notes is given to Ilinca with a date and a team; it is on her
   Home, in the edition's plan and on the team's page; she ticks it from Telegram and it is ticked in the notes too.
   The notes page is one full screenshot; the line that changes (new, typed, with its button, given, ticked) and the
   popover are pieces of the screenshots taken at each step. */
(function () {
  const { E, p, el } = FILM;
  const R = K.rc;
  const B8 = K.R('task_page', 'b8'), ROWR = R(560, 792, 700, 34), TXT = R(610, 795, 392, 26), COVER = R(609, 794, 560, 28);
  const ASSIGN = K.R('task_hover', 'assign'), POP = K.R('task_pop', 'pop');
  const WHO = K.R('task_pop_filled', 'who'), DUE = K.R('task_pop_filled', 'due'), TEAM = K.R('task_pop_filled', 'team'), GO = K.R('task_pop_filled', 'go');
  const CHIP = K.R('task_done', 'chip'), TOAST = R(560, 752, 170, 58), LINE = K.R('task_after_tick', 'line');
  const TITLE = 'Verifică cu Scena Pro amplasarea turnurilor de delay';
  const CARDS = [['Acasă · Ilinca Rusu', 'task_ilinca_home', R(286, 398, 582, 132), R(19, 57, 544, 67)],
    ['Planul ediției · Producție și site', 'task_plan', R(286, 288, 955, 92), R(14, 24, 940, 62)],
    ['Pagina echipei Producție și site · Sarcini', 'task_team', R(286, 440, 604, 112), R(14, 35, 560, 62)]];
  const SC = 1, PX = 46, PY = [128, 324, 500];
  const S = {};
  K.chapter('c4', 'c4', { n: '04', label: 'Sarcini', i: 3, head: ['O linie scrisă', 'devine o sarcină.'],
    bullets: [['Dai sarcina cuiva, cu termen și echipă', 6.0], ['Apare la el pe Acasă, în plan și la echipă', 10.4], ['Bifată oriunde, e bifată peste tot', 15.8]] }, {
    build(X) {
      const L = S.L = K.layer(X.strip, 'task_page');
      // the content under the new line moves down by its height (34 px), as it does in the app
      S.shift = el('div', `position:absolute;left:548px;top:826px;width:732px;height:525px;overflow:hidden;display:none;background:${K.C.paper}`, L.el);
      el('img', 'position:absolute;left:-548px;top:-792px;width:1280px;max-width:none', S.shift).src = K.SRC('task_page');
      S.rows = [['task_empty', 1.6], ['task_hover', 4.85], ['task_done', 8.3], ['task_after_tick', 15.35]].map(([sh, t]) => ({ t, pc: K.piece(L, sh, ROWR) }));
      S.typ = K.typer(L, 'task_typed', TXT, TITLE, { cover: COVER, bg: K.C.paper, font: '400 16px Geist', seed: 11 });
      S.typed = K.piece(L, 'task_typed', R(TXT.x - 2, TXT.y, TXT.w + 6, TXT.h));
      S.hov = K.piece(L, 'task_hover', R(1100, 792, 160, 34));
      S.pop = K.piece(L, 'task_pop', POP, { r: 12, shadow: true });
      S.fields = [WHO, DUE, TEAM].map((r) => K.piece(L, 'task_pop_filled', r));
      S.toast = K.piece(L, 'task_done', TOAST, { r: 10 });
      S.rChip = K.ring(L, CHIP, { pad: 4, r: 15 });
      S.rLine = K.ring(L, LINE, { pad: 4, r: 8 });
      // the three places, on a sheet over the notes
      S.sheet = el('div', `position:absolute;left:0;top:0;width:100%;height:100%;background:#f3f1eb;display:none`, X.strip);
      S.cards = CARDS.map(([lab, shot, c, row], i) => {
        const j = K.S(shot), top = j.full ? 0 : j.scrollY || 0, ih = j.full ? j.docH : 800, w = c.w * SC, h = c.h * SC;
        const box = el('div', `position:absolute;left:${PX}px;top:${PY[i]}px;width:${w}px`, S.sheet);
        el('div', `font:600 17px/1 Geist;color:${K.C.ink2};height:30px;letter-spacing:-.005em`, box, lab);
        const img = el('div', `position:relative;width:${w}px;height:${h}px;border-radius:12px;background:url(${K.SRC(shot)}) ${-c.x * SC}px ${-(c.y - top) * SC}px/${1280 * SC}px ${ih * SC}px no-repeat;box-shadow:0 1px 0 rgba(17,18,20,.04),0 12px 30px rgba(17,18,20,.08);border:1px solid ${K.C.line}`, box);
        const ring = el('div', `position:absolute;left:${row.x * SC - 5}px;top:${row.y * SC - 5}px;width:${row.w * SC + 10}px;height:${row.h * SC + 10}px;border:3px solid ${K.C.sun};border-radius:12px;box-sizing:border-box;display:none`, img);
        return { box, img, ring, tx: PX + (row.x + row.w * .5) * SC, ty: PY[i] + 30 + (row.y + row.h * .5) * SC };
      });
      S.pills = CARDS.map(() => el('div', `position:absolute;left:0;top:0;height:36px;padding:0 16px 0 12px;border-radius:18px;background:${K.C.ink};color:#fafaf7;font:500 16px/36px Geist;white-space:nowrap;display:none;z-index:40;box-shadow:0 12px 28px rgba(17,18,20,.25)`, X.root,
        `<span style="display:inline-block;width:16px;height:16px;border:2px solid #fafaf7;border-radius:5px;vertical-align:-3px;margin-right:10px;box-sizing:border-box"></span>${TITLE}`));
      // Ilinca's Telegram
      S.ph = K.phone(X.root, { title: 'UAN', sub: 'bot', av: 'UAN', avFont: 11, clock: '10:12', owner: 'Telegramul Ilincăi', toasts: [[15.05, 'Bifat.']],
        msgs: [{ t: 13.95, who: 'bot', html: K.tg(K.S('_tg')[0].text), buttons: [['✓ Gata']], tap: { t: 14.95, i: 0 }, time: '10:12' }] });
    },
    update(lt, X) {
      const L = S.L;
      K.camKF(L, lt, [[0, 640, 420, 1], [.35, 640, 420, 1], [1.4, 788, 600, 1.3], [4.6, 788, 600, 1.3], [5.3, 800, 590, 1.34], [8.2, 800, 590, 1.36, E.glide],
        [8.9, 760, 640, 1.12], [15.35, 760, 640, 1.12], [15.36, 788, 640, 1.3], [17, 788, 650, 1.34, E.glide]]);
      S.shift.style.display = lt >= 1.6 ? 'block' : 'none';
      let cur = null; for (const r of S.rows) if (lt >= r.t) cur = r; S.rows.forEach((r) => r.pc.set(r === cur ? 1 : 0, null, 'wipe'));
      S.typ.set(lt, 2.0, 4.2, lt < 4.85 ? 4.85 : -1);
      if (lt >= 4.85) S.typ.set(-1, 2.0, 4.2, -1);
      S.typed.set(lt >= 4.85 && lt < 8.3 ? 1 : 0, null, 'wipe');
      S.hov.set(lt >= 4.85 && lt < 8.3 ? 1 : 0, null, 'wipe');
      S.pop.set(lt < 8.3 ? E.soft(p(lt, 5.35, 5.85)) : 0, [ASSIGN.x + ASSIGN.w / 2, ASSIGN.y + 4]);
      S.fields.forEach((f, k) => f.set(lt < 8.3 ? E.smooth(p(lt, 6.4 + k * .5, 6.75 + k * .5)) : 0, null, 'wipe'));
      S.toast.set(lt >= 8.3 && lt < 9.6 ? E.soft(p(lt, 8.3, 8.7)) : 0, null, 'drop');
      K.ringAt(S.rChip, lt, 8.55, 9.5); K.ringAt(S.rLine, lt, 15.75);
      // the sheet with the three places
      const sh = E.soft(p(lt, 9.55, 10.1)), up = E.in(2)(p(lt, 15.0, 15.4));
      S.sheet.style.display = sh > 0 && up < 1 ? 'block' : 'none';
      S.sheet.style.clipPath = `inset(${up * 100}% 0 ${(1 - sh) * 100}% 0)`;
      S.cards.forEach((c, k) => {
        const d = 9.75 + k * .14, q = E.soft(p(lt, d, d + .6));
        c.box.style.transform = `translateY(${(1 - q) * 40}px)`;
        const land = 10.45 + k * .3; c.ring.style.display = lt >= land && lt < 15.0 ? 'block' : 'none';
        c.ring.style.transform = `scale(${1 + .05 * (1 - E.soft(p(lt, land, land + .4)))})`;
      });
      // the task lifts off its chip, then goes to each place
      const [cx, cy] = K.map(L, CHIP.x + CHIP.w / 2, CHIP.y + CHIP.h / 2, X.off), hx = cx - 150, hy = cy - 120;
      S.pills.forEach((pl, k) => {
        const lift = E.soft(p(lt, 9.05, 9.6)), a = 9.75, b = 10.45 + k * .3, q = p(lt, a, b);
        if (lt < 9.05 || lt >= b) { pl.style.display = 'none'; return; }
        const c = S.cards[k], tx = K.WX + X.off + c.tx, ty = K.VY + c.ty, e = E.smooth(q);
        const x0 = cx + (hx - cx) * lift, y0 = cy + (hy - cy) * lift;
        const x = x0 + (tx - x0) * e, y = y0 + (ty - y0) * e - Math.sin(Math.PI * e) * (40 + 40 * k);
        pl.style.display = k === 0 || lt >= a ? 'block' : 'none';
        pl.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) scale(${(.55 + .45 * lift) * (1 - .5 * E.in(3)(q))})`;
      });
      // the phone: in from below, out the same way
      const pin = E.soft(p(lt, 13.3, 14.0)), pout = E.in(2)(p(lt, 15.45, 15.95));
      S.ph.ph.style.display = pin > 0 && pout < 1 ? 'block' : 'none';
      S.ph.ph.style.transform = `translate(1478px,${170 + (1 - pin) * 900 + pout * 900}px) scale(.86)`;
      S.ph.set(lt);
      const btn = () => K.btnPos(S.ph, 0, 0);
      K.drive(X.cur, lt, [[0, () => [1500, 980]], [1.4, X.pt(L, B8.x + 420, B8.y + 17), .8], [2.0, X.pt(L, 1080, 880), .4], [4.5, X.pt(L, 1080, 880)],
        [5.15, X.ptc(L, ASSIGN), .6], [6.15, X.ptc(L, WHO, .35, .5), .75], [6.6, X.ptc(L, DUE, .4, .5), .4], [7.1, X.ptc(L, TEAM, .4, .5), .4],
        [7.95, X.ptc(L, GO), .6], [8.7, X.pt(L, 1200, 900), .5], [9.0, X.pt(L, 1200, 900)]],
        [1.5, 5.3, 6.25, 6.75, 7.25, 8.15], [.3, 9.0]);
      if (lt >= 14.3 && lt < 15.5) { const [bx, by] = btn(); const ck = lt >= 14.95 && lt < 15.55 ? lt - 14.95 : -1; X.cur.set(bx + 18 - 18 * E.smooth(p(lt, 14.3, 14.85)), by + 40 - 30 * E.smooth(p(lt, 14.3, 14.85)), 1, ck); }
    },
  });
  const t0 = K.TL.c4[0];
  FILM.cue('c4', t0, 'whip'); FILM.cue('c4-type', t0 + 2.0, 'type'); [1.5, 5.3, 6.25, 6.75, 7.25, 8.15, 14.95].forEach((c, i) => FILM.cue('c4-click' + i, t0 + c, 'click'));
  FILM.cue('c4-pop', t0 + 5.35, 'pop'); FILM.cue('c4-lift', t0 + 9.05, 'pop'); [10.45, 10.75, 11.05].forEach((c, i) => FILM.cue('c4-land' + i, t0 + c, 'tick'));
  FILM.cue('c4-phone', t0 + 13.3, 'whoosh'); FILM.cue('c4-msg', t0 + 13.95, 'blip'); FILM.cue('c4-done', t0 + 15.8, 'success');
})();
