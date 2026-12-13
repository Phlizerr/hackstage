// "Ghid demo": everything that exists only because this is a prototype (test cards, demo PINs, the tour).
import { FEATURED, tr } from '../lib.js';

export async function render(root) {
  root.innerHTML = `<div class="wrap page"><div class="narrow">
    <span class="eyebrow">${tr`Prototip`}</span>
    <h1 style="margin-top:6px">${tr`Ghid demo`}</h1>
    <p class="lead">${tr`New Horizon este un prototip funcțional. Totul rulează pe un server real, doar plățile sunt simulate.
      Aici găsești ce îți trebuie ca să-l încerci.`}</p>

    <h2>${tr`Ca fan`}</h2>
    <ol class="steps">
      <li>${tr`<b>O vânzare cu cerere mare: 10.000 de fani în 10 minute.</b> <a class="link" href="#/e/closing-party-2027">Closing Party Costinești</a> se pune în vânzare la fiecare 10 minute, ca o lansare reală. Sala de așteptare se deschide cu 2 minute și jumătate înainte de start și se umple cu 10.000 de fani simulați. Intră și tu: la start, locurile se trag la sorți, iar pagina îți arată locul, câți sunt înaintea ta și cât mai ai. Coada trece în aproximativ 5 minute și jumătate, iar stocul scade pe măsură ce fanii simulați cumpără. Când e rândul tău, alegi biletele și plătești cu cardul deja completat.`}</li>
      <li>${tr`<b>O vânzare de un an.</b> La <a class="link" href="#/e/${FEATURED}">Beach, Please! 2027</a> prețul crește în valuri: Early bird până pe 15 decembrie, Valul 2 până pe 31 martie, apoi Final; pe fiecare bilet vezi câte mai sunt la prețul de acum și prețul următor. Ca să cumperi, intră în cont cu emailul tău (emailul cu codul e simulat și apare direct pe ecran) și înscrie-te; tragerea la sorți rulează automat la 2 minute. Serile NIBIRU se cumpără direct, fără cont; la Sunset Session prețul crește și el în valuri.`}</li>
      <li>${tr`<b>Deschide Biletele mele.</b> Codul QR se schimbă continuu, așa că o captură de ecran nu trece de poartă.`}</li>
      <li>${tr`<b>Încearcă revânzarea</b> cu un coleg. El deschide „Revânzare”, alege evenimentul și lasă o cerere „cel mult X €”. Tu apeși „Revinde” pe biletul tău: vezi cererea lui și vinzi pe loc. Biletul ajunge la el cu un cod nou, iar tu vezi exact cât primești după comisioane.`}</li>
    </ol>

    <h2>${tr`Ca organizator, în UAN`}</h2>
    <ol class="steps">
      <li>${tr`<b>Intră în <a class="link" href="/uan/">UAN</a></b> și alege pe cineva din echipă: un departament, apoi o persoană. Fiecare vede UAN-ul muncii lui: Acasă, departamentul lui cu banii, pașii, documentele și instrumentele lui, și doar filele de care are nevoie.`}</li>
      <li>${tr`<b>Oameni.</b> Organigrama ediției: caută pe cineva, vezi cui raportează și cine îi raportează, și apasă pe un nume pentru email sau un mesaj pe Telegram (pentru cine și-a legat contul la Notificări).`}</li>
      <li>${tr`<b>Ediția dintr-o privire.</b> Beach, Please! 2027 › Prezentare: bugetul aprobat, cât e angajat și cât e plătit, fiecare departament cu banii și pașii lui, ce urmează.`}</li>
      <li>${tr`<b>Pagina unui departament.</b> La Departamente, alege-l pe al tău: sarcinile, banii, facturile, cererile deschise, istoricul, paginile, oamenii și instrumentele lui (line-up-ul, montajul, comercianții, partenerii, porțile).`}</li>
      <li>${tr`<b>O factură dintr-o poză.</b> Din pagina departamentului, „Trimite o factură sau un contract”: UAN o pune pe comanda ei sau o lasă la „De verificat”, cu motivul.`}</li>
      <li>${tr`<b>O schimbare în alt departament.</b> Intră ca F&B (<span class="kbd">202607</span>) și propune o modificare în pagina „Instrucțiuni Porțile Nord”; șeful operațiunilor (<span class="kbd">202604</span>) o aprobă sau o refuză, iar schimbarea rămâne în istoric.`}</li>
      <li>${tr`<b>Bani mutați între departamente.</b> Ca Finanțe (<span class="kbd">202602</span>), la Acasă: mutarea de 25.000 € din rezerva producției pentru a doua ambulanță așteaptă aprobarea ta.`}</li>
    </ol>

    <h2>${tr`Conturile demo din UAN`}</h2>
    <p class="small">${tr`Fiecare departament are un șef și o echipă. Fiecare om vede ce îi trebuie și schimbă doar în departamentul lui; în rest propune.`}</p>
    <div class="card scroll"><table>
      <tr><th>${tr`Departament`}</th><th>${tr`Cine`}</th><th>PIN</th></tr>
      ${[[tr('Management general'), 'Andreea Marin', '202601'], [tr('Organizare eveniment'), 'Ștefan Dragomir', '202608'], [tr('Producție și site'), 'Victor Enache', '202606'], // i18n-ok: people's names
        ['Line-up', 'Bianca Stan', '202605'], ['F&B', 'Cătălina Dumitru', '202607'], [tr('Vânzări'), 'Sorina Mateescu', '202609'], [tr('PR și comunicare'), 'Diana Pârvu', '202610'], // i18n-ok: people's names
        [tr('Parteneriate'), 'Raluca Neagoe', '202611'], [tr('Social media și reclame'), 'Alexandru Bucur', '202612'], [tr('Operațiuni'), 'Radu Ionescu', '202604'],
        [tr('Finanțe'), 'Mihai Dobre', '202602'], [tr('Scanner de poartă'), 'Ioana Petrescu', '202603']].map(([d, n, p]) => `<tr><td>${d}</td><td>${n}</td><td class="mono">${p}</td></tr>`).join('')}
    </table></div>
    <p class="tiny">${tr`Oamenii din echipe au PIN-uri de la 202613 la 202627.`}</p>
    <div class="row mt"><a class="btn dark" href="/uan/">${tr`Deschide UAN`}</a></div>

    <h2>${tr`Piața demo`}</h2>
    <p>${tr`Ca platforma să poată fi văzută cu trafic, în ea „locuiesc” câteva mii de fani simulați. Au cumpărat bilete de la începutul vânzării,
      își revând o parte din ele și lasă cereri, după exact aceleași reguli ca un om: plafon de preț, limită de bilete de persoană, comisioane,
      bilet reemis cu cod nou. Stand-up-ul la The Fool e epuizat, așa că acolo revânzarea e singura cale de intrare.`}</p>
    <ol class="steps">
      <li>${tr`<b>Vinde unui fan simulat.</b> Cumpără un bilet la <a class="link" href="#/e/sunset-session">Sunset Session</a>, apoi apasă „Revinde”, la un preț apropiat de cel oficial. În câteva minute îl cumpără cineva: îl vezi la „Vândute”, cu suma pe care o primești după eveniment.`}</li>
      <li>${tr`<b>Cumpără de la un fan simulat.</b> La <a class="link" href="#/resale">Revânzare</a> lasă o cerere „cel mult X €” puțin sub cel mai ieftin bilet. În câteva minute un fan simulat vinde la prețul tău, iar biletul apare în Biletele mele, pe numele tău.`}</li>
    </ol>
    <p class="small">${tr`Fanii simulați, cei 10.000 din coada de la Closing Party, echipa din consolă și seara de Halloween sunt date de prezentare. Cifrele din consolă le includ; Closing Party nu apare în consolă, pentru că stocul ei îl mișcă simularea.`}</p>

    <h2>${tr`Carduri de test`}</h2>
    <div class="card"><table>
      <tr><td class="mono">4242 4242 4242 4242</td><td><span class="chip ok">${tr`Plată acceptată`}</span></td></tr>
      <tr><td class="mono">4000 0000 0000 0002</td><td><span class="chip bad">${tr`Plată refuzată`}</span></td></tr>
    </table><p class="tiny" style="margin-bottom:0">${tr`Orice număr de 12–19 cifre e acceptat, mai puțin cele terminate în 0002. Nu introduce un card real: niciun ban nu se mișcă.`}</p></div>

    <h2>${tr`Scannerul de poartă`}</h2>
    <ol class="steps">
      <li>${tr`Pe telefonul de poartă, deschide <a class="link" href="#/gate">Scanner poartă</a> și intră cu PIN-ul <span class="kbd">202603</span>.`}</li>
      <li>${tr`Alege evenimentul și apasă <b>Sincronizează</b> cât ai internet, după ce s-au cumpărat biletele.`}</li>
      <li>${tr`Apasă <b>Pornește camera</b> și scanează QR-ul din Biletele mele de pe alt telefon: <b>Valid</b>.`}</li>
      <li>${tr`Scanează același bilet încă o dată: <b>Deja intrat</b>. Scanează o captură de ecran făcută cu un minut înainte: <b>Cod expirat</b>.`}</li>
      <li>${tr`Pune telefonul în modul avion: scanările continuă. La revenirea semnalului se trimit singure la server.`}</li>
      <li>${tr`Apasă <b>Cheamă coordonatorul</b>: alerta apare imediat în consola celui căruia îi raportezi (pentru PIN-ul 202603, managerul).`}</li>
    </ol>

    <h2>${tr`De reținut`}</h2>
    <ul class="small" style="line-height:1.7;padding-left:20px">
      <li>${tr`Biletele sunt legate de telefonul și browserul cu care le-ai cumpărat. Contul verificat ține limita de bilete și locul în coadă pentru tine, pe orice telefon.`}</li>
      <li>${tr`Ca să încerci tragerea la sorți cu doi oameni, fiecare intră în cont cu emailul lui.`}</li>
      <li>${tr`Pentru revânzare ai nevoie de două telefoane (sau două browsere): nu poți cumpăra propriul bilet. La Beach, Please! cumperi și de la revânzare doar cu cont.`}</li>
      <li>${tr`Beach, Please! și NIBIRU sunt exemple. Prețurile și capacitățile sunt demonstrative, iar acesta nu este magazinul lor oficial.`}</li>
    </ul>
    <div class="row mt2"><a class="btn" href="#/info">${tr`Cum funcționează`}</a></div>
  </div></div>`;
}
