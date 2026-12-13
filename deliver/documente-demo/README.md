# Documente de test pentru citirea din UAN

Facturi și un contract inventate, de la furnizorii inventați ai bugetului demo al ediției Beach, Please! 2027 (nume, coduri fiscale și numere inventate). Se trimit din UAN › Buget › Facturi › „+ Trimite un document” sau botului UAN pe Telegram.

- `scena-pro-SCP-0442.pdf`: a doua tranșă a contractului Scena Pro; se pune singură pe PO-0001 și închide plata a doua.
- `scena-pro-SCP-0441-foto.jpg`: avansul deja înregistrat; UAN o recunoaște ca dublură.
- `gheata-litoral-GL-118-foto.jpg`: un furnizor fără comandă; așteaptă la „De verificat” ca șefa barurilor să aleagă linia.
- `gard-mobil-GM-2207.pdf`: factură în lei cu cursul BNR tipărit; se convertește și închide prima plată a contractului Gard Mobil.
- `medicus-event-contract.pdf`: un contract pentru a doua ambulanță; UAN îl citește și îl propune, șeful securității îl salvează.
- `efactura-sound-light-SLP-1043.xml`: o factură e-Factura (XML-ul din SPV); UAN o citește exact, fără AI, și o pune pe PO-0002, pe prima plată a contractului.
- `extras-cont-eur-decembrie.csv`: un extras de cont în euro, pentru UAN › Buget › Bancă (finanțe): plata facturii SecurPro se potrivește singură, încasările de la Brizo și Burger Mare la fel, plata Sound & Light după ce e înregistrată factura e-Factura; comisionul și transferul între conturi rămân de pus deoparte.

Refă-le cu `node tools/make-demo-docs.mjs` (cu CHROME setat).
