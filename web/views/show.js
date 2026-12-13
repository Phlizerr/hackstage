// UAN's control room for show day (migration 036): one board with the day's site-wide log (anyone working the edition writes
// to it; incidents and gate alerts write themselves), people per area against capacity (stewards' counts beside the entries
// scanned at the area's gates), the weather against the edition's limits, open incidents and the gates in totals. The database
// writes the log lines for thresholds crossed and tells the managers; nothing here acts on its own.
import { rpc, esc, num, toast, errText, modal, $, $$, tr, LOCALE } from '../lib.js';

const TZ = 'Europe/Bucharest';
const hm = (iso) => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const dayLabel = (v) => new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
const CAT = { info: tr('General'), crowd: tr('Mulțime'), safety: tr('Siguranță'), medical: tr('Medical'), security: tr('Securitate'), weather: tr('Vreme'), ops: tr('Operațiuni'), lost: tr('Persoane pierdute') };
const SEV = { info: [tr('Normal'), ''], warn: [tr('Atenție'), 'warn'], critical: [tr('Critic'), 'bad'] };
const WX = { wind: [tr('Vânt'), 'm/s'], gust: [tr('Rafale'), 'm/s'], rain: [tr('Ploaie'), 'mm/h'], lightning: [tr('Fulgere la'), 'km'], temp: [tr('Temperatură'), '°C'] };
const INC = { open: [tr('Deschis'), 'warn'], assigned: [tr('Dat cuiva'), 'sun'], escalated: [tr('Escaladat'), 'bad'], resolved: [tr('Rezolvat'), 'ok'] };
const chip = (m, k) => (m[k] ? `<span class="chip ${m[k][1]}">${m[k][0]}</span>` : '');
// a limit is crossed when the latest reading reaches it (lightning: closer than it)
const crossed = (l, w) => { const v = w && w[l.metric]; return v != null && (l.metric === 'lightning' ? Number(v) <= Number(l.threshold) : Number(v) >= Number(l.threshold)); };

export async function controlSec(box, s, d, ctx) {
  let S = null, cat = '', busy = false;
  const load = async () => {
    const r = await rpc('console_show', { p_session: s.session, p_slug: d.event.slug });
    if (!ctx.alive || !box.isConnected) return;
    if (!r.ok) { box.innerHTML = `<div class="card mt"><p class="small" style="margin:0">${esc(errText(r))}</p></div>`; return; }
    if (busy || (document.activeElement && box.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) || document.querySelector('.modal-bg')) { S = r; return; }
    S = r; draw();
  };
  const draw = () => {
    const G = S.gates, openInc = S.incidents.filter((i) => i.state !== 'resolved');
    const log = S.log.filter((l) => !cat || l.category === cat);
    const w = S.weather;
    const mode = S.mode === 'live' ? `<span class="chip ok">${tr`Live`}</span>` : S.mode === 'past' ? `<span class="chip">${tr`Ziua cea mai aglomerată`}</span>` : `<span class="chip">${tr`Înainte de ediție`}</span>`;
    box.innerHTML = `
      <div class="ctl-head mt">${mode}<b>${S.day_date ? esc(dayLabel(S.day_date)) : ''}</b>${S.opens ? `<span class="tiny">${esc(S.opens)}–${esc(S.closes)}</span>` : ''}</div>
      <div class="kpis mt">
        ${S.mode !== 'before' ? `<div class="kpi">${tr`<b>${num(G.entered)}</b><span>intrați în ziua asta</span>`}</div>` : ''}
        ${S.mode === 'live' ? `<div class="kpi">${tr`<b>${num(G.last5)}</b><span>în ultimele 5 minute</span>`}</div>` : ''}
        ${G.need ? `<div class="kpi ${G.in < G.need && S.mode === 'live' ? 'warn' : ''}">${tr`<b>${num(G.in)} / ${num(G.need)}</b><span>oameni pe posturi la porți</span>`}</div>` : ''}
        <div class="kpi ${openInc.length ? 'bad' : ''}">${tr`<b>${num(openInc.length)}</b><span>incidente deschise · ${num(S.alerts_open)} alerte</span>`}</div>
      </div>
      <div class="ctl mt">
        <div class="ctl-log">
          ${S.can.write ? `<form class="card ctl-form" id="lg-f">
            <div class="row" style="gap:6px;flex-wrap:wrap"><select id="lg-c" aria-label="${tr`Ce fel`}">${Object.entries(CAT).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>
              <select id="lg-s" aria-label="${tr`Cât de grav`}">${Object.entries(SEV).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select>
              <select id="lg-a" aria-label="${tr`Unde`}"><option value="">${tr`oriunde`}</option>${S.areas.map((a) => `<option value="a:${esc(a.key)}">${esc(a.name)}</option>`).join('')}${S.gate_list.map((g) => `<option value="g:${esc(g.key)}">${esc(g.name)}</option>`).join('')}</select></div>
            <div class="row" style="gap:6px;margin-top:6px"><input id="lg-t" maxlength="600" placeholder="${tr`Ce s-a întâmplat`}" aria-label="${tr`Ce s-a întâmplat`}"><button class="btn small dark">${tr`Scrie`}</button></div></form>` : ''}
          ${S.log.length ? `<div class="row mt" style="gap:6px;flex-wrap:wrap"><button class="chipbtn ${cat ? '' : 'on'}" data-cat="">${tr`Tot`} <span class="tiny">${num(S.log.length)}</span></button>${Object.entries(CAT).filter(([k]) => S.log.some((l) => l.category === k)).map(([k, l]) => `<button class="chipbtn ${cat === k ? 'on' : ''}" data-cat="${k}">${esc(l)}</button>`).join('')}</div>` : ''}
          <div class="card mt lgl">${log.map((l) => `<div class="lgr sev-${esc(l.severity)}"><span class="lgt">${esc(hm(l.at))}</span><div class="grow">
              <div><span class="lgc">${esc(CAT[l.category] || l.category)}</span>${esc(l.body)}</div>
              <div class="tiny">${esc([l.area_name, l.gate, l.by, l.source === 'system' ? tr('scris de UAN') : ''].filter(Boolean).join(' · '))}${l.incident ? ` · <a href="#/e/${esc(d.event.slug)}/live">${tr`incident`}</a>` : ''}</div></div>
              ${S.can.incident && !l.incident && l.severity !== 'info' ? `<button class="btn small ghost" data-inc="${l.id}">${tr`Incident`}</button>` : ''}</div>`).join('')
            || `<p class="small" style="margin:0">${S.mode === 'before' ? tr`Jurnalul începe în ziua de festival. Ce se scrie aici rămâne așa cum a fost scris.` : tr`Nimic în jurnal.`}</p>`}</div>
        </div>
        <div class="ctl-side">
          <div class="card"><h3 style="margin:0">${tr`Oameni pe zone`}</h3>
            ${S.areas.map((a) => { const pc = a.count != null && a.capacity ? Math.round((a.count / a.capacity) * 100) : null;
              return `<div class="arow2"><div class="grow"><b>${esc(a.name)}</b>
                  <div class="tiny">${esc([a.count != null ? tr`numărați ${num(a.count)} la ${hm(a.count_at)}` : tr('nenumărat'), a.capacity ? tr`capacitate ${num(a.capacity)}` : '', a.entered ? tr`intrați azi ${num(a.entered)}` : ''].filter(Boolean).join(' · '))}</div>
                  ${pc != null ? `<span class="occb ${pc >= 95 ? 'stop' : pc >= 85 ? 'warn' : ''}"><i style="width:${Math.min(100, pc)}%"></i></span>` : ''}</div>
                ${pc != null ? `<span class="num ${pc >= 95 ? 'bad-ink' : pc >= 85 ? 'warn-ink' : ''}">${pc}%</span>` : ''}
                ${S.can.write ? `<button class="btn small ghost" data-cnt="${esc(a.key)}">${tr`Numără`}</button>` : ''}</div>`; }).join('')}
            <p class="tiny" style="margin:8px 0 0">${tr`La 85% jurnalul avertizează; la 95% intrările în zonă se opresc și managerii află.`}</p></div>
          <div class="card mt"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Vreme`}</h3>${S.can.run ? `<button class="btn small dark" id="wx-new">${tr`Citire nouă`}</button>` : ''}</div>
            ${w ? `<div class="wx">${Object.entries(WX).filter(([k]) => w[k] != null).map(([k, v]) => `<span><b>${esc(num(w[k]))}</b> ${esc(v[1])}<em>${esc(v[0])}</em></span>`).join('')}</div>
              <div class="tiny">${tr`la ${hm(w.at)}, de ${esc(w.by || '')}`}${w.note ? ` · ${esc(w.note)}` : ''}</div>` : `<p class="small" style="margin:6px 0 0">${tr`Nicio citire încă.`}</p>`}
            <h4 class="mt" style="margin-bottom:4px">${tr`Limitele ediției`}</h4>
            ${S.limits.map((l) => `<div class="wxl ${crossed(l, w) ? (l.level === 'stop' ? 'stop' : 'warn') : ''}"><span class="chip ${l.level === 'stop' ? 'bad' : 'warn'}">${l.level === 'stop' ? tr('Oprim') : tr('Atenție')}</span>
                <div class="grow"><b>${esc(WX[l.metric][0])} ${l.metric === 'lightning' ? '≤' : '≥'} ${esc(num(l.threshold))} ${esc(WX[l.metric][1])}</b><div class="small">${esc(l.action)}</div></div>
                ${S.can.run ? `<button class="linkbtn" data-lim="${esc(l.id)}">${tr`Schimbă`}</button>` : ''}</div>`).join('') || `<p class="small">${tr`Nicio limită. Pune-le din specificațiile scenei și din planul de siguranță.`}</p>`}
            ${S.can.run ? `<button class="linkbtn mt" id="lim-new">${tr`+ Limită`}</button>` : ''}</div>
          <div class="card mt"><div class="row between" style="gap:8px;align-items:baseline"><h3 style="margin:0">${tr`Incidente`}</h3><a class="tiny" href="#/e/${esc(d.event.slug)}/live">${tr`Porțile și incidentele`}</a></div>
            ${S.incidents.slice(0, 8).map((i) => `<div class="orow"><div class="grow"><b>${esc(i.title)}</b><div class="tiny">${esc([hm(i.at), i.gate, i.assignee].filter(Boolean).join(' · '))}</div></div>${chip(INC, i.state)}</div>`).join('')
              || `<p class="small" style="margin:6px 0 0">${tr`Niciun incident.`}</p>`}</div>
        </div>
      </div>`;
    $$('[data-cat]', box).forEach((b) => b.onclick = () => { cat = b.dataset.cat; draw(); });
    const f = $('#lg-f', box);
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const body = $('#lg-t', box).value.trim(); if (body.length < 3) return toast(tr('Scrie ce s-a întâmplat.'), 'bad');
      const wh = $('#lg-a', box).value;
      busy = true;
      const x = await rpc('show_log_add', { p_session: s.session, p_slug: d.event.slug, p: { category: $('#lg-c', box).value, severity: $('#lg-s', box).value, body, area: wh.startsWith('a:') ? wh.slice(2) : '', gate: wh.startsWith('g:') ? wh.slice(2) : '' } });
      busy = false;
      if (!x.ok) return toast(errText(x), 'bad');
      $('#lg-t', box).value = ''; $('#lg-t', box).blur(); load();
    };
    $$('[data-inc]', box).forEach((b) => b.onclick = async () => {
      const x = await rpc('show_log_incident', { p_session: s.session, p_slug: d.event.slug, p_line: Number(b.dataset.inc), p_kind: '' });
      if (!x.ok) return toast(errText(x), 'bad'); toast(tr('Incident deschis.'), 'ok'); load();
    });
    $$('[data-cnt]', box).forEach((b) => b.onclick = () => {
      const a = S.areas.find((x) => x.key === b.dataset.cnt);
      modal(`<h3>${tr`Câți oameni sunt acum în ${esc(a.name)}?`}</h3>${a.capacity ? `<p class="small" style="margin-top:0">${tr`Capacitate ${num(a.capacity)}.`}</p>` : ''}
        <input id="ct-n" type="number" min="0" step="10" inputmode="numeric" value="${esc(a.count ?? '')}">
        <button class="btn primary block mt" id="ct-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
        $('#ct-go', m).onclick = async () => {
          const x = await rpc('show_count', { p_session: s.session, p_slug: d.event.slug, p_area: a.key, p_count: Number($('#ct-n', m).value) });
          if (!x.ok) return toast(errText(x), 'bad');
          close(); toast(x.pct >= 95 ? tr`${x.pct}%: intrările în zonă se opresc.` : tr`Salvat: ${x.pct}%.`, x.pct >= 95 ? 'bad' : 'ok'); load();
        };
        $('#ct-n', m).focus();
      });
    });
    const wn = $('#wx-new', box);
    if (wn) wn.onclick = () => modal(`<h3>${tr`Citire meteo`}</h3><p class="small" style="margin-top:0">${tr`De la anemometrul de pe scenă și din prognoza pe ore. Ce lași gol nu se citește.`}</p>
      <div class="field-row"><div><label for="wx-w">${tr`Vânt (m/s)`}</label><input id="wx-w" type="number" step="0.1" min="0" value="${esc(w && w.wind != null ? w.wind : '')}"></div>
        <div><label for="wx-g">${tr`Rafale (m/s)`}</label><input id="wx-g" type="number" step="0.1" min="0" value="${esc(w && w.gust != null ? w.gust : '')}"></div></div>
      <div class="field-row"><div><label for="wx-r">${tr`Ploaie (mm/h)`}</label><input id="wx-r" type="number" step="0.1" min="0"></div>
        <div><label for="wx-l">${tr`Fulgere la (km)`}</label><input id="wx-l" type="number" step="0.1" min="0"></div></div>
      <div class="field-row"><div><label for="wx-t">${tr`Temperatură (°C)`}</label><input id="wx-t" type="number" step="0.1"></div><div><label for="wx-n">${tr`Notă`}</label><input id="wx-n" maxlength="200"></div></div>
      <button class="btn primary block mt" id="wx-go">${tr`Salvează`}</button><button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      $('#wx-go', m).onclick = async () => {
        const x = await rpc('show_weather', { p_session: s.session, p_slug: d.event.slug, p: { wind: $('#wx-w', m).value, gust: $('#wx-g', m).value, rain: $('#wx-r', m).value, lightning: $('#wx-l', m).value, temp: $('#wx-t', m).value, note: $('#wx-n', m).value } });
        if (!x.ok) return toast(errText(x), 'bad');
        close(); const stop = x.crossed.find((c) => c.level === 'stop');
        toast(stop ? stop.action : x.crossed.length ? x.crossed[0].action : tr('Salvat.'), stop ? 'bad' : 'ok'); load();
      };
    });
    const limModal = (l) => modal(`<h3>${l ? tr`Limita meteo` : tr`Limită nouă`}</h3>
      <div class="field-row"><div><label for="lm-m">${tr`Ce`}</label><select id="lm-m">${Object.entries(WX).map(([k, v]) => `<option value="${k}" ${l && l.metric === k ? 'selected' : ''}>${esc(v[0])} (${esc(v[1])})</option>`).join('')}</select></div>
        <div><label for="lm-t">${tr`Pragul`}</label><input id="lm-t" type="number" step="0.1" value="${esc(l ? l.threshold : '')}"></div></div>
      <label for="lm-l">${tr`Nivel`}</label><select id="lm-l"><option value="warn" ${l && l.level === 'warn' ? 'selected' : ''}>${tr`Atenție`}</option><option value="stop" ${l && l.level === 'stop' ? 'selected' : ''}>${tr`Oprim`}</option></select>
      <label for="lm-a">${tr`Ce facem`}</label><input id="lm-a" maxlength="300" value="${esc(l ? l.action : '')}">
      <p class="tiny">${tr`Pentru fulgere, pragul e distanța: sub ea se aplică.`}</p>
      <button class="btn primary block mt" id="lm-go">${tr`Salvează`}</button>${l ? `<button class="btn ghost block" id="lm-rm" style="margin-top:6px">${tr`Scoate limita`}</button>` : ''}<button class="btn ghost block" data-close style="margin-top:6px">${tr`Anulează`}</button>`, (m, close) => {
      const go = async (p) => { const x = await rpc('show_limit_set', { p_session: s.session, p_slug: d.event.slug, p }); if (!x.ok) return toast(errText(x), 'bad'); close(); load(); };
      $('#lm-go', m).onclick = () => go({ id: l ? l.id : '', metric: $('#lm-m', m).value, threshold: $('#lm-t', m).value, level: $('#lm-l', m).value, action: $('#lm-a', m).value });
      const rm = $('#lm-rm', m); if (rm) rm.onclick = () => go({ id: l.id, remove: true });
    });
    const ln = $('#lim-new', box); if (ln) ln.onclick = () => limModal(null);
    $$('[data-lim]', box).forEach((b) => b.onclick = () => limModal(S.limits.find((l) => l.id === b.dataset.lim)));
  };
  box.innerHTML = `<div class="small mt">${tr`Se încarcă…`}</div>`;
  await load();
  ctx.interval(load, S && S.mode === 'live' ? 8000 : 30000);
}
