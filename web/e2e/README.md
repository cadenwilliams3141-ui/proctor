# Browser smoke test

`smoke.e2e.mjs` opens the production build in Chromium and runs four tests: the
desktop walk, phones and a tablet, the address bar, and the looks.

**On a desktop (1440 × 1000)** it walks:
- the newest session through each layout preset;
- every panel at once, and the five pillar tabs;
- corner focus: the costliest corner from the card, `]` to the next, Esc back,
  with the focus bar following;
- another lap as B;
- the Analysis page: the map coloured by gear, brake pedal, ABS, front slip and
  rear ride height (a channel the lap does not carry, or a flag never on, must say
  so in the legend), the four damper charts and the ride-height table, lap B, a
  formula that cannot be read (it must raise an alert), an example math channel
  added, and a reload that keeps it;
- each session from the Sessions list;
- the Rig and Anatomy screens.

**On two phones (Playwright's iPhone 13, 390 × 664, and iPhone SE, 320 × 568)
and a tablet (768 × 1024)** it opens:
- the Lap screen with its default panels; on a phone, that only the first is
  open and the rest are shut to their headers, then each opened;
- every panel from the Panels menu, and the Analysis page;
- Sessions, Rig and Anatomy.

Both fail on:
- a page or console error;
- an API route answering 5xx;
- a "Reading…" still showing once the page has settled;
- a Lap panel with nothing in it (a phone's panel shut to its header is not counted);
- a Lap panel whose content scrolls sideways (boxes built to, `.scrollpane-x`, are left out);
- any text on screen under WCAG contrast: 4.5:1, or 3:1 for large text
  (`contrast.mjs`, which reads the colours the browser actually draws, SVG text on
  the shapes under it included; it waits for fade-ins to finish first).

**The looks (2026-12-18)** chooses each theme with each accent from the top bar's
Look button, with every panel open, and checks the picker itself, the panels, one
Lap page per look (so all six are seen) and Sessions and Rig once per theme, for
text under WCAG contrast. Then it reloads and checks the last look was kept.

The phone and tablet test also fails on:
- the Panels menu running off the screen;
- the page scrolling sideways, or a panel running past the right edge;
- anything shown past the right edge that no sideways-scrolling box can bring
  back (each chart counts as one box; hidden and faded-out things are skipped);
- a Lap panel that cannot be scrolled into view;
- a line of text printed over another, in the top bar or in any panel (text
  inside charts is left out);
- the layout buttons needing to scroll sideways to be seen;
- a top bar spending a line of its own on the watch button.

CI runs it on every push (`web (browser smoke)` in `.github/workflows/ci.yml`).
On a failure CI keeps a screenshot of each step.

## What it reads

**The data.** `render-service/tools/make_fixture_session.py` builds five synthetic
sessions and pushes them through the real parser, modules and ingest into
Postgres:
1. healthy, with three iRacing sectors, a car setup, and damper and ride-height channels. It
   carries the rig and PC channels of an offline session (the sim clock with three ticks
   dropped, a raw throttle that tops out at 96.2%, CPU and GPU load, latency reading zero);
2. thin;
3. no complete lap;
4. every complete lap flagged, so none is clean: the Lap screen opens on its two quickest
   complete laps (`lib/proctor/opening.ts`);
5. a newer healthy one with a session before it. Its out lap starts with no position (the sim
   writes 0, 0 until the car has a fix) and lap 2's distance stalls for six ticks, so the
   racing-line check (`lib/proctor/lineCheck.ts`) has a gap and a dashed jump to draw. Its setup
   differs from session 1's in two settings, which the Car setup panel and the export must show.
   It carries damper and ride-height channels too; sessions 2–4 do not, so the Analysis page's
   "no dampers" path is walked as well. Its rig channels are an online session's: a 38 ms link
   with one spike, and the file's max-force setting.

On the Rig screen the smoke also describes a full rig (triples, a direct-drive base, a GT rim,
load-cell pedals) and checks the "Worked out from your rig" rows show figures.

**The API.** The browser's `/api/*` requests are answered in-process by the app's
own route handlers. `vitest.config.mts` points `@/lib/db` at `pg-shim.mjs`
because the app's Neon driver cannot reach a plain Postgres: it derives an
endpoint from the hostname and sends its queries to `https://api.<host>/sql`.
The production data layer is unchanged: making the app speak both drivers
would change it for a test's convenience.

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
fixture tool an empty database: it adds five sessions each time it runs.

## What it does not prove

- **The numbers.** It proves every screen opens and fills on these sessions, not
  that a screen's numbers are right; the unit tests and the golden fixtures do
  that.
- **Every width.** It runs at four sizes. The layout changes at two widths:
  - under 640 px of workspace, the Lap panels stack in one scrolling column;
  - under 720 px of window, the top bar wraps.

  A layout bug that shows only between those sizes can slip through.
- **Touch.** It clicks; it does not drag, pinch or swipe.
