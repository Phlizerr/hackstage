# UAN

Live: https://uan-nine.vercel.app

UAN is a festival-operations workspace, organised by department: plan, budget, invoices and contracts, documents, people, the control room and tickets for one festival edition. The demo is **Beach, Please! 2027**. It holds invented people and data, no real customers.

This branch holds UAN on its own. It is separate from the rest of the hackstage repo.

## Host it on Vercel

1. In Vercel, **Add New → Project**, import `Phlizerr/hackstage`.
2. Leave **Root Directory** as the repository root. `vercel.json` serves the `web/` folder as a static site, with no build step.
3. Under **Settings → Git**, set the **Production Branch** to `uan`. Any push to `uan` then deploys.
4. Open the domain: `/` goes to `/uan/`.

The site talks to its Supabase project directly from the browser. `web/config.js` holds the project URL and its publishable key, which is public by design. Every rule lives in the database's own functions, so the browser can only call what it is granted.

## Signing in (demo)

The sign-in screen lists the festival's people by department. Tap a department, then a person, and you see UAN with that person's rights and work. The owner account signs in with its PIN ("Ai un PIN?").

## What runs where

| Part | Where |
|---|---|
| Screens (`web/`, UAN at `web/uan/`) | Vercel, static |
| Database and all rules (`supabase/migrations/001…041`) | Supabase project `exxftmzleyjkynyogrdn` |
| The assistant (`supabase/functions/agent`) | Supabase Edge Function, Claude Opus 5.5; the Anthropic key is a Supabase secret |
| Telegram bot (`supabase/functions/telegram`) | Runs with the local dev server when a bot token is given; not deployed |
| Invoice reader (`supabase/functions/reader`) | Runs with the local dev server when Anthropic credentials are given; not deployed |

To load the UAN demo on a database that already has the New Horizon demo, apply the migrations, then run `deliver/uan-demo-start.sql`. On an empty database, run `deliver/demo-start.sql` instead.

## Run locally

```bash
cd tools && npm install
node dev-server.mjs --demo     # http://localhost:8787/uan/
```

Locally the database runs in memory, and the assistant answers with an offline stand-in. Real answers come from the deployed `agent` function, so you see them on the hosted site.

`CLAUDE.md` is the full project notes: every migration, the build rules and the tests.
