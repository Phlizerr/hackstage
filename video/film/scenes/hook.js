/* hook 0–6.5: what running a festival looks like today: three numbers, and the work scattered in chats, files and mails.
   At the end everything is pulled into one point, fastest on the cut; the UAN mark grows out of that point (chrome.js). */
(function () {
  const { E, el, p, clamp } = FILM;
  const [T0, CUT] = K.TL.hook, CX = 960, CY = 470;
  const LINES = [['10 departamente.', .3], ['42 de oameni.', 1.0], ['16,7 milioane € de buget.', 1.7]];
  // the scattered work: [x, y, rot, kind, text, appear, depth]
  const F = [
    [1240, 170, -4, 'chat', 'Cine a aprobat gardurile?', .25, 1],
    [1560, 300, 3, 'file', 'buget_departamente_v7_FINAL (2).xlsx', .45, .7],
    [1430, 395, 2, 'mail', 'Re: Re: Fwd: factura Scena Pro', .7, 1.2],
    [1620, 520, -5, 'chat', 'Unde e ultima versiune a planului de montaj?', .95, .9],
    [1300, 610, 6, 'sticky', 'plătit??', 1.2, 1.3],
    [1480, 760, -2, 'cal', 'Ședința de producție · 18:00 · cine vine?', 1.4, .8],
    [1760, 860, 8, 'photo', '', 1.6, 1.1],
    [1260, 900, -3, 'notif', 'Producție 2027 · 148 de mesaje necitite', 1.85, 1],
    [380, 870, -4, 'file', 'contract_scena_SEMNAT_scan.pdf', 2.05, .7],
    [760, 980, 3, 'chat', 'Cine are lista voluntarilor?', 2.25, 1.2],
    [1700, 120, 5, 'note', 'Am pus factura în folderul ăla', 2.4, .9],
    [180, 150, -6, 'cell', 'TOTAL  =SUM(B4:B31)  #REF!', 2.6, .8],
  ];
  const S = {};
  FILM.scene({
    id: 'hook', t0: T0, t1: CUT,
    zoom: (lt) => FILM.zoom(lt, 4.6, CUT, 1, .08, E.in(3)),
    build(root) {
      S.frags = F.map(([x, y, r, kind, text, at, d]) => {
        const w = el('div', `position:absolute;left:${x}px;top:${y}px;transform-origin:0 0`, root);
        let inner;
        if (kind === 'chat') inner = el('div', 'transform:translate(-50%,-50%);background:#2a2c33;color:#eceae4;font:500 24px/1.3 Geist;padding:14px 20px;border-radius:22px 22px 22px 6px;white-space:nowrap;box-shadow:0 18px 40px rgba(0,0,0,.35)', w, K.esc(text));
        else if (kind === 'file' || kind === 'mail') inner = el('div', 'transform:translate(-50%,-50%);display:flex;gap:14px;align-items:center;background:#1d1f25;border:1px solid #33363e;color:#d9d6cf;font:500 21px/1 Geist;padding:16px 20px;border-radius:14px;white-space:nowrap;box-shadow:0 18px 40px rgba(0,0,0,.35)', w,
          `<span style="width:30px;height:36px;border-radius:5px;background:${kind === 'mail' ? '#3b5bdb' : text.endsWith('.pdf') ? '#c2410c' : '#1f7a4a'};flex:none"></span>${K.esc(text)}`);
        else if (kind === 'sticky') inner = el('div', 'transform:translate(-50%,-50%);width:170px;height:150px;background:#f5d76e;color:#3a2f05;font:600 36px/150px Geist;text-align:center;box-shadow:0 18px 40px rgba(0,0,0,.4)', w, K.esc(text));
        else if (kind === 'cal') inner = el('div', 'transform:translate(-50%,-50%);background:#24262d;border-left:6px solid #ff5a1f;color:#eceae4;font:500 21px/1.3 Geist;padding:14px 18px;border-radius:10px;white-space:nowrap;box-shadow:0 18px 40px rgba(0,0,0,.35)', w, K.esc(text));
        else if (kind === 'notif') inner = el('div', 'transform:translate(-50%,-50%);display:flex;gap:12px;align-items:center;background:rgba(40,42,49,.92);color:#eceae4;font:500 20px/1.3 Geist;padding:14px 18px;border-radius:18px;white-space:nowrap;box-shadow:0 18px 40px rgba(0,0,0,.35)', w,
          `<span style="width:34px;height:34px;border-radius:50%;background:#ff5a1f;color:#fff;font:700 15px/34px Geist;text-align:center">148</span>${K.esc(text)}`);
        else if (kind === 'note') inner = el('div', 'transform:translate(-50%,-50%);background:#2a2c33;color:#bdbab2;font:italic 500 20px/1.3 Geist;padding:12px 18px;border-radius:10px;white-space:nowrap', w, '„' + K.esc(text) + '”');
        else if (kind === 'cell') inner = el('div', 'transform:translate(-50%,-50%);background:#fff;color:#111;font:500 20px/1 "Geist Mono";padding:12px 16px;border:2px solid #1f7a4a;white-space:nowrap;box-shadow:0 18px 40px rgba(0,0,0,.35)', w, K.esc(text).replace('#REF!', '<b style="color:#c62828">#REF!</b>'));
        else { inner = el('img', 'transform:translate(-50%,-50%);width:200px;height:266px;object-fit:cover;border:6px solid #fff;box-shadow:0 18px 40px rgba(0,0,0,.45)', w); inner.src = '../shots/invoice_scp0442_photo.jpg'; }
        return { w, x, y, r, at, d };
      });
      S.lines = LINES.map(([s, at], i) => { const ln = el('div', `position:absolute;left:150px;top:${300 + i * 108}px;font:650 84px/1.05 Geist;letter-spacing:-.04em;color:#f4f2ec;white-space:nowrap;transform-origin:0 50%`, root);
        return { ln, at, g: FILM.glyphs(ln, s) }; });
      S.tag = el('div', 'position:absolute;left:150px;top:660px;font:600 42px/1.1 Geist;letter-spacing:-.025em;color:#ff5a1f;white-space:nowrap', root);
      S.tagG = FILM.glyphs(S.tag, 'Și munca, împrăștiată peste tot.');
      S.glow = el('div', `position:absolute;left:${CX - 300}px;top:${CY - 300}px;width:600px;height:600px;border-radius:50%;background:radial-gradient(circle,rgba(255,90,31,.55),rgba(255,90,31,0) 65%)`, root);
    },
    update(lt) {
      const suck = E.in(3)(p(lt, 4.55, CUT)), s = 1 - .94 * suck;
      S.frags.forEach((f, i) => {
        const q = E.soft(p(lt, f.at, f.at + .6)), drift = lt * 9 * f.d;
        const x = f.x + Math.sin(lt * .5 + i) * 10 * f.d - drift * .6, y = f.y + Math.cos(lt * .45 + i * 2) * 8 * f.d - drift * .3;
        const X = x + (CX - x) * suck, Y = y + (CY - y) * suck;
        f.w.style.transform = `translate(${X}px,${Y}px) rotate(${f.r * (1 - suck) + 220 * suck * (i % 2 ? 1 : -1)}deg) scale(${(.6 + .4 * q) * s})`;
        f.w.style.left = '0px'; f.w.style.top = '0px'; f.w.style.display = lt < f.at ? 'none' : 'block'; f.w.style.opacity = q < 1 ? clamp(q * 2) : 1;
      });
      S.lines.forEach((L, i) => {
        FILM.riseGlyphs(L.g, lt, L.at, .022, .6, 112);
        const y0 = 300 + i * 108, X = 150 + (CX - 150 - 300) * suck, Y = y0 + (CY - y0 - 40) * suck;
        L.ln.style.left = '0px'; L.ln.style.top = '0px'; L.ln.style.transform = `translate(${X}px,${Y}px) scale(${s})`;
      });
      FILM.riseGlyphs(S.tagG, lt, 2.95, .02, .6, 112);
      S.tag.style.transform = `translate(${(CX - 150 - 350) * suck}px,${(CY - 660) * suck}px) scale(${s})`; S.tag.style.transformOrigin = '0 50%';
      const g = p(lt, 4.9, CUT); S.glow.style.opacity = E.in(2)(g); S.glow.style.transform = `scale(${.3 + .9 * E.in(2)(g)})`;
    },
  });
  FILM.cue('hook-in', .3, 'ui'); FILM.cue('suck', 4.55, 'riser'); FILM.cue('cut-mark', CUT, 'hit');
})();
