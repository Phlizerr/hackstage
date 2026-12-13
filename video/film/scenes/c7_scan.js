/* 07 Scanare: Ilinca photographs the second instalment's invoice and sends it to the UAN bot; the reader takes off
   what is printed (supplier, tax ID, number, dates, amounts), the database checks it (tax ID control digit, totals,
   duplicates, the order) and files it on PO-0001's second payment. The photo is carried from the chat to the reading
   and then into the document's sheet in UAN; the contract shows the instalment invoiced. */
(function () {
  const { E, p, el, kf } = FILM;
  const R = K.rc;
  const EMPTY = R(300, 351, 782, 24);
  const PILL = R(1040, 868, 102, 24), PO = R(670, 916, 120, 18), FROM = R(670, 893, 296, 16);
  const T2 = K.R('ct_sheet_after', 't2');
  const IMG = K.R('inv_capture_sheet', 'img');
  const Q = K.S('_inv').quads;
  const TG = K.S('_tg');
  // the photo card and the reading panel, in viewport px (film px − window origin)
  const CW = 372, CH = 496, SC = CW / 1500, CX = 36, CY = 134;
  const PX = 432, PW = 408, PY = 110, ROW0 = 64, RH = 36, LABW = 118;
  const ROWS = [['Furnizor', 'Scena Pro SRL', 'f-sup'], ['Cod fiscal', 'RO39182749', 'f-cui'], ['Numărul', 'SCP 0442', 'f-no'], ['Emisă pe', '12.12.2026', 'f-date'],
    ['Scadență', '11.01.2027', 'f-due'], ['Fără TVA', '246.400 €', 'f-net'], ['TVA', '51.744 €', 'f-vat'], ['Total', '298.144 €', 'f-total']];
  const HOP0 = 4.95, HOP = .24, FLY = .42;
  const CHK = [['Cod fiscal valid · cifra de control', 7.25], ['246.400 + 51.744 = 298.144 €', 7.65], ['Nu e o factură dublă', 8.05], ['Pe PO-0001 · tranșa 2 din 3', 8.45]];
  const CHK0 = PY + ROW0 + ROWS.length * RH + 34;
  const S = {};
  const center = (q) => [q.reduce((a, v) => a + v[0], 0) / 4, q.reduce((a, v) => a + v[1], 0) / 4];
  K.chapter('c7', 'c7', { n: '07', label: 'Scanarea facturilor', i: 6, head: ['Faci o poză.', 'UAN o pune', 'la locul ei.'],
    bullets: [['Citită de AI: furnizor, sume, scadență', 7.0], ['Verificată: cod fiscal, totaluri, dubluri', 8.7], ['Pusă pe comanda și tranșa ei', 14.0]] }, {
    build(X) {
      S.st = K.states(X.strip, [[0, 'inv_victor'], [10.35, 'inv_capture_sheet'], [12.85, 'ct_list']]);
      const L = S.L = S.st.S.map((s) => s.L);
      S.rEmpty = K.ring(L[0], EMPTY, { pad: 7, r: 10 });
      S.slot = el('div', `position:absolute;left:${IMG.x}px;top:${IMG.y}px;width:${IMG.w}px;height:${IMG.h}px;border-radius:10px;background:#efeee9`, L[1].el);   // the preview waits for the photo
      S.rPill = K.ring(L[1], PILL, { pad: 4, r: 15 }); S.rPo = K.ring(L[1], PO, { pad: 5, r: 8 }); S.rFrom = K.ring(L[1], FROM, { pad: 5, r: 8, color: '#c9c6bd' });
      S.modal = K.modal(L[2], 'ct_sheet_after', 'modal');
      S.rT2 = K.ring(L[2], T2, { pad: 4, r: 12 });
      // the stage over the page: a veil, the photo, the reading
      S.stage = el('div', `position:absolute;left:0;top:0;width:${K.VW}px;height:${K.VH}px;display:none;overflow:hidden`, X.strip);
      S.veil = el('div', 'position:absolute;inset:0;background:#f3f1eb', S.stage);
      el('div', 'position:absolute;inset:0;opacity:.5;background-image:radial-gradient(#dcd8ce 1.2px,transparent 1.3px);background-size:26px 26px', S.veil);
      // the panel: what is printed, then the checks
      S.panel = el('div', `position:absolute;left:${PX}px;top:${PY}px;width:${PW}px;height:${CHK0 - PY + 40 + CHK.length * 36 + 14}px;border-radius:18px;background:#fff;box-shadow:0 24px 60px rgba(17,18,20,.16)`, S.stage);
      const mono = `font:600 13.5px/1 "Geist Mono";letter-spacing:.07em;text-transform:uppercase;color:${K.C.muted}`;
      el('div', `position:absolute;left:24px;top:26px;${mono}`, S.panel, 'Ce scrie pe factură');
      S.rows = ROWS.map(([lab, val, key], i) => {
        const y = ROW0 + i * RH;
        el('div', `position:absolute;left:24px;top:${y}px;height:${RH}px;font:500 16px/${RH}px Geist;color:${K.C.muted}`, S.panel, lab);
        const sk = el('div', `position:absolute;left:${24 + LABW}px;top:${y + 13}px;width:${[120, 104, 84, 92, 92, 96, 76, 96][i]}px;height:10px;border-radius:5px;background:#ecebe6`, S.panel);
        const v = el('div', `position:absolute;left:${24 + LABW}px;top:${y + 4}px;height:28px;padding:0 8px;margin-left:-8px;border-radius:8px;font:600 18px/28px Geist;letter-spacing:-.01em;color:${K.C.ink};white-space:nowrap;transform-origin:0 50%;z-index:3`, S.panel, val);
        return { sk, v, key, t: HOP0 + i * HOP, slot: [PX + 24 + LABW - 8, PY + y + 4] };
      });
      el('div', `position:absolute;left:24px;right:24px;top:${CHK0 - PY - 18}px;height:1px;background:${K.C.line}`, S.panel);
      el('div', `position:absolute;left:24px;top:${CHK0 - PY + 4}px;${mono}`, S.panel, 'Verificări');
      S.checks = CHK.map(([txt, t], i) => {
        const row = el('div', `position:absolute;left:24px;top:${CHK0 - PY + 30 + i * 36}px;height:36px;display:flex;align-items:center;gap:12px;font:500 16.5px/1 Geist;white-space:nowrap`, S.panel);
        const dot = el('div', 'flex:none;width:24px;height:24px;border-radius:50%;border:2px solid #d7d4cc;box-sizing:border-box;position:relative', row,
          `<svg width="24" height="24" viewBox="0 0 24 24" style="position:absolute;left:-2px;top:-2px"><circle cx="12" cy="12" r="12" fill="${K.C.ok}"/><path d="M7 12.4 l3.4 3.4 l6.8-7.2" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
        const tx = el('div', '', row, txt);
        return { t, svg: dot.querySelector('svg'), circ: dot.querySelector('circle'), ck: dot.querySelector('path'), tx };
      });
      // the photo, with what the reader marks on it
      S.card = el('div', `position:absolute;left:0;top:0;width:${CW}px;height:${CH}px;border-radius:10px;overflow:hidden;transform-origin:0 0;box-shadow:0 30px 70px rgba(17,18,20,.28);display:none;z-index:4`, S.stage);
      el('img', `display:block;width:${CW}px;height:${CH}px`, S.card).src = '../shots/invoice_scp0442_photo.jpg';
      const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 1500 2000'); svg.setAttribute('width', CW); svg.setAttribute('height', CH); svg.style.cssText = 'position:absolute;left:0;top:0;overflow:visible';
      S.card.appendChild(svg);
      const poly = (pts, fill, stroke, w) => { const g = document.createElementNS(NS, 'polygon'); g.setAttribute('points', pts.map((q) => q.join(',')).join(' '));
        g.setAttribute('fill', fill); g.setAttribute('stroke', stroke); g.setAttribute('stroke-width', w); g.setAttribute('stroke-linejoin', 'round'); g.setAttribute('vector-effect', 'non-scaling-stroke'); svg.appendChild(g); return g; };
      S.marks = ROWS.map(([, , key]) => { const q = Q[key]; return { g: poly(q, 'rgba(255,90,31,.16)', 'rgba(255,90,31,.55)', 1.5), c: center(q) }; });
      S.focus = poly(Q['f-sup'], 'none', K.C.sun, 3);
      // the first pass over the page (a scan line with its trail)
      S.scan = el('div', `position:absolute;left:0;width:${CW}px;height:70px;display:none;background:linear-gradient(rgba(255,90,31,0),rgba(255,90,31,.16));border-bottom:3px solid ${K.C.sun};box-shadow:0 10px 24px -6px rgba(255,90,31,.6)`, S.card);
      // Ilinca's Telegram (the bot's private chat)
      const me = TG[6], done = TG[8];
      S.ph = K.phone(X.root, { title: 'UAN', sub: 'bot', av: 'UAN', avFont: 11, clock: '10:20', owner: 'Telegramul Ilincăi',
        msgs: [{ t: 2.25, who: 'me', photo: '../shots/invoice_scp0442_photo.jpg', html: 'Factura de la Scena Pro, a doua tranșă', time: '10:20' },
          { t: 3.0, who: 'bot', reply: ['Ilinca Rusu', 'Fotografie'], html: K.tg(me.text), time: '10:20' },
          { t: 8.75, who: 'bot', reply: ['Ilinca Rusu', 'Fotografie'], html: K.tg(done.text), time: '10:20' }] });
    },
    update(lt, X) {
      const L = S.st.at(lt), i = S.L.indexOf(L);
      if (i === 0) K.camKF(L, lt, [[0, 640, 400, 1], [.25, 640, 400, 1], [1.05, 700, 372, 1.28], [1.9, 690, 380, 1.18, E.glide]]);
      else if (i === 1) K.camKF(L, lt, [[10.35, 640, 1212, 1], [11.05, 640, 1212, 1], [12.8, 700, 1150, 1.1, E.glide]]);
      else K.camKF(L, lt, [[12.85, 640, 400, 1], [13.35, 640, 400, 1], [14.1, 640, 470, 1.22], [16.6, 640, 474, 1.27, E.glide]]);
      K.ringAt(S.rEmpty, lt, .55, 1.9);
      K.ringAt(S.rPill, lt, 11.25, 12.7); K.ringAt(S.rFrom, lt, 11.6, 12.7); K.ringAt(S.rPo, lt, 11.95, 12.7);
      S.modal.set(i === 2 ? p(lt, 12.85, 13.4) : 0, [640, 380]);
      K.ringAt(S.rT2, lt, 13.75);
      // ---- the veil: spreads left from the phone, then pulls away to the right revealing the document's sheet
      const vin = E.soft(p(lt, 3.3, 3.85)), vout = E.in(2)(p(lt, 10.4, 11.0));
      S.stage.style.display = vin > 0 && (vout < 1 || lt < 11.05) ? 'block' : 'none';
      S.veil.style.clipPath = `inset(0 0 0 ${Math.max(1 - vin, vout) * 100}%)`;
      // ---- the panel: in from the left behind the photo, out to the right with the veil
      const pin = E.soft(p(lt, 4.15, 4.75));
      S.panel.style.display = pin > 0 ? 'block' : 'none';
      S.panel.style.clipPath = pin >= 1 ? 'none' : `inset(-40px ${(1 - pin) * 100}% -40px 0 round 18px)`;
      S.panel.style.transform = `translateX(${(1 - pin) * -40 + vout * (K.VW - PX + 40)}px)`;
      S.rows.forEach((r, k) => {
        const [qx, qy] = S.marks[k].c, sx = CX + qx * SC - r.slot[0], sy = CY + qy * SC - r.slot[1];
        const f = p(lt, r.t + .08, r.t + .08 + FLY), e = E.smooth(f);
        r.sk.style.display = f >= 1 ? 'none' : 'block';
        r.v.style.display = f > 0 ? 'block' : 'none';
        r.v.style.transform = `translate(${sx * (1 - e)}px,${sy * (1 - e) - Math.sin(Math.PI * e) * 26}px) scale(${.62 + .38 * e})`;
        const bg = 1 - E.smooth(p(lt, r.t + .08 + FLY, r.t + .9 + FLY));
        r.v.style.background = `rgba(255,233,223,${bg})`; r.v.style.boxShadow = bg > .01 ? `0 0 0 1.5px rgba(255,90,31,${.6 * bg})` : 'none';
      });
      S.checks.forEach((c) => {
        const k = E.back(1.6)(p(lt, c.t, c.t + .38)), kd = E.smooth(p(lt, c.t + .1, c.t + .45));
        c.svg.style.display = lt >= c.t ? 'block' : 'none'; c.circ.setAttribute('r', 12 * Math.min(k, 1.15));
        c.ck.style.strokeDasharray = '18 18'; c.ck.style.strokeDashoffset = 18 * (1 - kd);
        c.tx.style.color = lt >= c.t ? K.C.ink : '#a3a19b';
      });
      // ---- the phone: in from below at the right, out the same way after the bot's answer
      const phin = E.soft(p(lt, 1.35, 1.95)), phout = E.in(2)(p(lt, 10.25, 10.75));
      S.ph.ph.style.display = phin > 0 && phout < 1 ? 'block' : 'none';
      S.ph.ph.style.transform = `translate(1478px,${170 + (1 - phin) * 900 + phout * 900}px) scale(.86)`;
      S.ph.set(lt);
      // ---- the photo: lifted out of the chat bubble, then into the sheet's preview
      const lift = p(lt, 3.45, 4.3), land = p(lt, 10.4, 11.05);
      S.card.style.display = lift > 0 && land < 1 ? 'block' : 'none';
      S.slot.style.display = land < 1 ? 'block' : 'none';
      if (lift > 0 && land < 1) {
        const rr = X.root.getBoundingClientRect(), ratio = rr.width / 1920;
        let x0 = CX, y0 = CY, s0 = 1, r0 = 0;
        if (lift < 1) {   // start: the bubble's photo on the phone
          const b = S.ph.M[0].img.getBoundingClientRect();
          x0 = (b.left - rr.left) / ratio - K.WX - X.off; y0 = (b.top - rr.top) / ratio - K.VY; s0 = b.width / ratio / CW;
        }
        let x = CX, y = CY, s = 1, r = 0;
        if (lift < 1) { const e = E.smooth(lift); x = x0 + (CX - x0) * e; y = y0 + (CY - y0) * e - Math.sin(Math.PI * e) * 70; s = s0 + (1 - s0) * e; r = Math.sin(Math.PI * e) * -4; }
        if (land > 0) {
          const [tx, ty] = K.map(S.L[1], IMG.x, IMG.y, X.off), ts = IMG.w * K.k * S.L[1].cam.z / CW, e = E.smooth(land);
          x = CX + (tx - K.WX - X.off - CX) * e; y = CY + (ty - K.VY - CY) * e - Math.sin(Math.PI * e) * 30; s = 1 + (ts - 1) * e; r = Math.sin(Math.PI * e) * 2;
        }
        S.card.style.transform = `translate(${x}px,${y}px) rotate(${r}deg) scale(${s})`;
      }
      // ---- reading the photo: one pass, then the focus hops from field to field
      const sc = p(lt, 4.3, 4.95); S.scan.style.display = sc > 0 && sc < 1 ? 'block' : 'none';
      S.scan.style.top = (-70 + (CH + 70) * E.smooth(sc)) + 'px';
      const hk = []; ROWS.forEach((_, k) => hk.push([HOP0 + k * HOP, Q[ROWS[k][2]].flat()], [HOP0 + k * HOP + HOP * .55, Q[ROWS[k][2]].flat()]));
      const fp = kf(Math.max(lt, HOP0), hk), shown = lt >= HOP0 - .05 && lt < HOP0 + ROWS.length * HOP + .25;
      const fq = E.soft(p(lt, HOP0 - .05, HOP0 + .2)), [fcx, fcy] = center(Q['f-sup']);
      const pts = []; for (let k = 0; k < 4; k++) { let x = fp[2 * k], y = fp[2 * k + 1]; if (lt < HOP0 + .2) { x = fcx + (x - fcx) * (1.6 - .6 * fq); y = fcy + (y - fcy) * (1.6 - .6 * fq); } pts.push(x + ',' + y); }
      S.focus.setAttribute('points', pts.join(' ')); S.focus.style.display = shown ? 'block' : 'none';
      const fade = E.smooth(p(lt, 10.0, 10.4));
      S.marks.forEach((m, k) => { const q = E.soft(p(lt, HOP0 + k * HOP + .05, HOP0 + k * HOP + .3)) * (1 - fade), [cx, cy] = m.c;
        m.g.style.display = q > .01 ? 'block' : 'none'; m.g.setAttribute('transform', `translate(${cx},${cy}) scale(${.7 + .3 * q}) translate(${-cx},${-cy})`); m.g.style.opacity = q; });
      X.cur.set(0, 0, 0);
    },
  });
  const t0 = K.TL.c7[0];
  FILM.cue('c7', t0, 'whip'); FILM.cue('c7-phone', t0 + 1.35, 'whoosh'); FILM.cue('c7-send', t0 + 2.25, 'swish'); FILM.cue('c7-bot', t0 + 3.0, 'blip');
  FILM.cue('c7-carry', t0 + 3.45, 'whoosh'); FILM.cue('c7-scan', t0 + 4.3, 'riser');
  ROWS.forEach((_, k) => FILM.cue('c7-read' + k, t0 + HOP0 + k * HOP, 'tick')); CHK.forEach(([, c], k) => FILM.cue('c7-chk' + k, t0 + c, 'success'));
  FILM.cue('c7-done', t0 + 8.75, 'blip'); FILM.cue('c7-file', t0 + 10.4, 'whoosh'); FILM.cue('c7-contract', t0 + 12.85, 'pop');
})();
