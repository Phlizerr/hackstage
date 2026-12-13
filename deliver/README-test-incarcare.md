# Testul real de încărcare · New Horizon

Testul trimite fani virtuali reali către serverul prototipului. Fiecare fan trece prin verificarea anti-bot, intră în coadă, este admis, rezervă bilete și plătește (simulat). La final, rezultatul apare automat în prototip, pe pagina **Cum funcționează → Deschide simularea** (#/info/simulare), împreună cu auditul stocului din baza de date.

## 1. Instalează k6 (o singură dată)

- **macOS:** `brew install k6`
- **Windows:** `winget install k6 --source winget`
- **Linux:** vezi https://grafana.com/docs/k6/latest/set-up/install-k6/

## 2. Rulează testul

Deschide un terminal în folderul în care ai salvat `onsale.js` și rulează:

```
k6 run onsale.js
```

Implicit sunt 500 de fani simultan, timp de aproximativ 5 minute. Pentru mai mulți fani:

```
k6 run -e VUS=1500 onsale.js
```

## Bine de știut

- Rulează testul de pe o conexiune bună (cablu sau Wi‑Fi stabil). Laptopul generează tot traficul.
- Serverul este pe planul gratuit Supabase, cea mai mică instanță. Nu depăși 2.000 de fani. Peste această limită măsori laptopul și planul gratuit, nu platforma.
- Fiecare rulare resetează doar evenimentul intern de test. Biletele demo și evenimentele create din consolă nu sunt atinse.
- La final, k6 afișează rezultatul și îl salvează și în `nibiru-loadtest-result.json`.
