/* 05 Buget pe departamente: the edition's budget (envelopes, lines, what is committed); Radu (operations) asks to move
   25.000 € from production's unsplit reserve to the second ambulance; across departments it goes to finance: Mihai
   approves it on Telegram; the move is on record. */
(function () {
  const { E, p } = FILM;
  const R = K.rc;
  const KPI = K.R('bud_overview', 'kpis'), PROD = R(286, 862, 471, 484), MOVE = K.R('bud_radu', 'move'), MODAL = K.R('bud_move_filled', 'modal');
  const FROM = K.R('bud_move_filled', 'from'), TO = K.R('bud_move_filled', 'to'), AMT = K.R('bud_move_filled', 'amt'), WHY = K.R('bud_move_filled', 'why');
  const HINT = K.R('bud_move_filled', 'hint'), GO = K.R('bud_move_filled', 'go'), TOAST = K.R('bud_move_sent', 'toast');
  const MROW = R(290, 2472, 950, 44), MED = R(780, 2118, 460, 34);
  const tg = K.S('_tg')[2];
  const S = {};
  K.chapter('c5', 'c5', { n: '05', label: 'Buget pe departamente', i: 4, head: ['Fiecare', 'departament', 'își știe banii.'],
    bullets: [['Plafon, linii și ce s-a angajat', 1.3], ['Banii se mută cu motiv, la vedere', 8.2], ['Între departamente decide finanțele', 12.9]] }, {
    build(X) {
      S.st = K.states(X.strip, [[0, 'bud_overview'], [4.4, 'bud_radu'], [10.25, 'bud_move_sent'], [13.9, 'bud_after']]);
      const L = S.L = S.st.S.map((s) => s.L);
      S.rKpi = K.ring(L[0], KPI, { pad: 4 }); S.rProd = K.ring(L[0], PROD, { pad: 4, r: 16 });
      S.rMove = K.ring(L[1], MOVE, { pad: 4, r: 22 });
      S.modal = K.modal(L[1], 'bud_move_empty', 'modal');
      S.from = K.piece(L[1], 'bud_move_filled', FROM); S.to = K.piece(L[1], 'bud_move_filled', TO);
      S.amt = K.typer(L[1], 'bud_move_filled', R(411, 385, 52, 24), '25000', { cover: R(410, 381, 200, 32), bg: '#fff', font: '400 16px Geist', seed: 5 });
      S.why = K.typer(L[1], 'bud_move_filled', R(411, 471, 394, 26), 'A doua ambulanță pentru nopțile de vineri și sâmbătă', { cover: R(410, 467, 460, 34), bg: '#fff', font: '400 16px Geist', seed: 9 });
      S.hint = K.piece(L[1], 'bud_move_filled', R(398, 509, 484, 26)); S.rHint = K.ring(L[1], HINT, { pad: 5, r: 8 });
      S.rToast = K.ring(L[2], TOAST, { pad: 4, r: 14 });
      S.rRow = K.ring(L[3], MROW, { pad: 4, r: 12 }); S.rMed = K.ring(L[3], MED, { pad: 4, r: 10 });
      S.ph = K.phone(X.root, { title: 'UAN', sub: 'bot', av: 'UAN', avFont: 11, clock: '11:20', owner: 'Telegramul lui Mihai · finanțe', toasts: [[12.65, 'Aprobat și aplicat.']],
        msgs: [{ t: 11.4, who: 'bot', html: K.tg(tg.text), buttons: [['Aprobă', 'Refuză']], tap: { t: 12.6, i: 0 }, time: '11:20',
          edit: { t: 12.7, html: K.tg(tg.text) + '<br><span style="color:#1f9d55;font-weight:600">— Aprobat și aplicat. (Mihai)</span>', hideButtons: true } }] });
    },
    update(lt, X) {
      const L = S.st.at(lt), i = S.L.indexOf(L);
      if (i === 0) K.camKF(L, lt, [[0, 640, 400, 1], [1.8, 640, 400, 1], [3.1, 640, 1100, 1], [4.4, 640, 1110, 1.02, E.glide]]);
      if (i === 1) K.camKF(L, lt, [[4.4, 640, 400, 1], [5.2, 640, 400, 1], [5.9, 640, 400, 1.25], [10.25, 640, 400, 1.28, E.glide]]);
      if (i === 2) K.camKF(L, lt, [[10.25, 640, 420, 1], [13.9, 640, 430, 1.02, E.glide]]);
      if (i === 3) K.camKF(L, lt, [[13.9, 760, 2330, 1.12], [17, 760, 2340, 1.16, E.glide]]);
      K.ringAt(S.rKpi, lt, .6, 1.8); K.ringAt(S.rProd, lt, 3.0, 4.3); K.ringAt(S.rMove, lt, 4.75, 5.3);
      S.modal.set(i === 1 ? p(lt, 5.2, 5.75) : 0, [MOVE.x + MOVE.w / 2, MOVE.y + MOVE.h / 2]);
      S.from.set(i === 1 && FILM.TQ(lt) >= 5.95 ? 1 : 0, null, 'wipe'); S.to.set(i === 1 && FILM.TQ(lt) >= 6.55 ? 1 : 0, null, 'wipe');   // a select changes at once
      S.amt.set(i === 1 ? lt : -1, 7.0, 7.4, 7.6); S.why.set(i === 1 ? lt : -1, 7.7, 9.2, 9.6);
      S.hint.set(i === 1 && lt >= 6.85 ? 1 : 0, null, 'wipe'); K.ringAt(S.rHint, lt, 9.45, 10.15);
      K.ringAt(S.rToast, lt, 10.45, 11.6);
      K.ringAt(S.rRow, lt, 14.4); K.ringAt(S.rMed, lt, 15.0);
      const pin = E.soft(p(lt, 10.85, 11.5)), pout = E.in(2)(p(lt, 13.4, 13.9));
      S.ph.ph.style.display = pin > 0 && pout < 1 ? 'block' : 'none';
      S.ph.ph.style.transform = `translate(1478px,${180 + (1 - pin) * 900 + pout * 900}px) scale(.86)`;
      S.ph.set(lt);
      const L1 = S.L[1], btn = () => K.btnPos(S.ph, 0, 0);
      K.drive(X.cur, lt, [[4.4, () => [1500, 980]], [5.0, X.ptc(L1, MOVE), .6], [5.75, X.ptc(L1, FROM, .5, .55), .55], [6.35, X.ptc(L1, TO, .5, .55), .45],
        [6.85, X.ptc(L1, AMT, .5, .55), .4], [7.5, X.ptc(L1, WHY, .55, .55), .5], [9.95, X.ptc(L1, GO, .5, .5), .6], [10.4, X.ptc(L1, GO, .5, .5)]],
        [5.15, 5.8, 6.4, 6.9, 7.55, 10.15], [4.6, 10.5]);
      if (lt >= 11.9 && lt < 13.0) { const [bx, by] = btn(); const ck = lt >= 12.6 && lt < 13.2 ? lt - 12.6 : -1; X.cur.set(bx + 30 - 30 * E.smooth(p(lt, 11.9, 12.5)), by + 60 - 50 * E.smooth(p(lt, 11.9, 12.5)), 1, ck); }
    },
  });
  const t0 = K.TL.c5[0];
  FILM.cue('c5', t0, 'whip'); [5.15, 5.8, 6.4, 6.9, 7.55, 10.15, 12.6].forEach((c, i) => FILM.cue('c5-click' + i, t0 + c, 'click'));
  FILM.cue('c5-modal', t0 + 5.2, 'pop'); FILM.cue('c5-type', t0 + 7.0, 'type'); FILM.cue('c5-type2', t0 + 7.7, 'type');
  FILM.cue('c5-phone', t0 + 10.85, 'whoosh'); FILM.cue('c5-msg', t0 + 11.4, 'blip'); FILM.cue('c5-ok', t0 + 12.7, 'success'); FILM.cue('c5-after', t0 + 13.9, 'swish');
})();
