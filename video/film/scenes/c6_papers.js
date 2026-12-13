/* 06 Facturi și contracte: a supplier contract with its instalments, tied to a purchase order and a budget line; its
   invoices wait for the department to confirm the delivery, then finance records the payment. */
(function () {
  const { E, p, el } = FILM;
  const R = K.rc;
  const KPI = K.R('ct_list', 'kpis'), ROW = K.R('ct_list', 'scena');
  const F_VAL = R(398, 183, 484, 26), F_LINE = R(398, 211, 484, 26), F_PO = R(398, 236, 484, 26), F_INV = R(398, 366, 484, 24);
  const PAYS = R(398, 436, 484, 186), T1 = R(398, 456, 484, 40), T1S = R(780, 461, 100, 26);
  const OK = K.R('inv_victor', 'ok'), PAY = R(972, 714, 152, 38), ROWS = R(305, 584, 917, 240);
  const CHAIN = [['Contract', 'Scena Pro · 616.000 €', F_VAL], ['Comandă', 'PO-0001', F_PO], ['Linie de buget', 'Producție și site › Scene și structuri', F_LINE],
    ['Factură', 'SCP-0441 · avansul de 30 %', T1], ['Plată', 'după confirmarea livrării', T1S]];
  const CT = [4.8, 5.6, 6.4, 7.2, 8.0];
  const S = {};
  K.chapter('c6', 'c6', { n: '06', label: 'Facturi și contracte', i: 5, head: ['Contracte și', 'facturi, legate', 'de buget.'],
    bullets: [['Contractul are tranșele lui', 2.6], ['Fiecare factură stă pe comanda ei', 6.0], ['Confirmă departamentul, plătește finanțele', 10.2]] }, {
    build(X) {
      S.st = K.states(X.strip, [[0, 'ct_list'], [9.0, 'inv_victor'], [11.0, 'inv_mihai']]);
      const L = S.L = S.st.S.map((s) => s.L);
      S.rKpi = K.ring(L[0], KPI, { pad: 4 }); S.rRow = K.ring(L[0], ROW, { pad: 4, r: 12 });
      S.modal = K.modal(L[0], 'ct_sheet', 'modal');
      S.rPays = K.ring(L[0], PAYS, { pad: 4, r: 12 });
      S.rF = CHAIN.map(([, , r]) => K.ring(L[0], r, { pad: 4, r: 8 }));
      S.rOk = K.ring(L[1], OK, { pad: 4, r: 22 }); S.rRows1 = K.ring(L[1], ROWS, { pad: 4, r: 14, color: '#c9c6bd' });
      S.rPay = K.ring(L[2], PAY, { pad: 4, r: 22 });
      // the chain, beside the contract
      S.chain = el('div', `position:absolute;left:826px;top:64px;width:352px;padding:26px 24px 8px;border-radius:18px;background:#fff;box-shadow:0 24px 60px rgba(17,18,20,.22);display:none`, X.strip);
      el('div', `font:600 15px/1 "Geist Mono";letter-spacing:.06em;text-transform:uppercase;color:${K.C.muted};margin-bottom:22px`, S.chain, 'Cum se leagă');
      S.nodes = CHAIN.map(([a, b], i) => {
        const n = el('div', `position:relative;display:flex;gap:16px;align-items:flex-start;height:${i < 4 ? 104 : 60}px`, S.chain);
        const dot = el('div', `flex:none;width:34px;height:34px;border-radius:50%;background:#fff;border:2px solid #d7d4cc;box-sizing:border-box;font:650 15px/30px Geist;text-align:center;color:${K.C.muted}`, n, String(i + 1));
        if (i < 4) { const ln = el('div', 'position:absolute;left:16px;top:38px;width:2px;height:62px;background:#e2dfd7;overflow:hidden', n); n.fill = el('div', `width:100%;height:0;background:${K.C.sun}`, ln); }
        el('div', '', n, `<div style="font:650 21px/1.15 Geist;letter-spacing:-.015em;color:${K.C.ink}">${a}</div><div style="font:500 16px/1.35 Geist;color:${K.C.muted};margin-top:5px">${b}</div>`);
        n.dot = dot; return n;
      });
      // who is looking (Victor confirms, Mihai pays)
      S.who = ['Victor Enache · șeful producției', 'Mihai Dobre · finanțe'].map((t) => el('div', `position:absolute;left:50%;top:16px;transform:translateX(-50%);height:40px;padding:0 18px;border-radius:20px;background:${K.C.ink};color:#fafaf7;display:none;align-items:center;gap:9px;font:600 16px/1 Geist;white-space:nowrap;box-shadow:0 8px 24px rgba(17,18,20,.18);z-index:5`, X.strip,
        `<span style="width:8px;height:8px;border-radius:50%;background:${K.C.sun}"></span>${t}`));
    },
    update(lt, X) {
      const L = S.st.at(lt), i = S.L.indexOf(L);
      if (i === 0) K.camKF(L, lt, [[0, 640, 400, 1], [2.1, 640, 400, 1], [2.9, 640, 404, 1.12], [3.9, 640, 404, 1.12], [4.6, 806, 404, 1.08], [9, 806, 410, 1.1, E.glide]]);
      else K.camKF(L, lt, [[9, 700, 640, 1.06], [14, 700, 646, 1.1, E.glide]]);
      K.ringAt(S.rKpi, lt, .45, 1.4); K.ringAt(S.rRow, lt, 1.25, 2.15);
      S.modal.set(i === 0 ? p(lt, 2.0, 2.55) : 0, [ROW.x + 120, ROW.y + 35]);
      K.ringAt(S.rPays, lt, 2.8, 3.9);
      S.rF.forEach((r, k) => K.ringAt(r, lt, CT[k], CT[k] + .75));
      const cq = E.soft(p(lt, 4.1, 4.7));
      S.chain.style.display = cq > 0 && i === 0 ? 'block' : 'none'; S.chain.style.transform = `translateX(${(1 - cq) * 60}px)`; S.chain.style.clipPath = `inset(0 ${(1 - cq) * 100}% 0 0)`;
      S.nodes.forEach((n, k) => {
        const on = lt >= CT[k], q = E.back(1.6)(p(lt, CT[k], CT[k] + .35));
        n.dot.style.background = on ? K.C.sun : '#fff'; n.dot.style.borderColor = on ? K.C.sun : '#d7d4cc'; n.dot.style.color = on ? '#fff' : K.C.muted;
        n.dot.style.transform = `scale(${on ? .85 + .15 * q : 1})`;
        if (n.fill) n.fill.style.height = (100 * E.smooth(p(lt, CT[k] + .25, CT[k] + .8))) + '%';
      });
      K.ringAt(S.rRows1, lt, 9.3, 10.9); K.ringAt(S.rOk, lt, 9.8); K.ringAt(S.rPay, lt, 11.5);
      S.who.forEach((w, k) => { const a = k ? 11.0 : 9.0, b = k ? 99 : 11.0, q = E.soft(p(lt, a + .1, a + .55));
        w.style.display = lt >= a && lt < b ? 'flex' : 'none'; w.style.transform = `translateX(-50%) translateY(${(1 - q) * -60}px)`; });
      K.drive(X.cur, lt, [[0, () => [1500, 980]], [1.8, X.pt(S.L[0], ROW.x + 200, ROW.y + 35), .8], [2.4, X.pt(S.L[0], ROW.x + 200, ROW.y + 35)], [3.2, () => [1880, 1050], .7],
        [9.2, X.pt(S.L[1], 1300, 900)], [10.2, X.ptc(S.L[1], OK, .5, .55), .8], [11.0, X.ptc(S.L[1], OK, .5, .55)], [11.3, X.ptc(S.L[2], PAY, .5, .55), .3], [14, X.ptc(S.L[2], PAY, .5, .55)]],
        [1.9], [[.2, 3.1], [9.5, 99]]);
    },
  });
  const t0 = K.TL.c6[0];
  FILM.cue('c6', t0, 'whip'); FILM.cue('c6-click', t0 + 1.9, 'click'); FILM.cue('c6-modal', t0 + 2.0, 'pop');
  CT.forEach((c, i) => FILM.cue('c6-node' + i, t0 + c, 'tick')); FILM.cue('c6-victor', t0 + 9.0, 'swish'); FILM.cue('c6-mihai', t0 + 11.0, 'swish');
})();
