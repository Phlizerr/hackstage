/* 08 Telegram: the production team's group gets the new task from UAN; Victor writes a decision in the chat and records
   it with one tap; Ilinca ticks the task from the group. Then the team's page in UAN: the decision, the history
   (task given, money moved, invoice filed, decision, task ticked) and the linked group. */
(function () {
  const { E, p, el } = FILM;
  const R = K.rc;
  const DEC = R(910, 1403, 318, 82), DECS = R(894, 1348, 348, 245);
  const H_DONE = R(300, 1630, 566, 62), H_INV = R(300, 1707, 566, 60), H_DEC = R(300, 1784, 566, 62), HIST = R(286, 1561, 591, 485);
  const GROUP = R(894, 2102, 348, 230);
  const TG = K.S('_tg');
  const TAPS = [[4.6, 2], [6.2, 0]];
  const S = {};
  K.chapter('c8', 'c8', { n: '08', label: 'Telegram', i: 7, head: ['Echipa vorbește', 'pe Telegram.', 'UAN ține evidența.'],
    bullets: [['Sarcinile noi ajung în grupul echipei', 1.4], ['O decizie se salvează cu o atingere', 5.2], ['Totul intră în istoricul echipei', 11.3]] }, {
    build(X) {
      const L = S.L = K.layer(X.strip, 'after_team');
      S.rDec = K.ring(L, DEC, { pad: 6, r: 10 }); S.rDecs = K.ring(L, DECS, { pad: 3, r: 18, color: '#c9c6bd' });
      S.rH = [H_DONE, H_INV, H_DEC].map((r) => K.ring(L, r, { pad: 4, r: 8 }));
      S.rGroup = K.ring(L, GROUP, { pad: 3, r: 18 });
      S.ph = K.phone(X.root, { title: 'Producție și site · BP 2027', sub: 'Victor, George, Ilinca, UAN', av: 'PS', avBg: K.C.sun, avFont: 13, clock: '10:31', owner: 'Grupul echipei pe Telegram',
        toasts: [[4.7, 'Decizie înregistrată.'], [6.3, 'Bifat.']],
        msgs: [{ t: .9, who: 'bot', name: 'UAN', nameColor: '#2a7fd4', html: K.tg(TG[1].text), buttons: [['✓ Gata']], tap: { t: 6.2, i: 0 }, time: '10:28' },
          { t: 2.4, who: 'other', name: 'Victor Enache', nameColor: '#d0702a', html: 'Am stabilit: turnurile de delay stau la 60 m de Main Stage, nu la 45.', time: '10:30' },
          { t: 3.4, who: 'bot', name: 'UAN', nameColor: '#2a7fd4', reply: ['Victor Enache', 'Am stabilit: turnurile de delay stau la 60 m…'], html: K.tg(TG[5].text),
            buttons: [['Înregistrează decizia']], tap: { t: 4.6, i: 0 }, edit: { t: 4.75, html: 'Decizie înregistrată pentru <b>Producție și site</b> de Victor.', hideButtons: true }, time: '10:30' },
          { t: 6.6, who: 'bot', name: 'UAN', nameColor: '#2a7fd4', html: K.tg(TG[9].text), time: '10:31' }] });
    },
    update(lt, X) {
      const L = S.L;
      K.camKF(L, lt, [[0, 640, 400, 1], [.6, 640, 400, 1], [7.6, 600, 470, 1.04, E.glide], [8.6, 760, 1452, 1.25], [10.2, 760, 1458, 1.27, E.glide],
        [11.0, 590, 1790, 1.22], [12.7, 590, 1796, 1.24, E.glide], [13.5, 762, 2072, 1.25], [15, 764, 2070, 1.26, E.glide]]);
      K.ringAt(S.rDecs, lt, 8.75, 10.5); K.ringAt(S.rDec, lt, 9.05, 10.5);
      S.rH.forEach((r, k) => K.ringAt(r, lt, 11.15 + k * .4, 12.9));
      K.ringAt(S.rGroup, lt, 13.75);
      // the group: in from below at the right, out the same way
      const pin = E.soft(p(lt, .3, .9)), pout = E.in(2)(p(lt, 7.75, 8.3));
      S.ph.ph.style.display = pin > 0 && pout < 1 ? 'block' : 'none';
      S.ph.ph.style.transform = `translate(1478px,${170 + (1 - pin) * 900 + pout * 900}px) scale(.86)`;
      S.ph.set(lt);
      // taps on the chat's buttons
      let on = false;
      for (const [tt, mi] of TAPS) if (lt >= tt - .7 && lt < tt + .55) {
        const [bx, by] = K.btnPos(S.ph, mi, 0), a = E.smooth(p(lt, tt - .7, tt - .1)), ck = lt >= tt ? lt - tt : -1;
        X.cur.set(bx + 30 - 30 * a, by + 60 - 52 * a, 1, ck); on = true;
      }
      if (!on) X.cur.set(0, 0, 0);
    },
  });
  const t0 = K.TL.c8[0];
  FILM.cue('c8', t0, 'whip'); FILM.cue('c8-phone', t0 + .3, 'whoosh');
  [.9, 2.4, 3.4, 6.6].forEach((c, i) => FILM.cue('c8-msg' + i, t0 + c, 'blip'));
  TAPS.forEach(([c], i) => FILM.cue('c8-tap' + i, t0 + c, 'click')); FILM.cue('c8-dec', t0 + 4.75, 'success');
  FILM.cue('c8-out', t0 + 7.75, 'whoosh'); FILM.cue('c8-ring', t0 + 9.05, 'tick'); [0, 1, 2].forEach((k) => FILM.cue('c8-h' + k, t0 + 11.15 + k * .4, 'tick'));
  FILM.cue('c8-group', t0 + 13.75, 'tick');
})();
