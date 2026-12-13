// Writes fictional sample documents for trying UAN's document reading (migration 034) on the demo's Beach, Please! 2027:
// invoices and a contract from the invented suppliers of the demo budget, rendered by Chrome as a PDF or a photo-like JPEG.
// Every company, tax ID and number here is invented. Output: deliver/documente-demo/.
//   CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node make-demo-docs.mjs
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../deliver/documente-demo/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const BUYER = { name: 'Festival Costinești SRL', cui: 'RO37215661', addr: 'Str. Faleza Nord 1, Costinești, Constanța' };
const fmt = (n) => n.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = new Date();
const d = (days) => { const x = new Date(today); x.setDate(x.getDate() + days); return x.toLocaleDateString('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric' }); };
const css = `:root{color-scheme:light} html{background:#fff} body{background:#fff;font:13px/1.45 Georgia,serif;color:#1d1d1d;margin:48px 56px} h1{font:700 22px Arial,sans-serif;margin:0 0 4px} .row{display:flex;justify-content:space-between;gap:24px}
  .box{border:1px solid #999;padding:10px 12px;width:46%} table{width:100%;border-collapse:collapse;margin-top:18px} th,td{border:1px solid #999;padding:6px 8px;text-align:left}
  td.n,th.n{text-align:right} .tot{margin-top:12px;margin-left:auto;width:46%} .tot td{border:0;padding:3px 0} .muted{color:#555;font-size:12px} h2{font:700 15px Arial,sans-serif;margin:18px 0 6px}`;

function invoice({ sup, cui, regcom, addr, series, no, items, vat = 21, cur = 'EUR', rate, due, ref }) {
  const net = items.reduce((a, i) => a + i.qty * i.price, 0), tva = Math.round(net * vat) / 100;
  return `<style>${css}</style><div class="row"><div><h1>${sup}</h1><div class="muted">CUI ${cui} · ${regcom}<br>${addr}</div></div>
    <div style="text-align:right"><h1>FACTURĂ</h1><div>Seria ${series} nr. ${no}</div><div>Data emiterii: ${d(-1)}</div>${due ? `<div>Data scadenței: ${due}</div>` : ''}${rate ? `<div>Curs BNR: ${String(rate).replace('.', ',')} lei/euro</div>` : ''}</div></div>
    <div class="row" style="margin-top:22px"><div class="box"><b>Furnizor</b><br>${sup}<br>CUI ${cui}<br>${addr}</div><div class="box"><b>Cumpărător</b><br>${BUYER.name}<br>CUI ${BUYER.cui}<br>${BUYER.addr}</div></div>
    ${ref ? `<p>Conform comenzii ${ref}.</p>` : ''}
    <table><tr><th>Nr.</th><th>Denumire</th><th class="n">Cant.</th><th class="n">Preț unitar (${cur})</th><th class="n">Valoare (${cur})</th></tr>
    ${items.map((i, k) => `<tr><td>${k + 1}</td><td>${i.what}</td><td class="n">${i.qty}</td><td class="n">${fmt(i.price)}</td><td class="n">${fmt(i.qty * i.price)}</td></tr>`).join('')}</table>
    <table class="tot"><tr><td>Total fără TVA</td><td class="n">${fmt(net)} ${cur}</td></tr><tr><td>TVA ${vat}%</td><td class="n">${fmt(tva)} ${cur}</td></tr><tr><td><b>Total de plată</b></td><td class="n"><b>${fmt(net + tva)} ${cur}</b></td></tr></table>`;
}

const docs = [
  // the second instalment of Scena Pro's contract (40% at the start of the build): it settles that payment
  ['scena-pro-SCP-0442.pdf', invoice({ sup: 'Scena Pro SRL', cui: 'RO39182749', regcom: 'J13/1842/2016', addr: 'Str. Industrială 14, Constanța', series: 'SCP', no: '0442',
    items: [{ what: 'A doua tranșă (40%) conform contractului: Main Stage și Stage B, închiriere, montaj și demontaj', qty: 1, price: 246400 }], due: d(29) })],
  // the same advance already recorded (SCP-0441), photographed: a duplicate
  ['scena-pro-SCP-0441-foto.jpg', invoice({ sup: 'Scena Pro SRL', cui: 'RO39182749', regcom: 'J13/1842/2016', addr: 'Str. Industrială 14, Constanța', series: 'SCP', no: '0441',
    items: [{ what: 'Avans 30% conform contractului: Main Stage și Stage B', qty: 1, price: 184800 }], due: d(27) })],
  // ice for the bars from a supplier with no order: it waits for the bars' head to choose the line
  ['gheata-litoral-GL-118-foto.jpg', invoice({ sup: 'Gheață Litoral SRL', cui: 'RO45932160', regcom: 'J13/2290/2019', addr: 'Șos. Mangaliei 52, Eforie Nord', series: 'GL', no: '118',
    items: [{ what: 'Gheață cuburi, saci de 10 kg', qty: 400, price: 6.5 }, { what: 'Transport frigorific', qty: 1, price: 600 }], due: d(14) })],
  // Gard Mobil's first half, invoiced in lei at the printed BNR rate: converted to the 37.250 € payment due
  ['gard-mobil-GM-2207.pdf', invoice({ sup: 'Gard Mobil SRL', cui: 'RO41207837', regcom: 'J40/7714/2018', addr: 'Bd. Iuliu Maniu 220, București', series: 'GM', no: '2207', cur: 'RON', rate: 4.975,
    items: [{ what: 'Avans 50%: garduri, porți și culoare de acces, conform contractului', qty: 1, price: 185318.75 }], due: d(20) })],
  // a contract for a second ambulance: read as a proposal for security's head to save
  ['medicus-event-contract.pdf', `<style>${css}</style><h1 style="text-align:center">CONTRACT DE PRESTĂRI SERVICII nr. 77/${today.getFullYear()}</h1>
    <h2>1. Părțile</h2><p><b>Medicus Event SRL</b>, CUI RO42518394, J13/980/2021, cu sediul în Str. Spitalului 3, Constanța, în calitate de <b>Prestator</b>, și <b>${BUYER.name}</b>, CUI ${BUYER.cui}, ${BUYER.addr}, în calitate de <b>Beneficiar</b>.</p>
    <h2>2. Obiectul contractului</h2><p>Asigurarea unei ambulanțe de tip B2, cu echipaj (medic și asistent), în nopțile de vineri și sâmbătă ale festivalului Beach, Please! 2027, între orele 20:00 și 08:00.</p>
    <h2>3. Durata</h2><p>De la 07.07.2027 până la 11.07.2027.</p>
    <h2>4. Valoarea și plata</h2><p>Valoarea contractului este de 24.000,00 EUR, la care se adaugă TVA. Plata se face astfel: avans 50% (12.000,00 EUR) în 15 zile de la semnare; restul de 50% (12.000,00 EUR) până la 25.07.2027, după încheierea serviciului.</p>
    <h2>5. Încetarea</h2><p>Oricare parte poate denunța contractul cu o notificare scrisă de 30 de zile.</p>
    <div class="row" style="margin-top:40px"><div>Prestator,<br>Medicus Event SRL</div><div>Beneficiar,<br>${BUYER.name}</div></div>`],
];

// an e-Factura (UBL 2.1, CIUS-RO) as the SPV gives it: Sound & Light Pro's first instalment, on PO-0002 (read exactly, no AI)
const iso = (days) => { const x = new Date(today); x.setDate(x.getDate() + days); return x.toLocaleDateString('sv-SE'); };
const ubl = ({ id, due, ref, sup, cui, regcom, street, city, county, iban, what, net, vat = 21, ronRate }) => {
  const tva = Math.round(net * vat) / 100, m = (v) => v.toFixed(2);
  const party = (p) => `<cac:Party><cac:PostalAddress><cbc:StreetName>${p.street}</cbc:StreetName><cbc:CityName>${p.city}</cbc:CityName><cbc:CountrySubentity>${p.county}</cbc:CountrySubentity><cac:Country><cbc:IdentificationCode>RO</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
      <cac:PartyTaxScheme><cbc:CompanyID>${p.cui}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${p.name}</cbc:RegistrationName><cbc:CompanyID>${p.regcom}</cbc:CompanyID></cac:PartyLegalEntity></cac:Party>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1</cbc:CustomizationID>
  <cbc:ID>${id}</cbc:ID>
  <cbc:IssueDate>${iso(-1)}</cbc:IssueDate>
  <cbc:DueDate>${due}</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>RON</cbc:TaxCurrencyCode>
  <cac:OrderReference><cbc:ID>${ref}</cbc:ID></cac:OrderReference>
  <cac:AccountingSupplierParty>${party({ name: sup, cui, regcom, street, city, county })}</cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>${party({ name: BUYER.name, cui: BUYER.cui, regcom: 'J13/455/2017', street: 'Str. Faleza Nord 1', city: 'Costinești', county: 'RO-CT' })}</cac:AccountingCustomerParty>
  <cac:PaymentMeans><cbc:PaymentMeansCode>31</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>${iban}</cbc:ID></cac:PayeeFinancialAccount></cac:PaymentMeans>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">${m(tva)}</cbc:TaxAmount>
    <cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">${m(net)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">${m(tva)}</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>${vat}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
  <cac:TaxTotal><cbc:TaxAmount currencyID="RON">${m(Math.round(tva * ronRate * 100) / 100)}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="EUR">${m(net)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="EUR">${m(net)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">${m(net + tva)}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="EUR">${m(net + tva)}</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">${m(net)}</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>${what}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>${vat}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">${m(net)}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>
`;
};
writeFileSync(new URL('efactura-sound-light-SLP-1043.xml', OUT), ubl({ id: 'SLP-1043', due: iso(20), ref: 'PO-0002', sup: 'Sound &amp; Light Pro SRL', cui: 'RO27640532', regcom: 'J40/3318/2015',
  street: 'Str. Fabricii 46', city: 'SECTOR6', county: 'RO-B', iban: 'RO02BTRLEURCRT0412783901', what: 'Avans 30% conform contractului: sunet, lumini și LED', net: 282600, ronRate: 4.97 }));
console.log('wrote efactura-sound-light-SLP-1043.xml');
// a bank statement in the shape Romanian banks export (debit and credit columns, the counterparty inside the description)
const ro = (v) => (v ? fmt(v) : '');
const bank = [['Data tranzactie', 'Data valuta', 'Descriere', 'Referinta tranzactiei', 'Debit', 'Credit'],
  [d(-6), d(-6), 'Incasare OP; BRIZO SRL; RO26BTRLEURCRT0551902201; transa 2 contract sponsorizare Beach Please 2027', 'FT26' + '3401182', 0, 135000],
  [d(-5), d(-5), 'Plata OP; SecurPro SRL; CUI 28514478; factura SP-26-0912 avans paza', 'FT26' + '3401907', 99704, 0],
  [d(-5), d(-5), 'Comision plata OP', 'FT26' + '3401908', 15, 0],
  [d(-4), d(-4), 'Incasare OP; BURGER MARE SRL; rest chirie loc F-01 Beach Please 2027', 'FT26' + '3402215', 0, 3250],
  [d(-3), d(-3), 'Transfer intre conturi proprii; Festival Costinesti SRL', 'FT26' + '3402590', 0, 500000],
  [d(-1), d(-1), 'Plata OP; Sound & Light Pro SRL; factura SLP-1043 avans 30%', 'FT26' + '3403311', 341946, 0]];
writeFileSync(new URL('extras-cont-eur-decembrie.csv', OUT), '﻿' + bank.map((r, k) => r.map((v, j) => (k && j >= 4 ? ro(v) : String(v))).map((v) => `"${v.replace(/"/g, '""')}"`).join(';')).join('\r\n') + '\r\n');
console.log('wrote extras-cont-eur-decembrie.csv');

const browser = await puppeteer.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });
const page = await browser.newPage();
for (const [name, html] of docs) {
  await page.setContent(`<!doctype html><html lang="ro"><meta charset="utf-8">${html}</html>`, { waitUntil: 'load' });
  if (name.endsWith('.pdf')) writeFileSync(new URL(name, OUT), await page.pdf({ format: 'A4', printBackground: true }));
  else { await page.setViewport({ width: 900, height: 760, deviceScaleFactor: 1.5 }); writeFileSync(new URL(name, OUT), await page.screenshot({ type: 'jpeg', quality: 82 })); }
  console.log('wrote', name);
}
await browser.close();
writeFileSync(new URL('README.md', OUT), `# Documente de test pentru citirea din UAN

Facturi și un contract inventate, de la furnizorii inventați ai bugetului demo al ediției Beach, Please! 2027 (nume, coduri fiscale și numere inventate). Se trimit din UAN › Buget › Facturi › „+ Trimite un document” sau botului UAN pe Telegram.

- \`scena-pro-SCP-0442.pdf\`: a doua tranșă a contractului Scena Pro; se pune singură pe PO-0001 și închide plata a doua.
- \`scena-pro-SCP-0441-foto.jpg\`: avansul deja înregistrat; UAN o recunoaște ca dublură.
- \`gheata-litoral-GL-118-foto.jpg\`: un furnizor fără comandă; așteaptă la „De verificat” ca șefa barurilor să aleagă linia.
- \`gard-mobil-GM-2207.pdf\`: factură în lei cu cursul BNR tipărit; se convertește și închide prima plată a contractului Gard Mobil.
- \`medicus-event-contract.pdf\`: un contract pentru a doua ambulanță; UAN îl citește și îl propune, șeful securității îl salvează.
- \`efactura-sound-light-SLP-1043.xml\`: o factură e-Factura (XML-ul din SPV); UAN o citește exact, fără AI, și o pune pe PO-0002, pe prima plată a contractului.
- \`extras-cont-eur-decembrie.csv\`: un extras de cont în euro, pentru UAN › Buget › Bancă (finanțe): plata facturii SecurPro se potrivește singură, încasările de la Brizo și Burger Mare la fel, plata Sound & Light după ce e înregistrată factura e-Factura; comisionul și transferul între conturi rămân de pus deoparte.

Refă-le cu \`node tools/make-demo-docs.mjs\` (cu CHROME setat).
`);
