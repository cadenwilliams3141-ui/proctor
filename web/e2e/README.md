# Browser smoke test

`smoke.e2e.mjs` opens the production build in Chromium and walks it:
- the newest session through each layout preset;
- every panel at once, and the five pillar tabs;
- another lap as B;
- each session from the Sessions list;
- the Rig and Anatomy screens.

It fails on:
- a page or console error;
- an API route answering 5xx;
- a "Reading…" still showing once the page has settled;
- a Lap panel with nothing in it.

CI runs it on every push (`web (browser smoke)` in `.github/workflows/ci.yml`).
On a failure CI keeps a screenshot of each step.

## What it reads

**The data.** `render-service/tools/make_fixture_session.py` builds four synthetic
sessions and pushes them through the real parser, modules and ingest into
Postgres:
1. healthy;
2. thin;
3. none clean;
4. a newer healthy one with a session before it.

**The API.** The browser's `/api/*` requests are answered in-process by the app's
own route handlers. `vitest.config.mts` points `@/lib/db` at `pg-shim.mjs`
because the app's Neon driver cannot reach a plain Postgres
(`../scripts/README.md`). The production data layer is unchanged.

**The ingest service.** It is stubbed: the rig has sent nothing.

**Its own dependencies.** Playwright and `pg` live in this folder's own
`package.json`, so the app's install (and Vercel's) never carries them.

## Run it locally

```bash
createdb proctor_smoke
DATABASE_URL=postgresql://localhost/proctor_smoke python render-service/tools/make_fixture_session.py
cd web/e2e && npm ci && npx playwright install chromium && cd ..
npx next build && (npx next start -p 3210 &)
SMOKE_DATABASE_URL=postgresql://localhost/proctor_smoke SMOKE_SHOTS=.smoke-shots \
  npx vitest run --config e2e/vitest.config.mts
```

`SMOKE_SHOTS` is optional: a screenshot per step lands there. Give the
fixture tool an empty database: it adds four sessions each time it runs.

## What it does not prove

- **The numbers.** It proves every screen opens and fills on these sessions, not
  that a screen's numbers are right; the unit tests and the golden fixtures do
  that.
- **Phone layouts.** It runs at one desktop size. `../scripts/responsive-sweep.mjs`
  covers phone widths by hand.
