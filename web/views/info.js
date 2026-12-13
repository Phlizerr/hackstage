// "Cum funcționează": every mechanism explained, in four tabs (ticketing, resale, the user's account, the organizer's platform),
// with inline SVG diagrams (no runtime dependency). The feature pages (#/info/platforma, #/info/f/<id>) sit under the organizer tab.
import { $$, esc, tr } from '../lib.js';
import { PHASES, ALL } from './platform-data.js';
import * as live from './live.js';
import * as platform from './platform.js';

const arrow = (id, cls = 'f-ink') => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="${cls}"/></marker>`;
// box with a bold title and an optional small subtitle, centred
const box = (x, y, w, h, cls, title, sub, tcls = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" class="${cls}"/>
  <text x="${x + w / 2}" y="${y + (sub ? h / 2 - 3 : h / 2 + 4)}" text-anchor="middle" class="t-b ${tcls}">${title}</text>
  ${sub ? `<text x="${x + w / 2}" y="${y + h / 2 + 13}" text-anchor="middle" class="t-s ${tcls}">${sub}</text>` : ''}`;
const down = (x, y1, y2, m) => `<path d="M${x} ${y1}V${y2}" class="ln" marker-end="url(#${m})"/>`;

// 1. On-sale flow ---------------------------------------------------------------------------
const STEPS = [
  [tr('Sosire'), tr('fanul apasă „Cumpără bilete”'), 'b'],
  ['Verificare anti-bot', 'puzzle unic, Turnstile, semnale', 'b'],
  [tr('Sala de așteptare'), tr('cine vine înainte de start'), 'b'],
  [tr('Tragere la sorți'), tr('la start, ordine aleatorie'), 'b-sun'],
  [tr('Admitere în ritm controlat'), tr('N fani pe secundă'), 'b'],
  [tr('Rezervare 10 minute'), tr('stoc scăzut atomic'), 'b-warn'],
  [tr('Plată'), tr('card, rate, portofel'), 'b'],
  [tr('Bilet nominal'), tr('cod QR rotativ în telefon'), 'b-ok'],
];
const dOnsale = () => {
  const y = (i) => 10 + i * 64;
  return `<svg viewBox="0 0 340 528" role="img" aria-labelledby="d1t" style="max-width:440px"><title id="d1t">${tr`Fluxul unei vânzări, de la sosire la bilet`}</title>
  <defs>${arrow('a1')}${arrow('a1b', 'f-bad')}</defs>
  ${STEPS.map(([t, s, c], i) => box(8, y(i), 214, 48, c, t, s) + (i < STEPS.length - 1 ? down(115, y(i) + 48, y(i + 1) - 2, 'a1') : '')).join('')}
  <path d="M222 ${y(1) + 24}H238" class="ln-bad" marker-end="url(#a1b)"/>
  ${box(240, y(1), 92, 48, 'b-bad', 'Bot', tr('oprit la intrare'))}
  <path d="M222 ${y(5) + 24}H238" class="ln-d" marker-end="url(#a1)"/>
  ${box(240, y(5), 92, 48, 'b-s', tr('Neplătit?'), tr('revine în stoc'))}
  </svg>`;
};

// 1b. Bot protection layers -------------------------------------------------------------------
const LAYERS = [
  [tr('Ușă unică'), tr('apelurile directe la server sunt închise')],
  [tr('Limite pe adresă și rețea'), tr('ferme de identități, rafale de cereri')],
  [tr('Puzzle unic de la server'), tr('nu se poate pregăti dinainte')],
  ['Turnstile (Cloudflare)', tr('verificare umană invizibilă')],
  [tr('Semnale de browser'), tr('automatizare, viteză, interacțiune')],
];
const dBots = () => {
  const y = (i) => 10 + i * 58;
  const end = y(LAYERS.length) + 6;
  return `<svg viewBox="0 0 340 ${end + 120}" role="img" aria-labelledby="d1bt" style="max-width:440px"><title id="d1bt">${tr`Straturile protecției anti-bot și cele trei decizii posibile`}</title>
  <defs>${arrow('a1c')}${arrow('a1d', 'f-bad')}</defs>
  ${LAYERS.map(([t, s], i) => box(8 + i * 6, y(i), 236 - i * 12, 46, 'b', t, s) + `<path d="M${244 - i * 6} ${y(i) + 23}H262" class="ln-bad" marker-end="url(#a1d)"/>`).join('')}
  ${LAYERS.slice(0, -1).map((_, i) => down(126, y(i) + 46, y(i + 1) - 2, 'a1c')).join('')}
  <rect x="264" y="${y(0)}" width="68" height="${y(LAYERS.length - 1) + 46 - y(0)}" rx="12" class="b-bad"/>
  <text x="298" y="${(y(0) + y(LAYERS.length - 1) + 46) / 2 - 4}" text-anchor="middle" class="t-b">${tr`Oprit`}</text>
  <text x="298" y="${(y(0) + y(LAYERS.length - 1) + 46) / 2 + 12}" text-anchor="middle" class="t-s">${tr`la orice strat`}</text>
  ${down(126, y(LAYERS.length - 1) + 46, end - 2, 'a1c')}
  ${box(40, end, 172, 44, 'b-ink', tr('Scor de risc'), '', 't-w')}
  <path d="M126 ${end + 44}V${end + 60}M55 ${end + 60}H277M55 ${end + 60}V${end + 72}M162 ${end + 60}V${end + 72}M277 ${end + 60}V${end + 72}" class="ln"/>
  ${box(8, end + 74, 94, 40, 'b-ok', tr('În coadă'), '')}
  ${box(110, end + 74, 104, 40, 'b-warn', tr('În spatele cozii'), '')}
  ${box(222, end + 74, 110, 40, 'b-bad', tr('Blocat'), '')}
  </svg>`;
};

// 1c. Verified Fan: account, registration, draw ------------------------------------------------
const VF = [
  [tr('Cont verificat'), tr('cod pe email · passkey'), 'b'],
  [tr('Înscriere la vânzare'), tr('fiecare înscriere primește un scor'), 'b'],
  [tr('Tragere la sorți'), tr('automată sau din consolă'), 'b-sun'],
  [tr('Invitație'), tr('doar invitații intră în coadă'), 'b-ok'],
  [tr('Coadă și cumpărare'), tr('un loc și o limită de bilete de persoană'), 'b'],
];
const dVerified = () => {
  const y = (i) => 10 + i * 62;
  return `<svg viewBox="0 0 340 ${y(VF.length) + 4}" role="img" aria-labelledby="d1ct" style="max-width:440px"><title id="d1ct">${tr`Fanul verificat: cont, înscriere, tragere la sorți, invitație`}</title>
  <defs>${arrow('a1e')}${arrow('a1f', 'f-bad')}</defs>
  ${VF.map(([t, s, c], i) => box(8, y(i), 214, 48, c, t, s) + (i < VF.length - 1 ? down(115, y(i) + 48, y(i + 1) - 2, 'a1e') : '')).join('')}
  <path d="M222 ${y(0) + 24}H238" class="ln-bad" marker-end="url(#a1f)"/>
  ${box(240, y(0), 92, 48, 'b-bad', 'Alias?', tr('același cont'))}
  <path d="M222 ${y(1) + 24}H238" class="ln-d" marker-end="url(#a1e)"/>
  ${box(240, y(1), 92, 48, 'b-s', 'Suspect?', tr('rămâne înscris'))}
  <path d="M286 ${y(1) + 48}V${y(2) + 24}H224" class="ln-d" stroke-dasharray="2 4"/>
  <text x="290" y="${y(2) + 40}" text-anchor="middle" class="t-s">${tr`nu e tras`}</text>
  </svg>`;
};

// 2. Rotating signed QR ----------------------------------------------------------------------
const dQr = () => {
  const wins = [['1001', 'a3f09c…'], ['1002', '7be214…'], ['1003', 'c90d5a…'], ['1004', '14e7b2…']];
  return `<svg viewBox="0 0 340 404" role="img" aria-labelledby="d2t" style="max-width:480px"><title id="d2t">${tr`Cum se semnează codul QR și de ce o captură de ecran expiră`}</title>
  <defs>${arrow('a2')}${arrow('a2b', 'f-bad')}</defs>
  ${box(8, 8, 156, 50, 'b-s', tr('Secretul biletului'), tr('nu apare pe ecran'))}
  ${box(176, 8, 156, 50, 'b-s', tr('id · versiune · fereastră'), 'fereastra = momentul curent')}
  <path d="M86 58V74H150V84" class="ln" marker-end="url(#a2)"/><path d="M254 58V74H190V84" class="ln" marker-end="url(#a2)"/>
  ${box(95, 86, 150, 42, 'b-ink', 'HMAC-SHA256', '', 't-w')}
  ${down(170, 128, 146, 'a2')}
  <rect x="8" y="148" width="324" height="44" rx="12" class="b"/>
  <text x="170" y="166" text-anchor="middle" class="t-s">${tr`conținutul codului QR`}</text>
  <text x="170" y="183" text-anchor="middle" class="t-m">${tr`NT1.‹id›.‹v›.‹fereastră›.‹primele 12 hex›`}</text>
  <text x="8" y="226" class="t-b">${tr`Același bilet, pe măsură ce trece timpul:`}</text>
  ${wins.map(([w, c], i) => `<rect x="${8 + i * 82}" y="236" width="76" height="52" rx="10" class="${i === 0 ? 'b-warn' : i === 3 ? 'b-ok' : 'b'}"/>
    <text x="${46 + i * 82}" y="257" text-anchor="middle" class="t-s">${tr`nr. ${w}`}</text>
    <text x="${46 + i * 82}" y="276" text-anchor="middle" class="t-m">${c}</text>`).join('')}
  <text x="46" y="306" text-anchor="middle" class="t-s">${tr`captură de ecran`}</text>
  <text x="292" y="306" text-anchor="middle" class="t-s">${tr`scanare la poartă`}</text>
  <path d="M46 314V330H292V316" class="ln-bad" marker-end="url(#a2b)"/>
  ${box(40, 342, 260, 52, 'b-bad', tr('Cod expirat'), tr('poarta acceptă doar fereastra curentă ±1'))}
  </svg>`;
};

// 3. Offline gate, then sync -----------------------------------------------------------------
const dGate = () => `<svg viewBox="0 0 340 452" role="img" aria-labelledby="d3t" style="max-width:460px"><title id="d3t">${tr`Poarta validează fără internet, apoi se sincronizează`}</title>
  <defs>${arrow('a3')}${arrow('a3o', 'f-ok')}</defs>
  ${box(8, 8, 140, 40, 'b-ink', tr('Telefon poartă'), '', 't-w')}
  ${box(192, 8, 140, 40, 'b-ink', 'Server', '', 't-w')}
  <path d="M78 48V446" class="ln-d"/><path d="M262 48V446" class="ln-d"/>
  <text x="170" y="72" text-anchor="middle" class="t-s">${tr`1 · online`}</text>
  <text x="170" y="94" text-anchor="middle" class="t-b" style="font-size:12px">${tr`lista biletelor`}</text>
  <path d="M260 102H82" class="ln" marker-end="url(#a3)"/>
  <text x="170" y="120" text-anchor="middle" class="t-s">${tr`id, versiune, secret, nume`}</text>
  <rect x="2" y="136" width="336" height="172" rx="14" class="b-s"/>
  <text x="170" y="156" text-anchor="middle" class="t-s">${tr`2 · mod avion: niciun semnal`}</text>
  <rect x="12" y="168" width="200" height="80" rx="12" class="b"/>
  <text x="112" y="192" text-anchor="middle" class="t-b">${tr`Verificare locală`}</text>
  <text x="112" y="214" text-anchor="middle" class="t-s">${tr`semnătură · fereastră de timp`}</text>
  <text x="112" y="230" text-anchor="middle" class="t-s">${tr`versiune · a mai intrat?`}</text>
  <path d="M212 208H224" class="ln-ok" marker-end="url(#a3o)"/>
  ${box(226, 180, 104, 56, 'b-ok', 'Valid', 'salvat local')}
  <text x="112" y="276" text-anchor="middle" class="t-s">${tr`același bilet, scanat a doua oară:`}</text>
  <text x="112" y="294" text-anchor="middle" class="t-b" style="fill:var(--bad)">${tr`Deja intrat`}</text>
  <text x="170" y="334" text-anchor="middle" class="t-s">${tr`3 · semnalul revine`}</text>
  <path d="M80 348H258" class="ln" marker-end="url(#a3)"/>
  <text x="170" y="366" text-anchor="middle" class="t-b" style="font-size:12px">${tr`scanările făcute offline`}</text>
  ${box(184, 380, 150, 56, 'b-warn', tr('Marchează intrările'), tr('semnalează dublurile'))}
  <text x="128" y="412" text-anchor="middle" class="t-s">${tr`listă nouă`}</text>
  <path d="M182 422H82" class="ln" marker-end="url(#a3)"/>
  </svg>`;

// 4. Resale order book: listings vs buy orders, automatic matching, reissue, fee split ------------
const dResale = () => {
  const asks = [[225, 2], [230, 1], [240, 3]], bids = [[220, 1], [215, 4], [200, 2]];
  const row = (y) => 50 + y * 34;
  const n = (k) => (k === 1 ? tr('1 bilet') : tr`${k} bilete`);
  const W = 324, price = 220, org = 11, plat = 6.6;
  const wo = Math.max(14, Math.round((org / price) * W)), wp = Math.max(10, Math.round((plat / price) * W)), ws = W - wo - wp;
  return `<svg viewBox="0 0 340 460" role="img" aria-labelledby="d4t" style="max-width:460px"><title id="d4t">${tr`Revânzarea: anunțuri și cereri, potrivire automată, bilet reemis, împărțirea banilor`}</title>
  <defs>${arrow('a4')}</defs>
  <text x="170" y="16" text-anchor="middle" class="t-s">${tr`General Access · oficial 179 € · plafon 1,5 × = 268 €`}</text>
  <text x="85" y="40" text-anchor="middle" class="t-b">${tr`Se vând`}</text>
  <text x="255" y="40" text-anchor="middle" class="t-b">${tr`Se caută`}</text>
  ${asks.map(([p, k], i) => `<rect x="8" y="${row(i)}" width="154" height="28" rx="8" class="b"/>
    <text x="20" y="${row(i) + 19}" class="t-b">${p} €</text><text x="150" y="${row(i) + 19}" text-anchor="end" class="t-s">${n(k)}</text>`).join('')}
  ${bids.map(([p, k], i) => `<rect x="178" y="${row(i)}" width="154" height="28" rx="8" class="${i === 0 ? 'b-ok' : 'b-s'}"/>
    <text x="190" y="${row(i) + 19}" class="t-b">${p} €</text><text x="320" y="${row(i) + 19}" text-anchor="end" class="t-s">${n(k)}</text>`).join('')}
  <text x="170" y="168" text-anchor="middle" class="t-s">${tr`anunțuri de la cel mai ieftin · cereri de la cea mai mare`}</text>
  ${box(8, 182, 154, 44, 'b-sun', tr('Ana listează la 210 €'), tr('sub cererea de 220 €'))}
  <path d="M162 204H170V64H176" class="ln" marker-end="url(#a4)"/>
  ${down(85, 226, 240, 'a4')}
  ${box(8, 242, 324, 46, 'b-ok', tr('Vândut instant cu 220 €'), tr('la prețul cererii care aștepta'))}
  ${down(85, 288, 302, 'a4')}${down(255, 288, 302, 'a4')}
  ${box(8, 304, 154, 46, 'b-bad', tr('Bilet v1 · Ana'), 'codul vechi moare')}
  ${box(178, 304, 154, 46, 'b-ok', tr('Bilet v2 · Bogdan'), tr('cod nou, pe numele lui'))}
  <text x="8" y="376" class="t-b">${tr`Cei 220 €, plătiți de Bogdan la potrivire:`}</text>
  <rect x="8" y="386" width="${ws}" height="36" rx="8" class="b-ink"/>
  <text x="${8 + ws / 2}" y="409" text-anchor="middle" class="t-b t-w">${tr`Ana: 202,40 € după eveniment`}</text>
  <rect x="${8 + ws}" y="386" width="${wo}" height="36" class="f-ok"/>
  <rect x="${8 + ws + wo}" y="386" width="${wp}" height="36" rx="2" class="f-sun"/>
  <path d="M${8 + ws + wo / 2} 424V432" class="ln"/><path d="M${8 + ws + wo + wp / 2} 424V448" class="ln"/>
  <text x="${4 + ws + wo / 2}" y="440" text-anchor="end" class="t-s">${tr`organizatorul 5% · 11,00 €`}</text>
  <text x="${4 + ws + wo + wp / 2}" y="456" text-anchor="end" class="t-s">${tr`platforma 3% · 6,60 €`}</text>
  </svg>`;
};

// 5. Architecture ------------------------------------------------------------------------------
const dArch = () => `<svg viewBox="0 0 340 372" role="img" aria-labelledby="d5t" style="max-width:480px"><title id="d5t">${tr`Arhitectura sistemului`}</title>
  <defs>${arrow('a5')}</defs>
  <rect x="8" y="8" width="324" height="64" rx="14" class="b-ink"/>
  <text x="170" y="32" text-anchor="middle" class="t-b t-w">${tr`Telefonul (browser)`}</text>
  <text x="170" y="52" text-anchor="middle" class="t-s" style="fill:#c9c8c2">${tr`fan · poartă · consolă · cache offline`}</text>
  ${down(60, 72, 106, 'a5')}${down(170, 72, 106, 'a5')}${down(280, 72, 106, 'a5')}
  <text x="66" y="94" class="t-s">${tr`fișiere`}</text><text x="176" y="94" class="t-s">RPC</text><text x="286" y="94" class="t-s">${tr`chat`}</text>
  ${box(8, 108, 104, 66, 'b', tr('Site static'), 'CDN Vercel')}
  ${box(118, 108, 104, 66, 'b-sun', tr('Funcții RPC'), 'Postgres')}
  ${box(228, 108, 104, 66, 'b', tr('Agent AI'), 'Edge Function')}
  <path d="M228 158H224" class="ln" marker-end="url(#a5)"/>
  <text x="170" y="196" text-anchor="middle" class="t-s">${tr`coadă · stoc · plăți simulate`}</text>
  <text x="170" y="211" text-anchor="middle" class="t-s">${tr`revânzare · roluri · audit`}</text>
  ${down(280, 174, 236, 'a5')}
  ${box(228, 238, 104, 56, 'b-s', 'Claude', 'Anthropic API')}
  <rect x="8" y="238" width="214" height="56" rx="12" class="b-s"/>
  <text x="115" y="261" text-anchor="middle" class="t-b">${tr`Tabele închise (RLS)`}</text>
  <text x="115" y="279" text-anchor="middle" class="t-s">${tr`browserul poate doar apela funcții`}</text>
  <text x="170" y="326" text-anchor="middle" class="t-s">${tr`Logica stă în baza de date, nu în browser:`}</text>
  <text x="170" y="342" text-anchor="middle" class="t-s">${tr`un client modificat nu poate ocoli coada sau stocul.`}</text>
  </svg>`;

const ROLES = [
  [tr('Vede evenimentele'), 'toate', tr('ale lui'), 'toate', tr('ale lui'), tr('al lui')],
  [tr('Asistentul AI'), 1, 1, 1, 1, tr('ghid + alertă')],
  ['Planul, publicare', 1, 1, 0, 0, 0],
  [tr('Prețuri, reguli de vânzare și revânzare'), 1, 1, tr('cere aprobare'), tr('cere aprobare'), 0],
  [tr('Încasări, comisioane, jurnal de audit'), 1, 1, 1, 0, 0],
  [tr('Aduce oameni în echipă'), tr('manageri, finanțe'), tr('coordonatori, poartă'), 0, tr('poartă'), 0],
  [tr('Aprobă cererile echipei'), 'toate', tr('la evenimentele lui'), 0, 0, 0],
  [tr('Scanner poartă'), 1, 1, 0, 1, 1],
];
const yes = `<span class="chip ok">${tr`da`}</span>`, no = '<span class="tiny">—</span>';

// Each layer: what the prototype does today, and what the real platform would run in its place.
const PROD = [
  [tr('Protecția de la intrare'),
   tr('O singură ușă pe server, limite pe adresă și pe rețea.'),
   tr('Un serviciu anti-bot de nivel enterprise în fața întregului site (de exemplu Cloudflare Bot Management, Akamai Bot Manager sau DataDome): amprente de rețea și de browser, detectarea proxy-urilor rezidențiale, modele de învățare automată antrenate pe miliarde de cereri, firewall de aplicație și protecție la atacuri de tip DDoS.')],
  [tr('Verificarea umană'),
   tr('Turnstile (Cloudflare) și un puzzle unic dat de server.'),
   tr('Verificare umană în versiunea enterprise, cu scor de risc și provocări adaptive, plus puzzle-uri care cer multă memorie, ca un bot să nu le poată accelera pe plăci video.')],
  [tr('Identitatea fanului'),
   tr('Cont cu cod pe email (simulat în prototip) și passkey.'),
   tr('Email real și număr de telefon verificat prin SMS (de exemplu Twilio Verify), cu verificarea tipului de linie: numerele virtuale sunt respinse. Passkey obligatoriu pentru presale și, la evenimentele cele mai căutate, verificarea actului de identitate.')],
  [tr('Înscrierea și tragerea la sorți'),
   tr('Scor de risc pe reguli, tragere aleatoare, invitații stabilite de organizator.'),
   tr('Scor de risc calculat de un model antrenat pe istoricul contului (vechime, cumpărături, prezență la evenimente), revizuire manuală a cazurilor de graniță, fereastră de înscriere cu o singură tragere și invitații trimise pe email și SMS.')],
  [tr('Plata'),
   tr('Simulată: niciun ban nu se mișcă.'),
   tr('Procesator de plăți real (de exemplu BT iPay, Stripe sau Adyen) cu 3-D Secure obligatoriu, amprenta cardului (un card cumpără cel mult N bilete pe eveniment), potrivirea numelui și instrumentele antifraudă ale procesatorului.')],
  [tr('Plata la revânzare'),
   tr('Simulată, în aceeași operațiune cu vânzarea. Vânzătorul vede suma, dar niciun ban nu se mișcă.'),
   tr('Cardul cumpărătorului e salvat cu 3-D Secure când pune cererea și debitat la potrivire. Dacă banca refuză sau cere confirmare, biletul îi e păstrat 15 minute, apoi trece la următoarea cerere; contul cu plata eșuată își pierde celelalte cereri. Banii stau la un serviciu de plăți pentru marketplace-uri (de exemplu Stripe Connect, Adyen for Platforms sau Mangopay), care împarte suma automat și plătește vânzătorul în IBAN după eveniment, după o singură verificare de identitate. Platforma nu ține niciodată banii fanilor.')],
  [tr('Telefonul fanului'),
   tr('Site web, cu semnale din browser.'),
   tr('Aplicație nativă cu atestare Apple App Attest și Google Play Integrity: serverul știe că cererea vine dintr-o aplicație originală, de pe un telefon real.')],
  [tr('Biletul'),
   tr('Cod QR rotativ, semnat, verificat și offline.'),
   tr('Bilet legat de telefon printr-o cheie din cipul securizat, în Apple Wallet și Google Wallet cu NFC, transformat la intrare în brățară RFID legată de identitatea posesorului.')],
  [tr('După vânzare'),
   tr('Piață de revânzare cu anunțuri și cereri, plafon de preț și bilet reemis.'),
   tr('Audit automat al comenzilor (același card, telefon, adresă sau rețea), anularea comenzilor făcute de boți cu rambursare, eliberarea biletelor către lista de așteptare și monitorizarea piețelor secundare.')],
  [tr('Operațiunile'),
   tr('Consola cu comenzi rapide și laboratorul nostru de boți.'),
   tr('Echipă care urmărește vânzările mari în timp real, reguli ajustate pentru fiecare eveniment, atacuri de test regulate și schimb de informații cu furnizorul anti-bot.')],
  [tr('Infrastructura'),
   tr('Test real cu 2.000 de utilizatori virtuali, pe un server Supabase gratuit.'),
   tr('Bază de date dedicată cu replici, coadă distribuită la marginea rețelei (CDN) și teste de încărcare la milioane de utilizatori înaintea fiecărei vânzări mari.')],
];

// the organizer platform in five layers, each with the features that make it (their pages are #/info/f/<id>)
const ORG_LAYERS = [
  [tr('Organizația'), tr('Un grup cu branduri, ca NIBIRU și Beach, Please!. Fiecare brand are adminii lui și reguli doar mai stricte decât ale grupului: plafonul de revânzare, biletele de persoană, ce schimbări cer aprobare.'), ['org', 'rul', 'apr']],
  [tr('Oamenii și drepturile'), tr('Fiecare om intră cu contul lui, are un rol și vede doar evenimentele la care lucrează, între două date. Ce nu poate face singur pleacă spre aprobare, iar fiecare acțiune rămâne în jurnal.'), ['iam', 'ppl', 'prm', 'grp', 'aud', 'ntf']],
  [tr('Evenimentul'), tr('Se creează dintr-un formular sau cu asistentul: mărimea, biletele și valurile de preț, cum cumpără fanii, revânzarea. Apoi planul, cu pași, responsabili și termene, până în ziua evenimentului.'), ['evt', 'tix', 'sale', 'rsl', 'plan', 'ast']],
  [tr('Ziua evenimentului'), tr('Harta cu zile, zone și porți; acreditări pentru crew, artiști și presă; turele la porți; scanarea, și fără semnal; panoul live cu alertele și incidentele.'), ['site', 'crd', 'adm', 'gate', 'shf', 'live', 'inc']],
  [tr('Banii și imaginea de ansamblu'), tr('Încasările și revânzarea fiecărui eveniment, decontul înghețat de Finanțe după eveniment, panoul companiei și legăturile cu calendarul, contabilitatea și celelalte instrumente.'), ['stl', 'dsh', 'api', 'cal', 'acc']],
];
const nStatus = (st) => ALL.filter((f) => f.status === st).length;

// the four tabs of "Cum funcționează"; every tab numbers its own sections
const TABS = [
  ['', tr('Platforma de ticketing'), tr('Vânzarea biletelor, de la fanul care apasă „Cumpără” până la intrarea pe poartă: o singură platformă pentru un festival cu 500.000 de oameni sau o seară de stand-up cu 250 de locuri.'),
    [['vanzare', tr('Vânzarea')], ['boti', tr('Protecția anti-bot')], ['bilet', tr('Biletul')], ['poarta', tr('Poarta offline')], ['test', tr('Testul de 100.000')], ['arhitectura', tr('Arhitectura')],
      ['real', tr('Real sau simulat')], ['productie', tr('Pe platforma reală')], ['urmeaza', tr('Ce urmează')]]],
  ['revanzare', tr('Platforma de revânzare'), tr('Cine nu mai poate veni își vinde biletul în platformă, la un preț plafonat, iar cumpărătorul primește un bilet nou, pe numele lui.'),
    [['revanzare', tr('Piața')], ['piata', tr('Piața demo')]]],
  ['cont', tr('Contul utilizatorului'), tr('Cum intră fanul în cont, cum își păstrează biletele și cum ajunge la evenimentele cu cerere mare.'),
    [['contul', tr('Contul')], ['verificat', tr('Fani verificați')], ['bilete', tr('Biletele mele')], ['date', tr('Datele personale')]]],
  ['organizatori', tr('Platforma organizatorului'), tr('Cum funcționează tot ce e în platforma organizatorului: organizația, oamenii, evenimentele, ziua evenimentului și banii, de la planul complet până la fiecare ecran.'),
    [['cum', tr('Planul platformei')], ['consola', tr('Consola')], ['echipa', tr('Echipă și drepturi')], ['agent', tr('Asistentul AI')]]],
];
export const tabsNav = (active) => `<nav class="tabs infotabs">${TABS.map(([k, t]) => `<a href="#/info${k ? `/${k}` : ''}" class="${k === active ? 'on' : ''}">${t}</a>`).join('')}</nav>`;

export async function render(root, [sub, id], ctx) {
  if (sub === 'simulare') return live.render(root, [], ctx);
  if (sub === 'platforma' || sub === 'f') return platform.render(root, [sub, id], ctx, tabsNav('organizatori'));
  const tab = TABS.find((t) => t[0] === (sub || '')) || TABS[0];
  const [key, title, lead, list] = tab;
  let n = 0;
  const h2 = (sid) => `<h2><span class="no">${String(++n).padStart(2, '0')}</span>${list.find((x) => x[0] === sid)[1]}</h2>`;
  const S = {
    cum: () => `<section class="sec" id="s-cum">${h2('cum')}
      <p style="max-width:760px">${tr`Platforma organizatorului ține într-un singur loc tot ce se întâmplă în spatele unui eveniment: cine lucrează și ce are voie să facă, cum se creează și se vinde evenimentul, cine intră pe teren și pe ce poartă, cum se închid banii. Planul de mai jos e harta ei: 26 de funcții construite în patru faze, plus 6 integrări. Fiecare fază se sprijină pe cea dinainte, iar fiecare funcție are pagina ei, cu ce face, cum se leagă de celelalte și unde o încerci în consolă.`}</p>
      <div class="card planbox">
        <div class="row between" style="gap:8px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">${tr`Planul platformei organizatorului`}</h3>
          <div class="planlegend" style="margin:0">${tr`<span><i class="st-live"></i>funcționează (${nStatus('live')})</span><span><i class="st-concept"></i>concept funcțional (${nStatus('concept')})</span><span><i class="st-plan"></i>planificat (${nStatus('plan')})</span>`}</div></div>
        <div class="planmap">${[1, 2, 3, 4].map((p) => `<div class="pcol"><div class="ph"><b>${PHASES[p][0]}</b><span>${PHASES[p][1]}</span></div>
          ${ALL.filter((f) => f.phase === p).map((f) => `<a class="ptile st-${f.status}" href="#/info/f/${f.id}"><span class="pcode">${esc(f.code)}</span>${esc(f.name)}</a>`).join('')}</div>`).join('')}</div>
        <div class="row mt" style="gap:8px;flex-wrap:wrap">${tr`<a class="btn dark" href="#/info/platforma">Planul complet: diagrame, povești, cerințe</a><a class="btn" href="#/console">Deschide consola</a>`}</div>
      </div>
      <h3 class="mt2">${tr`Cum se leagă totul, în cinci straturi`}</h3>
      <p class="small" style="margin-top:0;max-width:760px">${tr`Totul pleacă de la organizație și ajunge la fiecare eveniment. Fiecare schimbare trece pe același drum: cine ești, ce ai voie, ce spun regulile, cine trebuie să aprobe; apoi se aplică și rămâne în jurnalul de audit.`}</p>
      <ol class="layers">${ORG_LAYERS.map(([t, d, ids]) => `<li><b>${t}</b><span>${d}</span>
        <span class="codes">${ids.map((id) => { const f = ALL.find((x) => x.id === id); return f ? `<a href="#/info/f/${id}" title="${esc(f.name)}">${esc(f.code)}</a>` : ''; }).join(' · ')}</span></li>`).join('')}</ol>
    </section>`,
    vanzare: () => `<section class="sec" id="s-vanzare">${h2('vanzare')}
      <p>${tr`Când se deschide vânzarea la un festival mare, zeci de mii de oameni apasă în același minut. Platforma le dă tuturor aceeași șansă și nu vinde niciodată mai multe bilete decât există.`}</p>
      <figure class="dg">${dOnsale()}<figcaption>${tr`Fiecare fan trece prin aceiași pași. Boții se opresc la intrare, iar rezervările abandonate revin în stoc.`}</figcaption></figure>
      <ul>
        <li>${tr`<b>Verificare anti-bot invizibilă.</b> Mai multe straturi lucrează împreună, fără CAPTCHA de rezolvat. Detaliile sunt mai jos, la Protecția anti-bot.`}</li>
        <li>${tr`<b>Sala de așteptare și tragerea la sorți.</b> Cine intră înainte de start așteaptă. La start, ordinea se trage la sorți, deci nu contează cine are internetul cel mai rapid.`}</li>
        <li>${tr`<b>Admitere în ritm controlat.</b> Serverul lasă să treacă un număr fix de fani pe secundă (o rafală la start, apoi un ritm constant). Fiecare își vede locul și timpul estimat.`}</li>
        <li>${tr`<b>Stoc atomic.</b> Rezervarea scade stocul într-o singură operație condiționată în baza de date. În plus, o regulă a bazei de date refuză orice scriere care ar trece de capacitate. Două telefoane nu pot lua ultimul bilet.`}</li>
        <li>${tr`<b>Rezervare 10 minute.</b> Biletele alese sunt ale tale cât plătești. Dacă timpul trece, revin singure în stoc. Există și o limită de bilete de persoană.`}</li>
        <li>${tr`<b>Bilete nominale.</b> Nume și data nașterii pe bilet, ca la intrare să se poată verifica actul de identitate.`}</li>
      </ul>
      <div class="card tryit"><b>${tr`Încearcă`}</b>
        <p class="small" style="margin:6px 0 10px">${tr`<a class="link" href="#/e/closing-party-2027">Closing Party Costinești</a> se pune în vânzare la fiecare 10 minute, cu 10.000 de fani simulați în sala de așteptare: treci prin tragere, coadă și plată ca la o lansare reală. La <a class="link" href="#/e/beach-please-2027">Beach, Please! 2027</a> vezi etapele unei vânzări de un an, cu valurile de preț.`}</p>
        <a class="btn small dark" href="#/e/closing-party-2027">${tr`Intră la vânzarea la ora fixă`}</a></div>
    </section>`,
    boti: () => `<section class="sec" id="s-boti">${h2('boti')}
      <p>${tr`Revânzătorii nu folosesc doar browsere automatizate. Folosesc scripturi care vorbesc direct cu serverul, mii de identități false,
        adrese rotite prin proxy-uri și calculatoare care rezolvă puzzle-urile mult mai repede decât un telefon. Niciun strat singur nu-i oprește pe toți,
        așa că fiecare cerere trece prin mai multe.`}</p>
      <figure class="dg">${dBots()}<figcaption>${tr`Fiecare strat prinde alt tip de bot. Ce trece de toate primește un scor de risc, iar scorul decide locul în coadă.`}</figcaption></figure>
      <ul>
        <li>${tr`<b>Ușă unică.</b> Coada, rezervarea, plata și revânzarea trec printr-o singură funcție pe server. Un script nu mai poate apela direct baza de date.`}</li>
        <li>${tr`<b>Limite pe adresă și rețea.</b> Câte cereri pot veni de la aceeași adresă și câte dispozitive noi pot apărea din aceeași rețea. Adresele nu se păstrează, doar un cod anonim.`}</li>
        <li>${tr`<b>Puzzle unic.</b> Serverul dă un puzzle nou la fiecare intrare, valabil scurt timp și o singură dată. Nu poate fi pregătit dinainte și nu poate fi refolosit; cererile suspecte primesc unul mai greu.`}</li>
        <li>${tr`<b>Turnstile.</b> Verificarea umană invizibilă de la Cloudflare, la intrarea în coadă, la plată și la revânzare. Fanul vede ceva doar dacă Cloudflare are dubii.`}</li>
        <li>${tr`<b>Semnale de browser și comportament.</b> Browser automatizat, nicio interacțiune cu pagina, un puzzle rezolvat mai repede decât poate un telefon.`}</li>
        <li>${tr`<b>Coada din spate.</b> Cererile suspecte nu primesc o eroare din care să învețe. Intră în coadă, dar la final, după fanii reali.`}</li>
        <li>${tr`<b>Limite de rezervare.</b> O rezervare activă de persoană. Cine ia bilete din stoc iar și iar fără să plătească nu mai poate rezerva.`}</li>
        <li>${tr`<b>Inclusă în platformă, nu o setare.</b> Protecția lucrează singură și la fel pentru fiecare eveniment, mic sau mare; organizatorii nu au ce porni sau opri. Echipa platformei o urmărește și intervine, dacă e nevoie, direct din baza de date.`}</li>
      </ul>
      <p>${tr`La evenimentele mari, biletele se vând doar fanilor verificați: vezi <a class="link" href="#/info/cont">Contul utilizatorului › Fani verificați</a>.`}</p>
      <p class="small">${tr`Rezultatele atacurilor noastre de test apar în <a class="link" href="#/info/simulare">Laboratorul de boți</a>, lângă simularea de 100.000.
        Fiecare strat de aici are o variantă de producție, la nivelul marilor platforme: vezi <a class="link" href="#/info" data-go="productie">Pe platforma reală</a>.`}</p>
    </section>`,
    bilet: () => `<section class="sec" id="s-bilet">${h2('bilet')}
      <p>${tr`Biletul nu e o imagine fixă. Codul QR se schimbă continuu și e semnat criptografic, așa că o copie nu trece de poartă.`}</p>
      <figure class="dg">${dQr()}<figcaption>${tr`Codul se calculează pe telefon, fără internet. O captură de ecran îngheață un cod care expiră în câteva secunde.`}</figcaption></figure>
      <ul>
        <li>${tr`Fiecare bilet are un secret aleator, păstrat în telefonul cumpărătorului și în lista porții. Nu apare niciodată pe ecran.`}</li>
        <li>${tr`Telefonul calculează <span class="kbd">HMAC-SHA256(secret, id.versiune.fereastră)</span> pentru momentul curent și pune rezultatul în QR. Ceasul folosit e al serverului, nu al telefonului, și rămâne corect și offline.`}</li>
        <li>${tr`Poarta acceptă doar codul momentului curent. O captură de ecran dă „Cod expirat” în câteva secunde; un cod inventat dă „Cod falsificat”.`}</li>
        <li>${tr`<b>QR → bilet → persoană.</b> Codul conține doar id-ul biletului, versiunea și semnătura. Poarta caută id-ul în lista ei și afișează numele și data nașterii, ca personalul să le compare cu actul de identitate.`}</li>
        <li>${tr`<b>Un bilet, o intrare.</b> Intrarea se leagă de bilet, nu de cod: oricâte coduri ar genera telefonul, după prima scanare biletul e „Deja intrat”. Fiecare bilet dintr-o comandă are id-ul și secretul lui.`}</li>
      </ul>
    </section>`,
    poarta: () => `<section class="sec" id="s-poarta">${h2('poarta')}
      <p>${tr`La porțile unui festival semnalul cade exact când e nevoie de el. Scannerul e un telefon obișnuit care validează biletele singur.`}</p>
      <figure class="dg">${dGate()}<figcaption>${tr`Cu semnal, intrarea se înregistrează întâi pe server. Fără semnal, poarta decide singură și trimite intrările mai târziu.`}</figcaption></figure>
      <ul>
        <li>${tr`Cât are semnal, scannerul descarcă lista biletelor evenimentului și ține ora serverului.`}</li>
        <li>${tr`<b>Cu semnal</b>, după verificarea locală, intrarea se înregistrează pe server înainte de „Valid”. Dacă biletul a intrat deja pe altă poartă, a doua poartă afișează „Deja intrat”.`}</li>
        <li>${tr`<b>Fără semnal</b>, verifică local semnătura, momentul, versiunea biletului și dacă a intrat deja pe acest telefon. Răspunde instant.`}</li>
        <li>${tr`Când revine semnalul, trimite scanările. Dacă același bilet a trecut între timp pe altă poartă offline, scannerul anunță.`}</li>
        <li>${tr`Biletele rămân în telefonul fanului și fără semnal: Biletele mele se deschide din ultima copie salvată.`}</li>
      </ul>
    </section>`,
    test: () => `<section class="sec" id="s-test">${h2('test')}
      <p>${tr`Cum știm că rezistă la o vânzare reală? Două probe:`}</p>
      <ul>
        <li>${tr`<b>Simularea de 100.000.</b> În browserul tău rulează exact regulile serverului: 100.000 de fani (5% boți) pentru 50.000 de bilete, în 10 minute.
          Pe aceleași cereri rulează și un sistem „naiv” care citește stocul și scrie mai târziu. Rezultat: New Horizon vinde 0 bilete peste capacitate, sistemul naiv în jur de 120.`}</li>
        <li>${tr`<b>Testul real.</b> Separat, serverul aplicației a fost încărcat cu utilizatori virtuali (k6) care trec prin coadă, rezervă și plătesc. Rezultatele apar lângă simulare.`}</li>
      </ul>
      <a class="btn primary mt" href="#/info/simulare">${tr`Deschide simularea`}</a>
    </section>`,
    arhitectura: () => `<section class="sec" id="s-arhitectura">${h2('arhitectura')}
      <figure class="dg">${dArch()}<figcaption>${tr`Un site static, o bază de date cu funcții și un agent AI. Nimic de întreținut pe un server propriu.`}</figcaption></figure>
      <ul>
        <li>${tr`<b>Site static pe CDN.</b> HTML, JavaScript și fonturi, fără build și fără server. Un service worker îl păstrează în telefon, ca scannerul să meargă offline.`}</li>
        <li>${tr`<b>Toată logica în Postgres.</b> Coada, stocul, plata simulată, revânzarea, rolurile și auditul sunt funcții în baza de date (Supabase). Tabelele sunt închise: browserul poate doar apela funcțiile permise.`}</li>
        <li>${tr`<b>Agentul AI</b> rulează într-o funcție pe server, care ține cheia API și verifică rolul și limita zilnică înainte de fiecare cerere.`}</li>
      </ul>
    </section>`,
    real: () => `<section class="sec" id="s-real">${h2('real')}
      <div class="card scroll"><table>
        <tr><th>${tr`Componentă`}</th><th>${tr`În prototip`}</th></tr>
        <tr><td>${tr`Coadă, tragere la sorți, stoc, rezervări de 10 minute`}</td><td>${tr`<span class="chip ok">${tr`Real`}</span> pe server, cu blocare atomică`}</td></tr>
        <tr><td>${tr`Bilete nominale cu cod QR rotativ`}</td><td>${tr`<span class="chip ok">${tr`Real`}</span> semnătură HMAC-SHA256`}</td></tr>
        <tr><td>${tr`Scanner de poartă offline`}</td><td>${tr`<span class="chip ok">${tr`Real`}</span> validare locală, apoi sincronizare`}</td></tr>
        <tr><td>${tr`Revânzare: anunțuri, cereri, potrivire automată, plafon, comisioane, bilet reemis`}</td><td><span class="chip ok">${tr`Real`}</span></td></tr>
        <tr><td>${tr`Consolă, roluri, jurnal de audit, agent AI`}</td><td>${tr`<span class="chip ok">${tr`Real`}</span> agentul rulează pe Claude`}</td></tr>
        <tr><td>${tr`Plăți`}</td><td>${tr`<span class="chip warn">Simulat</span> niciun ban nu se mișcă`}</td></tr>
        <tr><td>${tr`Fanii din piața demo`}</td><td>${tr`<span class="chip warn">Simulat</span> mii de fani simulați cumpără, revând și lasă cereri după regulile reale; vânzările lor apar în cifrele consolei`}</td></tr>
        <tr><td>${tr`Emailul cu codul de conectare`}</td><td>${tr`<span class="chip warn">Simulat</span> mesajul apare pe ecran; contul, passkey-urile, înscrierea și tragerea la sorți sunt reale`}</td></tr>
        <tr><td>${tr`100.000 de fani în 10 minute`}</td><td>${tr`<span class="chip warn">Simulare</span> plus test real de încărcare, la scară mai mică`}</td></tr>
        <tr><td>${tr`Vânzarea la ora fixă (Closing Party, la fiecare 10 minute)`}</td><td>${tr`<span class="chip warn">Simulat</span> cei 10.000 din coadă și cumpărăturile lor; sala de așteptare, tragerea, coada și plata sunt cele reale`}</td></tr>
        <tr><td>${tr`Prețuri și tipuri de bilete Beach, Please!`}</td><td>${tr`<span class="chip warn">Exemplu</span> structura reală, valori demonstrative`}</td></tr>
        <tr><td>${tr`Echipa din consolă, seara trecută de Halloween la NIBIRU, planurile în lucru și istoricul din jurnal`}</td><td>${tr`<span class="chip warn">Exemplu</span> date de prezentare, în baza de date reală; consola le citește ca pe orice alte date`}</td></tr>
      </table></div>
    </section>`,
    productie: () => `<section class="sec" id="s-productie">${h2('productie')}
      <p>${tr`Fiecare strat de securitate din New Horizon funcționează deja, la scară de prototip. Pe platforma reală, același strat rulează la nivelul
        marilor platforme de ticketing. Arhitectura nu se schimbă: fiecare piesă de mai jos intră în locul ei, la ușa din față, la cont, la plată sau la bilet.`}</p>
      ${PROD.map(([name, now, real]) => `<div class="card">
        <h3>${name}</h3>
        <div style="margin-top:10px"><span class="chip">${tr`Prototip`}</span><p class="small" style="margin:6px 0 0">${now}</p></div>
        <div style="margin-top:12px"><span class="chip ok">${tr`Platforma reală`}</span><p style="margin:6px 0 0;font-size:15px">${real}</p></div>
      </div>`).join('')}
      <p class="small mt">${tr`Ordinea în care le-am adăuga, după efect: verificarea reală prin SMS și email, limitele pe card cu 3-D Secure, serviciul anti-bot în fața site-ului,
        biletul legat de telefon și auditul de după vânzare.`}</p>
    </section>`,
    urmeaza: () => `<section class="sec" id="s-urmeaza">${h2('urmeaza')}
      <ul>
        <li>${tr`<b>Procesator de plăți real</b>: card, rate, Apple Pay și Google Pay, cu facturare separată pentru organizator și platformă.`}</li>
        <li>${tr`<b>Apple Wallet și Google Wallet</b>: biletul în portofelul telefonului, cu același cod rotativ.`}</li>
        <li>${tr`<b>Brățări RFID/NFC</b>: biletul devine brățară la intrare, legată de identitatea posesorului.`}</li>
        <li>${tr`<b>Cashless</b>: alimentare din aplicație, plată la bar cu brățara, rambursarea soldului după festival.`}</li>
        <li>${tr`<b>Conturi de fan</b>: bilete legate de email sau telefon, nu doar de un telefon anume.`}</li>
        <li>${tr`<b>Rapoarte pentru organizator</b>: vânzări pe canale, intrări pe oră, export pentru contabilitate.`}</li>
      </ul>
    </section>`,
    revanzare: () => `<section class="sec" id="s-revanzare">${h2('revanzare')}
      <p>${tr`Cine nu mai poate veni își revinde biletul în platformă, la prețul ales de el, dar plafonat. Cumpărătorii văd toate ofertele dintr-o categorie,
        de la cea mai ieftină, și pot lăsa o cerere. Fără prețuri umflate la nesfârșit și fără bilete false vândute pe grupuri.`}</p>
      <figure class="dg">${dResale()}<figcaption>${tr`O piață cu anunțuri și cereri, ca la bursă. Potrivirea e automată: câștigă prețul cel mai bun, apoi cine a venit primul. Vânzarea reemite biletul.`}</figcaption></figure>
      <ul>
        <li>${tr`<b>Plafon fix.</b> Prețul de revânzare e de cel mult 1,5 × prețul oficial al categoriei; organizatorul îl poate coborî până la prețul oficial. Plafonul nu crește de la o vânzare la alta, deci prețul nu poate fi umflat prin revânzări succesive.`}</li>
        <li>${tr`<b>Anunțuri.</b> Vânzătorul alege prețul. Vede cel mai ieftin anunț și cea mai bună cerere din categorie, și exact cât primește după comisioane.`}</li>
        <li>${tr`<b>Cereri.</b> Cumpărătorul ia pe loc cel mai ieftin bilet sau lasă o cerere: „vreau un bilet până la X €”. Plătește doar când cererea se potrivește, fără să stea cu pagina deschisă. Așa boții nu câștigă din viteză.`}</li>
        <li>${tr`<b>Potrivire automată.</b> Un anunț nou merge la cererea care oferă cel mai mult (la egalitate, la cea mai veche); o cerere nouă ia cel mai ieftin anunț. Tranzacția se face la prețul celui care aștepta. Nimeni nu își poate cumpăra propriul bilet.`}</li>
        <li>${tr`<b>Comisioane.</b> Organizatorul 5%, platforma 3%, plătite de vânzător. Cumpărătorul plătește exact prețul afișat. La 220 €: vânzătorul primește 202,40 €, organizatorul 11,00 €, platforma 6,60 €.`}</li>
        <li>${tr`<b>Banii.</b> O cerere nu costă nimic cât așteaptă: cardul e doar verificat și salvat. Cumpărătorul plătește în momentul potrivirii, iar biletul trece pe numele lui abia după ce plata a reușit. Partea vânzătorului stă la procesatorul de plăți și ajunge în contul lui bancar la câteva zile după eveniment. Dacă evenimentul se anulează, cumpărătorul primește banii înapoi din suma păstrată.`}</li>
        <li>${tr`<b>O persoană, o limită.</b> Biletele deținute și cele cerute în cereri intră în aceeași limită de bilete de persoană. La evenimentele mari, la revânzare cumperi doar cu cont verificat.`}</li>
        <li>${tr`Cât timp e la revânzare, codul QR al vânzătorului e blocat. Dacă biletul e totuși scanat la poartă, anunțul e retras automat.`}</li>
        <li>${tr`Revânzarea se închide cu 2 ore înainte de start. Așa niciun bilet nu-și schimbă proprietarul în timp ce porțile ar putea fi offline.`}</li>
      </ul>
    </section>`,
    piata: () => `<section class="sec" id="s-piata">${h2('piata')}
      <p>${tr`Ca piața să poată fi văzută în mișcare, în ea activează câteva mii de fani simulați. Cumpără, revând și lasă cereri după exact aceleași reguli ca un om: plafon, limită de bilete de persoană, comisioane, bilet reemis.`}</p>
      <ul>
        <li>${tr`Un bilet pus la vânzare aproape de prețul oficial își găsește un cumpărător simulat în câteva minute; unul pus la plafon așteaptă mai mult.`}</li>
        <li>${tr`O cerere de cel puțin 80% din prețul oficial își găsește un vânzător simulat; o cerere mult mai mică rămâne în așteptare.`}</li>
        <li>${tr`Vânzările lor apar în cifrele consolei, alături de cele reale.`}</li>
      </ul>
      <div class="row mt"><a class="btn primary" href="#/resale">${tr`Deschide piața`}</a><a class="btn" href="#/wallet">${tr`Biletele mele`}</a></div>
    </section>`,
    contul: () => `<section class="sec" id="s-contul">${h2('contul')}
      <p>${tr`Contul ține biletele, locul în coadă și limita de bilete ale unei persoane, pe orice telefon. La serile mici nu e nevoie de cont: cumperi direct, iar biletele rămân în telefonul cu care le-ai cumpărat.`}</p>
      <ul>
        <li>${tr`<b>Fără parolă.</b> Intri cu un cod de 6 cifre primit pe email, valabil 10 minute. În prototip emailul e simulat: mesajul cu codul apare pe ecran.`}</li>
        <li>${tr`<b>O căsuță, un cont.</b> Punctele și eticheta +ceva din Gmail duc la aceeași căsuță, deci la același cont: aliasurile nu fac conturi noi.`}</li>
        <li>${tr`<b>Passkey.</b> După prima intrare poți adăuga un passkey și intri cu Face ID sau amprenta. Cheia secretă rămâne în cipul telefonului; serverul păstrează doar cheia publică.`}</li>
        <li>${tr`<b>Sesiuni.</b> Serverul păstrează sesiunea doar ca amprentă; ieșirea din cont o închide.`}</li>
      </ul>
      <a class="btn mt" href="#/cont">${tr`Contul meu`}</a>
    </section>`,
    verificat: () => `<section class="sec" id="s-verificat">${h2('verificat')}
      <p>${tr`Pentru un festival ca Beach, Please!, biletele se vând doar fanilor cu cont verificat, înscriși dinainte și invitați prin tragere la sorți.
        Evenimentele mici rămân fără cont: cumperi direct.`}</p>
      <figure class="dg">${dVerified()}<figcaption>${tr`O persoană înseamnă un cont, o înscriere, un loc în coadă și o limită de bilete, oricâte telefoane ar folosi.`}</figcaption></figure>
      <ul>
        <li>${tr`<b>Înscriere cu scor de risc.</b> Email de unică folosință, multe conturi noi din aceeași rețea, mai multe conturi pe același telefon, lipsa Turnstile, semnale de browser automatizat.`}</li>
        <li>${tr`<b>Tragere la sorți.</b> Organizatorul stabilește câte invitații dă și pornește tragerea din consolă; în rest, tragerea rulează automat la câteva minute. Înscrierile suspecte nu intră la tragere și nu află asta.`}</li>
        <li>${tr`<b>O persoană, un loc.</b> Contul are un singur loc în coadă și o singură limită de bilete, indiferent pe câte telefoane intră.`}</li>
      </ul>
    </section>`,
    bilete: () => `<section class="sec" id="s-bilete">${h2('bilete')}
      <p>${tr`Biletele stau în telefon, la Biletele mele, și se deschid și fără semnal.`}</p>
      <ul>
        <li>${tr`<b>Nominal.</b> Fiecare bilet poartă numele și data nașterii celui care intră; la poartă se compară cu actul de identitate.`}</li>
        <li>${tr`<b>Un cod care se schimbă.</b> Codul QR se reface la câteva secunde și e semnat, așa că o captură de ecran nu trece. Detalii la <a class="link" href="#/info">Platforma de ticketing › Biletul</a>.`}</li>
        <li>${tr`<b>Fiecare bilet, codul lui.</b> O comandă de patru bilete înseamnă patru coduri, câte unul pentru fiecare om.`}</li>
        <li>${tr`<b>Revinzi din telefon.</b> „Revinde” pune biletul pe piață; până se vinde, codul lui e blocat. După vânzare, biletul primește un cod nou, pe numele cumpărătorului, iar tu vezi exact cât primești.`}</li>
        <li>${tr`<b>Fără semnal.</b> Biletele mele se deschide din ultima copie salvată în telefon, cu ora serverului.`}</li>
      </ul>
      <a class="btn mt" href="#/wallet">${tr`Biletele mele`}</a>
    </section>`,
    date: () => `<section class="sec" id="s-date">${h2('date')}
      <ul>
        <li>${tr`Adresa IP nu se păstrează, doar un cod anonim folosit pentru limitele anti-bot.`}</li>
        <li>${tr`Codurile de pe email și sesiunile se păstrează doar ca amprente.`}</li>
        <li>${tr`Data nașterii stă pe bilet, pentru verificarea de la poartă, și se șterge când biletul e revândut.`}</li>
        <li>${tr`Organizatorul vede numele de pe comenzi și de pe bilete; emailurile fanilor nu apar în consolă.`}</li>
      </ul>
    </section>`,
    consola: () => `<section class="sec" id="s-consola">${h2('consola')}
      <p>${tr`Consola e locul în care echipa creează și conduce evenimentele: aceeași pentru o seară de 250 de locuri și pentru un festival cu 138.000 de abonamente.`}</p>
      <ul>
        <li>${tr`<b>Acasă.</b> Ce are fiecare de făcut, aprobările care îl așteaptă și evenimentele lui: active, ciorne, încheiate.`}</li>
        <li>${tr`<b>Eveniment nou.</b> Detalii, mărime, bilete și reguli de vânzare; se salvează ca ciornă sau se publică. Asistentul poate completa formularul dintr-o descriere.`}</li>
        <li>${tr`<b>Fiecare eveniment.</b> Prezentare (vânzări pe zile, tipuri de bilete, ultimele comenzi, intrări), Bilete cu valuri de preț, Vânzare și revânzare, Plan, Echipă și ture, Acces (hartă, acreditări, scanare, panoul live), Bani cu decontul, Setări.`}</li>
        <li>${tr`<b>Organizația.</b> Oameni și drepturi, branduri cu regulile lor, aprobări, panoul companiei, integrări și jurnalul de audit.`}</li>
        <li>${tr`<b>După eveniment.</b> Intrările pe porți, incidentele și decontul rămân la eveniment; Halloween la NIBIRU arată un eveniment trecut, de la vânzare la decont.`}</li>
      </ul>
      <a class="btn mt" href="#/console">${tr`Deschide consola`}</a>
    </section>`,
    echipa: () => `<section class="sec" id="s-echipa">${h2('echipa')}
      <p>${tr`Echipa e o ierarhie, ca la orice eveniment real: proprietarul numește managerii și responsabilul financiar, managerii își aduc coordonatorii de acces, coordonatorii își aduc oamenii de la poartă. Fiecare intră cu PIN-ul lui și vede doar evenimentele la care lucrează; orice acțiune sensibilă, permisă sau refuzată, rămâne în jurnalul de audit, cu nume și oră.`}</p>
      <p>${tr`Mărimea evenimentului (mic, mediu, mare) se alege o singură dată, la creare, și aduce pregătirea, pașii și echipa. O seară de 250 de locuri: vânzare directă, 8 pași, un manager care face tot, inclusiv banii, și unul–doi oameni la ușă. Un eveniment mediu: coadă la start, 11 pași, un responsabil financiar, un coordonator al accesului și un scaner la 1.000 de bilete. Un festival: cont, înscriere și tragere la sorți, 13 pași, managerul principal cu manageri de zonă, un coordonator la fiecare 25.000 de bilete și scanere cu 10% rezervă. Fiecare pas are un responsabil și duce direct la locul din consolă unde se face; pașii pe care datele îi dovedesc se bifează singuri.`}</p>
      <p>${tr`Planul pornește de la brief: pentru cine e evenimentul, ce înseamnă succes, prioritatea (corectitudine pentru fani, venit, viteză sau experiența oamenilor), ținte și bugetul de echipă. Echipa își adaugă propriii pași, fiecare cu un responsabil, și pune termene; ce a întârziat urcă primul la „Ce ai de făcut”. După publicare se pot adăuga tipuri de bilete și extra (parcare, camping) și valuri de preț: early bird, apoi valul următor, mutate singure după biletele vândute sau la o dată, iar fanii văd cât mai e la prețul de acum.`}</p>
      <p>${tr`Proprietarul scrie regulile organizației: un plafon maxim la revânzare și o limită de bilete de persoană, pe care baza de date le aplică oricui, la orice eveniment, plus principiile pe care asistentul le urmează în fiecare recomandare.`}</p>
      <div class="card scroll"><table><tr><th>${tr`Acțiune`}</th><th>${tr`Proprietar`}</th><th>Manager</th><th>${tr`Finanțe`}</th><th>${tr`Coordonator`}</th><th>${tr`Poartă`}</th></tr>
        ${ROLES.map(([a, ...r]) => `<tr><td>${a}</td>${r.map((x) => `<td>${typeof x === 'string' ? `<span class="small">${x}</span>` : x ? yes : no}</td>`).join('')}</tr>`).join('')}</table></div>
      <p class="small mt">${tr`Exemplu: cineva de la Finanțe încearcă să schimbe un preț. Serverul refuză, iar în jurnal apare „Încercare modificare preț · Refuzat”.`}</p>
    </section>`,
    agent: () => `<section class="sec" id="s-agent">${h2('agent')}
      <p>${tr`Asistentul (un model Claude) stă lângă fiecare pagină a consolei și lucrează pentru fiecare om din echipă, pe treaba lui: managerul pe bilete, vânzare și echipă, Finanțe pe bani și rapoarte, coordonatorul pe intrări și scanere, proprietarul pe toate evenimentele. Știe evenimentul, secțiunea în care ești și cifrele lui.`}</p>
      <ol class="steps mt">
        <li>${tr`<b>Întrebi în cuvinte, sau apeși o întrebare gata făcută.</b> Răspunsul apare pe măsură ce e scris, cu pașii următori și cine se ocupă de ei.`}</li>
        <li>${tr`<b>Propuneri care se aplică dintr-o apăsare.</b> Fiecare arată „acum → după” (de exemplu plafonul de revânzare 150% → 120%); tot așa propune brief-ul, termene, pași noi în plan, un extra ca parcarea sau valuri de preț. Apeși „Aplică”, sau întâi „Modifică” valoarea. Schimbarea trece prin aceleași reguli ca în consolă și intră în jurnal, cu mențiunea că a venit de la asistent.`}</li>
        <li>${tr`<b>Ce nu e în rolul tău devine cerere.</b> Cardul arată „Cere aprobare de la Andreea”; cererea ajunge la cel de deasupra ta care poate face schimbarea, cu nota ta. Când aprobă, se aplică cu drepturile lui; tu vezi răspunsul la „Cererile tale”.`}</li>
        <li>${tr`<b>„Rezolvă cu asistentul”</b> lângă fiecare pas al planului și fiecare lucru de făcut: deschide locul pasului, iar asistentul vine deja cu propunerea care îl rezolvă.`}</li>
        <li>${tr`<b>Un eveniment nou</b>: îl descrii în cuvinte; te întreabă pentru cine e și câți oameni aștepți, apoi propune ciorna pe segmente de public. Tu ajustezi și apeși „Publică”.`}</li>
        <li>${tr`<b>La poartă, fără AI</b>: acolo contează viteza și semnalul. Scannerul are un ghid pentru fiecare situație și un buton „Cheamă coordonatorul”, care ajunge imediat în consola lui.`}</li>
      </ol>
      <p class="small">${tr`Asistentul nu schimbă nimic singur și pornește de la brief-ul evenimentului și de la regulile organizației. Îl folosesc Proprietarul, Managerul, Finanțe și Coordonatorul, cu o limită de 400 de cereri pe zi; cheia API stă pe server, nu în browser.`}</p>
    </section>`,
  };
  const ti = TABS.indexOf(tab), next = TABS[(ti + 1) % TABS.length];
  root.innerHTML = `<div class="wrap page">
    <span class="eyebrow">${tr`Cum funcționează`}</span>
    ${tabsNav(key)}
    <h1 style="margin-top:14px">${title}</h1>
    <p class="lead" style="max-width:640px">${lead}</p>
    <nav class="toc">${list.map(([sid, t]) => `<a href="#/info${key ? `/${key}` : ''}" data-go="${sid}">${t}</a>`).join('')}</nav>
    ${list.map(([sid]) => S[sid]()).join('')}
    <div class="row mt2">${tr`<a class="btn" href="#/info${next[0] ? `/${next[0]}` : ''}">${next[1]} →</a><a class="btn ghost" href="#/demo">Ghid demo</a>`}</div>
  </div>`;

  $$('[data-go]', root).forEach((a) => a.onclick = (e) => {
    const el = document.getElementById(`s-${a.dataset.go}`);
    if (!el) return;
    e.preventDefault();
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}
