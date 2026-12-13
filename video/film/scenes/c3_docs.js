/* 03 Documente: pages per edition and team; a page with its approval, history, comments and exports; a database
   (the supplier contracts) as a table, a board and a calendar. */
(function () {
  const { E, p } = FILM;
  const R = K.rc;
  const SPACES = R(582, 262, 640, 316), T_SAFE = R(290, 307, 250, 24), T_CTR = R(290, 419, 250, 24);
  const PILL = R(966, 327, 164, 24), HIST = K.R('docs_safety', 'hist'), COM = K.R('docs_safety', 'com'), MORE = K.R('docs_safety', 'more');
  const VERS = R(910, 515, 326, 172), CMT = K.R('docs_comments', 'cmt'), MENU = K.R('docs_export', 'menu');
  const TABLE = R(582, 356, 660, 440), TAB2 = R(676, 272, 80, 28), TAB3 = R(776, 272, 80, 28);
  const S = {};
  K.chapter('c3', 'c3', { n: '03', label: 'Documente', i: 2, head: ['Documentele', 'festivalului, vii.'],
    bullets: [['Pagini pe ediții și echipe, cu drepturi', 1.0], ['Istoric, aprobări și comentarii', 5.4], ['Export, tabele, panouri, calendare', 12.3]] }, {
    build(X) {
      S.st = K.states(X.strip, [[0, 'docs_home'], [1.85, 'docs_safety'], [4.65, 'docs_history'], [6.65, 'docs_comments'], [10.4, 'docs_db_table'], [12.1, 'docs_db_board'], [13.4, 'docs_db_cal']]);
      const L = S.st.S.map((s) => s.L); S.L = L;
      S.rSp = K.ring(L[0], SPACES, { pad: 4, r: 16 });
      S.rPill = K.ring(L[1], PILL, { pad: 4, r: 14 });
      S.rVers = K.ring(L[2], VERS, { pad: 4, r: 12 });
      S.rCmt = K.ring(L[3], CMT, { pad: 4, r: 12 });
      S.menu = K.piece(L[3], 'docs_export', MENU, { r: 12, shadow: true }); S.rMenu = K.ring(L[3], MENU, { pad: 4, r: 14 });
      S.rTable = K.ring(L[4], TABLE, { pad: 3, r: 10 });
    },
    update(lt, X) {
      const L = S.st.at(lt), i = S.L.indexOf(L);
      if (i === 0) L.set(640, 400, 1);
      if (i === 1) K.camKF(L, lt, [[1.85, 640, 400, 1], [2.2, 640, 400, 1], [3.0, 900, 322, 1.45], [3.9, 900, 322, 1.48, E.glide], [4.5, 700, 400, 1]]);
      if (i === 2) K.camKF(L, lt, [[4.65, 700, 400, 1], [5.3, 746, 470, 1.2], [5.8, 746, 470, 1.2], [6.35, 700, 400, 1]]);
      if (i === 3) K.camKF(L, lt, [[6.65, 700, 400, 1], [7.2, 746, 470, 1.2], [7.7, 746, 470, 1.22, E.glide], [8.2, 700, 400, 1.02], [10.4, 700, 400, 1.04, E.glide]]);
      if (i >= 4) K.camKF(L, lt, [[10.4, 700, 420, 1], [15, 712, 430, 1.04, E.glide]]);
      K.ringAt(S.rSp, lt, .55, 1.5); K.ringAt(S.rPill, lt, 3.0, 4.1); K.ringAt(S.rVers, lt, 5.25, 6.4); K.ringAt(S.rCmt, lt, 7.0, 8.15);
      S.menu.set(E.soft(p(lt, 8.4, 8.95)), [MORE.x + MORE.w / 2, MORE.y + MORE.h / 2]); K.ringAt(S.rMenu, lt, 9.0, 10.0);
      if (lt > 10.15) S.menu.set(0);
      K.ringAt(S.rTable, lt, 10.85, 11.8);
      const L0 = S.L[0], L1 = S.L[1], L3 = S.L[3], L4 = S.L[4], L5 = S.L[5];
      K.drive(X.cur, lt, [[0, () => [1500, 980]], [1.6, X.ptc(L0, T_SAFE, .3, .5), .85], [2.15, X.ptc(L1, T_SAFE, .3, .5)], [3.75, () => [1700, 900]], [4.4, X.ptc(L1, HIST), .6],
        [4.9, X.ptc(S.L[2], HIST)], [5.2, () => [1640, 600], .3], [6.0, () => [1640, 600]], [6.45, X.ptc(S.L[2], COM, .45, .5), .45], [6.8, X.ptc(L3, COM, .45, .5)], [7.1, () => [1700, 520], .3], [7.7, () => [1700, 520]], [8.25, X.ptc(L3, MORE), .5], [9.0, X.ptc(L3, MORE)],
        [10.15, X.ptc(L3, T_CTR, .3, .5), .85], [10.6, X.ptc(L4, T_CTR, .3, .5)], [11.95, X.ptc(L4, TAB2), .8], [12.4, X.ptc(L5, TAB2)], [13.25, X.ptc(L5, TAB3), .65], [15, X.ptc(L5, TAB3)]],
        [1.75, 4.55, 6.55, 8.35, 10.3, 12.0, 13.3], [[.2, 2.15], [3.75, 99]]);
    },
  });
  const t0 = K.TL.c3[0];
  FILM.cue('c3', t0, 'whip'); [1.75, 4.55, 6.55, 8.35, 10.3, 12.0, 13.3].forEach((c, i) => FILM.cue('c3-click' + i, t0 + c, 'click')); FILM.cue('c3-menu', t0 + 8.4, 'pop');
})();
