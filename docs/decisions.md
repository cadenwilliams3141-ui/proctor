# Decisions

Settled calls, newest first. Before re-opening one, read it here: if it's Active, state the decision
and its reason instead of arguing it again. Only the user re-opens a decision.

This file has been the record since 2026-12-14 (first entry below). Decisions logged before that
are in Notion's Decisions database (hub link in CLAUDE.md). The ones the build log asked to copy to
Notion are collected here instead.

Each entry: **Decision**, **Why**, and where it's explained in full.

---

## 2026-12-18 · The widened circuit draws the road only once it is surveyed · Active
- **Decision:** the whole-lap map, drawn with widths magnified, shows the measured track surface only
  where the survey has typically found at least 2 m more road than the band the driver's clean laps
  used. Until then it draws the band alone ("The road you used"). The to-scale corner view always
  draws what was found.
- **Why:** the surface is a floor (every place the sim called the car on track). With one session
  behind it, it is the driver's own line plus the grid, a formation lap and the odd wide moment.
  Magnified 9× and filled in, those became wedges that read as the track's shape (Okayama: 2.3 m found
  over a 1.8 m band). The corner view is in true metres, where the same data cannot mislead.
- **Replaces** the rule in `RacingLine.tsx` that the surface always wins on the circuit when it exists.
- Where: `line.surfaceSurvey`; build log 2026-12-18 "Bug sweep after the rig page".

## 2026-12-18 · A difference is taken between the figures as printed · Active
- **Decision:** wherever a row shows lap A, lap B and their difference, the difference is worked
  out from the two figures on the row, at the precision they are printed. 127.6 and 128.4 km/h both
  print as 128, so the difference is 0, not −1; nothing prints as "+0".
- **Why:** a difference taken before rounding argued with the two numbers beside it, and a reader
  checks a row by subtracting. Within the printed precision the row loses nothing it showed.
- Where: `traceChannels.readAt`, `focus.sooner` and `focus.more`; build log 2026-12-18 "Bug sweep
  after the rig page".

## 2026-12-18 · The Rig page gives setup figures and rig health, never driving advice · Active
- **Decision:** the Rig page works figures out from the driver's hardware and from what the file
  says the hardware did: field of view and side-screen angle (geometry, labelled static), the frame
  rate against the screen's refresh rate, the force at the hands (rated torque over the max-force
  setting), what the brake measures. Rig health reads the file for faults a rig or PC causes:
  frame-rate dips and where they repeat, one-tick sensor jumps, a throttle that never reads full,
  gaps in the record, latency spikes, CPU and GPU load. None of it says how to drive.
- **The catalogue names its sources.** Each product's figures come from dated buying guides
  listed on the page; a figure from no source is marked unchecked. Makers rate torque and force
  their own ways, which the page says wherever it uses them.
- **The drawing follows the product only where a figure exists.** A rim, screens and pedals are
  drawn to the catalogue's sizes; a wheel base by torque class, since no source gives housing sizes.
  Without the figures the generic part stays.
- **Rig channels are optional.** Nine channels (SessionTime, ThrottleRaw, CpuUsageFG/BG, GpuUsage,
  ChanLatency, ChanAvgLatency, ChanQuality, SteeringWheelMaxForceNm) go in `OPTIONAL_CHANNEL_MAP`.
  A file without one gets the reason, not a zero; latency that reads zero all session is an offline
  session, "missing, not zero".
- **Input lag is not measured.** USB polling and a base's filtering are a few milliseconds, finer
  than the file's 16.7 ms tick; the page says so rather than guessing.
- **Why:** the driver asked for suggestions and for hardware faults found in the data. Setup is
  about equipment, so it sits apart from the coaching, which stays observations about the driving.
- **Explained in:** `lib/proctor/rigAdvice.ts`, `lib/proctor/rigDraw.ts`,
  `parser/proctor_parser/analysis/rig_health.py`; build log 2026-12-18.

## 2026-12-18 · Shift points are measured against the rev ceiling; the file's redline is checked · Active
- **Decision:** a shift is reported as a share of the most the engine turned under power that
  session (the 99.9th percentile of moving ticks at 90%+ throttle). The file's `DriverCarRedLine` is
  used only when the engine never ran more than 5% past it under power; otherwise it is kept,
  marked not used, and the reason given. The car's shift-light points are read from the file and
  each gear's typical shift is given against them.
- **Why:** the GT4's files say 6,500 rpm and its engine turns to 7,800; "118% of redline" described
  the file, not the driving. The rev ceiling comes from the driver's own data, which is the
  thesis. Off-throttle ticks are excluded because a missed downshift can spin past the limiter.
- **Explained in:** `analysis/shift_analysis.py`'s docstring; build log 2026-12-18.

## 2026-12-18 · Analysis page: channels on the map, math channels in the browser, slip and suspension as optional data · Active
- **Decision:** MoTeC-style work goes on a sixth Lap page, Analysis (the driver's pick over a
  panel or a separate screen). Its spine is the track map coloured by one chosen channel, with
  the channel's strip along the lap under it. The driver's picks for depth: wheel slip as a
  channel, dampers and ride height, and math channels. Accents stay Violet, Blue, Magenta.
- **Math channels live in the browser.** The formula is read by a small parser of our own
  (numbers, the lap's channels, operators, seven functions), never `eval` or `new Function`, so a
  formula cannot run code; names are looked up with `Object.hasOwn`. They are kept in
  localStorage, not the database: they are the driver's own lens, and Proctor has no accounts.
  A channel the lap lacks makes the result missing (NaN), never zero.
- **Slip and ride height are optional grid columns.** NULL where there is nothing to say (a
  stopped car's slip ratio, a file without ride height), never 0; a session read before
  2026-12-18 carries none, and the page says to upload it again rather than drawing a flat line.
  Slip keeps each slice's value furthest from zero, so a lock-up survives the 1000-point grid.
- **Bump is read from the file, not assumed.** iRacing does not document the sign of
  `shockVel`. Where the corner's ride height falls as the shock moves one way (|r| ≥ 0.5), that
  way is bump; otherwise the sides are named + and − and the payload says so.
- **What it is not:** no setup verdicts. A damper histogram's shape is the car, the track and the
  driver together; the page describes it and names no right shape. No per-tire load (still the
  capabilities boundary).
- **Explained in:** build log 2026-12-18 (Analysis page); `analysis/suspension.py`'s docstring;
  `lib/proctor/mathChannels.ts`. The page bar gains Analysis after Grip; key 6 opens it.

## 2026-12-18 · Looks: three themes, three accents, and a floor under every text colour · Active
- **Decision:** A Look button in the top bar picks a theme (Nocturne, the dark default; Carbon, a
  neutral near-black; Daylight, light) and an accent (Violet, the default; Blue; Magenta). The
  choice is kept in the browser (`proctor.look`) and applied by a script in the page head before
  anything paints. Lap A takes the accent's 400 step. All colours live in `web/lib/proctor/theme.ts`;
  `channels.ts` refills `CH`, `TEXT` and `INK` when the look changes, and the app redraws.
- **Text floor:** muted text is the text colour at a strength (`dim(45)`, `textInk(.3)`), and
  under about 58% it failed 4.5:1 on the raised panels: 157 pieces of text on real sessions in the
  old look. Every text strength now goes through `legibleAt(pct, floor)`: 70% and over unchanged,
  26–69% lifted onto the band from the theme's floor to 70% (order kept), anything SVG text asks
  for under 26% lifted to the floor. Floors: Nocturne 60, Carbon 56, Daylight 66 (what 4.5:1 on
  the hovered row needs, plus 2). Fills and lines under 26% are untouched. In CSS this is
  `var(--t-N)`; a test fails on a raw `color: color-mix(… N%)` between 26 and 69.
- **Data colours:** the dark themes keep the old lap B, loss, gain and warn exactly. Loss as text
  is a lighter red (`TEXT.loss`, #fb8276): the line keeps #e0685e, because lightening it brings
  loss and gain within ΔE 4.5 of each other for deuteranopes. Daylight has its own set, with darker
  text versions of lap B and gain.
- **Why not Cyan, Rose or Green:** every cyan that passes contrast sits within ΔE 12 of the gain
  green (7.4 for colour-blind readers in Daylight), and lap A is drawn over gain and loss. Rose
  fails against gain for deuteranopes (ΔE 3.5–6.1). Red, orange, green and yellow are the data
  colours. Magenta (hue 330) was the only third hue clearing every pair in both schemes.
- **Known and kept:** lap B and warn amber are close for colour-blind readers (ΔE 3.0 dark, 2.5
  light), as they were before; they rarely share a chart. Gain and lap B are 4.7 for protanopes in
  the dark themes. The test pins the first so a change is noticed.
- **Checked by:** `theme.test.ts` (every look: text on bg, panel and hovered rows; links, chips,
  buttons; colour-blind separation of the pairs drawn together; the stylesheet's default equal to
  theme.ts; no colour frozen in a module-level constant) and the browser smoke, which fails on any
  text under WCAG contrast at every step and walks all nine looks.
- **More:** build log, "Looks".

## 2026-12-18 · Every clean lap at a corner, quickest third against slowest third · Active
- **Decision:** With a corner focused, a chip on a page ("Every clean lap · N") draws every clean
  lap's trace through that corner, thin and under laps A and B, shaded from quicker (green) to
  slower (red) by its time through the corner (braking + mid + exit, as the card counts it). The
  gap lane is restarted at the corner's start so each line is that lap's own gain or loss there.
  Each lap's slowest point is a square on the speed lane and its brake point a dot on the brake
  lane. Under the traces, a table gives the quickest third's, the slowest third's and all laps'
  middle value for brake point, lift, slowest point, throttle back on, flat out and exit speed, with
  their range. One sentence names the readings that set the quick third apart: a reading counts only
  when the two thirds differ by at least 5 m (or 2 km/h) AND by at least 0.6 of how much the
  middle half of the laps vary in it. When none does, it says so.
- **Why:** Chosen by the driver from the coach mockups. Lap A against lap B is one comparison; the
  question at a corner is what the driver does on the laps that are quicker there. Comparing thirds
  of the same session needs no model and no other driver, and a difference smaller than the laps'
  own scatter is not shown as a pattern.
- **Honesty:** thirds need 6 clean laps through the corner; with fewer it says how many there are.
  The floors and the spread rule are shown in the (i) from the constants (`MIN_FOR_THIRDS`,
  `NOTICE_METRES`, `SEPARATE_KMH`, `SEPARATE_SPREAD` in `web/lib/proctor/everyLap.ts`).
- **More:** build log, "Every lap at a corner, sectors, setup, export".

## 2026-12-18 · Sector times come from iRacing's own split points, else labelled thirds · Active
- **Decision:** The parser keeps the track's sector start points (`SplitTimeInfo`, the
  `sectors` module). The laps list has a "Lap | Sectors" switch: each lap's sector times, read off
  its own lap clock (`elapsed_s`) at those points, the best of each among clean laps, and "added up"
  (the sum of the bests, named as a sum, not as a lap). Only laps run line to line get sectors;
  flagged laps show theirs but never set a best. A session read before the parser kept split points,
  or a file without them, is split in thirds of the lap and says so.
- **Why:** Chosen by the driver from the coach mockups ("Sector times", the smaller list). iRacing's
  own sectors are the ones the driver sees in the sim.
- **More:** build log; `parser/proctor_parser/analysis/sectors.py`, `web/lib/proctor/sectors.ts`.

## 2026-12-18 · Car setup: the garage's text, compared as text with the last session in the car · Active
- **Decision:** The parser keeps the car's setup from the file's session info (`car_setup` module):
  every setting as the garage writes it, in the file's order, with the setup's name and whether it
  was changed from the saved file. Readings the garage shows but the driver does not set (keys
  starting `Last`, `TreadRemaining`, `UpdateCount`) are left out. A Car setup panel lists the
  changes since the driver's most recent earlier session in the same car with a setup (the same
  layout first), or the whole setup. Values are compared as text (spaces evened out), never
  converted or judged.
- **Why:** Chosen by the driver from the coach mockups ("Setup sheet changes"). Whether a change
  helped is the lap times' question; the panel only says what changed.
- **Honesty:** the setup is the one the file last recorded: a change in the pits mid-session shows
  only as its final state, and the panel's caveat says so. Sessions read before this round say
  "read before Proctor kept car setups" until they are read again.
- **More:** build log; `parser/proctor_parser/analysis/car_setup.py`, `web/lib/proctor/setup.ts`,
  `setupBefore` in `web/lib/proctor/server/queries.ts`.

## 2026-12-18 · Export: a print sheet to save as PDF, and CSV files · Active
- **Decision:** An Export button on the Lap screen's page bar opens a one-page sheet of the two
  laps: the card's lead and phase split, each pillar's line and grade, corner by corner, sectors,
  and the setup changes. "Save as PDF" uses the browser's own print. "Corners CSV" and "Sectors CSV"
  download the same figures with units in the headers. A CSV field that a spreadsheet would read as
  a formula (`=`, `+`, `@`, or `-` not starting a number) is prefixed with `'`.
- **Why:** Chosen by the driver from the coach mockups ("Export to send"), to send a session to a
  coach or a team-mate. Printing in the browser needs no PDF library and no server; nothing passes
  through Vercel but the page.
- **More:** build log; `web/lib/proctor/export.ts`, `web/components/proctor/lap/ExportSheet.tsx`.

## 2026-12-18 · Lap review opens on the report card · Active
- **Decision:** The Lap review layout (the default) is the report card on the left, at full height
  and a little over half the width, with Where time went above the laps on the right. The corners
  that cost the most sit at the top of the card, not on the map. A layout kept in the browser that is
  exactly the old map-first Lap review opens as the new one; one the driver changed is kept.
- **Why:** Chosen by the driver from four drawn options after the UI walk. The map took two-thirds
  of the screen and the card was cut off after three of its five rows, so the first thing a session
  showed was a picture, and the numbers needed a scroll.
- **Replaces:** the map-first arrangement of Lap review (`OLD_PRESETS` in `web/lib/proctor/workspace.ts`).
- **More:** build log, "Corner focus and a card-first screen".

## 2026-12-18 · Corner focus: pick a corner once and every view follows · Active
- **Decision:** A corner picked anywhere (a costly-corner chip, a corner number on the map, the focus
  bar's list) is the Lap screen's focus. The map frames it, the whole-lap traces zoom to it, the card
  shows that corner alone (each phase's time, one sentence, and both laps' brake point, slowest
  speed, most lock, throttle back on, flat out, exit speed, line and slips side by side, with B's
  difference in words), the laps list times each lap through it, and the pages open on it. `[` and `]`
  (or ←/→ while focused, or the focus bar's arrows) step corner to corner; Esc or "Whole lap" goes
  back. The focus holds across laps and pages, and a new session clears it.
- **Why:** Chosen by the driver as the way round the screen. Each view had its own corner picker,
  so looking at one corner meant picking it three times.
- **Honesty:** every figure is read off the two laps' corner readings (`cornerFocus` in
  `web/lib/proctor/focus.ts`); slips are shown only when both laps' counts are complete.
- **More:** build log, "Corner focus and a card-first screen".

## 2026-12-18 · A phone opens on the first panel; the rest fold to their headers · Active
- **Decision:** On the stacked (phone) workspace, the first panel in the layout is open and every
  other panel is its header alone, with a chevron. Tapping a header opens or shuts it. A shut panel
  draws nothing. What is opened holds while the app is open, across pages and sessions, and is not
  kept in the browser. A panel added from the Panels menu, or pointed at from elsewhere, opens.
- **Why:** Chosen by the driver: the phone is a quick look between stints, so it should lead with
  the lap time, the gap, the costly corners and the card rows, with the map and traces a tap away.
- **Replaces in part:** "Phones stack the Lap panels" (2026-12-17), where every stacked panel was open.
- **More:** build log, "Corner focus and a card-first screen".

---

## 2026-12-18 · A session opens on its quickest clean lap against its typical clean lap · Active
- **Decision:** With two or more clean laps, lap A is the quickest and lap B is the session's typical
  clean lap: the middle one when the clean laps are put in time order, the slower of the two middles
  when their number is even (`typicalLap` in `web/lib/proctor/opening.ts`). With two clean laps that
  is the other one. Ties in time go to the earlier lap. Sessions with fewer clean laps open as before.
- **Why:** Chosen by the driver after the usability walk. The slowest clean lap is the one most
  likely to be the start, traffic or a moment: Road Atlanta (session 43) opened on lap 3, 8.4 s off
  with every pillar graded F, while 22 other clean laps were within 2.4 s of the best. The typical
  lap is the gap the driver usually had, which is what the card is for. "Since last session" already
  reads the typical lap for the same reason.
- **Replaces:** the first bullet of "A session short of clean laps opens on its complete laps"
  (2026-12-17), which kept the quickest-against-slowest pairing.
- **More:** build log, "Easier to pick up".

## 2026-12-18 · A first visit opens on the laps; the rig setup is an invitation · Active
- **Decision:** A plain first visit, on any browser or phone, opens on the newest session's Lap
  screen. The guided rig setup runs only when asked: the "Build your rig" button in a one-line
  invitation at the top of the Rig screen, which stays until the setup has been through once
  (finished, skipped or left), or `?setup=1`. Finishing it stays on the Rig screen.
- **Why:** Chosen by the driver after the usability walk. A first visit opened on a questionnaire
  about the rig, so the first thing Proctor showed was not telemetry. It came back on every new
  browser or phone, since the cookie that remembers it is per browser.
- **Replaces:** the first-visit setup, decided before the repo was the record (Notion), as described
  in `web/lib/setup.ts` until today.
- **More:** build log, "Easier to pick up"; `web/lib/setup.ts`.

## 2026-12-18 · Layouts are named for what they are for; a Progress layout · Superseded in part (2026-12-18: Progress also holds Car setup)
- **Decision:** The Lap screen's starting layouts are Lap review, Inputs, Road and line, and
  Progress (ids unchanged: track, traces, road, progress). Progress holds Progress here, Since last
  session, Corner history and Consistency, a quarter each. (Since the setup round: those four take
  two-thirds of the width and Car setup the last third, at full height. A kept layout that is
  exactly the four-panel Progress opens as the new one.) Below 900 px wide the layouts are one
  picker (a `<select>`) instead of buttons. A layout the driver saved under what is now a layout's
  name is kept as "<name> (yours)".
- **Why:** Chosen by the driver after the usability walk. "Track first", "Traces first" and "Road
  first" said where a panel went, not why to pick one. Eight of the eleven panels were reachable only
  through the Panels menu, so the four that look across sessions were found only by reading it.
  Four buttons did not fit a phone's top bar (229 px of buttons in 157 px on the small phone).
- **More:** build log, "Easier to pick up"; `web/lib/proctor/workspace.ts`.

## 2026-12-18 · "Progress here" reads stored lap times, your own sessions only · Superseded in part (2026-12-18: it is in the Progress layout, above)
- **Decision:** A Lap-screen panel lists each of the driver's sessions in the same car on the same
  layout, this one included, by its quickest clean lap, with every clean lap behind it and their
  middle half. It uses the lap times stored when each session was read in, so a session on another
  grid still counts. A clean lap is the one the rest of the app uses (valid, not an out lap, not
  flagged) with its trace stored, so every point can be opened as lap A. Reference laps from other
  drivers are left out. The sentence names the quickest session and the margin in seconds, and the
  session before this one; it says nothing about why. Not in a preset: it is in the Panels menu.
- **Why:** The first gap from the Delta comparison (docs/coaching/delta-teardown.md, part three).
  The numbers were already stored, so nothing is measured twice. Keeping references out keeps it the
  driver against themselves.
- **More:** build log, "Progress here"; `web/lib/proctor/progress.ts`.

## 2026-12-18 · The Anatomy car wears a white, red and black livery · Active
- **Decision:** A factory-works look in colours only. The body is white, with a red band round the nose
  and along both sides and a black lower body. The aero is carbon, so it reads black. No badges, maker
  names, numbers or logos, as before. The windscreen and rear window are a little wider, so the pillars
  beside them are thinner, as on the 911.
- **Why:** The driver asked for the car to read more as a Porsche and picked this livery from three.
  The plain blue read as no car in particular.
- **Supersedes:** the "plain livery" part of 2026-12-12 (the car follows the 911 GT3 R). The rest of
  that entry stands.
- **More:** build log, "The Anatomy car's livery"; `tools/car-model/README.md`, "The livery".

## 2026-12-18 · Each pillar has a MoTeC-style page; the overview keeps the panels · Active

**Decision.**
- The Lap screen has a page bar: **Overview**, then **Braking, Steering, Throttle, Line, Grip**. The
  overview is the workspace of panels as before. Each pillar's page is traces against distance in the
  style of MoTeC: the time gap across the top, then the page's own input and speed, laps A and B laid
  over each other, one cursor shared with every other view, corners shaded behind.
- Each page opens on its own input and speed (Braking: brake pedal; Steering: steering; Throttle:
  throttle; Line: the line's sideways gap, B against A; Grip: total g). The Channels menu adds speed,
  throttle, brake pedal, brake applied, ABS, steering, gear, RPM, lateral, long and total g, line
  and surface. The page's own input cannot be removed. The list is kept per page in this browser.
- A channel a lap does not record is named as missing, with why, and never drawn as zero: no ABS
  channel, revs that read zero all lap, laps stored before the surface was kept, a file with one
  brake channel (drawn once, as the pedal).
- A table under the traces reads every shown channel at the cursor for A and B, and B − A. The time
  gap and the line read in words ("0.12 s behind", "1.2 m left").
- Drag across the traces to zoom, as in MoTeC; double-click or "Whole lap" to zoom out; scroll to
  zoom about the pointer. Once zoomed, **Read this stretch** gives the written reading of what is on
  screen (the same reading as the Whole lap panel's highlight). Zoomed in, the time gap and the line
  are scaled to what is on screen; everything else keeps its whole-lap scale.
- The Line page keeps the circuit and the corner at true scale beside its traces; the Grip page the
  G-circle and the slip list.
- A report-card line opens its pillar's page zoomed on its corner. The keys 0 to 5 pick the page. A
  page is a step back undoes (`?page=`).
- The presets leave out the **Corner by corner** tabs. The panel stays in the Panels menu, so its
  corner numbers and session readings are one click away. A layout kept in the browser that is
  exactly an old preset opens as the new one; one the driver changed is kept as it is.

**Why.** Caden asked for one overview, then a page per part of driving to dig into, styled on MoTeC,
built on one input with more to add (2026-12-18). His answers: traces only on the pages; the map and
G-circle kept beside the Line and Grip traces; each page opens on its input and speed; drag zooms and
a button reads the stretch.

**Supersedes** the Corner by corner tabs as the place each pillar opens (2026-12 redesign, "five
tabs"): the card, the car and the keys open the pages now. The tabs panel itself is unchanged.

---

## 2026-12-18 · A spin is joined with a smooth curve; every lap's line is drawn as a curve · Active

**Decision.**
- A turn sharper than 55° from one grid step to the next is a spin, not driving. `checkLine` replaces
  the points from 3 before it to 3 after with one cubic Hermite curve. The curve leaves the last kept
  point along the line the car drove in on, and meets the first kept point along the line it left on.
  The joined points are marked **stall** (code 5): drawn dotted, never measured, and left out of the
  road model, the groove band, the cross-section and the kerb and white-line marks.
- Where a lap has its own clock (`elapsed_s`), the join also takes in every step the clock stalled
  over next to the turn. A stalled step took over 5× the steps around it AND 0.75 s more. A stalled
  clock alone moves nothing: a car crawling on a straight was where its positions say.
- A long step (a cut) inside a spin goes into the join. Where there is no turn, a cut is still a
  dotted straight line.
- Every lap's line, and the road's edges and kerbs, are drawn as a centripetal Catmull–Rom curve
  through the recorded points (`geometry.smoothPiece`). The curve passes through every point and never
  loops between two.
- A lap stored at single precision (before 2026-12-11) is eased off its 0.4 × 0.7 m staircase for
  drawing only (`trackView.easeGrid`), never more than half a grid step from where the file has it.

**Why.** Caden saw his car jump at Miami T5 (session 47, lap 3). Lap distance moved 5 m while the
clock ran 7.7 s, so three grid points sit on the spin and the line turned 98° in one step. Over all
185 stored laps (2026-12-18), no clean lap turned more than 46° in a step. The worst, Okayama, was
single-precision noise. Every lap that turned more (65° to 139°) spun or stopped there, and the rule
joins exactly those nine laps. Drawn as straight lines, even a clean lap's corners showed a vertex at
every point once zoomed in.

**Supersedes in part** the 2026-12-17 rule that only a spike is moved: a spin is now moved too, and
marked the same way.

**Where.** docs/redesign/build-log.md, 2026-12-18; the header of web/lib/proctor/lineCheck.ts.

---

## 2026-12-17 · The address carries the screen, tab, session and laps · Active

**Decision.**
- The address reads and writes `?screen`, `?tab`, `?session`, `?a`, `?b` and `?vs` (`ideal`, or
  `41-5` for lap 5 of session 41). Defaults are left out, so a plain visit keeps a plain address and
  still opens the newest session.
- Laps are written only once they differ from the pair the session opens on, and always with the
  session they belong to. Laps in an address with no session are ignored.
- A new screen or session is a history step (back undoes it). A new tab or lap replaces the entry,
  so back does not step through every lap clicked.
- The rules are pure functions in `web/lib/proctor/address.ts`; the store writes, the server page
  reads for the first render.

**Why.** Back left the app, a reload lost the laps being compared, and a link could not point at a
session. Writing a lap number without its session would let a link land on a different session's
laps of the same numbers after a new file arrives, so the two always travel together.

**Where.** docs/redesign/build-log.md, 2026-12-17 (later); the header of
web/lib/proctor/address.ts.

---

## 2026-12-17 · A session short of clean laps opens on its complete laps · Superseded in part (2026-12-18: two or more clean laps open on the typical one, above)

**Decision.**
- Two or more clean laps: unchanged. The session opens on the quickest clean lap against the slowest
  other clean lap.
- One clean lap: it is lap A, against the quickest other **complete** lap: timed, not an out or in
  lap, with a stored trace. It may be flagged.
- No clean lap: the two quickest complete laps.
- No complete lap at all: the screen says so ("No complete lap") and why. With only one complete
  lap, it offers the session's other recorded laps (out laps, partial laps) as buttons to compare
  against.
- A flagged lap seated this way is still flagged. One line above everything says which laps are
  left out, why, and that they never count toward the best lap, the grades, the ideal lap or the
  limits lap. Two laps seated because none is clean share one line.
- The rule is `openingLaps` in `web/lib/proctor/opening.ts`. The store seats it, and readiness
  reads it.

**Why.** Six of the 17 stored sessions opened on a blank Lap screen. Road America's five complete
laps were all flagged for an off-track, so none of them could be looked at. Navarra's one clean lap
said "pick a second lap from the rail", but the rail was not on screen. Being flagged keeps a lap out
of everything that ranks or models the driver. It never meant the driver could not look at the lap.
Picking a flagged lap by hand was already allowed and labelled. This only stops the screen opening
on nothing.

**Where.** docs/redesign/build-log.md, 2026-12-17 (bug sweep); the header of
web/lib/proctor/opening.ts.

---

## 2026-12-17 · A lap's line is checked for jumps when it is read; only a spike is moved · Superseded in part (2026-12-18: spins are joined too)

**Decision.**
- Every lap the web reads from the store goes through `checkLine` (`lib/proctor/lineCheck.ts`)
  in `toTrace`. It marks four faults per grid point in `Trace.line_faults`:
  - **no fix**: (0, 0), not finite, or over 25 km from the lap's middle;
  - **held**: the parser's fill at either end of a partial lap;
  - **spike**: one to three points thrown off the line and straight back;
  - **cut**: one step far longer than the steps around it.
- A step is a jump when it is over 3× the typical step around it (the median of the 3rd to 10th
  steps either side) AND at least 5 m longer than it. The threshold is the lap's own steps, never a
  fixed distance.
- Only a spike is repaired: put back on the straight between the measured points either side, and
  still marked, so nothing measures it. A cut is left as it is and drawn dashed ("not recorded"):
  both ends are real, but the path between is not in the file. No-fix and held points are not drawn.
- Nothing measures a point that is not measured: the sideways gap (`sidewaysSeries`) and the
  position-grid check skip them. The joined ideal lap keeps each stretch's own marks.
- The parser reads latitude and longitude only from ticks with a fix (`laps.position_fix`), so the
  zeros before the first fix are no longer blended into it.

**Why.** Caden saw jumps in the racing line. Over all 185 stored laps (2026-12-17) there were four
causes. One is the Miami out lap, drawn in from the Gulf of Guinea at 148 km a grid point. Another
is a 13 m spike on Miami lap 3, a clean lap. The rule flagged that one clean lap, and cuts only on
laps already marked out or anomalous, plus the end-to-start step of eight laps whose ends do not
meet. Smoothing the whole line would have moved real driving to hide four bad points. A fixed
metre threshold fails both ways: grid steps run from 2 m to 7 m between circuits. Checking at read
time fixes every stored session at once, with no re-ingest. The parser change stops new files
needing the no-fix rule; old sessions keep it.

**Where.** docs/redesign/build-log.md, 2026-12-17 (racing-line jumps); the header of
web/lib/proctor/lineCheck.ts.

---

## 2026-12-17 · Phones stack the Lap panels; the smoke checks phone and tablet · Superseded in part (2026-12-18: the panels after the first fold to their headers, above)

**Decision.**
- When the Lap workspace is under 640 px wide, its panels stack in one scrolling column, in their
  layout's order (top to bottom, then left to right). Each panel keeps a height from its layout,
  between 220 px and 90% of the workspace's height (`stackLayout`, lib/proctor/workspace.ts). Dragging and
  resizing are off there. At 640 px and wider, the grid is unchanged, so a portrait tablet (768)
  keeps it.
- The report card's rows follow the card's own width (a container query), not the window's: under
  400 px each row puts its sentence on a second line.
- Under 720 px of window the top bar wraps onto two lines.
- The browser smoke test also opens two phones (iPhone 13 and the 320-wide iPhone SE) and a
  768 × 1024 tablet. It fails on anything past the right edge, a panel out of scrolling reach, a
  menu off the screen, or text printed over text.
- `web/scripts/responsive-sweep.mjs` is retired. Its one check the smoke lacked (nothing past the
  right edge without a scroll box) moved into the smoke.

**Why.** The phone layout was broken, and nothing in CI looked at it:
- the grid squeezed twelve columns into 390 px, so the map was a dot and the card's numbers overlapped;
- the screen could not scroll, so every panel below the first two was out of reach.

A one-column stack is what a phone can show. Basing it on the workspace's width rather than the
device keeps a narrow desktop window working the same way. The sweep needed bundles captured by
hand, and still set a "tier" the app dropped in the redesign; the smoke runs on every push with no
capture step.

**Where.** docs/redesign/build-log.md, 2026-12-17 (phone and tablet); web/e2e/README.md.

---

## 2026-12-17 · A browser smoke test runs in CI, on the real routes · Active

**Decision.** Every push opens the production build in Chromium and walks every screen, Lap panel,
tab and fixture session (`web/e2e/`).
- The sessions go through the real ingest into a Postgres service container.
- The app's own route handlers answer the browser, reading that database through a `pg` shim aliased
  in for `@/lib/db`, in the smoke config only.
- Playwright and `pg` are in `web/e2e/package.json`, not the app's.

**Why.** Screens have shipped green and broken more than once, found only by looking (CLAUDE.md).
Hand-written JSON would skip the seam where absent modules are handled, and captured bundles go stale.
Running the real handlers keeps both honest without changing the production driver. Making the app
speak two drivers was rejected earlier, for the same reason (now in web/e2e/README.md). Keeping
Playwright out of web/package.json follows responsive-sweep.mjs's choice (that script was retired
the same day, see above): the app's install stays free of test tools.

---

## 2026-12-16 · "Since last session" reads the typical lap, not the best · Active

**Decision.** The "did it help" view compares the session before this one (same car, same layout)
with this one, at the corners where the *typical* lap lost most last time.
- Typical is the median of clean laps through a corner (it needs 3).
- Lost is typical minus the quickest lap through that corner that day.
- It lists up to 3 such corners (at least 0.02 s each), and shows the typical and quickest change at
  each.

**Why.** A best lap moves by luck as much as by learning. The median clean lap is what a driver
does every lap, so a corner fixed by practice shows there first. Reading both sessions through this
session's corners keeps it one driver against themselves at the same places. It reports what
changed and never claims the card caused it: setup, track and weather move these too, and the (i)
says so. Explained in `lib/proctor/since.ts` and the build log (2026-12-16, later).

---

## 2026-12-16 · Declutter: one (i) per block, not per row · Active

**Decision.** The report card keeps one (i) for the pillar lines (the grade scale plus how each
line is measured) and one for the ideal and limits laps together. The per-row (i)s and chevrons are
gone, and "Went well" shows only when a corner went well.

**Why.** Seven icons on one card read as noise, and the chevrons repeated the row's own click. The
fine print is unchanged, one click away. The grade scale still sits in the (i) beside the grades,
as the 2026-12 redesign requires.

---

## 2026-12-16 · "Your limits lap": the first modelled lap, labelled as one · Active

**Decision.** The card shows a second number under the ideal lap: "Limits lap", a model built only
from the session's quickest five clean laps.
- At each place on the lap it allows the most sideways force, braking and drive any of those laps
  used there. Sideways force goes through a 5-sample running median and drive and braking through a
  9-sample one, so a kerb strike or a bump is not grip.
- Braking and drive are read from the speed trace (v·dv/ds), so the hill is in them. They are carried
  to other speeds along the driver's own braking and full-throttle curves.
- It drives the best lap's line (curvature from the best lap's own sideways force, through the same
  median) as fast as those limits allow: a quasi-steady-state forward and backward pass. Its time is
  scaled by the factor that turns the best lap's speed and path into its recorded time.
- It needs two clean laps and uses at most five, and says how many. It is never graded, never lap A,
  never counts toward progress, and is never called a professional's lap or the car's limit.
- Where it shows: the card line with an (i); a dashed speed line behind a "Limits lap" chip in the
  whole-lap traces; a "limits lap" column in the Grip tab's per-corner table (time found, and how
  much faster at the corner's slowest point).

**Why.** It is option B of docs/coaching/pro-ideal-lap.md, which the driver chose. Measured on eight
sessions (six tracks, seven cars): 0.65–1.52% under the best lap, never under the best lap's speed
anywhere, at or under the joined ideal lap of the same laps in all eight. The proposal counted a
limit only when two laps reached it. As built, that put the limits lap behind the joined ideal in
four of eight sessions, and a "limits lap" slower than the "ideal lap" reads as a fault. The joined
ideal already takes a corner from one lap, so one lap is enough here too; the running median does
the job the second lap was for. Five laps, not all of them: the model grows with the laps it is
built from (Road Atlanta, 24 laps: 0.83% from five, 2.06% from all), so without a cap it would not
compare between sessions.

**More.** web/lib/proctor/limits.ts header; docs/coaching/pro-ideal-lap.md, "Built"; build log
2026-12-16.

---

## 2026-12-16 · The joined ideal lap hands over only where two laps were within 5 km/h · Active

**Decision.** The joined ideal lap still takes each corner whole from one clean lap and joins them
halfway between corners. It now hands over from one lap to another only where the two laps were
within 5 km/h of each other at the join. Of the joinable choices it takes the quickest in total
(a dynamic programme round the lap, closing the loop at the line). Replaces the 2026-12-12 entry,
which joined any two laps.

**Why.** Measured 2026-12-15 on eight sessions: joins stepped by up to 16.3 km/h (VIR), a lap no car
could drive. At 5 km/h every such step goes and the cost is 0.000–0.072 s; the largest step left is
4.2 km/h. The driver chose it ("build both", 2026-12-16).

**More.** web/lib/proctor/card.ts `idealLap` and `JOIN_KMH`; docs/coaching/pro-ideal-lap.md, "A's
seams"; build log 2026-12-16.

---

## 2026-12-16 · A corner neither lap braked for is read by its lift · Active

**Decision.** When neither lap in a comparison braked for a corner, the report card reads the
throttle lift instead of a brake run.
- The lift is the run around each lap's deepest let-up before the turn, read on 1 − throttle at the
  brake run's own levels (under 90%, held under 95%).
- It is the corner's "braking" phase: from the first lap's lift to where lap A is back on full
  throttle.
- The Braking tab shows the lift point, the least throttle and the throttle trace.
- The sentences are "stayed flat through", "lifted N m later into" and "kept N% more throttle
  through". "Stayed flat" needs lap A never under 90% anywhere in the corner.

**Why.** Lift corners came in with 2026-12-15's corners entry (Road America's Carousel, Mugello's
first Arrabbiata). Their only control input is the throttle, but the card treated them as corners
with no braking zone and counted the lift's time as mid-corner. The deepest lift is the reading, not
the nearest one: on Mugello a lap that lifted right off, went back to full and eased again before the
apex was reported as lifting 69 m later than the best lap, when both lifted at the same place.

**More.** docs/redesign/build-log.md, 2026-12-16. web/lib/proctor/card.ts `liftRun`.

---

## 2026-12-15 · Corners come from the reference lap's speed, throttle and line · Active
- **Decision:** A corner is found on the reference lap: a dip in its speed deep against both sides
  (3 m/s), or a dip braked into and left flat out (95% of the lap's own top throttle) however soon the
  next corner comes, or a bend its line turned through (tighter than 250 m for 40 m) that it lifted
  for and was back on the throttle before the next corner (`"kind": "lift"`, apex where the line is
  tightest, speed read there). A corner ends where its line runs straight for 40 m, or where speed is
  back to 90%, whichever is first; a lift later in its own bend runs it on to where the line
  straightens, unless that stretch is longer than the corner. Every module asks with the same channels.
- **Why:** Corners frame every per-corner number. Ended by speed alone, a slow corner onto a straight
  ran hundreds of metres down it (exit speed read near top speed); a corner left flat out vanished into
  the next; a sweeper taken on half throttle with speed rising (the Carousel) was in no corner and its
  time went to the straights. Throttle and line are the driver's own channels from the same lap, so
  the corners stay the ones this driver's driving made, with no track survey and no per-car constant.
- **More:** build log, "Corners: where they end, and the ones speed could not see";
  `parser/proctor_parser/analysis/corners.py` header; `parser/tests/test_corners.py`.

## 2026-12-15 · Kerbs, the white line and trips off the track come from the sim's surface flags · Active
- **Decision:** The Road panel draws kerbs, white-line crossings and trips off the track only from
  what the sim said was under the middle of the car: TrackSurfaceMaterial (kerb 11-14, paint 9-10)
  while on track, and TrackSurface off track. The parser keeps one code per grid point of every lap
  (`lap_traces.surface`, migration 009). A kerb is drawn where a car's middle rode one, 1 m wide in
  1.5 m blocks (assumed: the data has no kerb width). A crossing of the paint counts as the white line
  only within 2.5 m of an edge and away from the start line. Trips off the track are track_edges'
  excursions, at the lap's own line; untimed laps are left out. The (i) says that a wheel on a kerb
  with the middle of the car still on the road is not in the data.
- **Why:** The user asked for accurate track limits. The sim's own flags are a measurement; anything
  more (where the kerb ends, which wheel was on it) would be a guess drawn as fact. The middle of the
  car is the only point the sim reports, so the panel says that is what it shows. Excursions were
  already stored, so marks work on today's data; kerbs need a re-ingest.
- **More:** build log, "Kerbs, the white line and trips off the track, on the road";
  `parser/proctor_parser/laps.py` (`grid_surface`); `web/lib/proctor/trackView.ts` (`surfaceMarks`).

## 2026-12-15 · The Road panel draws an assumed road, and says which parts · Active
- **Decision:** The Road panel draws the track's edges from the driver's own files only. Measured:
  where the session's clean laps' cars reached, a car's width wide (1 m either side of the reference
  point, assumed), widened by the stored boundary (the sim's on-track flag over every lap of every
  session here) only up to 1.5 m and only along stretches where it agrees. Assumed: a road 12 m
  wide, placed where a line touches the edges (outside before a bend, inside at the apex, outside
  after), smoothed. An edge is drawn solid where a clean lap's car reached it and dashed where it is
  assumed, and the (i) gives both shares and the known limit: a chicane taken straight can be several
  metres out. The Line tab keeps its measured-only drawing, with gaps where nothing was measured.
  Lap and corner views turn to fill the panel unless the driver asks for north up. The replay runs
  each lap on its own clock from a level start.
- **Why:** The user asked for accurate edges and allowed assumptions that make them smoother. A drawn
  edge that looks measured but is not would break "describe, don't invent", so the assumption is
  allowed only where it is labelled where it is drawn. 1.5 m keeps a tow or an infield crossing out of
  the road. The replay uses each lap's own clock because the gap between the cars is then the time
  between them, which a shared cursor cannot show.
- **More:** build log, "Track limits and the road"; `web/lib/proctor/road.ts` header.

## 2026-12-15 · Consistency is the middle half of your clean laps · Active
- **Decision:** How widely the driver's clean laps spread through a corner is the width of their middle
  half: 25th to 75th percentile, numpy's default reading (`web/lib/proctor/consistency.ts`). It needs 5
  clean laps (as grades do); below that each lap is drawn and no spread is given. Charts keep their
  scale to the fence (1.5 middle halves past the slow end) and mark a lap beyond it at the edge.
  Session to session, the history reads every clean lap of the open session and the newest others,
  200 laps at most. Described, never graded: a narrow spread is not called good.
- **Why:** The full range is set by the one lap with a moment in it; the middle half moves by a lap's
  place at most, so it describes the driving, not the worst lap. A standard deviation would square the
  moment in. Five laps is the least for which a quarter of them is a whole lap.
- **More:** build log, "Consistency through each corner".

## 2026-12-15 · A corner-history row sets lap A; the corner stays · Active
- **Decision:** Choosing a row or a point in Corner history puts that session's lap in slot A, the same
  as picking it in the "compare against" picker: every view compares against it, named "your best lap
  on <day>". This session's row puts its own best lap back. The corner the choice was made at stays
  selected (`web/lib/proctor/history.ts`, `historyPick`). On a touchscreen a tap on the chart only
  reads it; rows set lap A. A lap the picker doesn't list shows there anyway, selected.
- **Why:** The history shows which session went better through a corner; the card and traces show how,
  but only against lap A, so the row is the shortest way there. A new lap A moves the corner that costs
  most, and the driver was looking at this one. A tap meant to read a number must not change what every
  view compares against.
- **More:** build log, "Corner history sets lap A".

## 2026-12-15 · Laps are timed at the line, between ticks · Active
- **Decision:** A lap's time runs from where LapDistPct turns over at its start to where it turns over
  at its end, each read between the two ticks either side (`parser/proctor_parser/laps.py`,
  `line_to_line`). The line is used only where it is unmistakable: one crossing within 0.1 s of where
  the lap counter changed, in a step a car could drive in one tick. Anywhere else (an out lap from the
  pits, a reset, a tow) the lap keeps its tick count, and `timed_at_line` says which it got. The lap's
  clock is read over the same span, so it starts at grid point 0 and comes round in the lap time.
  Ticks are still taken as exactly 1/tick_rate apart; SessionTime is not read.
- **Why:** Counting the counter's ticks made every time a whole 60th of a second, up to 16.7 ms off, and
  two laps a few ms apart could swap or tie. Reading the line only where it is clean means a file that
  breaks the pattern falls back to what we had, never to something worse.
- **More:** build log, "Exact lap times".

## 2026-12-15 · Corner history: your own sessions, same car and layout · Active
- **Decision:** A Lap-screen panel shows each corner across the driver's own sessions in the same car
  on the same layout, each session by its quickest clean lap, all read through the open session's
  corners and metre scale: time through the corner's stretch, slowest speed in its turn, brake point
  before the apex, exit speed. Described, never graded. Other drivers' laps are left out.
- **Why:** Delta shows one lap against a pro's; it can't show whether the driver is learning a corner.
  The quickest clean lap is the lap every session has and the card already uses. One set of corners
  and one metre scale mean a number moves only when the driving did.
- **More:** build log, "The analysis audit, and each corner across your sessions";
  `web/lib/proctor/history.ts`.

## 2026-12-15 · A lap's clock is measured, and rebuilt from its path only when it has none · Active
- **Decision:** Each lap stores when it crossed every grid point, read between ticks
  (`lap_traces.elapsed_s`, migration 008). Time inside a lap comes from that. A lap ingested before it
  gets a clock rebuilt from speed along the path it drove (its own GPS), scaled to the recorded lap
  time, and the corner history marks those times ≈.
- **Why:** A clock rebuilt from speed over equal steps reads a lap that ran wide as level: it drove
  further at the same speed. Miami lap 1: a 0.94 s loss read as a 0.90 s gain.
- **More:** build log, "The analysis audit, and each corner across your sessions".

## 2026-12-15 · Grip is described from what the accelerometers can feel · Active
- **Decision:** Horizontal over vertical g is reported as a ratio, never as the tyres' friction
  coefficient. Nothing reads downforce or rubber load-sensitivity off vertical g.
- **Why:** The vertical accelerometer reads about 1 g at any speed: downforce pushes the car down and
  the road pushes back as hard, so it cancels out of what the accelerometer feels. Downforce shows only
  as more horizontal force in faster corners, and that is mixed up with which corners there are and how
  hard each was driven.
- **More:** build log, "The analysis audit, and each corner across your sessions";
  `parser/proctor_parser/analysis/grip.py` header.

## 2026-12-15 · Grade fifths are cut by the middle of each lap's slot · Active
- **Decision:** Refines 2026-12-06's letter grades, which stand. Each lap is placed at the middle of
  its slot, (laps quicker than it + ½) / laps, and the fifth that lands in is its grade
  (`card.ts` gradeOf).
- **Why:** Cutting fifths at the slot edges skewed small sessions: 11 laps gave three Fs, and the 5th
  of 6 got an F rather than a D.
- **More:** build log, "The analysis audit, and each corner across your sessions".

## 2026-12-14 · The repo is the record while Notion is disconnected · Active
- **Decision:** The build log (`docs/redesign/build-log.md`) and this file are the memory between
  sessions. CLAUDE.md's rituals read and write them, not Notion.
- **Why:** Cloud sessions here have no Notion connector. Since the redesign began (2026-12-06) every
  session skipped the Notion steps, and decisions piled up in the build log marked "to copy".
- **To switch back:**
  1. Connect Notion at https://claude.ai/customize/connectors and start a new session.
  2. Copy the build-log entries and the decisions here that Notion doesn't have yet.
  3. Restore the Notion wording in CLAUDE.md. The last version that had it:
     `git show 3b3625f:CLAUDE.md` (start and end rituals, and "Before re-opening a settled question").
  4. Mark this entry Superseded.
- **More:** build log, "The record moves into the repo".

## 2026-12-14 · Agent instructions live only in CLAUDE.md · Active
- **Decision:** Next 16 generates a `web/AGENTS.md`; it's switched off in `next.config.ts` rather than
  kept alongside.
- **Why:** One source of truth for how to work in this repo, and nothing tool-managed rewriting it.
- **More:** build log, "Next 16 and React 19.3".

## 2026-12-14 · Patch dependencies within majors; leave Next's postcss 8.4.31 · Active
- **Decision:** Advisories are cleared within current major versions. Next's exact-pinned
  postcss 8.4.31 stays.
- **Why:** It runs at build time only, on our own CSS; no visitor input reaches it. The only fix was a
  major Next upgrade, which got its own tested pass (Next 16, same day) rather than an override.
- **More:** build log, "Web packages patched".

## 2026-12-12 · The Anatomy car follows the Porsche 911 GT3 R (992) · Superseded in part (2026-12-18: the livery, above)
- **Decision:** Shape after the 911 GT3 R, replacing the Mustang GT3 shape. The package comes from
  published figures, the shape by eye from photos, and the unpublished layout from 911 practice.
  No badges, maker names or logos; plain livery (`anatomy.test.ts` enforces the names).
- **Why:** The driver asked.
- **Supersedes:** 2026-12-11, the Mustang GT3 shape.
- **More:** build log, "Highlight a stretch, fewer words, and a 911-shaped car" and
  "The car's nose and tail"; `tools/car-model/README.md`.

## 2026-12-12 · The Lap screen layout is the driver's · Active
- **Decision:** A panel workspace with Track first and Traces first presets, plus up to four saved
  layouts. Kept per browser, not per account. Replaces round two's fixed card beside the map and the
  car as the tab picker; the car is an optional panel.
- **Why:** The driver asked. The fixed page scrolled, the map was a third of the width, and the car
  took 300 px of every visit. There are no accounts, and a rig monitor and a laptop want different
  layouts.
- **More:** build log, "The Lap screen as panels you arrange" and "Saved layouts".

## 2026-12-12 · The joined ideal lap · Superseded 2026-12-16 (hand-overs within 5 km/h, above)
- **Decision:** "Your ideal lap" is the driver's own quickest stretch of each corner, copied unchanged
  and joined halfway between corners. It can be lap A. It's never called "your best", never graded,
  keeps each stretch's own lap clock, and its joins are marked.
- **Why:** One shared clock drifted a corner's time by up to 68 ms. Hiding the joins would claim a
  lap nobody drove.
- **More:** build log, "The ideal lap as lap A".

## 2026-12-12 · A reference lap is labelled with the name the driver types · Active
- **Decision:** Never the iRacing name in the file. Grades and the ideal lap stay the driver's own
  whatever lap A is. Grip used isn't compared across drivers.
- **Why:** The site has no login and its API is public, so a name typed for the purpose is the only one
  we know the driver meant to show. Grip is a share of each session's own envelope, so side by side
  it would mislead.
- **More:** build log, "Phase 2: laps to compare against".

## 2026-12-12 · Services advertise capabilities, not versions · Active
- **Decision:** Render's `/health` lists what it can do (`reference_laps`, `gzip`, `timing`,
  `activity`). Every client checks before relying on one.
- **Why:** Vercel and Render deploy in either order, and the rig's uploader is updated by hand.
- **More:** build log, "Phase 3: fast after each stint".

## 2026-12-11 · References: you, plus laps you add · Active
- **Decision:** Another driver's `.ibt` can be a reference, only in the same car on the same layout.
  It's named as theirs, never graded, and never feeds the driver's progress. Their own best stays the
  default.
- **Why:** The driver chose it in the Delta teardown. It widens the core thesis, and CLAUDE.md says so.
- **More:** `docs/coaching/delta-teardown.md`, part two.

## 2026-12-11 · Fast after each stint, iRacing only · Active
- **Decision:** The card should be on the rig monitor about a minute after the driver climbs out. No
  in-car live overlay, and no other sims, for now.
- **Why:** The driver chose it. Both need a live app on the rig, and iRacing's live data has no
  positions, so a live line would be rebuilt rather than measured.
- **More:** `docs/coaching/delta-teardown.md`, part two.

## 2026-12-11 · `/tools/car-model` is the one Python outside parser and render-service · Active
- **Decision:** A hand-run Blender script builds the Anatomy car's GLB. Nothing deploys or imports it.
- **Why:** Blender's scripting API is Python. The rule keeps the services apart; this isn't a service.
  It runs by hand and makes one asset file.
- **More:** `docs/anatomy/README.md`, which also says how to undo it.

## 2026-12-11 · The Anatomy car follows the Mustang GT3 · Superseded
- Superseded on 2026-12-12 by the 911 GT3 R entry above. It had replaced the earlier rule that the car
  is an original drawing, not any maker's.

## 2026-12-06 · Letter grades on the report card · Active
- **Decision:** The one exception to "observations, not verdicts". A grade is only a rank among the
  driver's own clean laps of the same session (quickest fifth = A … slowest fifth = F). It needs 5+
  clean laps and states its scale in the (i). Sentences still describe, never advise.
- **Why:** Chosen in redesign round two.
- **More:** `docs/redesign/round-2-answers.md`, "Decision: letter grades".
