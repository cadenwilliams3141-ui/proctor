# Proctor — Build Context for Claude Code

Read this before doing anything. Proctor is an iRacing .ibt telemetry analysis app.
Core thesis: every insight compares the driver TO THEMSELVES — no per-car physics models.
(One widening, chosen 2026-12-11, docs/coaching/delta-teardown.md: the driver may ADD another driver's
lap as a labelled reference — same car, same layout only. Their own best stays the default.)
Product identity: observations, not verdicts. This constraint lives in the code AND the UI copy.

## Start-of-session ritual (do this first, every session)
1. Read the latest entry of the build log, `docs/redesign/build-log.md` (newest at the bottom), and
   skim `docs/decisions.md` (newest at the top). State "here's where we left off, here's what's
   next" before starting work. (The record lives in the repo for now; see "Where the record lives".)
2. Confirm the four MCP connections respond with a quick read: Neon, Vercel, GitHub, Render.
   If any fails, tell the user which one — don't build on an unverified connection.
   (Known state: the GitHub MCP server is often unauthenticated here; the `gh` CLI is the
   sanctioned fallback and is logged in as cadenwilliams3141-ui.)

## End-of-session ritual (do this at natural stopping points)
- Append an entry to `docs/redesign/build-log.md`: what got built, what broke, what's next,
  commit/PR. Commit it with the work it describes.
- If a real decision or approach change was made, add it to the top of `docs/decisions.md` with
  its rationale, and mark any decision it replaces Superseded. Nothing else catches reasoning —
  logging a decision is your job.

## Where the record lives
Since 2026-12-14 the repo is the record: the build log and `docs/decisions.md` above. Cloud
sessions had no Notion connector, so the Notion steps were being skipped (docs/decisions.md,
first entry). Notion still holds everything logged before that, read-only until reconnected.
To switch back to Notion, follow "To switch back" in that entry: connect the Notion connector,
copy the repo entries across, and restore the old wording (`git show 3b3625f:CLAUDE.md`).

## Architecture (locked)
- Python only in /render-service and /parser. TypeScript only in /web. They talk through Neon.
  (One flagged exception, 2026-12-11: /tools/car-model is a hand-run Blender script that builds the
  Anatomy car's GLB. Nothing deploys or imports it. See docs/anatomy/README.md.)
- Uploader (/uploader) ships to Caden's desktop rig — portable folder, not an .exe.
- IDs (identifiers only): repo cadenwilliams3141-ui/proctor · Neon project shiny-shadow-96766321
  (db neondb) · Render service srv-d9hb6pnaqgkc73a12mh0 → https://proctor-ingest.onrender.com ·
  Vercel project prj_i1eT9J2fu4qZHJkjUPWn1zeryR5E (team garrr) → proctor-eight.vercel.app ·
  Notion hub https://app.notion.com/p/3a71934544588133a2a8d5b602628fc5
- Secrets are in Render/Vercel env vars — retrieve via MCP if ever needed; NEVER hardcode or
  paste a connection string anywhere (not in code, not in Notion, not in chat).

## Non-negotiable engineering rules
- Channels: look up BY NAME, never fixed offset (offsets differ between cars).
- `CORE_CHANNELS` (ibt.py) is what every file MUST carry; `RAW_CHANNEL_MAP` (session.py) is what
  reaches modules. They are not the same list, and a channel in the first but not the second is
  parsed, validated and thrown away — that is how VelocityX/Y, Yaw, Alt and SteeringWheelTorque
  sat unused until 2026-08-27. Check both before concluding the data is not there.
- Stationary guard: exclude Speed <= 5 m/s from ALL Brake-vs-BrakeRaw logic
  (`proctor_parser.laps.moving_mask` — the sim forces Brake=1.0 when stopped).
- Honor SessionNum (files may hold multiple sessions) and wear_masked.
- Lap numbers repeat after resets/tows — the parser remaps reused numbers to max+1; keep it so.
- Gearboxes pass through neutral mid-shift (3→0→4) — never detect shifts by consecutive-tick ±1.
- Uploader waits for the file write to finish before uploading (size stable 5s).
- Analysis modules follow parser/ANALYSIS_CONTRACT.md: pure ParsedSession → JSON dict,
  registered explicitly in analysis/__init__.py, honesty fields in every payload.
- No route may carry telemetry bytes through Vercel: serverless request bodies cap at 4.5 MB and
  a session .ibt is 54-136 MB. The browser POSTs straight to Render. (Broken once by construction.)
- No screen may carry a measurement as a literal in its own source. Broken three times now —
  twice on desktop, once on the phone, each found only by looking at the pixels. A number a screen
  invents survives a change of session and describes the wrong run without ever looking wrong.
- MCP first, CLI fallback.

## Regression tripwire (the golden fixtures — exact filenames, in OneDrive iRacing\Telemetry)
- Long Beach `porsche718gt4_longbeach 2026-01-26 13-42-30.ibt`
  (285 vars / bufLen 1099 / 124,215 samples / wear_masked=true)
- Mugello `porsche992rgt3_mugello gp 2026-07-09 21-57-07.ibt` (287 / 1104 / 48,955 / false)
- Road Atlanta `porsche992rgt3_roadatlanta full 2026-07-16 21-19-03.ibt` (287 / 1104 / 52,458)
- Known-good Long Beach module outputs: brake ceiling **89.8%** (driver's own moving max);
  **left-foot braking detected** (median **−50 ms** signed release→brake, 77% brake-before-lift);
  **69** pedal noise spikes; pace improved 0.213s first-5→last-5 clean laps while ~31 L burned
  (measured on tick-counted lap times; laps are timed at the line since 2026-12-15, so this moves by a
  few ms. Re-measure with the fixtures and correct it here).
  Since 2026-12-16 these are asserted, not just written down: `check.KNOWN_GOOD` holds them and
  `test_golden_module_readings` checks them whenever the Long Beach file is on the machine. Change
  them in both places.
- Any new .ibt, before it goes near the app: `python -I parser/check_ibt.py "<file.ibt>"`. It reports
  the header, core channels, laps, grid, modules, JSON and the golden numbers, and exits 1 on a FAIL.
- If you change the parser or a module, RE-RUN `cd parser && python -m pytest tests -q`
  (**228 collected: 221 pass, 7 golden skip** without the .ibt fixtures on the machine) AND
  `cd web && npx vitest run` (**806 tests**). If you touch /render-service, also
  `cd render-service && PYTHONPATH=../parser python -m pytest tests -q` (**80 pass**; needs
  render-service/requirements.txt installed, psycopg included). If you touch /uploader, also
  `cd uploader && python -m pytest tests -q` (**17 pass**; needs requests and watchdog).
  If you touch a screen, CI's `web (browser smoke)` job opens every screen, panel, tab, page and session
  shape in Chromium and fails on any page error, 5xx, stuck "Reading…", empty panel or panel that scrolls sideways. It also opens
  the app on two phones and a tablet, and fails on anything past the right edge, a panel that cannot be
  scrolled to, text printed over text, or layout buttons cut off. A third test checks the address
  follows the screen and laps, and that back returns from another screen. Every step also fails on
  text under WCAG contrast (4.5:1), and a fourth test does that in each of the nine looks
  (3 themes × 3 accents, `lib/proctor/theme.ts`). To run it locally, see web/e2e/README.md (it needs a local
  Postgres).
  If these numbers move, you broke something.
  The count above was stale at "51" for five sessions — correct it here when you add tests.

## Capabilities boundary (do NOT build or promise — the data isn't there)
- Racecraft/positioning tips (no CarIdx in disk files; intent unknowable).
- Brake-temp heat map (no brake-temp channel; only line pressure).
- Tire-wear-over-race in official sessions (masked/frozen).
- "Why did you lift" — intent is not a channel. Permanent wall.
- FOV calculator is a static tool, not telemetry analysis — frame it honestly.
- Per-tire load in kg. Splitting the car's measured force between four contact patches needs
  CG height, track width and wheelbase — per-car constants, which is the whole thing the
  self-envelope thesis avoids. The WHOLE-CAR force is measured and reported in g; only the
  per-tire split is unavailable. `contact_patch.per_tire_load` says so in the payload.

## Before re-opening a settled question
Check `docs/decisions.md` first (and Notion's Decisions database for anything older, if Notion is
reachable). If it's there and Active, don't re-litigate — state the prior decision and its
rationale. Only revisit if the user explicitly wants to.

## Honesty rules (code + copy)
Observations not verdicts. Describe don't prescribe. Missing ≠ zero. Report negative results.
Limits/ideals come from the driver's own data, labelled as such.
One exception, chosen in the 2026-12 redesign (docs/redesign/round-2-answers.md): the report card
carries letter grades. A grade is ONLY a rank among the driver's own clean laps of the same session
(quickest fifth = A … slowest fifth = F), needs 5+ clean laps, and states its scale in the (i).
Card sentences still describe ("your best lap braked 6 m later"), never advise ("brake later").
A reference lap from another driver (2026-12-11) is named as theirs ("Alex's lap braked 6 m later"),
must match car and layout, is never graded, and never feeds the driver's own progress or grades.
The joined ideal lap (2026-12-12, lib/proctor/ideal.ts) can sit in slot A: the driver's own quickest
stretch of each corner, copied unchanged and joined halfway between corners, handing over between two
laps only where they were within 5 km/h of each other (2026-12-16). It is "your ideal lap",
never "your best", is never graded, keeps each stretch's own lap clock, and its joins are marked.
The limits lap (2026-12-16, lib/proctor/limits.ts) is the one MODELLED lap: built only from the
session's quickest five clean laps (the most each place saw on any of them, on the best lap's line).
It is called "limits lap", says it is a model and how many laps it is from, is never graded, never
lap A, never counts toward progress, and is never called a professional's lap or the car's limit.
