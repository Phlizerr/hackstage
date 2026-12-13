/* 02 Acces pe rol: sign in by choosing a person of a department; the same edition shows each role other tabs;
   the line-up board with fees for the head who negotiates, hidden for the artist liaison. */
(function () {
  const { E, p, el, clamp } = FILM;
  const R = K.rc;
  const CHIP = K.R('role_login', 'lineup'), PEOPLE = K.R('role_login_lineup', 'people'), BIA = K.R('role_login_lineup', 'bianca');
  const TABS = K.R('role_ev_bianca', 'tabs');
  const ROWS = [['andreea', 'Andreea Marin', 'General manager', 10], ['bianca', 'Bianca Stan', 'Șefă Line-up', 8], ['diana', 'Diana Pârvu', 'PR și comunicare', 5], ['irina', 'Irina Matei', 'Artist liaison', 4]];
  const RY = (k) => 104 + k * 92;
  const KPI = R(772, 194, 226, 76), FEE1 = R(514, 440, 72, 24), FEE2 = R(724, 440, 74, 24), CARD1 = R(508, 390, 176, 92), CARD2 = R(720, 390, 176, 108);
  const S = {};
  K.chapter('c2', 'c2', { n: '02', label: 'Acces pe rol', i: 1, head: ['Fiecare vede', 'ce îi trebuie.'],
    bullets: [['Intri alegând persoana din echipă', 1.9], ['Fiecare rol, alte file', 4.6], ['Onorariile, doar la cine negociază', 10.3]],
    note: 'Drepturile le verifică baza de date, la fiecare acțiune.', noteAt: 11.4 }, {
    build(X) {
      S.st = K.states(X.strip, [[0, 'role_login'], [1.5, 'role_login_lineup'], [2.7, 'role_ev_bianca']]);
      const [L0, L1, L2] = S.st.S.map((s) => s.L); S.L0 = L0; S.L1 = L1; S.L2 = L2;
      S.rChip = K.ring(L0, CHIP, { pad: 4, r: 22 }); S.rPeople = K.ring(L1, PEOPLE, { pad: 6, r: 16 });
      // the stack: the same edition's tabs, as four people see them
      S.panel = el('div', `position:absolute;left:248px;top:78px;width:1032px;height:1000px;background:${K.C.paper}`, L2.el);
      S.rows = ROWS.map(([id, name, role, n], k) => {
        const y = RY(k);
        const lab = el('div', `position:absolute;left:290px;top:${y}px;height:22px;display:flex;align-items:center;gap:8px;font:500 15px/1 Geist;color:${K.C.muted};white-space:nowrap`, L2.el,
          `<b style="font-weight:650;color:${K.C.ink}">${name}</b> · ${role} · <span style="color:${K.C.sun};font-weight:650">${n} file</span>`);
        const pc = K.piece(L2, 'role_ev_' + id, TABS, { r: 12 }); pc.box.style.top = (y + 28) + 'px';
        return { lab, pc, y };
      });
      S.rIri = K.ring(L2, R(286, RY(3) + 28, 420, 44), { pad: 4, r: 14 });
      // the split: Bianca and Irina on the line-up board
      S.split = el('div', 'position:absolute;left:0;top:0;width:100%;height:100%;display:none;background:#e7e6e1', X.strip);
      S.half = ['bianca', 'irina'].map((who, i) => {
        const box = el('div', `position:absolute;left:${i * 613}px;top:0;width:611px;height:100%;overflow:hidden;background:${K.C.paper}`, S.split);
        const inner = el('div', 'position:absolute;left:0;top:0;width:1224px;height:100%', box);
        const L = K.layer(inner, 'role_lineup_' + who, { sticky: false });
        el('div', `position:absolute;left:0;top:0;width:100%;height:64px;background:#fff;border-bottom:1px solid ${K.C.line}`, box);
        const tag = el('div', `position:absolute;left:50%;top:12px;transform:translateX(-50%);height:40px;padding:0 18px;border-radius:20px;background:${K.C.ink};color:#fafaf7;display:flex;align-items:center;gap:9px;font:600 16px/1 Geist;white-space:nowrap;box-shadow:0 8px 24px rgba(17,18,20,.18)`, box,
          i ? '<span style="width:8px;height:8px;border-radius:50%;background:#9a9890"></span>Irina Matei · artist liaison' : `<span style="width:8px;height:8px;border-radius:50%;background:${K.C.sun}"></span>Bianca Stan · negociază`);
        return { box, inner, L, tag };
      });
      const [B, I] = S.half;
      S.rKpi = K.ring(B.L, KPI, { pad: 3 }); S.rF1 = K.ring(B.L, FEE1, { pad: 4, r: 8 }); S.rF2 = K.ring(B.L, FEE2, { pad: 4, r: 8 });
      S.rH1 = K.ring(I.L, FEE1, { pad: 4, r: 8, color: '#6b6a66' }); S.rH2 = K.ring(I.L, FEE2, { pad: 4, r: 8, color: '#6b6a66' });
    },
    update(lt, X) {
      const L = S.st.at(lt);
      if (L === S.L2) K.camKF(S.L2, lt, [[2.7, 640, 400, 1], [3.1, 640, 400, 1], [3.9, 792, 292, 1.2], [8.4, 792, 300, 1.23, E.glide]]); else L.set(640, 400, 1);
      K.ringAt(S.rChip, lt, .55, 1.45); K.ringAt(S.rPeople, lt, 1.75, 2.45);
      const pq = E.soft(p(lt, 3.3, 3.9));
      S.panel.style.display = pq > 0 ? 'block' : 'none'; S.panel.style.clipPath = `inset(0 0 ${(1 - pq) * 100}% 0)`;
      S.rows.forEach((r, k) => {
        const d = 3.55 + k * .42, q = E.soft(p(lt, d, d + .55)), w = E.smooth(p(lt, d + .12, d + .95));
        r.lab.style.display = q > 0 ? 'flex' : 'none'; r.lab.style.transform = `translateY(${(1 - q) * 16}px)`; r.lab.style.clipPath = `inset(${(1 - q) * 100}% 0 0 0)`;
        r.pc.set(w, null, 'wipe');
      });
      K.ringAt(S.rIri, lt, 6.1, 7.6);
      // the split
      const sq = E.soft(p(lt, 8.3, 8.95));
      S.split.style.display = lt >= 8.3 ? 'block' : 'none'; S.split.style.clipPath = `inset(${(1 - sq) * 100}% 0 0 0)`;
      S.half.forEach((h, i) => {
        const g = E.glide(p(lt, 9, 15.5)); h.L.set(625, 510 + 30 * g, .86 + .03 * g, -K.VW / 4 - .5, 0);
        const tq = E.soft(p(lt, 8.8 + i * .15, 9.4 + i * .15)); h.tag.style.transform = `translateX(-50%) translateY(${(1 - tq) * -60}px)`; h.tag.style.clipPath = 'none';
      });
      K.ringAt(S.rKpi, lt, 9.3); K.ringAt(S.rF1, lt, 9.8); K.ringAt(S.rF2, lt, 10.05);
      K.ringAt(S.rH1, lt, 10.6); K.ringAt(S.rH2, lt, 10.85);
      K.drive(X.cur, lt, [[0, () => [1500, 980]], [1.3, X.ptc(S.L0, CHIP), .8], [2.5, X.ptc(S.L1, BIA, .6, .55), .75], [3.1, X.ptc(S.L1, BIA, .6, .55)], [4.2, () => [1760, 1000], .9]],
        [1.4, 2.55], [.3, 4.1]);
    },
  });
  const t0 = K.TL.c2[0];
  FILM.cue('c2', t0, 'whip'); FILM.cue('c2-chip', t0 + 1.4, 'click'); FILM.cue('c2-bia', t0 + 2.55, 'click');
  [3.55, 3.97, 4.39, 4.81].forEach((d, i) => FILM.cue('c2-row' + i, t0 + d, 'tick')); FILM.cue('c2-split', t0 + 8.3, 'whoosh');
})();
