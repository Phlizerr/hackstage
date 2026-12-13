# The real platform: what we build, what we watch, what we plan for

*Plan, 29 Nov 2026. Written after the prototype review. The prototype shows how the platform works. This document says what the
production platform must do differently, mainly for the big releases (10.000 people in 10 minutes, and more), plus the year-long
sale and the EPS features we must match before switching. It covers what to measure, what to test and what to decide early.*

## 1. The load we design for

| Scenario | Who | What the system sees |
|---|---|---|
| Big release (baseline) | 10.000 fans arrive in the 10 minutes around the start | Most of them open the page in the last 2 minutes; everyone waits; a few thousand buy |
| Big release (design target) | 100.000 fans in the first 2 minutes (Beach, Please! has 500k+ participants, 15%+ from abroad) | 10× the baseline. We size for this so that the baseline is easy |
| Year-long sale | A steady trickle for months, with spikes at each wave change, new ticket type or announcement | Low load, long life: money, changes and support matter more than speed |

**The rule that drives the design:** reads grow with the number of people *waiting*, writes grow with the *stock*. Even if
all 10.000 people placed an order within the 10 minutes, that is about 17 orders per second and a few dozen database writes
per second. That is small. The danger is everyone asking "where am I?" every two seconds.

**What the prototype does today (and must not be carried over):**
- Every fan on an event page calls `public_event` and `public_sale_plan` every 5 s. Both count the event's queue rows.
- Every fan in the queue calls `queue_status` every 2–2,8 s.
- At 10.000 fans that comes to about **8.000 requests per second**, all on the database, on Supabase's free plan. The prototype
  shows the experience; it was never sized for this.

## 2. The architecture of a release

What each part does, in the order a fan meets it:

1. **Static site on a CDN** (already the case). The event page, its images and scripts never touch our servers.
2. **Waiting room at the edge** (Cloudflare Workers + Durable Objects, or a bought waiting room such as Queue-it):
   - A fan who joins gets a **signed queue token**. After the draw, the token holds their place.
   - The edge publishes one number, "admitted up to N", refreshed every second. A fan's status is computed at the edge from their
     token and that number. **No database call per poll.**
   - Updates go to the phone by push (server-sent events or WebSocket from the edge). Where polling remains, it adapts: every
     2 s near the front of the line, every 15–30 s far back.
   - Bot checks stay layered: Turnstile and rate limits at the edge, proof-of-work, accounts and the registration draw, risk
     scoring. These rules are the same as the prototype's (`supabase/migrations/006`, `007`); only where they run changes.
3. **The event's state as a snapshot.** Stock left per type, the price wave on now, the next start time and how many people
   are waiting: one small JSON file. A single worker rebuilds it every 1–2 s and the CDN serves it. Fans read the snapshot
   and never count rows. Counters such as "people in line" are kept up to date on each write, not counted on read.
4. **Admission controller** (one per release). It sets the admission pace from the health of checkout: database latency,
   error rate and payment-provider latency. It is a closed loop instead of today's fixed `admit_per_sec`. The organizer sees it
   and can pause, resume or cap it from the console ("mission control", section 6).
5. **Inventory and holds in Postgres.** This part of the prototype is right; keep it:
   - the atomic conditional update and the `inventory_never_oversold` constraint;
   - holds with an expiry, one active hold per fan, and per-account limits.

   What changes:
   - a paid plan with connection pooling (transaction mode);
   - read replicas for the console and reports, so a release never competes with an organizer's dashboard;
   - for very hot types, stock split into a few shards that are summed.
6. **Checkout and payments:**
   - BT iPay as the main provider, as EPS uses today, plus a second provider to fall back to.
   - 3-D Secure takes 20–60 s, and the hold must cover it. The prototype's 10 minutes does.
   - Every payment carries an idempotency key, and webhooks confirm it.
   - Order states: waiting for payment → paid → issued. A failed payment releases the hold.
   - A reconciliation job compares orders with the provider every few minutes.
7. **Ticket issuing and delivery happen after the payment**, not during it:
   - a queue with retries sends the email with the PDF, the Apple and Google Wallet passes, and adds the ticket to the account's wallet;
   - the rotating QR and the offline gate stay as in the prototype.
8. **Isolation.** A release has its own rate limits and capacity. Other events' sales, the resale market and the console must
   not slow down while Beach, Please! goes on sale.
9. **Observability from day one.** Covers metrics, traces, logs, synthetic checks and alerts (section 4), plus a status page.

## 3. From the prototype to production

| Piece | Prototype | Production |
|---|---|---|
| Fair draw at the start, demoted risky fans | Database (`_ensure_shuffled`) | Keep the rule; run it once per release and hand the places to the edge as signed tokens |
| Waiting room | A database row per fan, polled | Edge waiting room, signed tokens, push |
| Event page data | Two calls every 5 s, rows counted | CDN snapshot rebuilt every 1–2 s, counters kept on write |
| Admission pace | Fixed per event | Closed loop on checkout health, controlled from the console |
| Inventory, holds, limits | Atomic update + constraint | **Keep**, on a paid plan with pooling and replicas |
| Bot protection | Front door Edge Function + database | Same rules, the cheap checks moved to the edge |
| Payments | Simulated | BT iPay + fallback, instalments, bank transfer, invoices |
| Delivery | Wallet in the browser, guest tickets on one phone | Email, PDF, Apple/Google Wallet, account wallet, recovery |
| Planned ticket releases | `sale_starts_at` per type (migration 020); one draw per event | Each release can have its own waiting room and draw (section 5) |
| Load testing | Template only; no run recorded on live | Staged plan before every big release (section 5) |

**Keep as designed:**
- the random draw, accounts and the registration draw;
- the resale order book (cap, fees, reissue, cutoff);
- the rotating QR and offline gate;
- roles, approvals and the audit log;
- the planner's "propose, never apply" rule.

## 4. What to watch: targets for a release

These are the numbers a release is judged on. Each gets a dashboard panel and an alert.

| Area | Measure | Target |
|---|---|---|
| Waiting room | Status answer time at the edge (95th percentile) | < 300 ms |
| | Calls that reach our servers per waiting fan | 0 per poll |
| | Page open → place in line | < 2 s |
| Admission | Admitted fans who reach "choose tickets" within 60 s | > 90% |
| Checkout | Hold answer time (95th / 99th percentile) | < 500 ms / < 1 s |
| | Errors on hold and payment calls | < 0,5% |
| | Payment success, split by bank, and 3-D Secure drop-off | Watched live; a drop lowers the pace |
| Database | CPU / connections in use at peak | < 60% / < 70% of the pool |
| | Lock waits, slow queries, replica lag | Alert on any rise during a release |
| Inventory | Oversold tickets | Always 0 (the constraint guarantees it) |
| | Holds that expire unpaid | Watched; a spike means bots or a payment problem |
| Bots | Challenged / demoted / blocked share; accounts per network | Compared with the previous release |
| Delivery | Ticket email delivered (95th percentile) | < 2 min |
| Business | Sold per minute, sold-out time, support contacts | Shown on mission control |

**Warning signs to act on during a release:**
- The waiting time a fan is shown grows instead of shrinking.
- The payment provider slows down (lower the pace before it fails).
- Holds expire in bulk.
- Errors are concentrated on one bank or one country.
- Database connections climb towards the pool size.

## 5. Tests before the first real release

A laptop tops out around 2.000 virtual users; these need a cloud load-testing runner (k6 Cloud or similar) against a staging
copy that is sized like production.

1. **Components.** Hold and checkout against the staging database at 200 calls/s and rising, until it breaks. That gives
   the real ceiling and the right admission pace.
2. **Waiting room.** 100.000 virtual phones holding a connection to the edge, for connection limits and push fan-out.
3. **Release rehearsal.** 10.000 → 50.000 → 100.000 arrivals in two minutes, buying through the payment sandbox. Repeat with
   faults: the payment provider slow, the database failing over, an edge region down.
4. **Year-long soak.** 24 hours of steady traffic with a price-wave change and a planned ticket release in the middle.
5. **Game day with the organizer's team.** Run a release from mission control: pause, resume, change the pace, post a message
   to the people waiting.

Pass = the targets in section 4. These tests run again before every big release, not once.

## 6. The year-long sale: what the platform must support

**In the prototype already:**
- price waves by date and by tickets sold, moving automatically;
- planned ticket releases (`sale_starts_at`, set in the console under Bilete, with the sale's stages beside it);
- registration and draw, per-account limits;
- extras, new types and capacity changes mid-sale;
- price-change approvals;
- resale all year.

**To build:**
- **Each release as a sale moment.** A planned type (e.g. "Phase 2 at 12:00") can get its own waiting room, draw and pace,
  not only the event's first start.
- **Instalments**: 2–3 in EPS's terms, up to 8 in Beach, Please!'s rules. The platform must handle:
  - a payment schedule and reminders;
  - what happens when an instalment fails;
  - the ticket activating only after the last payment.

  This is the biggest gap for early-bird revenue.
- **Upgrades** (General Access → VIP, paying the difference) and extras bought later (camping, parking).
- **Promo codes, partner allocations** (iaBilet still sells Beach, Please!), group and company orders.
- **"Notify me"** for the next wave or release, with a fair way in for the people notified.
- **Personalisation, name change and transfer windows** with their fees, and online check-in, as EPS does today.
- **Refunds and vouchers** on EPS's sliding scale, and invoices that meet Romania's e-invoicing rules.
- **Reports** by wave, release, channel and promo code; payouts to the organizer.
- **Mission control** in the console for every release: the line, the pace, sales per minute, payment health, pause and
  resume, and a message to everyone waiting.

## 7. EPS features we must match before switching

1. Real card payments (BT iPay), instalments, bank transfer.
2. Email delivery, PDF, Apple and Google Wallet; ticket recovery for guest buyers.
3. Personalisation, online check-in, name change with fees.
4. Refunds and vouchers on a sliding scale; invoices for the ticket and the service fee.
5. English (15%+ of Beach, Please! buyers are from abroad), and other languages later.
6. A ticket widget organizers can put on their own site.
7. Access at the gate: wristbands with ID, 3 entries and 2 exits per day, and the cashless top-up flow connected (ours or a partner's).

## 8. What to decide and plan early

**Decisions** (each changes what we build):
- Who is the merchant of record: the organizer (as with EPS, which acts as an intermediary) or us. This drives payments,
  invoices, refunds and payouts.
- The payment providers (BT iPay plus a fallback) and the contracts behind them.
- Building the waiting room at the edge or buying one.
- Hosting in the EU: a paid Supabase plan or our own Postgres; where backups and failover live.
- Web only, or also an app (Wallet and NFC wristbands may push towards an app).
- What moves over from EPS: past buyers, accounts, open tickets; and how long both run side by side.

**People:**
- backend and payments engineering;
- frontend;
- infrastructure and on-call;
- QA and load testing;
- product and design;
- security reviews;
- support staff on every release day.

**Vendors and accounts:**
- payment providers;
- the edge/CDN and waiting room;
- transactional email (and SMS);
- Apple Developer and Google Wallet issuer accounts;
- database hosting;
- error tracking and monitoring;
- a cloud load-testing runner.

**Compliance and security:**
- GDPR: buyers' names, dates of birth and ID checks; retention and deletion; data-processing agreements.
- PCI DSS: hosted payment pages, so card data never touches us.
- Romanian e-invoicing. Consumer-protection and resale rules, checked with a lawyer.
- Accessibility.
- A penetration test and a bot red-team before the first release. The bot lab in `tools/botlab.mjs` is the starting point.

**Suggested order, each step with an exit check:**
1. **Commerce core:** payments, delivery, accounts, refunds, invoices. *Exit: a NIBIRU night sold end to end with real money.*
2. **Release infrastructure:** edge waiting room, snapshots, admission controller, mission control, observability.
   *Exit: section 5 tests 1–3 pass at 100.000.*
3. **Year-long features:** instalments, upgrades, promo codes, partner allocations, notify me. *Exit: a full season simulated in
   the soak test.*
4. **Run side by side with EPS** on a mid-size event, then a Beach, Please! wave. *Exit: no gap in the section 7 list,
   targets met on a real release.*
5. **Switch over.**
