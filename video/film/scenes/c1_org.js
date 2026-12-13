/* 01 Organigramă: the festival's chart (owner, then each department with its head), search, a person's card. */
(function () {
  const { E, p } = FILM;
  const R = K.rc;
  const IN = R(318, 140, 640, 36), TXT = R(324, 143, 35, 28), RES = R(248, 186, 1032, 614), RESR = R(985, 136, 260, 42);
  const ROW = R(287, 283, 954, 83), CHAIN = R(346, 332, 166, 24);
  const OWN = K.R('org_chart', 'owner'), LUP = K.R('org_chart', 'lineup'), IRI = K.R('org_chart', 'irina');
  const M_CHAIN = R(398, 158, 484, 34), M_TG = R(399, 205, 188, 47), M_HANDLE = R(398, 334, 330, 26), M_REP = R(398, 600, 484, 46);
  const S = {};
  K.chapter('c1', 'c1', { n: '01', label: 'Organigramă', i: 0, head: ['Cine e cine,', 'dintr-o privire.'],
    bullets: [['Fiecare departament, cu șeful lui', 2.0], ['Caută pe oricine și vezi cui raportează', 7.7], ['Contact și Telegram, la un clic', 11.0]] }, {
    build(X) {
      S.L = K.layer(X.strip, 'org_chart');
      S.rOwn = K.ring(S.L, OWN); S.rLup = K.ring(S.L, LUP, { pad: 4 }); S.rIri = K.ring(S.L, IRI, { pad: 3 });
      S.typ = K.typer(S.L, 'org_search', TXT, 'Irina', { cover: IN, bg: '#fff', font: '500 17px Geist' });
      S.res = K.piece(S.L, 'org_search', RES); S.resR = K.piece(S.L, 'org_search', RESR);
      S.rRow = K.ring(S.L, ROW, { pad: 3, r: 14 }); S.rChain = K.ring(S.L, CHAIN, { pad: 4, r: 8 });
      S.modal = K.modal(S.L, 'org_card', 'modal');
      S.rMC = K.ring(S.L, M_CHAIN, { pad: 4 }); S.rTG = K.ring(S.L, M_TG, { pad: 4, r: 26 }); S.rH = K.ring(S.L, M_HANDLE, { pad: 4, r: 8 });
    },
    update(lt, X) {
      K.camKF(S.L, lt, [[0, 640, 400, 1], [1.2, 640, 400, 1], [3.3, 640, 1060, 1], [4.4, 640, 1060, 1], [5.3, 640, 400, 1],
        [8.9, 640, 400, 1], [9.8, 640, 400, 1.12], [14, 640, 400, 1.17, E.glide]]);
      K.ringAt(S.rOwn, lt, .7, 1.9); K.ringAt(S.rLup, lt, 3.1, 4.3); K.ringAt(S.rIri, lt, 3.55, 4.3);
      S.typ.set(lt, 5.95, 6.6, 6.9);
      const rq = E.soft(p(lt, 6.75, 7.2)); S.res.set(rq, null, 'drop'); S.resR.set(lt >= 6.75 ? 1 : 0, null, 'wipe');
      K.ringAt(S.rRow, lt, 7.25, 8.55); K.ringAt(S.rChain, lt, 7.7, 8.55);
      S.modal.set(p(lt, 8.85, 9.55), [K.mid(ROW)[0] - 200, K.mid(ROW)[1]]);
      K.ringAt(S.rMC, lt, 10.0, 11.6); K.ringAt(S.rTG, lt, 10.9); K.ringAt(S.rH, lt, 11.3);
      K.drive(X.cur, lt, [[4.9, () => [1700, 1000]], [5.75, X.ptc(S.L, IN, .3, .5), .8], [7.0, X.ptc(S.L, IN, .3, .5)],
        [8.7, X.pt(S.L, ROW.x + 420, ROW.y + 42), .75], [9.6, X.pt(S.L, ROW.x + 420, ROW.y + 42)], [10.6, X.ptc(S.L, M_TG, .62, .6), .8], [14, X.ptc(S.L, M_TG, .62, .6)]],
        [5.8, 8.75], [4.9, 99]);
    },
  });
  const t0 = K.TL.c1[0];
  FILM.cue('c1', t0, 'whip'); FILM.cue('c1-click', t0 + 5.8, 'click'); FILM.cue('c1-type', t0 + 5.95, 'type'); FILM.cue('c1-click2', t0 + 8.75, 'click'); FILM.cue('c1-modal', t0 + 8.85, 'pop');
})();
