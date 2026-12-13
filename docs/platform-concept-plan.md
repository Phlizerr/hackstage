# Platform concept build (spec of 29 Nov 2026): how it is built

Source: `../New Horizon platform build spec.md` (26 features, 6 integrations, 4 phases). Goal: a prototype that shows
shareholders what every feature does and how features work together. Concept depth, not production.

## Explanation layer (web/views/platform.js, routed from info.js)
- `#/info/platforma`: overview: feature map (4 phases, clickable), the change path (session → permission → rules →
  approval → change → audit → notifications), core objects, six end-to-end flows, platform and quality requirements.
- `#/info/f/<id>` for each feature and integration (32 pages): purpose, own diagram, requirements with a status chip
  (în prototip / concept / planificat), "Legături" graph (depends on → feature → feeds, clickable), today vs. the plan,
  "Încearcă în prototip" link, previous / next.
- Diagrams are data-driven templates (chain, tree, states, io, grid, timeline) so 32 diagrams stay consistent and fit 375 px.
- The ADM page embeds the admission simulator (web/admission.js, pure JS), so anyone can try it without a PIN.

## Concept build (migrations 014–017, web/views/platform-console.js)
- 014 foundation: brands (group NIBIRU Group → NIBIRU, Beach, Please!), events.brand_id, brand admins + deputy,
  brand rules (stricter than the group's; `_org_rules(event)`), staff sign-in lockout per network + failed sign-ins
  audited, session expiry (8 h owner/finance, 12 h others), server sign-out, person profiles (phone, email, type, company,
  languages, licences, emergency), membership dates on event_staff, deactivate / reactivate, bulk import with preview,
  permission catalogue + role templates + scoped grants + "who can?" / "what can?", audit search with filters + CSV,
  append-only audit (reset-demo bypasses with `set local nh.audit_wipe = 'on'`). New demo admin: Bianca, admin of
  Beach, Please!, PIN 202605 (manager role + brand admin).
- 015 events and control: drafts and lifecycle (draft → announced → on sale → show days → closed → settled), announce,
  copy an edition (EVT-6), days / areas / gates with ticket grants, teams with leads (nested), notifications (in-app,
  simulated push / SMS / email, ack + escalation for critical, broadcasts with read receipts), approval policies per
  brand (set_price over 10% at Beach, Please! → brand admin, 24 h deadline, escalation to deputy / owner), rule breaks +
  exceptions, plan step state (in progress / blocked) and comments, team step limit 200.
- 016 access: credential types (days, areas, quota per company), request → approve → issue, holder page with rotating
  QR (`#/acreditare/<token>`), gate shifts with posts, overlap warning, check-in, live alerts routed to the coordinator on
  shift, incidents with states and timeline. Gate phones wipe their downloaded lists at sign-out.
- 017 insight: dashboard across brands and events, settlement statement per event (reconciled, frozen after the event,
  CSV), assistant cap per person (60 a day) inside the company cap, integrations page (API keys and webhooks simulated,
  real .ics calendar feed, accounting CSV).
- Console: nav Acasă · Eveniment nou · Oameni · Organizație · Reguli · Panou · Integrări · Jurnal, a bell with
  notifications; event sections add Hartă, Acreditări, Ture, Live; Echipă gets the teams tree, Bani the statement,
  Plan the lifecycle card.
