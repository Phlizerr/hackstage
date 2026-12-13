# Next task: NIBIRU look, simpler screens, info pages with diagrams

Read `CLAUDE.md` first: it covers the architecture, commands, deploy steps and the mechanisms you must not break.

## Why

Sebastian is pitching this prototype to the NIBIRU / Beach, Please! team, who are also the shareholders of their current ticketing engine (EPS). Today it works but looks like a generic tech demo, explains too much in the main screens, and uses an invented example event. It should feel like *their* product: familiar at first glance, simple to use, and real. The explanations should live in one place.

## What to do

### 1. Match the NIBIRU brand
- Study the current websites and extract the design language: colours, typography, logo treatment, imagery style, buttons, cards, spacing, and the tone of the copy.
  - NIBIRU: https://nibiru.net
  - Beach, Please!: https://beach-please.ro
  - Their ticket shop: https://tickets.beach-please.ro
- Put the result in one place: CSS variables at the top of `web/styles.css`, with a short comment naming the source of each token.
- Fonts: use the same font if it is freely licensed for the web; otherwise use the closest free match.
- Logos and photos: ask Sebastian for the official files. He can get the brand kit from the Nibiru team. Don't hotlink their servers or scrape images. Until the files arrive, use tasteful placeholders that match the style.
- Update `index.html` (title, theme colour), `manifest.webmanifest` and `icon.svg` to match.

### 2. Use Beach, Please! as the main example
- Make Beach, Please! the headline event. Mirror its real structure, using beach-please.ro for the next edition's dates, pass types and price levels: general access, VIP, camping or whatever they actually sell, single-day vs full-festival passes.
- Mark prices as demo values.
- Add two or three small NIBIRU nights as well. NIBIRU is the resort in Costinești, with four venues (Arena, Berăria, The Fool, Promenada) and tickets around 25–49 RON. Together these show the "any size of event" story: one 500k-person festival and small resort nights on the same platform.
- Where it fits, reflect their real attendee flow: nominal tickets (name and date of birth) and a wallet ticket. See `docs/incumbent-eps.md`.
- Seed changes go in a new migration (`004_...`), not in `003_seed.sql`, which is already applied live. Keep the hidden load-test event `test-incarcare` as it is. Update `deliver/reset-demo.sql` if needed.

### 3. Simplify
- **Fan app:** Events → Event → Checkout → My tickets. Resale lives inside My tickets ("Revinde") and on the event page ("Bilete la revânzare"). It is no longer a top-level tab.
- **Organizer console and gate scanner:** separate entry points, e.g. a small "Pentru organizatori" link in the footer and the info page. They are not part of the fan's navigation.
- **100k simulation:** moves into the info section.
- One primary action per screen, plain words, no explanatory paragraphs inside the flows. Remove anything that doesn't help the user finish the task.
- Mobile-first: test at 375 px wide.

### 4. Add an info section ("Cum funcționează")
The section explains what each part is, what it does and how it works:
- Waiting room with random draw, invisible bot check, atomic stock, 10-minute holds.
- Rotating signed QR, offline gate with sync.
- Capped resale with reissue and fees.
- Teams, roles and audit log.
- AI planning agent.
- 100k simulation and the real load test.
- Architecture; what's real vs simulated; what comes next (cashless, wristbands, Apple/Google Wallet, a real payment provider).

Add diagrams wherever they make a mechanism easier to grasp, at least:
- The on-sale flow (arrival → bot check → waiting room → random draw → admission → hold → payment → ticket).
- How the QR is signed and rotates, and why a screenshot fails.
- The gate working offline, then syncing.
- The resale flow, showing the reissue and the fee split (example: 149 lei → seller 130 / platform 15 / organizer 4).
- The system architecture (phone ↔ CDN/static site ↔ Postgres RPC functions; Edge Function ↔ Claude).

Diagram format: draw them as inline SVG in the brand style, readable on a phone, with no new runtime dependency.

Also add a short **demo guide** page ("Ghid demo"). Move into it everything that exists only for the demo: the try-it-in-3-minutes steps, the demo PINs (202601 / 202602 / 202603), the test card numbers, and how to use the gate scanner.

### 5. Make the rest feel like the real thing
- Outside the info and demo-guide pages, no demo scaffolding: real-looking event pages, prices, copy and empty states.
- Keep two exceptions:
  - A slim, persistent "Prototip · plăți simulate" marker.
  - `noindex`.

  This is a public URL carrying a real brand, so it must never pass for the real ticket shop.

## Don't break
- Everything listed under "Mechanisms that must keep working" in `CLAUDE.md`.
- `tools/test-db.mjs` must pass after any SQL change.
- Every step of the 5-minute demo below must still work live after deploy. Screen names may change; update `docs/demo-script.md` to match.

## The demo this must keep supporting (about 5 min, the team uses their own phones)

1. Everyone opens the link from a QR shown in the organizer console.
2. Everyone buys a ticket: bot check (~1 s), waiting room, 10-minute hold, test card. The organizer dashboard counts sales live.
3. Gate phone (PIN 202603, can be in airplane mode) scans a ticket: "Valid". A second scan shows "Deja intrat"; a screenshot shows "Cod expirat".
4. One person resells, another bids the cap: instant sale, new code for the buyer, the old code is dead at the gate, fees are split.
5. Organizer console → AI agent drafts an event in seconds → publish with "start in 1 minute" → everyone joins the waiting room via its QR.
6. Finance (PIN 202602) tries to change a price → refused and shown in the audit log.
7. 100k simulation at 50× speed: 0 oversold vs ~120 for a naive system, plus the real k6 load-test numbers.

## How to work
1. **Plan first.** Study the sites, then propose to Sebastian:
   - The design tokens.
   - The new screen map: screens, navigation, and what moves into the info and demo-guide pages.
   - The list of example events.

   Wait for his OK before changing code.
2. **Build in small steps,** checking each on a phone-sized viewport against the local dev server (`tools/dev-server.mjs`).
3. **Deploy only when Sebastian approves:** first a Vercel preview, then production.
4. **After the production deploy,** remind him to run `deliver/reset-demo.sql` so the team starts on a clean dashboard.

## Done when
- A shareholder recognises the NIBIRU look within seconds.
- A first-time user buys a Beach, Please! ticket in under a minute without reading any instructions.
- Every mechanism and diagram above can be found in "Cum funcționează".
- All tests pass and the full demo works on the live URL.
