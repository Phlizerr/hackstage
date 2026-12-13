# Demo script and run sheet (New Horizon, 28 Nov 2026)

Live link: https://nibiru-ticket-demo.vercel.app. Update this file whenever screen names change.

Screen map: fans see **Evenimente** (home) → event page → checkout → **Biletele mele**. Resale lives on the event page ("Bilete la revânzare": the market, with listings and buy orders per category) and on each ticket ("Revinde"); a fan's buy orders show under "Cereri de cumpărare" in Biletele mele. The footer links to **Cum funcționează** (explanations, diagrams, 100k simulation), **Ghid demo** (test cards, PINs, gate how-to), **Pentru organizatori** (console) and **Scanner poartă**. Prices are in euros.

## Before sending the link to the team
1. In the Supabase SQL Editor, run `deliver/reset-demo.sql`. This clears test purchases, resale listings and buy orders, scans and the audit log, so the dashboard starts at zero. It also turns resale back on at the shipped cap (1.5× the official price).
2. Run the real load test once from a laptop: `k6 run deliver/onsale.js` (see `deliver/README-test-incarcare.md`). Stay at or under 2,000 virtual fans on the free Supabase plan.
3. Optional, for the bot-protection story: from `tools/`, run `TARGET=live CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node botlab.mjs --report`. It attacks the hidden test event and publishes what got through to the simulation page ("Laboratorul de boți"). Run it before the reset in step 1 if you want the console's bot tab to start at zero, since the reset clears blocked attempts but keeps the bot-lab results.
4. Prepare two devices:
   - A laptop with the organizer console open as Manager (PIN 202601), on the dashboard (footer → "Pentru organizatori").
   - A gate phone on "Scanner poartă", logged in with PIN 202603, event Beach, Please! 2027. Press "Sincronizează" after the team has bought tickets.

## 5-minute demo

| Time | What Sebastian does | What the team sees |
|---|---|---|
| 0:00–0:30 | Console → "QR către site" (or "QR pentru telefoane" on Beach, Please! 2027); everyone scans it. | New Horizon on their own phones: Beach, Please! 2027 as the headline, NIBIRU nights below. |
| 0:30–1:30 | Everyone opens Beach, Please! 2027, signs in with their email (the code email is simulated and appears on screen, pre-filled), taps "Înscrie-te". Sebastian presses Console → "Înscrieri" → "Trage la sorți acum"; everyone's page switches to "Cumpără bilete": pick a pass, name + date of birth, prefilled card. (NIBIRU nights: no account, straight to the queue.) | Bot check (~1 s), queue, "Rezervat 10:00" timer, payment. The console dashboard counts sales live (refreshes every 5 s). |
| 1:30–2:15 | Scans one ticket from "Biletele mele" with the gate phone, scans it again, then scans a screenshot taken a minute earlier. Optionally puts the gate phone in airplane mode first. | "Valid" (with name and date of birth), then "Deja intrat", then "Cod expirat". Validation works offline. |
| 2:15–3:15 | A colleague opens Beach, Please! 2027 → "Bilete la revânzare" → General Access → "Pune o cerere de cumpărare", up to 200 €. Another person taps "Revinde" on a General Access ticket: the sheet already shows the waiting buyer, and the button reads "Vinde acum cu 200 €". Then Console → "Revânzare". | The market: listings on the left, waiting buyers on the right, each category capped at 1.5× its official price (268 € for General Access). The sale matches instantly at the buyer's price; the ticket appears in the buyer's Biletele mele as v2, in their name (order "Îndeplinită"), and the seller's old code shows "Bilet revândut" at the gate. The seller gets 184,00 € (200 € − 10,00 € organizer 5% − 6,00 € platform 3%); the console shows the organizer's 10,00 €. Nobody has to refresh a page to catch a cheap ticket, so bots gain nothing from speed. |
| 3:15–4:00 | Console → "Agent AI" → example prompt → "Publică evenimentul" with "Peste 1 minut (demo coadă)". | A full event drafted in seconds, and a QR into a waiting room with a random draw at the start. |
| 4:00–4:30 | Logs in as Finance (202602), taps "Modifică prețul", then opens "Jurnal de audit". | The change is refused, and the attempt appears in the audit log. |
| (optional) | Console → "Protecție boți" and "Înscrieri". | Blocked and demoted attempts by reason, live; registrations flagged and kept out of the draw, and why. |
| 4:30–5:00 | Footer → "Cum funcționează" → "Deschide simularea" → speed 50× → "Pornește vânzarea". | 100,000 fans in 10 minutes: 0 oversold vs ~120 for a naive system, plus the real load-test numbers. The same page explains every mechanism with diagrams. |

## During the 10-day review
- Supabase pauses a free project after about a week of low database activity, and emails a warning first. Each page load counts as activity. If it pauses: Supabase dashboard → project → "Resume project". Data is kept.
- The AI agent is capped at 400 calls per day, because the Manager PIN is public (it's on the "Ghid demo" page).
- Vercel Hobby is for non-commercial use. Move to Pro if this becomes a paid pilot.
