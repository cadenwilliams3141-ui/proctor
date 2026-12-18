# Redesign build log

The project's build log, newest entry at the bottom. Since 2026-12-14 this file and
`docs/decisions.md` are the record between sessions, instead of Notion (see the first
entry in `docs/decisions.md`, which also says how to switch back). Older entries below
say "copy to Notion"; those decisions are now collected in `docs/decisions.md`.

## 2026-12-06 — Lap screen and four-screen shell

**Built**
- `web/lib/proctor/card.ts` is the report-card engine.
  - Splits each corner into braking, mid-corner and exit, cut at lap A's brake-off and throttle-on points.
  - Splits the lap gap the same way, plus straights.
  - Writes one describing sentence per pillar, naming lap A ("Your best lap…", or "Lap 7…").
  - Grades are a rank among the session's own clean laps. They need 5, and Line is never graded.
  - Builds the ideal lap from the corner boundaries, which partition the lap.
- Lap screen: the card beside a map coloured by where time went, with ranked corner chips.
  - Five tabs: Braking, Steering, Throttle (with RPM and Gears), Line, Grip.
  - Each tab has a few numbers, one A-vs-B trace through the selected corner, and More.
  - The G-circle marks lockups and wheelspin as ticks on the rim, outside the oval.
- Shell is now Sessions, Lap, Rig, Anatomy.
  - Sessions holds the open session's lap chart, best lap, spread and fuel, and "Add a session".
  - Rig shows rig health under the builder.
  - Old `?screen=` links map to the new screens.
- Removed: Physics, Live, Report and Upload as screens; the phone app (`/m`, middleware); detail tiers; the launch screen; the detail step of setup.

**Tests:** parser 142 collected (136 pass, 6 skip), web 208.

**Checked by eye:** every screen and tab, against a scratch-only synthetic session served through intercepted API routes, with no console errors. Not yet checked against a real session. The Vercel preview of this branch is the place to do that.

**Next**
- The 3D car as the Lap tab picker:
  - brakes → Braking
  - steering rack/wheel → Steering
  - intake → Throttle
  - engine → RPM
  - gearbox → Gears
  - suspension/tires → Grip
  - floor/splitter → Line
- "Since last session here" line on the card (needs a cross-session query).
- MoTeC items for More: pedal split, inconsistency, brake release, steering corrections, throttle histogram, vmax, multi-lap overlay, lap table, own sectors.
- File check for suspension and setup channels.
- Plain-language pass over the Line tab, which still uses the old RacingLine view and its "In plain English" explainer.
- Remove CSS left behind by deleted screens (`setup-tier*`, `tb-*`, splash keyframes).

## 2026-12-11 — The 3D car as the Lap tab picker

**Built**
- A strip across the top of the Lap screen's tabs: the Anatomy screen's prototype, with the bodywork see-through so the systems show (`web/components/proctor/lap/CarPicker.tsx`).
  - Clicking a part opens its tab. The mapping lives in `web/lib/proctor/carPicker.ts`:
    - brakes → Braking
    - steering wheel and rack → Steering
    - intake → Throttle
    - engine → Throttle on its RPM view
    - gearbox → Throttle on its Gears view
    - tyres and suspension → Grip
    - floor and splitter → Line
  - The part for the tab on screen is lit in the accent. Pointing at a part, its label or a tab button lights it lighter.
  - While the brakes are lit or pointed at, the wheels go see-through so the discs show.
- Each label carries:
  - The grade from the report card (Line, RPM and Gears have none).
  - The rig hardware that stands in for that part, taken from the Anatomy screen's own list. Round 2 kept the rig tags over "the car just opens tabs". The floor has no stand-in, so Line has no rig tag.
- The Throttle tab's view (Throttle / RPM / Gears) moved from local state into the store, so the engine and gearbox can open it.
- How the strip behaves:
  - Drag to turn the car; double-click to put it back.
  - It draws only while something moves.
  - It loads only when it nears the screen, and one copy of the model is shared across visits.
- The (i) says it is a generic car, not the one in the session, and that nothing on it is measured.
- The tab buttons are still there and still the keyboard and screen-reader route, so the car and its labels stay out of the tab order.
- If WebGL or the model fails, the strip removes itself and the tabs are all there is.

**Tests:** parser 142 collected (136 pass, 6 skip), web 217 after the compression below (215 before it). The 7 new tests in `carPicker.test.ts` check, against the real model file:
- every part maps to the right tab, and the bodywork maps to none;
- every label hangs from a part that exists;
- every tab and Throttle view can be reached;
- the rig tags match the Anatomy screen.

**Checked by eye:** Playwright with software WebGL, against the scratch synthetic session:
- Clicking the engine, the rear tyre and the floor opened Throttle RPM, Grip and Line.
- Clicking empty space changed nothing.
- Clicking a label, pointing at a label, pointing at a tab button, and drag then double-click all did what they should.
- With the model blocked and with WebGL off, the strip went away, the five tabs stayed, and there were no page errors.

**Compressed the car model** (later the same day). It went from 7.2 MB to 1.7 MB with meshopt, about 1.1 MB gzipped.
- Same 120 components, names, materials and 354,130 triangles; no component moved more than 0.1 mm.
- The Lap strip is pixel-identical before and after. On the Anatomy screen, 0.05% of pixels differ, at edges.
- Both loaders now register three's meshopt decoder. A test fails if a loader of the model lacks it, and another fails if the model is no longer compressed.
- How it was made and how to redo it: `docs/anatomy/README.md`.

**Production:** `main` was fast-forwarded to this branch at the user's request (`6f63b24`, then the compression commit), so proctor-eight.vercel.app serves the redesign.

**Next** (unchanged): "since last session here" line, MoTeC items for More, suspension/setup file check, plain-language pass on the Line tab, dead CSS.

## 2026-12-11 — The Anatomy car is now a Mustang-style GT3

**Asked:** "make the breakaway model look like a mustang gt3 endurance car".

**Built**
- A new car, `web/public/anatomy/gt3_endurance.glb`, generated from scratch by Blender scripts in `tools/car-model/`
  (about 10 s a build, the same bytes every time).
  - It replaces `gtp_prototype.glb` on the Anatomy screen and in the Lap screen's tab picker.
  - It has 128 components and about 213,000 triangles, and is 1.1 MB compressed. The old car was 120 components,
    354,130 triangles and 1.7 MB.
- **Shape**, from public photos and the Multimatic spec sheet:
  - long hood with a central dome and louvred vents
  - shark nose with slim lamps, a black grille band and a large carbon lower intake
  - box-flared arches, with vents behind both wheels
  - fastback with a pointed quarter window, and a ducktail
  - three-bar tail lamps
  - high swan-neck wing, splitter and canards, diffuser
- **Mechanicals**, from the published spec:
  - front-mid V8 with side-exit exhausts
  - carbon prop shaft to a rear transaxle
  - fuel cell behind the seat
  - double wishbones with coil-overs at both ends, so no pushrods or rockers
  - steel shell with a roll cage; the driver sits on the left
- **Livery:** blue with twin white stripes, one stripe node per panel, so the stripes leave with their panel.
- **No marks:** no badge, emblem, wordmark or logo. A test checks that no component is named after a maker or a badge.
- **Rewired:**
  - `anatomy.ts`: new explode rules for the new components, new leader lines, and new car-side text and anchors for
    the nine parts.
    - Rig → steel shell and roll cage.
    - Wheel base → steering column and rack.
    - Pedals → pedal box, discs and calipers.
    - Shifter → transaxle, prop shaft and driveshafts.
    - Displays → windscreen, windows and mirrors.
    - PC → V8, cooling and fuel.
  - `carPicker.ts`:
    - Throttle is now the airbox and plenum (there is no roof scoop).
    - RPM is the block, heads and exhausts.
    - Gears adds the prop shaft.
    - Grip is 32 parts, eight per corner.
    - Steering adds the column.
  - Copy that said "prototype" or "hybrid" now says GT3. The Anatomy footnote no longer claims an original drawing:
    it says the car is drawn after the Mustang GT3 from public photos, not the maker's data, and carries no badges.

**Decision changed:** `docs/anatomy/README.md` had said the car is an original drawing, not any maker's, and should
stay that way if restyled. The user asked for the Mustang look, so that rule changed: the shape follows the
Mustang GT3, and the marks stay off. To log in Notion → Decisions.

**Rule bent, flagged:** `tools/car-model` is Python outside `/render-service` and `/parser`. It is a build-time asset
tool: nothing deploys or imports it. The reasoning is in `docs/anatomy/README.md`, which also says how to undo it.

**Tests:** parser 142 collected (136 pass, 6 skip); web 218 (one new test checks for maker or badge names).

**Checked by eye:** Playwright with software WebGL, on the dev server.
- The Anatomy screen together, apart, and with PC, Shifter and Rig selected.
- The Lap strip, where a click just below each of the seven label dots opened its own tab (Braking, Steering,
  Throttle, RPM, Gears, Grip, Line).
- No page errors.

**Next:**
- Compare against real side-on photos to tighten the overhangs and roof height, which were matched by eye.
- ~~Ask whether this should go to production.~~ Done: pushed to `main` on request, deploy READY.

## 2026-12-11 — Car drag follows the hand; Coach Dave Delta teardown

**Built**
- The Anatomy car and the Lap-strip picker now turn the way the hand moves. A drag right used to swing the
  camera right, so the car's near side slid left, against the hand. The vertical drag and the Rig screen
  already followed the hand. Commit 3fe0078, on the branch only.
- `docs/coaching/delta-teardown.md`: how Delta places the car and draws the line, where Proctor is already
  ahead, and the plan from your answers.

**Found**
- Every lap's path is rounded to about half a metre. `laps.py` resamples Lat/Lon to the 1,000-point grid as
  float32, and `lap_traces.lat_gps` is `REAL[]`. Steps are 0.42 m north–south and 0.70 m east–west at Long
  Beach and Road Atlanta. The line, the band of road used, and the card's apex offsets all sit on that
  rounding. This is fixed first (Phase 0).
- Track identity is the display name alone. Two layouts of one track share it, and only a 60 m distance check
  keeps their edges apart.

**Decisions**
- **References: you, plus laps you add.** Another driver's `.ibt` can be a reference, but only in the same car
  on the same layout. It is named as theirs, never graded, and never feeds your progress. Your own best stays
  the default. This widens the core thesis; CLAUDE.md now says so. Copy it to Notion Decisions.
- **Fast after each stint, not live.** The card should be on the rig monitor about a minute after you climb
  out. No in-car overlay for now.
- **iRacing only.**
- **Line view gets all four:** a line-distance chart (inside/outside in corners), the line coloured by pedals,
  scrub-and-jump, and real corner names.
- **Corner names: seeded by Claude for your tracks, and you can rename or merge them** in the app, per layout.

**Not checked:** Neon has no MCP tool in this session and Notion is unreachable. Render logs held no ingest
requests in their retention window, so parse times are still unmeasured.

**Next:** Phase 0 — full-precision positions, track/car/driver identity, then re-ingest on the rig.

## 2026-12-11 — Phase 0: exact positions, and which layout, car and driver

**Shipped to main:** 3fe0078 (drag follows the hand) and d225ddf (Delta teardown). Both production deploys
are live: Vercel dpl_6zYYLHS2ruqvTgjFrjXCMNMAZsfu, Render dep-dce7d0s9v7es73b6mfng.

**Built (on the branch only)**
- **Positions at full precision.**
  - `laps.py` keeps `lat_gps`/`lon_gps` as float64 on the grid; every other channel stays float32.
  - Migration 004 widens `lap_traces.lat_gps/lon_gps` to `DOUBLE PRECISION[]`. It's guarded on the current
    type, so the table is rewritten once, not on every boot.
  - `track_map` now reports `position_resolution`: the file's own number type for Lat/Lon, and the smallest
    step it can record at that track.
- **Identity from the file's YAML**, stored on `sessions`:
  - `TrackID`, `TrackConfigName`, `TrackName`;
  - the recorded car's `CarID` and `CarPath`;
  - the driver's `UserName` and `UserID`.
  - All of it is read from the recorded car's own Drivers entry, never the first in the list (usually the
    pace car).
- **Track edges are keyed by layout.** `track_boundaries` gains `track_id` and `track_config`. The
  one-row-per-display-name constraint is replaced by a unique key per track id, plus a legacy key per name
  for rows that have no track id. Sessions without a track id still read and widen the old name-keyed rows.
- **Screens:** the session list, the Sessions header and the lap rail say "Track · Layout" when the file
  names a layout.

**Broke and fixed**
- The YAML regex fallback used `\s*` after the colon. With MULTILINE that crosses the newline, so a blank
  `TrackConfigName:` (any single-layout track) would have captured the next line as the layout. It now uses
  `[ \t]*`.

**Decided:** the migration is split in two. 003 adds the identity columns; 004 rewrites `lap_traces`.
The runner sends each file as one query, which Postgres runs as one transaction. Had they shared a file, a
failed rewrite would have rolled back the columns too, and every ingest would then fail on its INSERT.

**Checked**
- Parser: 147 collected, 141 pass, 6 golden skip.
- Render-service: 32 pass.
- Web: 221 tests, tsc and next build clean.
- Migrations 001–004, run twice on a scratch Postgres 16 holding data:
  - positions widened and old values kept;
  - the second boot was a no-op;
  - a legacy row and a layout row coexist under one name.
- The real ingest path (`process_file`) on that database:
  - identity landed on `sessions`;
  - positions were stored as float64, with a smallest stored step of 0.03 mm;
  - the boundary was keyed by track id.

**Not checked:** whether iRacing writes `Lat`/`Lon` as float32 or float64 in the `.ibt`. Third-party lists
disagree. After a re-ingest, `track_map.position_resolution.file_type` answers it for every session.

**Next**
- Push Phase 0 to main. Render then runs migrations 003 and 004 against production Neon on boot.
- Run `uploader/reingest.bat` on the rig, so old sessions get exact positions and a layout.
- Then Phase 1: scrub-and-jump, the line coloured by pedals, the line-distance chart, corner names.

## 2026-12-12 — Phase 1: the line view

**Built**
- **One cursor for the whole lap.** It is a lap fraction held in the store.
  - Drag along the map, a corner trace or the line-distance chart and everything moves together: the car
    marker, every trace's cursor line and the readout under the map.
  - The readout gives metres from the line, both laps' speed and gear, and how far behind or ahead lap B
    is there.
  - ← / → step one grid sample (shift: ten); [ and ] jump to the previous or next apex.
- **The line coloured by pedals.** Brake, throttle, both at once and coasting each have a colour, on the full
  circuit and in the corner zoom. The zoom also gives the share of each.
- **The line-distance chart.** Lap B's sideways offset from lap A, all the way round, signed toward the
  inside of the current or next corner.
  - Old sessions stored positions as float32, about 0.4–0.7 m steps. Detected from the values themselves;
    the curve is smoothed over just enough samples to average that out, and the chart says so.
  - The card's "ran wider at the apex" uses the same smoothed series, so the two cannot disagree.
- **Real corner names.**
  - Seeded from public track guides, in `web/lib/proctor/cornerSeeds.ts`, only where the order, direction and
    place could all be checked against our own laps:
    - Mugello: all 15.
    - Road America: 11 numbered, three named.
    - Road Atlanta: 10 numbered. Turn 11 is left out, because the laps don't show it where the guides
      describe it. So is the right-hander the laps show between 6 and 7.
    - VIR: four names, no numbers.
  - Not seeded: Long Beach, Okayama, Hungaroring, Miami and Navarra.
  - A seed applies only when the session's track name matches and its lap is within 3% of the seeded
    layout's length.
  - The driver can rename any corner from the corner picker. Names are saved per layout in a new
    `corner_names` table (migration 005) and always beat a seed. Clearing a name brings the seed back.
  - Labels: "T7" is the circuit's Turn 7. Where the layout is seeded, or the driver has typed a turn number,
    a corner without a circuit number is "C4", so the parser's numbering never passes for the circuit's.

**Decided**
- **Merging corners means giving them one name.** Two corners the detector split then read "Esses a" and
  "Esses b", and a shared turn number splits as "T10a" and "T10b". The analysis underneath is untouched.
- **First write route in the web app:** `POST /api/corner-names`. The app has no login, so it is as open as
  the Render ingest endpoint already is. It accepts one name of at most 40 characters, at one place on one
  session's layout, capped at 120 names per layout. The layout comes from the session row, never from the
  request. If migration 005 hasn't run, it answers 503 with a sentence.

**Broke and fixed**
- Joining San Donato and Luco under one name labelled them "T1a" and "T2b". Now only a turn number the
  corners share gets a letter. This was found by the end-to-end run, not the unit tests.

**Checked**
- Web: 264 tests; tsc and next build clean.
- Migrations 001–005, run twice on a scratch Postgres 16: the second run was a no-op, and the checks refuse
  bad rows.
- The route and the naming queries, against that database with three Mugello sessions:
  - seed, then rename, then rename in place, then merge, then clear;
  - a layout name overrides a legacy name only on that layout;
  - bad input gets 400; an unknown session gets 404.
- Screenshots of Mugello and VIR: labels on the map and chips, names in the card, rename and save.

**Next**
- Push to main. Render runs migration 005 on its next boot; until then renaming answers 503 and every
  other screen is unaffected.
- Phase 2: reference laps the driver adds.


## 2026-12-12 — Phase 2: laps to compare against

**Built**
- **One "against" picker on the report card.** It sets lap A for every view: the card, the delta, the map,
  the line distance, the traces and the lap rail. It offers:
  - this session's best lap (the default), or any lap picked in the rail;
  - the driver's own best from another session in the same car on the same layout ("Your best lap on
    16 Jul");
  - other drivers' laps the driver has added ("Alex's lap"), each marked "never graded".
  - Beside each time, the gap to the driver's best lap of this session.
- **"Add someone's lap".** Inside the picker: a name, a file, one button.
  - The file goes from the browser straight to Render, like every upload (`lib/proctor/upload.ts`, now
    shared with "Add a session"), marked `role=reference` with the typed name.
  - Render keeps only the sessions in the file that match one of the driver's own sessions: same layout
    (`track_id`, else track name and length within 1%) and same car (`car_id`, else car name).
  - Anything else is refused with a sentence naming the car and track it was. Once parsed, the new lap is
    picked automatically.
- **Storage:** migration 006 adds `role` ('own' or 'reference') and the label to `ingest_files` and
  `sessions`.
  - A reference never widens the track boundary, never seeds or takes corner names, never appears in the
    session list, and cannot be opened as a session (its data route answers 409).
  - It is listed apart at `GET /api/references`.
- **Names.** Every sentence, key and chip takes its name from `lib/proctor/against.ts`, so no view can call
  Alex's lap "your best lap". The card reads "Alex's lap braked 73 m earlier into Turn 3".

**Decided**
- **The label is what the driver types, never the iRacing name in the file.** The site has no login and
  its API is public; a name typed for the purpose is the only one we know the driver meant to show.
- **Grades and the ideal lap stay the driver's own** whatever lap A is. The ranking pool and the phase
  split are measured against the driver's best lap of this session, never against a reference.
- **Grip used is not compared across drivers.** Each number is a share of that session's own envelope, so
  side by side they would mislead; the Grip tab says so instead of showing them.
- **Role is read through `to_jsonb(s)->>'role'`**, so the web app works whether or not migration 006 has
  run yet. Vercel and Render deploy in either order.
- **The web app asks before sending someone else's file.** Render's `/health` now says
  `reference_laps: true`. An ingest service from before Phase 2 would ignore the role and store another
  driver's file as one of the driver's own sessions; if the flag is missing, nothing is sent and the form
  says why.
- **A file keeps the role it was stored with.** Re-uploading one of your own sessions as a reference is
  refused (409), so it can't drop out of your grades. The rig's re-ingest sends no role, so a reference
  stays a reference.
- **Alignment by lap fraction holds across sessions.** Measured on production data before relying on it
  (task 2a). Along-track offset between two sessions' lines:

  | Pair | Median | Max |
  |---|---|---|
  | Road Atlanta GT3 R, sessions 43 vs 32 | 0.00 m | 0.81 m |
  | Navarra, Cadillac vs F4 | 0.00 m | 0.76 m |
  | Miami, Audi GT3 vs 911 Cup | 0.00 m | 0.80 m |
  | Two laps of the same session, for scale | — | 1.09 m |

**Broke and fixed**
- A file refused as a reference could not then be added as the driver's own. A file now keeps its stored
  role only if it has stored sessions.
- The upload form stuck at "Sending… 0%" in development: React's double mount cleared its "still on
  screen" flag for good. Found from the screenshots, not the tests.
- The card's "No lockups … or your best." and the gap chart's "Alex's lap's line" read wrongly once lap A
  had a name. Both now take their names from `against.ts`.

**Checked**
- Web: 283 tests; tsc and next build clean. Render service: 51 tests (needs `requirements.txt`
  installed). Parser: 141 pass, 6 golden skip.
- Ingest end to end on a scratch Postgres (migrations 001–006 run twice), 11 cases:
  - own upload; no label (400); bad role (400);
  - other car and other layout (refused, with the sentence); matching reference (kept, label cleaned);
  - own file re-sent as a reference (duplicate, stays own; forced: 409); rig re-ingest of a reference;
  - refused file then uploaded as own; legacy match by name and length.
- The web routes against that database: options, one lap, other-car refusal by URL, a reference never
  opened as a session, the session list without references.
- Screenshots on Road Atlanta: the picker, own best elsewhere, Alex, adding Sam, a refused F4 file, back
  to this session's best. The other drivers in them were this session's own laps relabelled.

**Next**
- Push to main. Render runs migration 006 on its next boot. Until the new service is live, "Add someone's
  lap" sends nothing and says the service is not updated yet; every other screen is unaffected.
- Deleting a reference waits for a login.
- Picking the ideal lap as lap A waits until it can be drawn as one trace.
- Phase 3: fast after each stint.

## 2026-12-12 — Phase 3: fast after each stint

**Built**
- **Every step is timed, each on one clock.**
  - The rig reports durations it measured itself: settle (the 5 s stability wait), compress, send, and
    "ready" (from the file's last write to the service saying it is read).
  - The service stamps its own events: `received_at`, `parse_started_at`, `parsed_at` (migration 007,
    with `bytes_file`, `bytes_sent` and `rig_timing`).
  - No duration crosses two clocks, so a rig clock that is off by a minute cannot make a step look
    negative.
  - `uploader.log` gets one line per stint. The service log gets a "stint timing" line. The Sessions
    upload list shows the steps under each file. A file from before this phase shows no timing at all,
    never zeros.
- **Keeping the service awake.** The uploader pings `/health?rig=1` every 5 minutes, but only while a
  `.ibt` is growing. Render's free plan sleeps after 15 idle minutes.
- **Compressed uploads.** The rig's uploader, the re-ingest script and the browser's "Add a session" /
  "Add someone's lap" all gzip the file when `/health` says `gzip: true`.
  - The service inflates with a cap of 512 MB and refuses a cut-short or mislabelled stream with a
    sentence.
  - The SHA-256 is of the inflated `.ibt`, so dedupe does not care how a file travelled.
- **The new stint opens on the rig monitor.** A chip at the top right of every screen:
  - "Reading your new stint… 0:08" while the service reads it.
  - Then it opens the stint and says "New stint opened · ready 74 s after you got out of the car".
  - If you opened a session yourself, or turned the setting off, you get a button instead: "Your new
    stint is ready · open it". A failure points to Sessions, where the reason is.
  - The setting is on by default and stored per browser.

**Decided**
- **The page asks the ingest service, not Neon.** `GET /activity` answers from the service's memory.
  Asking this app's API every 15 seconds would keep Neon's compute awake for as long as the rig monitor
  is on, and Neon's free compute is counted by the hour.
- **Asking stops on its own.** The page asks only while it is on screen. It stops after 90 minutes with
  no stint, no file being written and no hand on the page, and says so. Any of those starts it again,
  and so does waking from sleep. The service's free hours are shared with another service in the same
  Render account, so nothing may keep it awake overnight.
- **Capabilities, not versions.** `/health` lists what the service can do (`reference_laps`, `gzip`,
  `timing`, `activity`). Vercel and Render deploy in either order, and the rig's uploader is updated by
  hand, so every client checks before relying on a capability.

**Broke and fixed**
- **Stints over 30 minutes were skipped.** The uploader gave up on a file still being written after
  30 minutes, so a long stint was only sent after the uploader restarted. There is now no limit while
  the file grows. An empty file is given up after 10 minutes.
- **Switching session seated the old session's laps.** This was already live through the Sessions list.
  On a switch, the effect that picks the opening laps ran before the new session had loaded, still
  holding the old one. It seated the old session's best lap number in the new session: "No stored trace
  for lap 22" in an 11-lap stint. The views now see a loaded session only while it is the session the
  state names (`lib/proctor/loaded.ts`). Found from the screenshots.
- **The first "opened" message showed only the server's time.** The rig reports its part a second or
  two after the parse. The page now asks once more 4 seconds later and updates the message.
- **Memory on Render.** The service now drops the compressed copy as soon as it is inflated (512 MB
  instance).

**Checked**
- Web: 306 tests; tsc and next build clean. Render service: 74 tests. Uploader: 17 tests (new suite).
  Parser: 141 pass, 6 golden skip.
- End to end on a scratch Postgres (migrations 001–007 run twice) with the real uploader watching a
  folder and a script writing a `.ibt` in six pieces, 2 seconds apart:
  - rig ping seen;
  - sent gzipped (823 KB as 136 KB);
  - read, with the rig's timing stored;
  - the log line, `/activity` and the service's "stint timing" line all agree.
  - The same bytes under a new name came back as a duplicate and were not followed. A file of random
    bytes was reported as failed.
- The upload-list query, run against both the migrated database and one from before migration 007.
- Screenshots of every chip state, the setting, the button case, a failure, an older service ("Waiting
  for the ingest service") and the upload list's step line. The data in them was mocked.

**Not measured yet**
- **The real compression ratio and step times.** No golden `.ibt` is on this machine. The test file was
  synthetic and compressed 6×, which says nothing about a real one. The first stint after the rig's
  uploader is updated will log the real numbers. Step 5 of the plan (a faster Render plan if parsing is
  the slow step) waits for them.

**Next**
- Push to main. Render runs migration 007 on its next boot.
- Copy the new `uploader/` folder to the rig. Until then, the old uploader keeps working without the
  pings, the compression or the timing.
- Upgrades: the ideal lap as a pickable lap A.

## 2026-12-12 — The ideal lap as lap A

**Built**
- **"Your ideal lap" in the against picker**, under "This session", with its time and the gap to the
  best lap, e.g. "1:19.328, −0.27 s, joined from laps 17, 22 and 33".
  - Picked, it is lap A for every view: the card ("Your ideal lap braked 57 m earlier into Turn 3"),
    the delta map, the corner charts, the line, the line distance and the lap rail.
  - The button says "joined from laps … · not graded".
- **One trace, built in the browser** from this session's clean laps (`lib/proctor/ideal.ts`). There
  is no new route and no new stored data.
  - Corner by corner it copies the lap that was quickest through that corner's share, every channel
    unchanged. The shares are the ones the ledger and the card's ideal time already use.
  - The joins sit halfway between corners. A slip is kept only where its own lap supplied the stretch.

**Decided**
- **It keeps each stretch's own clock.** Every lap's clock is rebuilt from its speed and scaled to its
  recorded time, and that scale differs from lap to lap. With one scale across the joined lap, a
  corner's time drifted from its source lap's by up to 68 ms (Miami).
  - The joined lap now carries `elapsed_s`: stretch by stretch, the clock of the lap that supplied it.
    `ledger.elapsedCurve` reads it when present; no driven lap has one.
  - Measured on five real sessions, every corner's time is its source lap's to 0.0000 ms, and the
    total is the card's ideal time.
- **The joins are shown, not hidden.** On five sessions:
  - the speed step at a join was 0.5–2.9 km/h (median per session), 11.2 km/h at worst;
  - the position hop at a join was about one ordinary sample (4–6 m).
  - The line-distance chart breaks its curve at each join and marks it "join". The corner charts do
    the same, but a corner's chart reaches at most one sample past its share, so in practice a corner
    reads one lap throughout.
- **Grip used is "not scored"** for it: that figure is per driven lap.
- **Never graded, never progress.** Grades still rank lap B among real clean laps against the real
  best lap, whatever lap A is.

**Checked**
- Web: 316 tests, including 10 for the joined lap (owners, unchanged samples, clocks on different
  scales, slips, joins, missing ABS, grids, names). tsc and next build clean.
- Screenshots on Road Atlanta (session 43, real data): the picker, the card, the Braking tab, the
  Grip tab, and the line-distance chart with its four joins.

## 2026-12-12 — The Lap screen as panels you arrange

**Asked for.** The driver did not like the layout ("too much scrolling, the 3D car takes room, the map
is too small", for the whole app frame) and asked: "Is there a way to allow the user to drag and drop?
If not, I like the track first or the traces first." Both: a workspace of panels the driver arranges,
with **Track first** and **Traces first** as the two starting layouts.

**Built**
- **Panels.** The Lap screen is six panels on a 12 × 24 grid (react-grid-layout 2.4):
  Where time went (the map), Report card, Corner by corner (the five tabs), **Whole lap** (new),
  Laps, and Car (the 3D car, off in both presets).
  - Drag a panel by its header. Drag its right or bottom edge, or the corner, to resize it.
  - Each panel has two buttons: fill the screen, and close. Closed panels come back from **Panels** in
    the top bar, which also says what each one is.
  - The layout is kept per browser (localStorage `proctor-lap-layout-v1`), so the rig monitor and a
    laptop can each keep their own. A stored layout that does not read, names no known panel or has
    two panels on top of each other falls back to Track first.
- **Rows are sized from the screen**, so a preset fills it exactly: no page scroll at 1440 × 900 or
  1920 × 1080. Below a 16 px row the workspace scrolls instead of squashing the panels.
- **Moving and resizing keep the screen tiled** (`lib/proctor/workspace.ts`, a custom compactor).
  The grid's own rule pushed the panel under a drop down, off the bottom of a full screen; in the first
  test the dropped Laps panel simply vanished below the fold.
  - Dropped onto another panel (its middle over it), the two swap places and sizes.
  - Dropped onto empty cells, it moves there. A nudge that lands mostly on itself never swaps.
  - Dragging an edge moves the edge it shares; the panel beside it gives or takes the room, like a
    splitter, and stops at that panel's smallest size.
  - The preview while dragging is the layout you get on letting go.
- **Whole lap** (`components/proctor/lap/LapTraces.tsx`, `lib/proctor/lapTraces.ts`): both laps from
  line to line in five lanes: the gap, speed, throttle, brake (the pedal before the ABS, as the Braking
  tab draws it) and steering. Corners are shaded bands with their numbers.
  - It shares the screen's cursor: drag across it and the map and the corner charts follow. Letting go
    in a corner opens it in the tabs, as on the map.
  - Scroll to zoom about the pointer, shift-scroll to slide along, double-click for the whole lap,
    "Zoom to T3" for the selected corner. The zoomed stretch slides to follow the cursor.
  - The gap lane is `deltaCurve`, the curve the map is coloured by and the card adds up. Speed and
    steering are scaled to what the two laps did; the pedals use full travel. With the ideal lap as A,
    its line breaks at each join and the joins are dashed.
- **The map fills its panel.** It is drawn at the size of the room it gets. When the panel is wide, the
  key, readout and chips sit in a column beside the circuit instead of under it.
- **The frame.** The 248 px lap column is gone. The open session (circuit, car, session type, laps,
  "tire wear frozen") is named in the top bar on Lap and Rig, which also holds the two presets and
  Panels on the Lap screen. The lap list is the Laps panel.
- **Popovers float above the panels** (`components/proctor/ui/Floating.tsx`). An absolutely placed
  popover was cut off at a panel's edge, and `position: fixed` does not escape the grid's CSS transforms,
  so the (i) notes, "compare against" and Panels are portalled to the page and placed against their
  button.

**Decided**
- **Round two's "card beside the map" and "car as the tab picker" are replaced** at the driver's
  request. The car is still there as an optional panel, and its parts still open their tabs; it is
  just not on screen unless asked for. (Notion Decisions entry to copy: "Lap screen layout is the
  driver's: a panel workspace with Track first / Traces first presets; supersedes round two's fixed
  card-beside-map and car-as-tab-picker. Rationale: the driver asked; the fixed page scrolled, the map
  was a third of the width and the car took 300 px of every visit.")
- **Per browser, not per account.** There are no accounts, and a rig monitor and a laptop want
  different layouts anyway.
- **Swap on drop, splitter on resize**, not the grid's push-down: on a screen the panels fill, any
  push goes off screen.

**Checked**
- Web: 356 tests (+28 layout: presets tile the screen exactly, saved layouts round-trip and fall back,
  swap, move, nudge, minimum sizes, splitter resize; +12 whole lap: lanes, the brake channel, scales,
  ticks, corner bands across the line, zoom and pan limits, the line breaking at joins). tsc and
  next build clean.
- Screenshots on Road Atlanta (session 43, real data) at 1440 × 900 and 1920 × 1080: both presets,
  a scrub and a zoom on Whole lap, the Panels menu, the car added (scrolled into view), a drag in
  flight and after the drop, the layout after a reload, the Line tab filling the screen, and the
  Sessions, Rig and Anatomy screens in the new frame. No console errors.

**Next**
- Corner charts that fill their panel's height (they are a fixed 220 px, so a tall tabs panel leaves
  room under them).
- More presets, or saving named layouts, if two are not enough.
- `npm audit` lists 24 advisories in packages that were already there (next, undici, zod, shadcn and
  others); none in the grid library. Worth a separate, tested upgrade.


## 2026-12-12 — Highlight a stretch, fewer words, and a 911-shaped car

**Asked for.** "I want less words, and to allow a user to highlight a section of telemetry and get
feedback. Also change the mustang to a Porsche 911 GT3."

**Built**
- **Highlight a stretch** (`lib/proctor/stretch.ts`, `lap/StretchCard.tsx`; commit a592d32).
  - Drag across the Whole lap traces to highlight any stretch. It shows as a band on the traces and a
    halo on the map. Click outside it or press Esc to clear it.
  - A card reads the stretch: its name ("T1 to T2", "Into T1"), its length, the time lap A gained or lost
    there, and where in the stretch that time went ("quicker at T5, slower at T6").
  - Up to three notes follow, in road order. The rest sit behind "+N more".
  - The notes cover braking point, number of brake applications, minimum, entry, exit and top speed,
    full throttle, pick-up, steering lock, lowest gear and slips.
  - Each note describes lap A against lap B ("braked 12 m later into T1"). None advises.
  - Differences under 6 m, 2 km/h or 5° of lock are left out, and the card says so.
  - A gear has to be held for 3 samples to count. That keeps the neutral pass-through of a shift
    (4→1→5 on Road Atlanta lap 22) from reading as "down to 1st".
- **Fewer words** (commit a03ddd5). Long explanations moved behind the (i) next to each panel's title.
  The panels themselves keep a headline.

  | Screen | Words before | Words after |
  |---|---|---|
  | Line tab | 684 | 160 |
  | Rig | 325 | 162 |
  | Sessions | 345 | 258 (most of what is left is the sessions table) |
  | Report card | 146 | 121 |
- **The car is now drawn after the Porsche 911 GT3 R (992).** It replaces the Mustang GT3 shape from
  yesterday (`tools/car-model`, `web/public/anatomy/gt3_endurance.glb`).
  - **Package:** the published figures. Wheelbase 2.507 m, 4.62 m long without aero devices, 2.04 m wide
    at the front axle and 2.05 m at the rear, 18-inch wheels.
  - **Shape**, matched by eye:
    - oval lamps on raised front fenders
    - the roofline running down into a louvred engine lid
    - wide round hips
    - a single light bar across the tail
    - louvres over the front wheels
    - a swan-neck wing over the engine lid
  - **Layout:** a 911's. The flat-six hangs behind the rear axle, the gearbox sits ahead of it, and there
    is no prop shaft. The radiator is in the nose, with pipes back to the engine, and the fuel cell is
    ahead of the footwell. Porsche does not publish where the radiator, fuel cell, oil tank and airbox
    sit, and the README says so.
  - **No badges, plain blue paint.** The twin stripes are gone. The name check now also bans
    "porsche", "911" and "crest".
  - **Explode rules:** the engine now leaves backwards and the gearbox rises.
  - **Copy:** the Lap picker's labels are "flat-six engine" and "gearbox and driveshafts", and the
    Anatomy footnote names the 911 GT3 R.
  - **Model:** 125 components, about 213,000 triangles, 1.1 MB compressed. It builds in about
    7 seconds, and the same source gives the same bytes.

**Decided**
- **The Anatomy car follows the 911 GT3 R's shape and layout, still without its marks.** To log in
  Notion → Decisions: "Anatomy car drawn after the Porsche 911 GT3 R (992), replacing the Mustang GT3
  shape (2026-12-11). Package from published figures; shape by eye from photos; layout from 911
  practice where unpublished. No badges or maker names, plain livery. Rationale: the driver asked."
- **Stretch notes compare lap A with lap B and never advise.** The same rule as the card. The subject is
  lap A, a reference lap is named as the other driver's, and the ideal lap's joins are marked.

**Checked**
- Web: 373 tests (+16 stretch reading, +1 distance ticks). The anatomy and picker tests open the new
  GLB: every component is claimed by a rule, no rule is idle, every tag and label hangs from a component
  that exists, and no component carries a maker's name. tsc and next build are clean.
- Screenshots on Road Atlanta (session 43, real data):
  - a stretch dragged, read, zoomed, then re-read on another lap
  - word counts per screen
  - the Anatomy screen, apart and together
  - the Lap screen's Car panel
  - none of these had console errors
- Car renders from the side, front, rear, three-quarter views and top, with and without bodywork.
- Not touched, so not re-run: parser, render-service, uploader.

**Next**
- The car's shape could go further with reference photos side by side. The nose and tail are the
  weakest likenesses.
- Stretch notes could add the lateral-g and line-distance channels.

## 2026-12-14 — Web packages patched (27 advisories → 2)

**Asked for.** The next item in the recommended order: the `npm audit` clean-up.

**Built**
- **Four direct packages raised, each within its current major version.** next 15.5.21 → 15.5.29,
  shadcn 4.16.1 → 4.24.1, vitest 4.1.10 → 4.1.12, postcss 8.5.25 → 8.5.35.
- **Nested packages refreshed within their parents' ranges.** cross-spawn 7.1.2, fast-uri 3.1.9,
  systeminformation 5.33.34, sharp 0.35.6. The raises above also brought undici 7.30.5, vite 8.4.2 and
  zod 4.6.7. Zod's jump from 3 to 4 comes from shadcn's tooling; nothing in Proctor imports zod.
- **Advisories:** 27 (3 critical, 14 high, 10 moderate) → 2 (1 high, 1 moderate).
- **No app code changed.**

**Left alone, on purpose**
- **The 2 left are one thing: Next 15 pins its own postcss at exactly 8.4.31.**
  - npm's only fix is Next 16, a major upgrade.
  - These postcss holes need a hostile stylesheet. Next runs that copy only at build time, on
    Proctor's own CSS, so nothing a visitor sends reaches it.
  - Forcing a version Next didn't choose would trade a hole nobody can reach for an untested build.
  - The real fix is the Next 16 upgrade, as its own piece of work.
- **The site doesn't use the features most of the Next holes sit in.** No page uses `next/image`, where
  the critical ones are. There are no server actions. They are patched anyway.

**Broke, and the way round it**
- **npm 10.9.9 crashes resolving vitest's peers** ("Cannot read properties of null (reading
  'edgesOut')").
  - That install was done once with npm 11.21.3, through npx.
  - The lockfile was then rewritten by npm 10, which drops npm 11's `libc` markers.
  - Vercel's and the rig's npm 10 install from it unchanged. `npm ci` and `npm install` with npm 10
    were checked in clean copies.

**Decided**
- **Patch within majors now; Next 16 is its own job.** To log in Notion → Decisions: "Dependency
  advisories cleared within current majors (2026-12-14). Next's exact-pinned postcss 8.4.31 left in
  place: build-time only, on our own CSS, no visitor input reaches it. Rationale: the only fix is
  Next 16, a major upgrade that deserves its own tested pass rather than an override inside Next."

**Checked**
- Web: 373 tests, tsc clean, next build clean.
- The production build (`next start`, not the dev server) with Road Atlanta session 43 mocked in:
  - Lap, Sessions, Rig and Anatomy screens all load, with no console errors.
  - The Lap and Anatomy screens look as before.
- Not touched, so not re-run: parser, render-service, uploader.

**Next**
- Stretch notes: add the lateral-g and line-distance channels.
- Next 16 (with React 19.2), as its own tested upgrade; it clears the last 2 advisories.
- Corner charts that fill their panel's height; saved layouts; the car's nose and tail.

## 2026-12-14 — Stretch notes read the line and cornering

**Asked for.** The next item: add the lateral-g and line-distance channels to the stretch notes.

**Built**
- **Line, at each apex the stretch holds.**
  - "ran 0.8 m wider at the apex"; on a stretch with several corners, "at the C3 apex".
  - The figure is the card's own reading (`readCorners` apexOffsetM, at lap A's slowest point, with the
    card's smoothing), so a one-corner stretch and the card's Line row say the same number.
  - It is listed from the card's 0.3 m.
- **Cornering, from lateral g.**
  - "0.23 g more cornering"; with several corners, "… in Turn 6".
  - The car's measured sideways force, averaged over 20 m before its peak is read, so a one-sample kerb
    strike is not a corner.
  - Compared corner by corner, both laps in the same window. It is listed from 0.1 g.
- **Both read only the corners whose fitted apex the stretch holds**, the ones its title names.
- **The (i) says why something wasn't compared:** no apex inside the stretch, a line that can't be measured,
  or lateral g missing. A lap without the channel, or with only zeros there, gets no cornering note:
  missing is not zero.
- **The quiet sentence names only what was checked:** "within 6 m, 2 km/h, 5° of lock, 0.3 m of line or
  0.1 g".

**How the lines were set (Road Atlanta, 24 clean laps)**
- **Cornering.**
  - Raw single-sample peaks spread 0.19 g lap to lap; averaged over 20 m, 0.06–0.10 g.
  - 0.1 g is passed by 27–50% of clean pairs per corner; speeds pass 2 km/h on 71–86%.
- **Line.**
  - Across a whole corner window, two clean laps' widest gap is 1–4 m, mostly wander on the approach,
    which is why the note reads the apex.
  - At the apex the median is 0.5–1 m, and 0.3 m is passed on 64–86% of pairs: the same footing as speeds.

**Broke, and fixed before commit**
- **A first version compared each lap's highest g anywhere in the stretch.**
  - Lap 22's 2.33 g in the Esses was set against lap 21's 1.89 g at Turn 6, and read "0.45 g more".
  - The same corner gives 0.23 g. It is now window by window.
- **A stretch titled "C3" said "more cornering in Turn 7".** The stretch's last four samples clipped T7's
  turn-in. Corners are now included by their fitted apex.
- **The Vercel production build of d8d2b23 (the package patch) failed.**
  - Next's Google Fonts loader crashed (`Cannot read properties of null (reading '1')`): Google's
    stylesheet gave a font URL without a file extension.
  - The branch preview of the same commit had built, and two local builds five minutes later fetched the
    font fine.
  - Redeployed the same commit. The live site stayed on the last good build throughout.

**Checked**
- Web: 388 tests (+15: line and cornering notes, the kerb strike, missing channels, one corner against
  another, a clipped neighbour, the card's own apex figure). tsc and next build are clean.
- The production build with session 43 mocked in. T6, C3 to T7 and a stretch of straight were highlighted:
  - the new notes show, and the straight says neither was compared;
  - the (i) reads its numbers from the code;
  - there were no console errors.

**Next**
- The build fetches Inter from Google Fonts each time. If that fails again, ship the font files with the
  app (next/font/local) so a build never depends on Google.
- Next 16 (with React 19.2) as its own tested upgrade; corner charts that fill their panel; saved layouts;
  the car's nose and tail.

## 2026-12-14 — Corner charts fill their panel

**Asked for.** The next item: the Braking, Steering and Throttle charts were a fixed 220 px, so a tall
Corner by corner panel left empty room under them.

**Built**
- **The chart takes the height the panel has left, never less than the old 220 px.**
  - A short panel looks and scrolls exactly as before.
  - A tall one, or the panel filling the screen, gives the corner the room.
  - It follows a resize both ways.
- **How:**
  - The three corner tabs are a flex column. The chart's box grows into the space left by the figures,
    the lap key and "More".
  - The chart measures its box's height as it already measured its width, and draws at that size, so its
    text stays real 10 px text.
  - The drawing sits on top of the box rather than inside its flow, so it can't hold the box open when
    the panel shrinks.
- **From 380 px up the value axis has five lines instead of three.**
- **Other tabs:**
  - Throttle's Throttle/RPM/Gears switch keeps its own width.
  - The Line tab already filled its height.
  - The Grip tab, whose chart sizes itself, is unchanged.

**Checked**
- Measured in the production build with Road Atlanta session 43 mocked in:
  - Track first (panel 347 px): chart 220, scrolls as before, on every corner tab, with More open too.
  - Panel filling the screen (802 px): Braking chart 565, Throttle 529, no scroll; what is left is the
    panel's own padding.
  - Put back, then Traces first (312 px): 220 again.
  - No console errors.
- Web: 388 tests, tsc and next build clean. No logic changed, so no new tests.
- b4ff205 (stretch notes) is live on Vercel and Render; the font fetch behaved this time.

**Next**
- Saved layouts: name and keep your own panel arrangements beyond the two presets.
- Next 16 (with React 19.2) as its own tested upgrade; the car's nose and tail.

## 2026-12-14 — Saved layouts

**Asked for.** The next item: keep your own panel arrangements under a name, beyond Track first and
Traces first.

**Built**
- **A named layout is one more button beside the two presets.**
  - One click puts every panel back where you saved it.
  - The button is lit while the screen is that layout. Move a panel and it goes out, as the presets do.
- **Save** sits beside the buttons (`components/proctor/shell/TopBar.tsx`).
  - It reads "Save", outlined, only while the arrangement on screen has no name. Otherwise it is just
    the icon.
  - It opens a name field. After changing a named layout, the field holds that layout's name, so one
    click replaces it ("Replaces Rig monitor.").
  - Below the field are the layouts kept: click one to put it on screen, the pencil to rename it, the ✕
    to delete it (it asks once: Delete / Keep).
- **Rules** (`lib/proctor/workspace.ts`), each refused with a one-line reason under the field:
  - Names are unique regardless of case, at most 18 characters, and can't be a preset's name, so two
    buttons never read the same.
  - An arrangement is kept once: saving what is already a preset or a named layout says which one
    ("This is Track first already."), so one click never lights two buttons.
  - At most 4, which is what the bar has room for ("4 are kept. Delete one to save another.").
  - Saving an empty screen is refused.
- **Kept in this browser,** like the layout in use: localStorage `proctor-lap-layouts-v1`.
  - Entries that don't read, overlap, repeat a name or take a preset's name are dropped when read.
  - Another tab of the same browser picks up a save, rename or delete. Its own screen's layout is
    left alone.
- The Panels menu's footer is shorter: "Layouts are kept in this browser."

**Decided**
- **Per browser, as the layout in use already is** (2026-12-12): there are no accounts, and the rig
  monitor and a laptop want different lists. No new Decisions entry; this extends that one.
- **No more presets.** Two presets plus four of your own cover "if two are not enough" without the app
  guessing arrangements for you.

**Checked**
- Web: 402 tests (+14):
  - round-trip;
  - bad entries, repeats, preset names and the cap when read;
  - name tidying;
  - save, replace in place, and the copy kept apart from the grid;
  - every refusal;
  - rename (including a change of case) and delete.
- tsc and next build clean.
- In the production build with Road Atlanta session 43 mocked in, every step ran with no console
  errors:
  - save "  Rig   monitor " (kept as "Rig monitor");
  - replace, then refuse a preset's name;
  - reload: both kept, the right one lit;
  - change a named layout and Save offers to replace it;
  - rename refused twice, then done;
  - delete with its confirm;
  - four kept and a fifth refused;
  - a second tab deleting one, followed by the first.
- The top bar never overflows:
  - 1440 and 1920 px: four named layouts fit.
  - 1280 px with four 18-character names: the names and the session line both shorten with "…", and
    the full name shows on hover.

**Next**
- Next 16 (with React 19.2) as its own tested upgrade: it clears the last 2 audit advisories.
- The car's nose and tail.
- Self-host the Inter font if Google Fonts fails a build again.

## 2026-12-14 — Next 16 and React 19.3

**Asked for.** The next item: Next 16 as its own tested upgrade, which also clears the last 2 audit
advisories (Next 15 pinned postcss 8.4.31).

**Changed**
- **next 15.5.29 → 16.5.1; react and react-dom 19.1.0 → 19.3.1** (with their types).
  - 19.3 rather than the 19.2 planned: Next 16.5 renders the app with its own React 19.3, and the
    installed copy now matches it.
- **`npm audit`: 0 advisories,** down from 2. Next 16.5.1 brings postcss 8.5.23.
- **No app code changed.** Next 16's main break is that `params`, `searchParams` and `cookies()` must
  be awaited, and they already were. There is no middleware, webpack config, image config or
  `next lint` here to move.
- **Builds use Turbopack, Next 16's default.** Compile takes 4 s, and `next dev` is ready in 0.2 s.
- **`tsconfig.json`** was rewritten by Next on the first build: `jsx: react-jsx` and
  `.next/dev/types` in `include`. Kept as it wrote it.
- **`next-env.d.ts` is no longer tracked** and is in `.gitignore`, as Next's own docs now say.
  - Next 16 points it at `.next/dev/types` after `next dev` and at `.next/types` after `next build`,
    so tracking it would put a change in every commit.
  - `tsc` passes without it.
- **Next's agent file is off** (`agentRules: false`, `experimental.agentUpgrade: false` in
  `next.config.ts`).
  - Next 16's `next dev` writes an `AGENTS.md` of its own instructions for AI coding agents into
    `web/`, and rewrites it if deleted.
  - The repo's agent instructions stay in one place, the root `CLAUDE.md`.

**Decided** (Notion → Decisions, to copy)
- "Agent instructions live only in CLAUDE.md (2026-12-14). Next 16 generates a web/AGENTS.md;
  switched off in next.config.ts rather than kept alongside. Rationale: one source of truth for how
  to work in this repo, and nothing tool-managed rewriting it."

**Checked**
- Web: 402 tests, tsc and `next build` clean.
- `npm ci` from the new lockfile passes with npm 10 and npm 11 (Vercel builds on Node 24, which
  ships npm 11).
- Production build with Road Atlanta session 43 mocked in, with no console errors:
  - the Lap screen and all five corner tabs;
  - Traces first;
  - a highlighted stretch, reading what it did on Next 15 (T6, +1.12 s, braked 37 m later, 0.38 g
    more cornering);
  - the card's (i);
  - the compare-against picker;
  - the full saved-layouts run, including a second tab;
  - Sessions, Rig and Anatomy (the car's model loads);
  - a first visit without the setup cookie (rig setup opens).
- `next dev` serves the page and the car model, and writes no `AGENTS.md`.
- Saved layouts (3ef89d9) are live on Vercel and Render.

**Next**
- The car's nose and tail.
- Self-host the Inter font if Google Fonts fails a build again.

## 2026-12-14 — The car's nose and tail

**Built**
- The Anatomy car's nose and tail, matched to the maker's own press photos of the 911 GT3 R (992)
  from the front, rear, side, top and three-quarters. Heights were read off the side-on photo,
  scaled to the published wheelbase. The photos are not in the repo; the README links them.
- **Nose:**
  - round lamps, about 250 mm across, on the steep slope where each fender falls to the nose, with
    four square light modules in a block behind the lens;
  - the fender's crest higher over the wheel and falling steeply ahead of it, and the nose lower;
  - one wide, low intake above the splitter, in three openings split by thin pillars (was three
    separate panels set higher);
  - the radiator's outlet moved back to the windscreen;
  - the vent behind each front wheel moved up the fender.
- **Tail:**
  - the roofline carried down in a fastback to a lower engine lid (the deck was flat and high);
  - a thin light bar in a dark band under the lid's edge, lamps at each corner, following the
    tail's curve so it shows across the full width;
  - the big mesh panel replaced by a low opening in the middle of the bumper, raised round the
    exhaust's two tips, now side by side at the centre (were two pipes set wide apart);
  - a diffuser with two strakes and tall outer fences that hang nearly to the ground (was six thin
    strakes);
  - the wing nearly the body's width, its swan necks set wide, its endplates hanging lower;
  - a larger intake ahead of each rear wheel.
- **Fixed on the way:** the airbox stuck out through the rear bumper by about 40 mm; it now sits
  under the engine lid's louvres, wherever the lid is.
- Same 125 named parts, so the exploded view, the picker and every label are unchanged. The model
  is 1.15 MB.

**Checked**
- Web: 402 tests (the anatomy and picker tests open the new model).
- Rendered from eight angles beside the photos.
- A check that no inner part reaches above the body's surface: only the exhaust tips (on purpose)
  and the roll cage by 8 mm at one sampled point, as before this change.
- Production build: the Anatomy screen assembled and exploded, and the Lap screen's Car panel, with
  no console errors.
- Next 16 (885d3b3) is live: Vercel production dpl_G6Hngy4GophxBcy3WwXgB1bwuQg4 READY, Render
  dep-dcg4c97f3r2c73fpteq0 live.

**Next**
- Self-host the Inter font if Google Fonts fails a build again.

## 2026-12-14 — Inter ships with the app

**Built**
- The Inter font now lives in `web/app/fonts`, with its licence (`OFL.txt`), so a build never fetches a
  font. Before this, every build downloaded Inter from Google Fonts. That broke one production build
  today (the d8d2b23 entry above).
  - The files are Google Fonts' own Inter 4.001, as packaged by Fontsource
    (`@fontsource-variable/inter` 5.3.2). They are not a package dependency.
  - Checked against what Google served the build: same version, same characters, same outlines and
    features.
- The Latin file loads through `next/font/local`, so it keeps what `next/font/google` gave it: a
  preload, hashed long-cached URLs, and an Arial fallback sized to match while it loads.
- The other six subsets (Latin Extended, Greek, Cyrillic and Vietnamese, with their extended
  ranges) are in `fonts/inter-subsets.css`. They use the same character ranges as Google's
  stylesheet, and a browser fetches each only when a page shows one of its characters.

**Checked**
- `next build` passes with all outbound network blocked.
- In the production build with Road Atlanta session 43 mocked in, the Lap screen is pixel-identical
  to the Next 16 run that used Google's copy.
  - It loads one font file, the preloaded Latin one, and makes no request to any other site.
- A test line with Polish, Swedish, Greek and Vietnamese letters fetches only the subsets it needs,
  and all of it renders in Inter.
- Web: 402 tests, tsc clean.
- The new nose and tail (e21ce9f) are live: Vercel production dpl_Ce8uHLfT9FhYhT5ebZCSnrssBFKF
  READY, Render dep-dcg52trtqb8s73bo6n3g live.

**Next**
- The list from the 2026-12 redesign is done.

## 2026-12-14 — The record moves into the repo

**Built**
- `docs/decisions.md`: every settled call in one place, newest first, each with its reason and where it's
  explained. It collects the decisions the build log had marked "copy to Notion" (911 car, Lap layout,
  packages, AGENTS.md, references, grades and others). The Mustang car is marked Superseded.
- `CLAUDE.md`:
  - The start ritual reads this log's latest entry and `docs/decisions.md`.
  - The end ritual writes to them.
  - "Before re-opening a settled question" checks `docs/decisions.md` first.
  - A new "Where the record lives" section says how to switch back.
- This log's header and `docs/weekly-reconciliation-routine.md` say the same.

**Decided**
- **The repo is the record while Notion is disconnected** (top entry in `docs/decisions.md`). Cloud
  sessions have no Notion connector, so the Notion steps were being skipped every session. The user may
  switch back. The steps are in that entry: connect Notion, copy the entries across, restore the
  wording from `git show 3b3625f:CLAUDE.md`.

**Not changed**
- `docs/caden-claude-project-instructions.md` (pasted into the claude.ai Project) still says Notion.
  Chats there may have a Notion connector that these code sessions don't.

**Next**
- Proposed, not yet agreed: per-corner history across sessions (same car, same layout). For each corner,
  how the driver's own time, braking point and minimum speed moved from session to session. Delta compares
  one lap with a pro's; it doesn't show whether the driver is learning. Needs the rig's re-ingest (Phase 0)
  so older sessions carry a layout and car.

## 2026-12-15 — The analysis audit, and each corner across your sessions

**Asked**
- "Push and start the per-corner history. Can you check the brain and math behind the recommendations
  and analysis? I want it to be bullet proof and top notch."

**The audit** (0583ed6 web, cf3e68b parser). Every fix has a test that failed before it.
- **The lap clock.** The web rebuilt each lap's clock from speed over equal steps, so a lap that ran
  wide drove further at the same speed and read as level. Miami lap 1: a T1 overshoot (35 m more road)
  read as a 0.90 s gain; it was a 0.94 s loss.
  - Web: the rebuilt clock follows the path the lap drove (its own GPS), scaled to the recorded lap
    time. Rebuilt lap times land within 0.11% of the recorded ones.
  - Parser: each lap now carries its measured clock, when the car crossed every grid point, read
    between ticks (`laps.grid_clock`), stored as `lap_traces.elapsed_s` (migration 008). The web uses
    it in place of the rebuilt one after checking it is a clock (`ledger.measuredClock`), and asks for
    the column only once it exists, so Vercel can deploy before Render migrates. `delta_time` and
    `corner_sections` read it too.
- **Gaps close exactly.** Lap gaps and the start/finish unwrap use the recorded lap times.
- **Braking zones start at a brake point**, the first of the two laps', never at the corner window's
  edge. Road Atlanta had billed 0.85 s of approach straight to braking.
- **Two laps are compared in the same turn.** Lap B's slowest point is looked for within 30 samples of
  lap A's, and brake points further apart than that are not compared. A window holding several turns
  had compared brakes 597 m apart.
- **Points are read between grid samples**, with one notice rule for the card and the stretch notes:
  5 m, or one grid step if that is longer.
- **Grades place each lap by the middle of its slot.** 11 laps no longer give three Fs; the 5th of 6
  is a D.
- **Lock** counts only the wheel turned into the corner, not a catch the other way.
- "Close to your best lap" is no longer said of a phase this lap gained time in.
- **Chicanes are corners.** A dip's prominence was capped by the bump to its neighbouring dip, so both
  dips of a chicane fell under the noise floor and the corner vanished (Road Atlanta's T10, a 78 km/h
  Miami left). Prominence is now topographic: measured against the ground the car climbed back to.
  And a fast corner whose apex was already above 90% of its flank ended one sample past the apex; it
  now runs until half the speed it lost has come back. Corners found: Road Atlanta 4 → 5 (session 43)
  and 5 → 6 (32), Miami 5 → 6 (34) and 4 → 5 (41); Navarra and Long Beach unchanged.
- **Grip says only what the channels show.** The vertical accelerometer reads about 1 g at any speed:
  downforce pushes the car down and the road pushes back as hard, so it cancels out of what the
  accelerometer feels. Horizontal over vertical g is therefore not the tyres' friction coefficient and
  cannot show downforce. The payload compares the band with the most force against the slowest,
  describes the load curve's two ends, and its caveat says why. The test fixture had put downforce
  into VertAccel; it no longer does.
- **Slips are counted in full.** `lockup_wheelspin` keeps every slip per lap (`per_lap`), past the
  capped detail lists. The card and stretch notes count from it, and for a session ingested before
  they say the count is incomplete rather than print a short count as a full one.

**Built: Corner history** (b923043 and this entry's commit)
- A Lap-screen panel, "Corner history", from the Panels menu. For the corner open in the tabs: each of
  the driver's own sessions in this car on this layout, by its quickest clean lap, read through this
  session's corners and metre scale.
  - **time**: across the stretch the card gives the corner (its start to end, 14 samples either side,
    stopped halfway to the next corner), by the lap's own clock. ≈ marks a rebuilt clock.
  - **slowest** speed in the corner's own turn; **brakes**, metres before the apex the brake went on
    (— where the lap did not brake for that turn); **exit** speed.
  - One sentence: the quickest, and where this session sits ("Quickest of 24: 17.80 s on 8 Sept. This
    session: 17.96 s (+0.16)."). The gap is taken between the two times as printed.
  - The times as a line in date order, this session in lap A's colour; a table with every number.
    Nothing graded, nothing advised.
  - ‹ › step the corner and move the tabs with it. The chart answers the keyboard (arrows, Home, End)
    as well as the pointer. A short panel scrolls rather than hide the table.
- `GET /api/session/{id}/history` reads the traces server-side in one query and sends only numbers.
  Other drivers' reference laps are left out.
- Found while building it: a detected corner can hold several turns, and the lowest speed anywhere in
  its window landed in a different turn on 4 of 319 lap-corners in the saved sessions (Miami). Each
  lap is now read in the corner's own turn (within 30 samples of its apex, the card's pairing rule).
  Braking the car then sped up from by more than 1.5 m/s counts as for an earlier turn: without that
  guard, a lap that only lifted read "573 m". On the saved sessions no braked lap-corner sped up at all.

**Checked**
- Web 450 tests, tsc clean, `next build`. Parser 156 collected: 150 pass, 6 golden skip. Render
  service 75. Uploader 17.
- Production build with Road Atlanta session 43 and the July session (32) mocked in, numbers measured
  by the panel's own code: T3 18.41 → 17.96 s, braking 73 → 83 m before the apex. A layout check with
  session 43's 24 clean laps standing in for sessions (not real sessions). Narrow, short, full-screen,
  keyboard and error states looked at.

**Needs the rig**
- Copy the new `uploader` folder to the rig and run `uploader/reingest.bat`. Stored sessions then get
  the measured clock, the new corner detection, every slip counted, and full-precision GPS and layout
  and car identity. Until then every history time shows ≈ and older sessions say slip counts are
  incomplete.
- Migration 008 applies when the Render service boots after main deploys.

**Decided** (top of `docs/decisions.md`)
- Corner history: the driver's own sessions, same car and layout, each by its quickest clean lap.
- A lap's clock is measured where it can be, rebuilt from path where it cannot.
- Grip is described from what the accelerometers can feel.
- Grade fifths are cut by the middle of each lap's slot.

**Next**
- Sub-tick lap times. Lap times are whole 60 Hz ticks, up to 16.7 ms off; reading the line crossing
  between ticks would make them exact. (Done in the next entry.)
- A history row could open that lap as "compare against".

## 2026-12-15 — Exact lap times

**Built: laps timed at the line** (this entry's commit)
- A lap's time was its lap counter's ticks over 60: a whole 60th of a second, up to 16.7 ms off, and two
  laps a few ms apart could swap or tie. Now the parser finds where LapDistPct turns over, from just
  under 1 to just over 0, near each end of the lap. It reads each crossing between the two ticks either
  side (at a steady pace: a tick is a 60th of a second) and times the lap from one to the next.
- The line is read only where it is unmistakable: one crossing within 0.1 s of where the counter
  changed, in a step a car could drive in one tick. Anything else (an out lap from the pits, a reset or
  tow, a run too short to have two ends) keeps its tick count as before, with `timed_at_line` false.
- The lap's clock (`elapsed_s`) is read over the same span, one tick past the line at each end, so grid
  point 0 and the last grid point are timed between ticks too, and coming round to grid point 0 takes
  the lap time. Before, a run whose first tick was already past grid point 0 started its clock late: by
  up to 11 ms on the test session, and 41 ms with a counter that turns over two ticks late.
- Checked against crossings solved exactly: 243 laps, pace varying ±60% round the lap, the counter's lag
  changing lap to lap between 0 and 1 tick, distance stored as float32. All timed at the line; worst
  error 7 µs.
- The six saved production sessions show the counter never turns over before the line (that would
  flatten a lap's whole grid). How many ticks after is unknown until a re-ingest stores the clock, so
  the ingest log now says per session how many valid laps were timed at the line, and which were not.
- The golden test now requires every valid lap in the fixtures to be timed at the line.

**Checked**
- Parser 170 collected: 164 pass, 6 golden skip (14 new). Render service 76 (1 new). Web 450, no web
  change: the clock check (`measuredClock`) still holds, since the last grid point comes before the line.

**Needs the rig**
- Times change only when a file is parsed again: new uploads, or `uploader/reingest.bat` for stored
  sessions. Each lap moves by under a tick (17 ms). Laps that tied now have an order, so a grade can
  move between two laps a few ms apart.
- The Long Beach tripwire figure "pace improved 0.213 s" was measured on tick counts and will move by a
  few ms. Re-measure it with the fixtures and correct CLAUDE.md.
- After the re-ingest, Render's log should say "N of N valid laps timed at the line" for every session.
  A valid lap "by ticks" means either a counter more than 0.1 s late (widen `LINE_SEARCH_S`) or a lap the
  counter cut somewhere other than the line. iRacing documents one such flicker at race starts: the
  counter goes up at the line and back a second later. The lap after it would be timed by ticks a
  second short and still count as valid, so find it before trusting that session's best lap.

**Decided** (top of `docs/decisions.md`)
- Laps are timed at the line, between ticks; by the tick count only where the line can't be found.

**Next**
- A history row could open that lap as "compare against".
- If the re-ingest log shows valid laps timed by ticks, look at those files first.

## 2026-12-15 — Corner history sets lap A

**Built: a history row opens that lap as "compare against"** (this entry's commit)
- Click a row in Corner history, or a point on its chart (or Enter on a focused point), and that
  session's lap becomes lap A, as if chosen in the picker. Every view follows: the report card ("Your
  best lap on 16 Jul braked 29 m later into Turn 6"), Corner by corner, the Laps panel's A slot, the
  traces. This session's row puts its own best lap back.
- An A marks the row whose lap is A. The chart draws that session in lap A's colour, and this session
  in light ink when it isn't A. The tooltip says which point is lap A, or offers to set it.
- The corner stays. A new lap A clears the selected corner, so the panel jumped to whichever corner
  lost most against the new lap, and T3's times turned into another corner's. `historyPick` now sends
  the pick and then re-selects the corner it was made at.
- The picker shows a lap it doesn't list. It offers one lap from other sessions (the quickest), but
  the history can pick any session's best. That lap now appears under "Your other sessions",
  selected, marked "picked in Corner history" (`pickedOffList`). Without it the picker hid what every
  view was drawing.
- Touch: a tap on the chart reads a session, and a tap on a row sets it, so reading the chart on a
  tablet never changes lap A. Fixed on the way: a tap showed this session's numbers, not the tapped
  one's. A finger fires pointerleave as it lifts, which cleared the point before the tap focused the
  chart.
- Report card: the value column is capped (`fit-content(128px)`). A long sub-label ("widest gap to
  your best line on 16 Jul") took its full width first and squeezed the Line sentence to one word a
  line. Found in the screenshots, not the tests.

**Checked**
- Web 459 (9 new). tsc clean, `next build` passes. No parser or render-service change.
- Production build with the saved Road Atlanta sessions 43 (open) and 32 (16 Jul): mouse, keyboard
  and touch each pick or don't as above. A second click on lap A reloads nothing; T3 reads ≈18.41 s
  for July before and after; no page errors.

**Decided** (top of `docs/decisions.md`)
- A corner-history row sets lap A; the corner the choice was made at stays selected.

**Next**
- Proposed, not yet agreed: consistency through each corner, meaning how widely the driver's own clean
  laps spread through it, this session and session to session. The history shows each session's
  quickest lap; the spread shows the rest, and nothing measures it yet.
- If the re-ingest log shows valid laps timed by ticks, look at those files first.

## 2026-12-15 — Consistency through each corner

**Built: how widely your clean laps spread, corner by corner** (this entry's commit)
- A new Lap-screen panel, Consistency (Panels menu). One row per corner, widest spread first. Each dot
  is one clean lap's time through the corner's stretch (the one the card and the history use), in
  seconds behind that corner's quickest lap, so one scale serves every row. The shaded bar is the
  middle half of the laps, the tick in it the middle lap, and the number is the bar's width.
- The middle half is the 25th to 75th percentile, read between laps as numpy does
  (`web/lib/proctor/consistency.ts`). One lap with a moment in it moves the full range as far as the
  moment went, but the middle half by one lap's place at most. It needs 5 clean laps, the same as a
  grade; with fewer, each lap is drawn and no bar is.
- The scale stops at the furthest fence (Tukey: 1.5 middle halves past the slow end of the bar). A lap
  past it is drawn as one caret at the edge; the tooltip names it and the others past the edge.
- Laps A and B are drawn in their colours. Clicking a dot puts that lap in B and keeps the corner
  picked; clicking elsewhere on a row picks the corner. On a touchscreen a tap reads a dot and picks the
  corner, never changes lap B. Under the list, the picked corner in one line: its middle half, and the
  spread of its braking point and slowest point (braking over the laps that braked for the turn).
- Real numbers, Road Atlanta session 43, 24 clean laps: T3 0.46 s, T6 0.20 s, T7 0.16 s, C3 0.15 s.
  T3: braking point spread 13 m, slowest point 9 km/h; quickest 17.80 s (lap 33), which is not the
  best lap's 17.96 s.
- Corner history shows the same thing session to session: behind each session's point, faintly, every
  one of its clean laps through the corner, the middle half as a bar, and a new "spread" column. The
  server reads every clean lap's clock for the open session and then the newest sessions, 200 laps at
  most (`spreadSessions`); an older session past that shows —, and the (i) says so.
- `CONTEXT_INK` moved to `channels.ts`, shared by both panels.

**Fixed on the way**
- The panel's rows were a button beside a dot strip. Each row is now one button with its strip inside.
  A touchscreen's tap adjustment looks for the nearest clickable element, and the strip was not one.
  The first test run did send taps near a row's edge to the next row, but a re-run showed the panel had
  still been sliding into place when the tap was aimed, so that miss was the test's. The one-button
  row stays: it is the sounder structure.

**Checked**
- Web 476 (17 new). tsc clean, `next build` passes. No parser or render-service change.
- Production build with saved Road Atlanta sessions 43 (open) and 32 (16 Jul, 4 clean laps, so no bar):
  a dot click sets B and keeps the corner, a row click picks it, a tap changes nothing, no page errors.
  Layout also checked with a made-up 11-session history (layout only, not real data).

**Decided** (top of `docs/decisions.md`)
- Consistency is the middle half of the clean laps, needs 5, and is described, never graded.

**Next**
- Track limits and a better map (asked for in the same message): see the next entry.

## 2026-12-15 — Track limits and the road

**Built: the road's edges, from where the car went** (commit 9710f0b)
- `web/lib/proctor/road.ts` builds the road from the session's clean laps in four steps. (1) Coverage:
  how far either side the clean laps' cars reached, a car's width wide (1 m either side of the
  reference point, assumed), one lap at most 1.5 m past the next, then the smallest curve outside
  every lap's reach that is smooth over 12 m. (2) The stored boundary: the sim's own on-track flag over
  every lap of every session here (track_boundaries), accepted only up to 1.5 m past the coverage and
  only along stretches where most points within 12 m agree. A tow or a trip across the infield stays
  out. (3) Contacts: where a line bends no more than it has to, it touches the edges in a fixed pattern:
  outside before a bend, inside at the apex, outside after. That is read from the line's own curvature.
  (4) The rest is assumed: a road 12 m wide, placed so its edges sit on those contacts and on the
  coverage, smoothed, with a straight carried on through a gentle bend only as far as the coverage
  allows.
- An edge is "reached" where a clean lap's car got to it (within 0.35 m) and "assumed" everywhere
  else. The known limit: a chicane taken straight touches neither edge, and there the road can be
  several metres out. The synthetic test circuit holds it under 6.5 m.
- Real data, Road Atlanta session 43 (24 clean laps; the stored boundary from 1 session, 37 laps):
  built in 39 ms; edges reached on 18% of the left and 31% of the right (24% overall); the boundary
  widened it at 843 of 1000 points; 22 contacts; line length 4043 m. With session 32's laps added,
  the edges' sharpest kink is 1.6° (left) and 1.7° (right) against their neighbours: no notches.

**Built: the Road panel** (this entry's commit)
- A new Lap-screen panel and a third preset, "Road first" (the road with the tabs under it, the card
  and laps down the right). `web/components/proctor/lap/TrackPanel.tsx`; the arithmetic is
  `web/lib/proctor/trackView.ts`.
- The road at true scale: asphalt between the edges, solid where reached and dashed where assumed,
  the darker band where the middle 80% of the clean laps ran, a car wide. Laps A and B on it, lap B
  in its colour or by pedal (brake, throttle, both, neither), each with a car at the shared cursor.
- Three views. Lap and Corner are turned to fill the panel when that draws them at least 15% larger
  than north up; the compass in the corner switches to north up and back, and the choice is kept in
  the browser. The corner view frames the bend: at most 220 m before the apex and 160 m after.
  Chase sits behind lap B's car and turns with the road. The wheel zooms at the pointer, a drag
  moves the map, a click puts the cursor on lap B's line, a double click resets.
- Replay: both cars start level and each runs on its own lap's clock (`ledger.elapsedCurve`; the
  ideal lap's joined clock as lap A), so the distance between them on the road is the time between
  them. A chip shows how much longer lap B has taken than lap A from the start to here. From the
  cursor it runs a full lap and stops; in the corner view it goes round the corner again and again.
  Speeds ¼× to 4×. The other panels follow it ten times a second; moving the cursor elsewhere ends it.
  Lap 3 against the best lap (22) at Road Atlanta: +0.26 s 2.5 s after starting from the cursor; through
  T3 at half speed, −0.02 s.
- Under the map, the road across at the cursor: its edges, each clean lap's car, laps A and B, and how
  much room lap B left to the widest clean lap on each side.
- `PEDAL_COLOR` and `PEDAL_LABEL` moved to `pedals.ts`, shared with the Line tab.

**Fixed on the way**
- The corner view framed T3 as a third of the lap. The saved Road Atlanta bundle's "Turn 3" runs from
  0.08 to 0.27 of the lap (about 770 m: the detector merged T1 to T5), so its whole stretch was most
  of the track. The frame now keeps to the bend round the apex.
- The play button resumed a replay paused in another view, so a corner replay started its cars off
  screen (found in the screenshots). A paused replay now resumes only in the view that started it.
- The road's "other sessions" were not that: the stored boundary includes this session's own laps
  (here it is this session alone). Renamed `fromBoundary`, and the panel's note now says what it is.
- A drag selected the scale bar's text; the "your laps" key was invisible; in Pedals the legend pushed
  the (i) onto a line of its own; the gap chip fell back to a system monospace font.

**Checked**
- Web 524 (30 new). tsc clean, `next build` passes. No parser or render-service change.
- Production build with the saved Road Atlanta session 43: every view, the north toggle, pedals, the
  replay in chase and corner views, zoom and drag (no text selected), at 1440 and 700 px wide. No page
  errors.

**Decided** (top of `docs/decisions.md`)
- The Road panel draws an assumed road and says which parts are assumed.

**Next**
- Corner detection merges runs of bends: Road Atlanta's T1 to T5 is one 770 m corner in the saved data.
  Check what the current detector gives, then split where the line goes straight between bends.
- Kerbs where the car rode them: the parser can record where a lap was on a kerb, on the paint or off
  the track (PlayerTrackSurfaceMaterial, already read), so the road can draw them. Needs a re-ingest.
- A professional-level ideal lap (asked for with this item): options to write up for a decision.

## 2026-12-15 — Kerbs, the white line and trips off the track, on the road

**Built**
- The parser records what was under the middle of the car at each grid point of every lap
  (`laps.grid_surface`, from TrackSurface and TrackSurfaceMaterial, both already read):
  0 none (pits, not in the world), 1 road, 2 paint, 3 kerb, 4 off the track. A slice takes the
  highest code any of its ticks had, so a kerb touched for one tick still shows; a slice no tick
  landed in takes the nearest tick's. A file without the channel carries no reading at all, never
  "road".
- Migration 009 adds `lap_traces.surface SMALLINT[]`; ingest writes it as whole numbers (NULL when
  the file had no channel). Render applies 009 when it next boots from main.
- The web reads it only once the column exists (one information-schema check for both optional
  columns, `elapsed_s` and `surface`), and only when every value is a known code and there is one
  per grid point. A NULL inside the array read as code 0 until a test caught it.
- The Road panel draws, from every lap that carries the reading:
  - kerbs, red and white, where the middle of the car rode one: along the middle of where those laps
    were on it, 1 m wide in 1.5 m blocks (assumed), true size when zoomed in, 3 px at least;
    gaps of up to two grid points joined, a kerb over the line kept whole;
  - white dots where the middle of the car was on the paint within 2.5 m of an edge (half the car
    past the white line), lap B's own in its colour, the start line left out;
  - a red mark where a lap left the track (track_edges' excursions, already stored, so this works
    on today's data), at that lap's own line where the sim first said it was off. Laps with no time
    are left out. Marks that would sit on one another are one, numbered; a click shows its laps in
    turn as lap B, with the cursor where it went off.
- The (i) says all this, and that a wheel on a kerb with the middle of the car on the road is not in
  the data, so the track has more kerb than is drawn. Without the reading it says kerbs show once the
  file is uploaded again.
- The strip under the map said "← -0.1 m" when lap B went wider than every clean lap. It now says
  "0.1 m wider".

**Checked**
- Parser 177 collected: 171 pass, 6 golden skip (7 new). Render service 78 (2 new). Web 539 (15 new).
  tsc clean, `next build` passes.
- Production build with the saved Road Atlanta session 43: 12 trips off the track drawn as 9 marks
  (one, 295 s on the grass on the last, untimed lap, left out); a click on lap 7's mark made lap 7
  lap B with the cursor at its trip. No page errors.
- Kerbs and white dots were checked for layout only, on a copy of session 43 given SYNTHETIC codes
  (a car's middle near an edge called a kerb). No real kerb data exists until a file is re-ingested.

**Decided** (top of `docs/decisions.md`)
- Kerbs, the white line and trips off the track are drawn from the sim's own surface flags at the
  middle of the car, and say so.

**Next**
- Re-ingest a session (`uploader/reingest.bat`) once this is on main, so kerbs show from real data,
  then look at them on Road Atlanta.
- Corner detection: write up the merged-complex finding with options.
- A professional-level ideal lap: write up the options for a decision.

## 2026-12-15 — Corners: where they end, and the ones speed could not see

**Built**
- Corners still come from the reference lap's speed, but now read two more of its own channels
  (`parser/proctor_parser/analysis/corners.py`):
  - **The line ends a corner.** A corner ends where the line has run straight for 40 m (straighter
    than a 250 m radius, or than a quarter of the corner's own tightest curvature for a gentler
    sweeper), when that comes before speed is back to 90% of the next straight's. Before, a slow
    corner onto a straight ran on down it, so its exit speed was read near top speed and its time was
    mostly straight: Road Atlanta's T7 734 → 154 m, Road America's T8 1007 → 186 m, Miami's T4-T8
    (session 41) 1265 → 641 m, Long Beach's C6 387 → 138 m.
  - **The throttle keeps a braked-for corner.** A dip braked into (3 m/s or more) and left flat out
    is a corner even when the next corner's braking comes before speed has risen 3 m/s: Road Atlanta's
    T1 had vanished into a 771 m "T3" in session 43. One more appeared at the Hungaroring (0.419,
    braked 198 → 162 km/h, then flat out). Flat out is 95% of the lap's own top throttle.
  - **Bends lifted through are corners** (`"kind": "lift"`): the line tighter than 250 m for 40 m or
    more, the throttle off full for 15 m or more in it or up to 60 m before it, and back on before the
    next corner (a lift that runs on into a corner is that corner's lift-off). Its apex is where the
    line is tightest, since speed can climb all the way round. Found: Road America's T7, the Carousel
    (513 m, half throttle) and T13; Mugello's first Arrabbiata (T8); Road Atlanta's esses (T5) in
    session 32, where the best lap went to half throttle (flat in session 43, so not there); two fast
    lefts at Navarra (session 35). Flat-out bends stay out: Road America's Kink, Long Beach's
    Shoreline Drive, the left before the Hungaroring's T9.
  - **A lift late in a corner's own bend** after speed had come back runs that corner on to where its
    line straightens, when no longer than the corner: Road Atlanta's T1 in session 32, lifted for the
    crest, 207 → 325 m (session 43's T1 is 292 m). Longer, it is a corner of its own.
- Every module that reads corners now passes the same channels. input_overlay passed speed alone, so
  its corners were not the card's; the test now finds every reader of `detect_corners` by itself.
- input_overlay's brake-onset search ran back 15% of a lap from a corner's start, so a corner taken
  without braking reported the corner before's braking as its own. It stops at the previous apex.
- Web: `Corner.kind`. In a lift corner the card, the ledger, the history and consistency read both
  laps' speed at its apex, labelled "Apex speed" / "apex" (types.ts, ledger.ts `apexIndex`). The note
  on how corners are found (provenance.ts) is rewritten; it said "the reference lap's curvature",
  which was never how they were found.
- Road Atlanta's T1 seed span opens at 0.095: its slowest point is 0.1045 on session 32's best lap.

**Measured** (reference laps of 13 saved sessions, `detect_corners` old against new)
- Mean corner length 229–696 m before, 158–435 m now; the share of the lap inside corners 54–65%
  before, 33–58% now. Road America: 7 corners → 10, 519 → 233 m. Corner names hold: both Road Atlanta
  sessions name T1 and T3 alike now; Road America's new ones are T7, T9 (Carousel) and T13.

**Checked**
- Parser 198 collected: 192 pass, 6 golden skip (21 new; 7 of the first 9 fail on the old detector,
  the brake-onset test on the old search). Render service 78. Web 546 (7 new). tsc clean, `next build`
  passes.

**Not done / known**
- Sessions already stored keep the corners they were ingested with. Re-ingest (`uploader/reingest.bat`)
  to see these. Corner ids, and the T#/C# labels on circuits with no seed (Navarra, Okayama), move
  where corners were added; names typed by the driver follow the apex, not the id.
- The card has no sentence of its own for a lift corner ("your best lap stayed flat through the
  Carousel"); it reads like any corner, without a braking zone.

**Decided** (top of `docs/decisions.md`)
- Corners come from the reference lap's speed, throttle and line, and end where the line runs straight.

**Next**
- A professional-level ideal lap: write up the options for a decision.
- Card sentences for lift corners: where the throttle came off and how far, against the best lap.

## 2026-12-16 — Lift corners on the card; grip used per corner; the pro-level ideal lap, measured

**Built**
- **The card reads a lift as the way into a corner neither lap braked for** (card.ts `liftRun`,
  `CornerRead.liftAt*`/`leastThrottle*`).
  - That stretch is timed as the corner's braking phase.
  - New sentences: "Your best lap stayed flat through T9", "lifted 40 m later into T3", "kept 30%
    more throttle through T5".
  - The Braking tab shows "Lift point", the least throttle, and the throttle trace with lift markers.
  - The (i) and "Where the gap went" text say so.
- **Grip tab: "Hardest you turned, by corner"** (lib/proctor/gripUsed.ts).
  - Each corner's peak sideways force on this lap and lap A, averaged over 5 samples first.
  - Next to them, the most any clean lap of the session used there, which lap, and how many laps
    came within 0.05 g.
  - This lap's cell is marked when 0.1 g or more under. A row picks its corner.
  - Never graded.
- **docs/coaching/pro-ideal-lap.md: four ways to a "professional-level" ideal lap**, each prototyped
  on 8 stored sessions (scratch only, nothing in the product). The options:
  - joined ideal (built);
  - "your limits, every place": a quasi-steady-state lap on the best lap's line, each place limited
    to the most any clean lap used there;
  - "best grip everywhere";
  - a pro's lap (built).

  It ends with a recommendation and a decision for Caden.

**Measured** (best lap → each option)
- Joined ideal: 0.2–1.0% under the best lap.
- Your limits: 0.7–4.2% under. It grows with the lap count, 0.9% with 3 laps to 3.0% with 24 at
  Road Atlanta, so it is only comparable between sessions on a fixed number of laps.
- Best grip everywhere: 3.2–7.6% under, and set mostly by the percentile chosen (−1.2% to −10.2% at
  P90–P99.5). Not recommended as a number.
- Matched join for the joined ideal: within 5 km/h it costs 0–0.07 s and removes the 7–16 km/h steps
  seen at Mugello, Okayama and VIR.
- Lift readings on real laps (Mugello T5, Road Atlanta esses, Navarra): the first version paired a
  lap's second, smaller lift with the best lap's one lift ("69 m later"; both lifted at the same
  place). It is read by the deepest lift now, with a test that fails on the first version.
- Grip used at Road Atlanta (24 laps): the best lap sits 0.00–0.15 g under the most in each corner,
  the slowest clean lap 0.24–0.38 g under.

**Checked**
- Web 558 tests (12 new), tsc clean, `next build` passes.
- Screenshots on a production build: the Grip-tab table (Road Atlanta, Mugello) and the Braking tab
  on Mugello's T5 lift.
- Parser and render service untouched.

**Not done / known**
- Corners in stored sessions are still the old ones until a re-ingest, so lift corners (`kind: "lift"`)
  only appear after `uploader/reingest.bat`. The lift reading itself works on old corners too: it
  only needs neither lap to have braked.

**Decided** (top of `docs/decisions.md`)
- A corner neither lap braked for is read by its lift.

**Waiting on Caden** (docs/coaching/pro-ideal-lap.md)
- Matched join for the joined ideal (re-opens 2026-12-12)?
- "Your limits lap" as a labelled model, held to the quickest five laps?

**Next**
- Whichever of those Caden picks; otherwise a card sentence from the grip-used readings.


## 2026-12-16 — Matched joins for the ideal lap; "your limits lap"

Caden picked both ("Push and build both"), and main moved to f2ea5c4 first.

**Built**
- **The joined ideal lap hands over only where two laps were within 5 km/h** (card.ts `idealLap`,
  `JOIN_KMH`).
  - Corners still come whole from one lap, joined halfway between corners.
  - A dynamic programme round the lap picks the quickest set of laps whose speeds meet at every join,
    closing the loop at the line.
  - The (i) says so. ideal.ts, AgainstPicker and the stretch notes are unchanged: they already read
    the joins from it.
- **"Your limits lap"** (lib/proctor/limits.ts), the first modelled lap in the product.
  - Built from the session's quickest five clean laps: at each place, the most sideways force,
    braking and drive any of them used there. Running medians keep a kerb strike from counting.
  - It drives the best lap's line as fast as those limits allow, in a quasi-steady-state forward and
    backward pass. The hill comes from the speed trace minus the accelerometer.
  - It is computed in the store, once per session (10–29 ms).
  - It shows in three places:
    - the card: "Limits lap 1:18.939 · 0.66 s under your best · modelled from 5 laps", with an (i);
    - the whole-lap traces: a "Limits lap" chip draws its speed dashed in the speed lane, and the
      lane label reads its value at the cursor;
    - the Grip tab's per-corner table: a "limits lap" column with the time found in each corner and
      how much faster at its slowest point.
  - Never graded, never lap A, never "pro".

**Measured** (8 sessions, 6 tracks, 7 cars; docs/coaching/pro-ideal-lap.md, "Built")
- Matched join: 0.000–0.072 s dearer than before; the largest step at a join is now 4.2 km/h (was
  16.3).
- Limits lap, quickest five: 0.65–1.52% under the best lap. It never falls under the best lap's speed
  anywhere (closest 0.00 m/s), and it is at or under the joined ideal of the same laps in every
  session.
- It grows with laps (Road Atlanta 24 laps: 0.24% from 2, 0.83% from 5, 2.06% from all), hence the
  cap.

**What broke on the way** (each now has a test or a measurement)
- The prototype's numbers (−0.7 to −4.2%) were inflated. Its moving averages carried a corner exit's
  drive back into the corner and a brake onset onto the straight, and its sideways force borrowed
  each corner's middle at the edges. Identical laps came back 0.7% quicker than themselves. Running
  medians and grip read at the place fixed it.
- Smoothing the speed trace and the accelerometer differently made a fake hill at every brake onset
  (±5 m/s²), so the model braked harder than any lap. Both now go through the same median.
- Braking was read at the step's start speed while the backward pass knows its end speed, so the best
  lap did not quite fit: 0.2–0.4% of points were slower than it on four sessions. Read at the end
  speed, there are none.
- The proposal's "a limit needs two laps" put the limits lap behind the joined ideal in four of
  eight sessions. Dropped: one lap is enough, as for the ideal lap, and the medians do the second
  lap's job.
  - A test drives kerb chatter through a turn and checks nothing is found there. It fails with the
    moving average.
- Curvature and grip read through different filters left a corner's edges with curvature but no grip.
  Both use the same median now, so the best lap always fits by construction.
- Five existing ideal-lap tests joined laps 36 km/h apart. The fixtures now meet at the joins, and
  three new tests cover the matched join, one of which fails on the old code.

**Checked**
- Web 569 tests (11 new: 3 matched join, 7 limits lap, 1 lanes), tsc clean, `next build` passes.
- Screenshots on a production build (Road Atlanta, Long Beach): the card line, the dashed speed in
  the whole-lap traces, the Grip-table column. No console errors.
- Parser, render service and uploader untouched.

**Decided** (top of `docs/decisions.md`)
- The joined ideal lap hands over only within 5 km/h. This supersedes 2026-12-12's "The joined
  ideal lap".
- "Your limits lap": the first modelled lap, labelled as one. CLAUDE.md's honesty rules carry both.

**Next**
- A card sentence from the grip-used readings ("your best lap turned 0.2 g less hard through T3 than
  lap 17").
- The limits lap per corner could name the lap each place's limit came from. limits.ts knows it but
  does not return it yet.

---

## 2026-12-16 (later) · Parser readiness, "Since last session", a quieter card

Caden asked for three things before testing with a fresh file: make sure the parser is ready, build
the "did it help" view, and declutter the Lap screen.

**Parser readiness**
- `python -I parser/check_ibt.py "<file.ibt>" [--json out.json]` checks one file end to end. It covers:
  - the header against the golden files, and the core and optional channels;
  - each session's meta, and its laps (repeated numbers, implausible times, line-timed or not);
  - the 1000-point grid, elapsed time, GPS and surface;
  - every module's state, and that its JSON goes into Postgres (no NaN);
  - corners, and the known-good Long Beach numbers.
  It exits 1 on any FAIL. Code: `proctor_parser/check.py`, 7 tests.
- The known-good Long Beach numbers in CLAUDE.md are asserted now, not only written down:
  `check.KNOWN_GOOD` holds them and `test_golden_module_readings` checks them when the file is on the
  machine.
  - They were never asserted before. The first run on the real file may show one was measured
    another way; the check names which reading differs and by how much.
- A render-service test keeps the check's trace columns equal to the ingest's.
- Run on a realistic synthetic Road Atlanta file: 0 fail, 3 warn (no surface channels), 10 laps
  timed at the line, 12 corners, 343 KB of payload, 0.3 s.

**Since last session** (`lib/proctor/since.ts`, panel "Since last session", added from Panels)
- It compares the session before this one in the same car and layout with this one, through this
  session's corners. For each corner:
  - *typical* is the median of the clean laps through it (it needs 3);
  - *lost* is the typical lap's time there minus the quickest lap's time there that day.
- It lists up to 3 corners that lost most last time (each at least 0.02 s), with what the typical and
  quickest laps did there now. Then it gives the total over those corners against the rest.
- It says what changed, never that the card changed it; the (i) names practice, setup, track and
  weather.
  - Each missing case says why: first session here, laps not read, too few clean laps, or nothing
    cost much.
- History reads are shared now (`historyCache.ts`, kept 60 s), so this panel and Corner history make
  one request between them.

**Declutter**
- Report card:
  - Five per-row (i)s and five chevrons gone. One footer (i) carries the grade scale and how each line
    is measured; a row's click still opens its tab.
  - The ideal and limits laps share one row of two figures with one (i). The limits figure still says
    it is a model and of how many laps.
  - "Went well: none" is no longer printed.
- Grip table: "· 2 laps" moved into the cell's hover.
- The card went from seven (i)s to three.

**Checked**
- Parser 206 collected (199 pass, 7 golden skip), render service 79, web 576 (5 since, 2 history
  cache). tsc clean, `next build` passes.
- Screenshots on a production build, with a mocked history: Road Atlanta's early clean laps stand in
  for the session before. No console errors, one history request.
- Uploader untouched.

**Next**
- Caden's file: run the check on it first. If it is a golden file, re-measure the pace number and
  correct CLAUDE.md.
- "Since last session" is not in any preset yet; it fits Track-first once the card is shorter.

---

## 2026-12-17 · A browser smoke test in CI

This was fourth in the recommended order. The first, the rig tasks (golden tests and a re-ingest),
waits on Caden's files.

**Built**
- `web/e2e/smoke.e2e.mjs` runs as a new CI job, `web (browser smoke)`, on every push. It takes
  30 s locally, and opens the production build in Chromium:
  - the newest session through all three presets;
  - every panel at once, and the five pillar tabs;
  - another lap as B;
  - each of the four sessions from the Sessions list;
  - Rig and Anatomy.
- It fails on a page or console error, a 5xx from a route, a "Reading…" still up after the page
  settles, or an empty Lap panel. On a failure it names the step and lists what it saw before it.
  CI keeps a screenshot per step.
- **The data is real-shaped.**
  - `make_fixture_session.py` pushes synthetic sessions through the real parser, modules and ingest
    into a Postgres service container.
  - The browser's `/api/*` calls are answered in-process by the app's own route handlers, with
    `@/lib/db` aliased to a `pg` shim. This happens only in the smoke config; the Neon driver and the
    production data layer are unchanged.
- `make_fixture_session.py` changes:
  - it applies the service's migrations itself;
  - it has a fourth session the next day with other paces, so the app opens on a session with one
    before it, and Corner history and Since last session have something to read;
  - it no longer runs on import.
- Playwright and `pg` live in `web/e2e/package.json`, not the app's, so Vercel's install never
  carries them.

**Checked that it fails** (a test that has never failed proves nothing)
- A route made to 500 (a table renamed): the test stopped at the first step and named the route and
  the database error.
- A panel made to throw (Since last session): the test reported the page error, at the step that
  opened the panel.
- Both plants removed, rebuilt: passes. The screenshots show every step filled.

**Found on the way**
- The card's limits figure could read "−0.00 s" when the difference was under half a hundredth. It
  now shows only a difference that survives rounding.

**Checked**
- Web 576, tsc clean, `next build` passes; render service 79; the smoke passes locally.

**Next**
- Caden's file: `python -I parser/check_ibt.py "<file>"` first.
- The smoke runs one desktop size. Phone widths still go through `web/scripts/responsive-sweep.mjs`
  by hand, which predates the redesign and names the old screens. Folding phone widths into the
  smoke would retire it.

## 2026-12-17 · Phone and tablet

**What got built**
- **The smoke test opens two phones and a tablet.** A second test in `web/e2e/smoke.e2e.mjs` opens
  the app as an iPhone 13 (390 wide), an iPhone SE (320 wide) and a 768 × 1024 tablet:
  - the Lap screen with its default panels, then with every panel;
  - Sessions, Rig and Anatomy.

  On top of the desktop checks, it fails on:
  - the Panels menu running off the screen;
  - the page scrolling sideways;
  - a panel past the right edge, or anything past it that no sideways-scrolling box can reach;
  - a panel that cannot be scrolled into view;
  - a line of text printed over another, in the top bar or in a panel.
- **The Lap panels stack on a phone.** Under 640 px of workspace the panels form one scrolling
  column, in their layout's order, each with a height from its layout (`stackLayout`, 3 new tests).
  Wider than that, the grid is unchanged.
- **The report card fits its own width.** Its rows are a CSS grid that drops the sentence to a
  second line when the card is under 400 px wide (a container query on the panel body). Before,
  the tablet card wrapped one word per line.
- **The top bar wraps under 720 px**: title on the first line, controls on the second. The track
  name ends in "…" when short of room. The watch button keeps only its icon.
- **The old responsive sweep is retired** (`web/scripts/`). Its right-edge check moved into the smoke.
  It still set a "tier" the app dropped in the redesign, and needed bundles captured by hand.

**What broke (found by the new test or by looking at its screenshots)**
- **The phone screen could not scroll.** The shell's `<main>` had no `min-height: 0`, so on a phone
  it grew to its content and the shell's `overflow: hidden` cut it off. Every panel below the card
  was out of reach.
- **The map was a dot** and the card's numbers overlapped: the grid squeezed twelve columns into
  390 px.
- **The whole-lap traces key** ("your best lap", "lap 8") overlapped the Limits lap button on a
  phone. The row now wraps.
- **The Sessions lap chart** was a 1180-wide drawing shrunk to a phone, so its labels were about
  4 px tall, with an empty band above it. It now draws at the width it is shown at.
- **On Rig, the hint box covered the "Driver's seat" button** on a phone. The hint moves to the
  top there.
- **The Panels menu ran off the bottom of a phone**, so its last boxes could not be reached. The
  first CI run caught it (CI's fonts are taller than this machine's); here it showed once the
  check looked at the menu itself. Every popover now caps its height at the room on screen and
  scrolls inside itself (`Floating`).
- **An Anatomy part label could run off the side of the view.** The label placer checked the
  stage's top and bottom but not its sides (`placeTag`; a new test failed before the fix).

**Checked that it fails**
- With `min-height: 0` taken out again, the phone test failed: every panel below the card was
  reported out of reach. Put back, it passes.
- Against the build before the popover fix, the menu check failed on both phones (the menu ran to
  761 px on a 664 px screen) and the small phone could not reach its last box.
- The right-edge rule was not planted. Its first run flagged parts of the zoomed map clipped by
  their own chart, so it now treats each chart as one box.

**Checked**
- Web 580 (4 new), tsc clean, `next build` passes, both smoke tests pass locally (about 60 s),
  twice in a row.
- Screenshots of every phone and tablet step looked at.

**Next**
- Caden's file: `python -I parser/check_ibt.py "<file>"` first.
- On a phone the Lap layout buttons scroll sideways ("Road first" is cut at the edge), and on
  Sessions the top bar's second line holds only the watch button. Both are usable but could be
  tidier.


## 2026-12-17 · Racing-line jumps: caught, repaired where safe, drawn honestly

**Asked:** "I noticed some jumps in racing line taken. Can you smooth that out? Maybe introduce logic
to catch large jumps."

**Found.** All 185 stored laps were scanned for grid steps much longer than the steps around them.
Four causes, none of them driving:
- **No fix.** The sim writes Lat/Lon as 0 until the car has a fix. The parser blended those zeros
  into the first real position, so Miami's out lap came in from the Gulf of Guinea, 148 km a grid
  point.
- **Spike.** Miami lap 3, a clean lap: one point 13 m off the line and straight back, at a hairpin.
- **Cut.** Lap distance stalled while the car went on (spins and offs): Road Atlanta laps 1 and 5
  jump 17 m in one step. Six of these happen inside a lap, all on laps already marked out or
  anomalous. Eight laps also have ends that do not meet: seven out laps, and VIR lap 1, whose first
  point is 18 m from its last.
- **Held.** The parser's fill at the ends of a partial lap, which a closed loop drew across the
  infield.

**Built**
- **`lib/proctor/lineCheck.ts`.** `checkLine` marks each grid point OK, no fix, held, spike or cut.
  - A jump is a step over 3× the typical step around it and at least 5 m longer.
  - A spike (1–3 points out and back) is put back between its neighbours. Nothing else is moved.
- **Every lap read is checked** (`toTrace` → `checkedTrace`). Spikes come back repaired, and
  anything found is in `Trace.line_faults`. Stored sessions are fixed with no re-ingest.
- **Drawing.** The Road panel and the Line tab:
  - leave no-fix and held points out;
  - break the line at a cut and bridge it with short dashes;
  - add "not recorded" to the Road key when a cut is on screen.

  The helpers are `trackView.cutBridges`, `geometry.brokenPath` and `geometry.cutLinks`. The Line
  tab's sampling every other point can no longer step across a cut.
- **Measuring.** The sideways gap (`sidewaysSeries`) and the position-grid check (`storedAsFloat32`)
  read measured points only. A repaired spike is drawn but never measured. The joined ideal lap
  keeps each stretch's own marks.
- **Parser.** Lat/Lon are resampled only from ticks with a fix (`laps.position_fix`), so a new
  file's out lap holds its first real position instead of ramping in from 0, 0.
- **Smoke fixture.** The newest session's out lap starts with no fix, and lap 2 stalls for six
  ticks. CI's browser walk now draws a gap and a dashed jump.
- `RacingLine.drivenLine` was unused and is gone.

**Checked**
- Web 599 (19 new), parser 200 + 7 golden skip (1 new), render-service 79. tsc clean, `next build`
  passes, the full smoke passes locally (about 64 s).
- **Each new test fails without its change.** The five drawing/measuring tests were run against the
  old `trackView`, `line` and `ideal` and failed. The parser test was run with the fix-skip
  disabled and failed.
- `checkLine` over all 185 real laps agrees with the Python prototype.
- **Looked at.** In the Road panel, lap 2 breaks near T4 with a dashed bridge, and the key shows
  "not recorded".

**Not done**
- Stored sessions keep the parser's old no-fix ramp in the database. The web marks it and does not
  draw it, and a re-ingest would replace it.
- The parser's own track map is not built from the line check's marks. It uses the fastest clean
  lap, and none of the six sessions checked had a jump there.

**Next**
- Push the branch, then main when Caden says (phone/tablet and this).
- Caden's file: `python -I parser/check_ibt.py "<file>"` first.

## 2026-12-17 · The top bar on phones and tablets: nothing cut off, no wasted line

Main moved to edbfe52 (phone/tablet stacking, popovers, racing-line jumps) on Caden's go-ahead.
Vercel production (dpl_4ucGy6SbEJY5CYRbqNUNRy1pSuxC) and Render (dep-dci596bl550s73a7pjfg) are
both live on it. Live check: Miami lap 3's spike is marked at point 930. Miami lap 0 (the car in the
pits) is all no fix or held, so nothing is drawn for it.

**Asked:** the next item, the phone polish left over from the phone/tablet entry.

**Found by two new smoke checks** (both failed on the build before the fix):
- **The layout buttons were cut off** on both phones and on the tablet. 228 px of buttons had 189
  px on a 390-wide phone, 83 px on a 320-wide one with every panel open, and 125 px on the 768-wide
  tablet, where the title squeezed them.
- **Sessions, Rig and Anatomy spent a whole top-bar line on the watch button** on both phones.

**Built**
- **The top bar gives up words, width by width, before anything is cut** (`globals.css`, "The top
  bar where it is short of room"):
  - up to 1100 px, the watch button keeps only its icon;
  - up to 900 px, the layouts say "Track", "Traces", "Road" (`PRESETS[id].short`);
  - up to 720 px, the bar wraps and Save keeps only its icon;
  - up to 400 px, Panels keeps only its icon.

  Every button keeps its full name as its accessible name.
- **A screen with no layout controls keeps the watch button on the title's line**, while the title
  still has two fifths of the bar (`data-controls="none"`).
- **The smoke checks both** on two phones and the tablet: the layout buttons must fit without
  scrolling, and no top-bar line may hold the watch button alone.

**Checked**
- Web 599, tsc clean, `next build` passes. The full smoke passes locally.
- Screenshots looked at: the 320-wide phone, a phone's Sessions and Rig, the tablet, and desktop
  (unchanged at 1440).

**Next**
- Caden's file: `python -I parser/check_ibt.py "<file>"` first.
- Candidates: a card sentence from the grip readings, and the limits lap naming which lap each
  place came from.

## 2026-12-17 · Bug sweep: sessions that opened on nothing, panels that scrolled sideways

Main moved to c0291f6 (the top bar on phones and tablets) on Caden's go-ahead. Vercel production
(dpl_HEed1V5RD6BZaLV4dBZmueg5e5dX) and Render (dep-dci68fojo6nc73b2ou5g) are both live on it.

**Asked:** what Delta has that Proctor is missing, a friendlier app, and every bug that can be found.

**How the bugs were looked for**
- A walk of the live site over all 17 stored sessions. For each session it opened every panel and
  every tab, and every option in the compare picker. It recorded page and console errors, 4xx/5xx
  answers, a "Reading…" that never resolved, empty panels, NaN in text or SVG, and text cut off.
- Vercel runtime errors and Render error logs for the last week: none.
- The screenshots, looked at one by one.

**Found and fixed**
- **Six of 17 sessions opened on a blank Lap screen.**
  - Road America's five complete laps were all flagged for an off-track, so none could be looked at.
  - Navarra's one clean lap said "pick a second lap from the rail", with no rail on screen.
  - A session short of clean laps now opens on its complete laps (`lib/proctor/opening.ts`). One
    line above everything says they are flagged and kept out of the best lap and grades.
  - Only a session with no complete lap at all (an out lap and nothing else) still says "No complete
    lap". One complete lap offers the session's other recorded laps to compare against.
  - The smoke fixture gained a fifth session, every complete lap flagged, so CI opens this case.
  - Decision: docs/decisions.md, "A session short of clean laps opens on its complete laps".
- **The Line tab scrolled sideways on a 1440 screen** (950 px in 906), and the second lap's colour in
  its key was past the edge.
  - The cause was the line-distance chart: it starts at 900 px and sizes itself to its box, but the
    tab's root would not shrink below it.
  - Now the tab body and the Line view have `minWidth: 0`, the two maps' grid uses `minmax(0, …)`, and
    the keys wrap.
- **The corner chart was 320 px wide in a 300 px panel** on the small phone. Its floor is now 200.
- **Corner history's table was 12 to 29 px too wide** on the phone and the tablet. Under 300 px it
  closes up its columns, and the open session's row says "this" by its shading alone.
- **"the sim never recorded the car off the racing surface"** was shown as a lowercase fragment. It
  was the parser's stored finding. It now reads "Never off the racing surface, by the sim's own flag."
- **"1 incident were logged"** now reads "1 incident was logged".
- **The no-lap screen promised that "the report, the lap list" still worked.** Neither is on that
  screen. It now points to Sessions and the Rig screen.
- Removed `derivePlaybackReadiness`: nothing has called it since the Live screen went.

**The smoke learned one check:** a Lap panel whose content scrolls sideways fails it. Boxes built to
scroll sideways (`.scrollpane-x`) are left out. It failed on the build before these fixes: the Line
tab on desktop, the corner chart on the small phone, and Corner history on the small phone and the
tablet.

**Checked**
- Web 607 tests (−7 playback, +13 opening, +2 road sentences); tsc clean; `next build` passes.
- The full smoke passes locally. Render-service 79 pass.
- Screenshots looked at: the all-flagged session, the Line tab on desktop.

## 2026-12-17 (later) · Phones fit every tab, the address bar works, the gap with Delta

**Asked (same message):** what Delta has that Proctor is missing, a friendlier app, every bug.

**Phones** (19f592e). A live walk at iPhone 13 width over six real sessions found what the smoke
could not, because it never cycled the tabs on a phone and only looked for sideways scroll inside
Lap panels:
- The **Grip tab** put the G-circle and the slip table side by side, crushing the table to a word a
  line. They now sit side by side only where both fit (a container query at 760 px); below 340 px
  the slip table drops its gear column.
- The **Line tab's** line-distance chart had a 360 px floor; it is 200 now.
- The **Sessions table** was 464 px in 390. Below 640 px the car and type fold in under the track and
  the pace line goes. Upload times read "17 Dec 22:47" (new `fmtStamp`) instead of the browser's
  "12/17/2026, 10:47:04 PM", and long file names wrap.
- **Rig health** rows were 469 px in 390. Below 560 px the words drop under the name and value. (A
  first try reused the class name `rig-row`, which the rig builder already had, and the smoke caught
  the builder's rows breaking.)
- Anatomy's chip strip scrolls sideways on purpose; it is now marked as such.
- The smoke now cycles every tab on both phones and the tablet, and checks Sessions, Rig and
  Anatomy for sideways scroll. It failed in nine places on the build before.

**API** (0a8a655). `/api/session/99999999999999999999/data` and `?laps=99999999999`
answered 500 ("out of range for type bigint") on the live site. One shared check
(`server/ids.ts`) answers them 400; a lap list with one bad entry is refused whole.

**The address bar** (56ae569). It never changed, so back left the app, a reload lost the laps,
and a link could not name a session. `lib/proctor/address.ts` writes `?screen`, `?tab`,
`?session`, `?a`, `?b` and `?vs`; back and forward restore them. Rules in docs/decisions.md. The
smoke gained a third test: a plain visit stays plain, back returns from Sessions, a link and a
reload open on the laps and tab named, and a lap click writes itself.

**Keys.** On the Lap screen, 1 to 5 now pick a tab (and bring the tabs back if they were closed),
next to the arrows and [ ] that were already there. The map's (i) says so; the address test
presses 2.

**Delta.** docs/coaching/delta-teardown.md, part three: side by side, with a verdict per feature.
The gaps that fit the thesis, in the order I'd build them: your best lap here session by session,
notes, the setup sheet from the file (needs a golden-file check), an export for a coach, fuel for
a race, sector times.

**Checked**
- Web 628 tests (+2 fmtStamp, +7 ids, +12 address); tsc clean; `next build` passes.
- The full smoke passes locally (3 tests). CI passed on 684f14b.
- Screenshots looked at: Grip, Sessions and Rig on the 320 px phone.

**Next**
- Caden's file: `python -I parser/check_ibt.py "<file>"` first. With it, check whether the setup
  sheet is in the session text.
- "Your progress here" (Delta gap 1).


## 2026-12-18 · Spins joined, every line drawn as a curve

**Asked.** "There is a point in the most recent file I gave where my car jumps from one point to
another. Make some logic where it noticed large jumps and smooths", with a screenshot of Miami T5
(session 47, lap 3): the orange line ran into the hairpin, stopped, and left at a right angle.

**What it was.** A spin. Lap distance moved 5 m while the lap's clock ran 7.7 s (grid points 929 to
931), so the grid holds three places the car passed through while it turned round. The 12-17 check
had put the 13 m spike at 930 back, but the line still turned 98° in one step at 931.

**The rule** (`lib/proctor/lineCheck.ts`, decision 2026-12-18):
- A turn over 55° between one grid step and the next is a spin. Measured over all 185 stored laps:
  no clean lap turned more than 46° in a step (Okayama, single-precision noise). Every lap that
  turned more, 65° to 139°, spun or stopped there: Miami 34/8 and 47/3, Navarra 36/0, 36/1 and 45/4,
  Long Beach 38/5, Road America 33/0, Road Atlanta 48/1 and 48/5. Those nine are joined, nothing else.
- The points from 3 before to 3 after are put on one cubic Hermite curve, along the line the car
  drove in on and the one it left on, and marked `LINE_STALL`. Drawn dotted ("not recorded"); never
  measured. The road model, the groove band, the cross-section and the kerb and white-line marks also
  skip them (and a spike, which they used to read).
- With a clock, the join also covers the steps the clock stalled over beside the turn (a step over 5×
  its neighbours and 0.75 s longer; an ordinary step is at most 2.9× and 0.15 s). A stall alone moves
  nothing: Miami lap 1 crawled at 13 km/h for a second on a straight, and its line is left as it is.
- `lineStalls()` gives each join's ends and the time the clock ran across it (Miami: 9.4 s from 926 to
  934; Road Atlanta lap 1: 7.0 s, lap 5: 10.5 s), ready for a label.

**Smoother turns everywhere.** Lines were straight segments between grid points, so a zoomed corner
showed a vertex at every point. Every lap's line, edge run and kerb is now a centripetal Catmull–Rom
curve through the points (`geometry.smoothPiece`, `curveControls`). It passes through every point
and never loops back between two. A sub-span meets the rest of its line without a corner. A lone cut
stays a dotted straight line; a join is a dotted curve. Laps stored at single precision are eased off
their 0.4 × 0.7 m staircase for drawing, never more than half a grid step (`trackView.easeGrid`).

**Looked at.** Miami T5 and Road Atlanta 48/1 and 48/5, before and after, rendered from the live
bundles re-checked with the new code. Then the Road panel and the Line tab's corner view in the
built app. The kink is gone; the join is a dotted curve from the turn-in to the exit. Two old marks
remain near Miami T5: white-line dots off the road to the south-west, and a dotted line across the
road, both drawn the same before this change.

**Checked**
- Web 643 tests (+8 line check, with the Miami and Road Atlanta points as fixtures; +4 curves;
  +3 track view). tsc clean; `next build` passes; the full smoke passes locally (3 tests).

**Next**
- The MoTeC-style pages (overview, then Braking, Steering, Throttle, Line, Grip).
- The Anatomy car: the sharper 911 shape and a racing livery.

---

## 2026-12-18 · A MoTeC-style page for each pillar

**Built**
- A page bar on the Lap screen: Overview, Braking, Steering, Throttle, Line, Grip, each with its grade.
  The overview is the panels. Each pillar's page (`components/proctor/lap/TracePage.tsx`) has:
  - the time gap on top, then the page's own input and speed, laps A and B overlaid;
  - a Channels menu for 13 more channels, each said missing (with why) where a lap lacks it;
  - a table under the traces with A, B and B − A at the cursor;
  - drag to zoom, double-click to zoom out, and "Read this stretch" once zoomed.
- The Line page has the circuit and the corner at true scale beside its traces (`RacingLine
  layout="side"`). The Grip page has the G-circle and slip list.
- `lib/proctor/traceChannels.ts` holds the channel list and the cursor readings. It also holds the
  lane sizes, step and strip drawing, and the zoom helpers. Its tests use made-up laps with known values.
- Address: `?page=`, written and read, and a page change is a step back undoes. Keys: 0 is the
  overview, 1 to 5 the pages. A report-card line opens its page zoomed on its corner. The car's
  systems open their page; the engine adds RPM to it, the gearbox the gear.
- The presets leave out the Corner by corner tabs (still in the Panels menu). A stored old preset
  opens as the new one.
- Fixed in passing: on the Whole lap panel, the names of corners before a zoomed stretch were all
  drawn at its left edge, one over another. They are left off now, on the pages too.

**Looked at.** Miami (session 47, laps 4 and 3) in the built app at 1440 and 390 wide: every page,
T5 zoomed, every channel on, a drag-zoom and its reading. Lap 3's spin puts 10 s on the gap. Zoomed
in, the gap is now scaled to the view, so the tenths before the spin show.

**Checked**
- Web 674 tests (+26 channels and zoom, +3 address, +3 workspace). tsc clean; `next build` passes.
- The full smoke passes locally (3 tests). It now opens every page on desktop, two phones and a
  tablet, and on desktop zooms to a corner, turns every channel on, drag-zooms and reads the stretch.
  It opens the Line and Grip pages for every session shape. The address test opens a page from a link
  and a reload, uses the 2 key, back, and the 0 key.

**Next**
- The Anatomy car: the sharper 911 shape and a racing livery.

---

## 2026-12-18 · The Anatomy car's livery

**Built**
- The livery the driver chose: a white body, a red band round the nose and along both sides, and a black
  lower body. The aero was already carbon. No marks, as before.
- `tools/car-model/livery.py` paints it. Each colour edge is a plane, a straight line seen from the side
  that climbs gently toward the tail. Every painted panel is cut along those planes, so the band has clean
  edges and lines up across the shut lines. It stops short of the tail on a raked cut.
- A panel with several colours exports as one node with one mesh per colour. Both loaders already walk
  a node's meshes, so nothing in the app changed.
- The windscreen and rear window now reach partway round the roof's corners. The glass is wider and the
  pillars beside it thinner, closer to the 911.
- The model is 125 nodes as before, about 220,000 triangles, 1.2 MB compressed (5.1 MB raw).

**Looked at.** Cycles renders from the front, side, rear, top and two three-quarter views, and the
Anatomy screen in the built app, together and exploded.

**Not changed.** The lamps lie back with the fender's slope, more than the real car's. Standing them up
means a new lamp shape and a steeper fender front, which the 2026-12-14 work matched to the maker's
side-on photo. Left for the driver to call.

**Checked**
- Web 674 tests, including the two that open the model (every component still claimed by an explode rule,
  no maker's name in any component).

**Next**
- Test, commit, push the branch, check CI and the Vercel preview, then ask the driver before main.

---

## 2026-12-18 · Progress here

**Pushed to main first:** 058c839 (the spin joins, the MoTeC-style pages and the car's livery), at
the driver's word. Vercel production serves the new car and pages; Render's health check answers.

**Built (Delta gap 1).** A "Progress here" panel on the Lap screen, in the Panels menu:
- Each of your sessions in this car on this layout, this one included, by its quickest clean lap,
  oldest to newest. Every clean lap sits behind its session's point, with their middle half as a bar.
- A sentence says where this session sits: "Your quickest here is 1:24.100, on 10 Dec; this session's
  is 0.411 s slower." It also gives the session before this one. When two sessions it names share a
  day, it adds the time.
- A table, newest first: date and kind of session, quickest lap, how much slower than your quickest
  here, clean laps, spread. A row or a point sets that lap as A, as Corner history does.
- `GET /api/session/{id}/progress` reads stored lap times only (`progressLaps`): no traces leave the
  server and nothing is measured again. The open session comes first in the query, so it is never cut
  when more than 120 sessions match.
- Corner history's chart moved into `SessionChart.tsx`, shared by both panels. Its tick labels set
  their own margin, so lap times ("1:24.5") fit.

**Caught by the smoke.** On phones and the tablet the new table was 295 px wide in a 259–276 px
panel. The kind of session now hides below 420 px (it is still in the tooltip), and "to quickest"
became "slower".

**Looked at.** The panel on the smoke database (three sessions with clean laps in one car), at
1440 wide and on an iPhone 13, with a session's tooltip open.

**Checked**
- Web 692 tests (+18 progress: the quickest lap and its tie rule, dropped times, the cap keeping the
  open session, every sentence, spreads, picks, lap-time ticks). tsc clean; `next build` passes.
- The full smoke passes locally (3 tests). It now opens the new panel on desktop, both phones and
  the tablet.

**Next**
- Notes (Delta gap 2): one short note per session and per corner, kept with the layout.


## 2026-12-18 · Easier to pick up

**Pushed to main first:** e34845a (Progress here), at the driver's word. Production answers
`/api/session/43/progress` with sessions 32 (1:20.900, 4 clean laps) and 43 (1:19.600, 24).

**Asked:** "Focus on the user. What would make it easier or more intuitive to use?" Notes (Delta gap
2) waits.

**The walk.** The live site as a first-time visitor, at 1440 wide and on an iPhone 13, on real
sessions. What stood in the way, most often hit first:
1. A first visit opened on "Build your rig", a questionnaire, not on any lap.
2. A session opened on its slowest clean lap: Road Atlanta's lap 3, 8.4 s off, F in every pillar.
3. Adding a file was at the foot of Sessions, under every session row.
4. Eight of eleven panels were only in the Panels menu; the layouts were named "Track first",
   "Traces first", "Road first".
5. The rail was four bare icons.
6. The pillar pages (Braking, Steering…) cannot change laps; Overview's Laps panel is the only way.
7. Small copy: "against your best lap lap 22"; a lap's tooltip read "Already Set lap 22 as B"; the
   Sessions chart's axis read +3.06, +6.12, +9.19.
The driver chose 1, 2 (the typical lap), 3, 4 and 5; not 6. The copy was fixed regardless.

**Built**
- **First visit** (`lib/setup.ts`, `HardwareScreen`). Opens on the newest session's laps. The rig
  setup runs only when asked: a one-line "Your rig is not described yet. [Build your rig]" at the top
  of the Rig screen until it has been through once, or `?setup=1`. Finishing stays on Rig. The server
  hands the cookie's answer to the store (`setupDone`).
- **The opening lap** (`lib/proctor/opening.ts`). Two or more clean laps: the quickest against the
  typical clean lap, the middle one in time order (`typicalLap`; the slower middle when even). Road
  Atlanta now opens on lap 31, 1:21.000, +1.40.
- **Adding a session** (`sessions/Uploads.tsx`). The sending moved out of AddSession into a provider
  round the shell. An "Add a session" button and this visit's uploads sit at the top of Sessions. A
  .ibt dropped anywhere in the window is sent; a drop away from Sessions switches to it, so the upload
  is in view. A dropped file was opened by the browser as a download before. The foot keeps the
  remembered folder and the ingest queue, under "Uploads". The file still goes browser → Render.
- **Layouts** (`lib/proctor/workspace.ts`). Lap review, Inputs, Road and line, and a new Progress
  layout (Progress here, Since last session, Corner history, Consistency). Below 900 px the layouts
  are one picker. A layout saved under what is now a layout's name is kept as "<name> (yours)".
- **The rail** names each screen under its icon, on desktop and phone.
- **Copy.** "against your best lap 1:19.600 · lap 22"; lap tooltips say "Lap 22 is lap A" or "Set lap
  9 as lap B"; the Sessions chart's axis steps are round (+0.5, +1.0, +1.5). The drag hint hides on
  touch screens, which cannot drag a file in.

**Caught by the smoke.** Four layout buttons did not fit: 229 px of buttons in 227 px on the phone,
157 on the small phone, 207 on the tablet. Hence the picker below 900 px.

**Looked at.** The Progress layout and Sessions at 1440; the small phone's top bar with the picker;
a first visit, the Rig invitation, the drop veil and Sessions after a drop, at 1440 and on an
iPhone 13.

**Checked**
- Web 698 tests (opening +5: the outlier, two laps, an even count, ties, `typicalLap`; setup 4 → 2;
  workspace +2: the names and Progress, a saved layout that now clashes). tsc clean; `next build`
  passes.
- The full smoke passes locally (3 tests). The address test now opens a first visit without the
  setup cookie (laps, not the setup; the Rig invitation) and drops a .ibt on the Rig screen (Sessions
  opens; the file is sent to the stub and listed at the top).

**What broke.** CI's browser smoke failed once on 2690f4c: the first-visit check found no Lap panels
the moment the network went quiet. It did not happen here, on the old database, on one filled
afresh as CI does, or with the browser's CPU slowed twenty times. The check now waits up to 20 s for
a panel, and a miss records the address and text the visit landed on plus a picture. That picture
could never have reached us: `.smoke-shots` starts with a dot and `upload-artifact@v4` leaves hidden
files out unless `include-hidden-files` is set, so every failure artifact so far held only
`next.log`. It is set now (5de76bc). CI then passed; the address test took 11.1 s against
10.1 s when it failed, so the panels came about a second after the old check looked.

**Next**
- Notes (Delta gap 2), unless the driver wants the lap switch on the pillar pages first.

---

## 2026-12-18 · Corner focus and a card-first screen

**Asked.** "Let's focus on the UI and UX", with questions. After a walk of the live app (the Miami
F1600 race, desktop and phone) and four drawn layouts, the driver chose: the report card first; corner
focus as the way round the screen; the phone as a quick look; polish the current look, not a new one.

**Built**
- **Lap review opens on the card** (`lib/proctor/workspace.ts`). The card is on the left at full
  height, 7 of 12 columns; Where time went is above the laps on the right. All five card rows show
  without a scroll at 1440 × 900. `OLD_PRESETS` now lists each preset's earlier versions, so a kept
  layout that is either old Lap review opens as the new one.
- **Corner focus** (`lib/proctor/focus.ts`, `store.tsx` `focus`). Picking a corner (a chip, a map
  number, the focus bar) focuses it everywhere:
  - The map frames it (`TrackMap` `fit`, re-projected from that stretch, clipped to its room).
  - The whole-lap traces zoom to it.
  - The card swaps its rows for that corner: each phase's time, one sentence (from the card's own
    braking, steering or throttle sentence for its worst phase), and a table of both laps' brake or
    lift point, least throttle, slowest speed, most lock, throttle back on, flat out, exit speed,
    line at the apex and slips, with B's difference in words ("30 m earlier", "3 km/h slower"). A
    "See it on" row opens each page on the corner.
  - The laps list times each lap through it, against the quickest clean lap there.
  - The pages open zoomed on it.
  `[` `]`, ←/→ while focused, or the focus bar's arrows step corner to corner; Esc or "Whole lap"
  goes back. The focus bar sits at the right of the page bar: before, a list of every corner with its
  cost, after, and an X.
- **Costly corners on the card.** "Corners that cost the most" (up to six, by braking + mid + exit,
  above the matched band) moved from the map to the top of the card.
- **Phone quick look** (`shell/Workspace.tsx`). The stacked workspace opens on its first panel;
  the rest are their headers with a chevron, 40 px tall, and a tap opens one. Shut panels draw
  nothing. What is open holds across pages and sessions while the app is open.
- **Polish.** The card's value note gets 190 px on a wide card ("widest gap to your best line" was
  three lines); the focus table stops at 640 px.

**What broke on the way.** Framed on a corner, the map drew the rest of the circuit past its room,
over the readout and into the panel's header (seen in the screenshots on a desktop and the phone).
Its room clips now while a corner is framed. Five workspace tests pinned the old Lap review cells;
they use the map-first layout explicitly now.

**Checked**
- Web 713 tests (focus +14: costly ranking, stepping and wrapping, the map window, the focus table's
  words, slips only when complete; workspace +1: the card-first preset). tsc clean; `next build`
  passes.
- The full smoke passes locally (3 tests). New in it: focusing the costliest corner from the card,
  ] to the next and Esc back, checking the focus bar follows; on the phones, that the stack opens on
  the first panel alone, then every panel opened and checked. Shut panels are not counted as empty.
- Looked at: the overview, a focused corner, the next corner, a page while focused, the Inputs
  layout while focused, and the phone, opened and focused.

**Next**
- Notes (Delta gap 2), then setup sheet, export, fuel for a race, sector times.

---

## 2026-12-18 · Every lap at a corner, sectors, setup, export

**Asked.** "What else would be cool to add? Show me screenshots and ask me questions. Let's make this
the best coach." From the drawn mockups the driver chose: every lap at a corner and setup sheet
changes to build next; export and sector times as the smaller pair. Notes, quicker-pass patterns,
re-reading old sessions and fuel were not chosen this round.

**Built**
- **Every clean lap at a corner** (`lib/proctor/everyLap.ts`, `lap/TracePage.tsx`). With a corner
  focused, "Every clean lap · N" on a page draws every clean lap through it, thin, under A and B,
  shaded green (quicker there) to red (slower). The gap lane restarts at the corner's start, so each
  line is that lap's own gain or loss in the corner. A square marks each lap's slowest point on the
  speed lane, a dot its brake point on the brake lane. Under it: the quick third, the slow third and
  all laps (middle values and range) for brake point, lift, slowest point, throttle back on, flat
  out and exit speed, and a sentence naming what sets the quick third apart, or that nothing does.
  On Long Beach (session 38) T1, 19 laps: "Your quickest 6 laps through here left 8 km/h quicker,
  and kept 7 km/h more at the slowest point than your slowest 6. Both braked in the same place."
- **Sector times** (parser `analysis/sectors.py`, `lib/proctor/sectors.ts`, `lap/LapList.tsx`). The
  parser keeps iRacing's sector start points (`SplitTimeInfo`). The laps list switches between lap
  times and sectors, with the best of each among clean laps marked and "added up" below. Sessions
  read before this split in labelled thirds.
- **Car setup** (parser `analysis/car_setup.py`, `meta.py`; `lib/proctor/setup.ts`, `lap/SetupSheet.tsx`,
  `/api/session/[id]/setup`). The parser keeps the garage's setup as text, readings left out. A Car
  setup panel (in the Progress layout, and in Panels) lists what changed since the last session in
  the same car, same layout first, or the whole setup.
- **Export** (`lib/proctor/export.ts`, `lap/ExportSheet.tsx`). An Export button by the focus bar
  opens a print sheet: lead, phase split, the card's pillars and grades, corners, sectors, setup
  changes. Save as PDF (the browser's print, A4), Corners CSV, Sectors CSV.
- `SessionMeta` gains `sector_starts`, `car_setup`, `setup_name`, `setup_modified`
  (`parser/ANALYSIS_CONTRACT.md`). The card's corner readings gain lap B's own slowest point.
- The fixture tool gives sessions 1 and 5 three sectors and a setup each, two settings apart, so the
  smoke checks the panel, the sectors switch and the export with real payloads.

**What broke on the way**
- The out lap got sectors. It does not start at the line, so its first sector was nonsense; only
  laps run line to line get sectors now.
- The brake-point dots crowded the speed lane's label on real data; they moved to the brake lane.
- At 320 px the setup panel's "Whole setup" button ran past the edge (the phone smoke caught it);
  its header wraps now.
- The fixture's first test lap had no GPS, so the every-lap tests crashed reading the driven line.

**Checked**
- Parser 215 collected: 208 pass, 7 golden skip (+8: sector points read, missing and cleaned; the
  setup flattened with readings out, missing, readings only; the single-section fallback when the
  whole session info will not load; registration). `check_ibt.py` on a synthetic file reports both
  new modules as not measured, with the reason.
- Web 751 tests (+38: every lap 13, sectors 10, setup and export 15). tsc clean; `next build` passes.
- Render service 79 pass. The full smoke passes locally (3 tests); new in it: the Car setup panel's
  two changes, the sectors switch, the export sheet's sections and its Corners CSV download, and
  the every-lap chip on a focused corner.
- Looked at: every lap on Long Beach T1, sectors (thirds) on session 38, the setup panel, the
  export sheet and its PDF (two A4 pages).
- **Not verified:** the setup and sector reading has met only synthetic session info. The layout
  of `SplitTimeInfo` and `CarSetup` follows iRacing's documented session info; a real file from the
  rig will confirm it. Production sessions show sectors in thirds and no setup until re-read
  (`uploader/reingest.bat`).

**Next**
- A real .ibt through `check_ibt.py` to confirm sectors and setup, then re-read the old sessions.
- Notes (Delta gap 2), quicker-pass patterns, fuel for a race.

---

## 2026-12-18 · Looks: themes and accents, and text legible in every one

**Asked:** "Add a small feature that lets users control the color theme and accent colors. Make sure
text is legible every variation." Also: "What other motec features can we add? Show me screenshots
and ask questions." (mockups below; not built).

**Built**
- **A Look button** in the top bar (`shell/Look.tsx`): Theme (Nocturne, Carbon, Daylight) and
  Accent (Violet, Blue, Magenta), kept in the browser and applied before first paint by a head
  script (`lookBootScript`). The CSS for every look is generated from `lib/proctor/theme.ts`
  (`lookCss`), so the stylesheet and the charts' colours come from one table.
- **Charts follow the look.** `CH`, `TEXT`, `INK` and the speed and tyre ramps are refilled by
  `setPalette`; the app remounts on a change. Colours that had been frozen into module-level
  constants (session chart, consistency, limits ink, trace page cells, car picker, slip colours,
  report card tones, pedal colours) became functions or getters, and raw literals on the map,
  lap chart, stint watch, lap list and racing line now read the palette.
- **Text floor** (`legibleAt`): see the decision. 34 CSS rules moved to `var(--t-N)`, 35 SVG
  labels from `inkA` to `textInk`, and data-coloured text to `TEXT.*`.
- **`e2e/contrast.mjs`:** reads every visible text's drawn colour and the ground under it
  (ancestor backgrounds; for SVG text, the filled shapes under its centre that a clip-path does not
  cut away) and lists what is under WCAG 4.5:1 (3:1 large). The smoke runs it at every step, and a
  new smoke test walks all nine looks.

**What broke on the way**
- The first contrast scan of the old look found 157 pieces of text under 4.5:1, mostly axis
  numbers and labels at 2.3–3:1. Fixed by the floor.
- Cyan, the first third accent, failed the new colour-blind test against gain; replaced by Magenta.
  Daylight's lap B and gain failed as text on a hovered row; they got darker text versions.
- The chosen analysis chip (accent-400 on an 18% accent tint) was 4.1–4.5 in Daylight; its text is
  accent-300 now.
- Lap numbers on the sessions chart were drawn at 24%, under the floor's range. `textInk` now lifts
  any SVG text to the floor.
- The scanner's first run in the smoke caught fade-ins halfway (1.1:1) and a coloured strip that is
  clipped out of view under the A/B labels; it waits for finite animations and honours clip-paths.

**Checked**
- Web 779 tests (+28 in `theme.test.ts`). tsc clean; `next build` passes.
- Contrast on real sessions (Long Beach 38: Lap review, the five pages, Progress, Sessions, Rig),
  all nine looks: 1,053 pieces of text each, none under WCAG.
- The full smoke passes locally (4 tests).
- Looked at Daylight (lap review, line page, Rig 3D view, Sessions), Carbon (braking page) and
  Nocturne with the picker open.

**MoTeC ideas, mocked on session 38 (not built; asked the driver)**
- Histograms (throttle, brake pressure, speed, A against B), a scatter plot (cornering g against
  speed, every clean lap), a lap statistics table, the map coloured by any channel, and a shift
  report.
- Found while mocking: `shift_analysis` reads a "redline" of 6,500 rpm for the Cayman GT4 and says
  the driver shifts at 118% of it; the shifts are at 7,500–7,700 and the revs top out near 7,800.
  The redline it reads from the file is the wrong number. Not fixed yet.
- Dampers and ride height would need channels the parser does not keep (`LFshockVel` and the like);
  whether the files carry them needs a real file through `check_ibt.py`.

**Next**
- The driver's pick from the MoTeC mockups; the shift module's redline.

---

## 2026-12-18 · Analysis page: the map coloured by any channel, math channels, wheel slip, dampers

**Asked:** from the MoTeC mockups, the driver picked "Map coloured by channel" to build next, and
"Wheel slip as a channel, Dampers and ride height, Math channels" to go deeper, on a new
"Analysis" page. The accents stay Violet, Blue, Magenta.

**Built**
- **Analysis, a sixth Lap page** (`lap/AnalysisPage.tsx`, `?page=analysis`). Chips pick the
  channel the track map is coloured by: speed, gear, throttle, brake pedal, cornering g, long g,
  revs, steering, ABS, front and rear slip, front and rear ride height, and the driver's own math
  channels. Lap A or B, a legend with the lap's own range, a strip of the channel along the lap
  for both laps under the map, and the shared cursor: hover or tap the map, every panel follows.
  Clicking a corner label focuses it. A lap that does not carry the channel says why ("this car
  records no ABS channel"), and the road is left bare; a flag that was never on says "not once".
- **Math channels** (`lib/proctor/mathChannels.ts`): the driver writes a formula over the lap's
  channels (`throttle < 5 and pedal < 5`), with + − × ÷, comparisons, and/or/not, and `abs`,
  `sqrt`, `round`, `min`, `max`, `clamp`, `if`. A small reader of its own, no `eval`: an error
  names the position. A channel the lap lacks makes the result missing, never zero. Kept in the
  browser (`proctor.math-channels-v1`, up to 12), three examples one tap away (Coasting, Pedal
  overlap, Trail braking), and each one colours the map like any other channel.
- **Wheel slip on the grid** (`laps.axle_slip`, `grid_wheels`): per axle, wheel speed over the
  car's speed, minus one, the wheel further from zero; each grid slice keeps its value furthest
  from zero (`grid_peak`) so a lock-up is not averaged away. Stopped ticks are missing, stored as
  NULL, not 0.
- **Dampers and ride height** (`analysis/suspension.py`, `metrics.suspension`): the twelve
  optional channels `LFshockVel`, `LFshockDefl`, `LFrideHeight` and the rest. Per corner, a
  MoTeC-style damper histogram over the clean laps (10 mm/s bands, ±200, the share past each
  end, p5/p50/p95). Which way is bump is read from the file: the side where the corner's ride
  height falls as the shock moves (|r| ≥ 0.5), or the sides are named + and − and the payload
  says so. Ride height per clean lap and axle: lowest and median, mm. Front and rear ride height
  are grid channels too. On the Analysis page under the strip (`lap/Suspension.tsx`).
- **Storage:** migration `010_lap_wheels.sql` adds `slip_front`, `slip_rear`, `ride_front`,
  `ride_rear` (`REAL[]`, NULL elements allowed) to `lap_traces`. The web reads them as optional
  columns; a session read before today has none, and the page says to upload the file again.
- **`check_ibt.py`** reports the suspension channels on one line: all twelve, how many and which
  are absent, or none.
- **The smoke** walks the page: five channels, a flag never on, the dampers, lap B, a bad formula,
  an example added and kept over a reload; the phones and tablet open it; the looks test rotates
  through all six pages. The fixture's sessions 1 and 5 now carry suspension channels.

**What broke on the way**
- The formula reader accepted `constructor` and other names every JavaScript object inherits:
  `"constructor" in VARIABLES` is true. Lookups go through `Object.hasOwn` now; a test fails on
  the old code.
- The fixture never coasts, so the smoke's "the map drew something" failed on Coasting. The page
  was right; the check now accepts a flag that is never on if the legend says "not once".
- On a phone the corner labels drew at about 5 px; they scale with the drawing now. The strip's
  labels were lap names that ran into each other; they are A and B. The damper bars wore lap A's
  colour though they are every clean lap; they are neutral now, laid out as the car from above.

**Checked**
- Parser 221 pass, 7 golden skip (228 collected; +12 suspension, +grid and check tests).
  Render service 80. Web 806 (+ math channels, channel map, gapped columns, the address).
  tsc clean; `next build` passes.
- The full smoke passes locally (4 tests), contrast in all nine looks included.
- Looked at the page on real Long Beach data (session 38: speed, gear, brake, ABS, a math channel)
  and at the dampers on the fixture in Nocturne and Daylight.

**Not verified**
- **The suspension channel names on the driver's real files.** `LFshockVel`, `LFshockDefl` and
  `LFrideHeight` are iRacing's names for most cars, but no real .ibt has been through the new
  code. `python -I parser/check_ibt.py "<file.ibt>"` reports them. Until a session is uploaded
  again, the live sessions show no slip, dampers or ride height.
- Migration 010 runs when the Render service boots on the next main deploy.

**Still open**
- `shift_analysis` reads a 6,500 rpm redline for the Cayman GT4 (shifts at 118% of it). Not fixed.

**Next**
- A real file through `check_ibt.py` for the suspension channels, then upload it again.
- The rest of the MoTeC list: histograms, the g-g scatter, the lap statistics table.

---

## 2026-12-18 · Shift points: measured against the rev ceiling, not the file's redline

**Asked:** "Fix the redline bug, push."

**The bug.** `shift_analysis` divided each shift by the file's `DriverCarRedLine`. The Cayman GT4's
files say 6,500 rpm; on Long Beach (session 38) the engine runs to 7,800 under power on every lap,
and the driver shifts at 7,500–7,800. The page read "117.6% of redline".

**Built**
- **The rev ceiling** (`rev_ceiling_rpm`): the most the engine turned under power this session,
  measured as the 99.9th percentile of moving ticks with the throttle at 90% or more. Off the throttle
  a missed downshift can spin the engine past the limiter, so those ticks are not counted.
- **The file's redline is checked, not trusted.** It is used only when the engine never ran more
  than 5% past it under power. Otherwise the payload keeps it as `file_redline_rpm`, sets
  `redline_rpm` to null, and says why in `redline_note`.
- **The car's shift lights** (`DriverCarSLShiftRPM`, `DriverCarSLBlinkRPM`) are read from the
  file. Each gear's typical shift is reported against them (`vs_shift_light_rpm`, signed: + after
  the light). Zero or missing in the file: no figure.
- **The Throttle page** reads "N% of the rev ceiling" (or of the redline, when it held) and "N rpm
  before/after the shift light", with a Rev ceiling line and the note. A session read before today
  never shows a redline percentage over 105%; its ceiling line says to upload the file again.

**Checked**
- Parser 226 pass, 7 golden skip (233 collected; +5 shift tests, two of which fail on the old module:
  the GT4 case and an over-rev off the throttle). Web 806. tsc clean.
- The rev ceiling on session 38, from its stored laps: 7,720–7,770 rpm (99.5th percentile per lap).

**Not verified**
- What the GT4's file gives for the shift lights. A real file through `check_ibt.py` (or an upload)
  will show it.

---

## 2026-12-18 · Rig page: a sourced catalogue, setup figures, the picked hardware drawn, and rig health

**Asked:** "Find as many models of wheels, pedals, wheel bases, and most common monitors. Let's work on
the suggestions and logic of that page. Then accurately depict the model in the image. Give feedback on
that page if you see something concerning in the data that would be caused by hardware. This might
include latency, spikes, etc."

**Built**
- **The catalogue** (`lib/proctor/rigCatalog.ts`) went from a short demo list to 49 wheel
  bases, 57 rims, 32 pedal sets and 34 screens (8 of them generic sizes), each with its figures:
  drive and rated torque; rim shape, diameter and display; pedal count, brake sensor and rated force;
  screen size, aspect, resolution, refresh rate and curve. Each names its sources (six buying guides,
  dated). A figure no source gave is marked **unchecked** in the list. Every earlier id is kept, so a
  saved rig still loads. The picker has a search box once a list passes eight entries.
- **Worked out from your rig** (`components/proctor/rig/RigAdvice.tsx`, arithmetic in
  `lib/proctor/rigAdvice.ts`). Rows appear only for the parts picked:
  - field of view (across one screen or all three, curve and bezel included), with the eye-to-screen
    distance and bezel the driver can enter (kept per layout in the browser); until they do, the row
    says the distance is the drawing's;
  - the side screens' turn, pixels per frame;
  - the frame rate against the screen's refresh rate (share of the driving under it);
  - force at your hands: the base's rated torque over the max-force setting the file shows, with
    the setting that would have put the wheel at full force 5/2/1/0.5/0.1% of the time;
  - what the brake measures and how much of its range the hardest press used; a quick-release note
    when rim and base makers differ, labelled a general rule.
- **The picked hardware is drawn** (`components/proctor/views/rigParts.ts`, sizes in
  `lib/proctor/rigDraw.ts`). Where the catalogue gives a size, the generic part is hidden and the
  product drawn instead: a round, flat-bottomed, GT or formula rim at its diameter (with a display
  when it has one), screens at their diagonal, aspect and curve (side screens turned about the eye to
  meet the centre one), two or three pedals with the brake's sensor behind it (spring, load-cell
  stack, hydraulic cylinder, motor). A wheel base is drawn by size class only: five direct-drive sizes
  by rated torque, or a desk unit for belt and gear. A pick without the figures keeps the generic part.
- **Rig and PC health** (`parser/proctor_parser/analysis/rig_health.py`, read by `hardware`; rows in
  `RigHealth.tsx`):
  - frame rate: median, 1% low, dips against the session's own median, places where a dip comes back
    on 3+ laps, and the share of driving under each common refresh rate;
  - one-tick sensor jumps on the brake, throttle and steering: a reading that leaps for one tick and
    comes straight back with its neighbours agreeing (throttle only from ThrottleRaw);
  - the throttle's range (never reaching full, never resting at zero);
  - the max-force setting: the file's own channel, or worked out from how the force-feedback share
    follows the column torque, with a reason when it does not follow it in a straight line;
  - gaps in the record (the sim clock jumping more than a tick), network latency and spikes (an
    offline session's zeros are "missing, not zero"), CPU and GPU load, and their level in the dips.
  New watch-list items for each. Nine optional channels added to `OPTIONAL_CHANNEL_MAP`.
- **Smoke fixture**: sessions 1 and 5 carry the rig channels (one offline, one online with a max-force
  channel); a new smoke step describes a full rig and checks the suggestions show figures.

**Found on the way**
- Drawn parts were measured before three.js had placed them, so the camera flew to the floor and
  the captions jumped. The scene now updates world matrices before it measures.
- The fixture's out lap has a real one-tick throttle blip (its throttle is built from speed's
  gradient); the detector is right to report it.
- CI's first smoke run on f90cd1d stalled at the new step: reloading onto Anatomy and clicking Rig
  while the car was still loading held the click past 30 s on the software GPU, and the stuck page
  then timed out the three tests after it. A re-run passed, and it passes here on two cores too. The
  step now opens Rig by its address, and a failed test closes its page so one failure stays one.

**Checked**
- Parser 246 pass, 7 golden skip (253 collected; +20: 19 rig health, 1 check line). Render-service
  80. Web 851 (+45: catalogue, rigAdvice, rigDraw, shape, rig prefs). tsc clean. Browser smoke: all 4
  tests pass, including the described rig.

**Not verified**
- Which of the optional channels a real file carries (SessionTime and FrameRate are near-certain;
  ThrottleRaw, CpuUsage*, GpuUsage, ChanLatency, SteeringWheelMaxForceNm are not checked against a real
  file here). Each row says what it lacks. Run a file through `check_ibt.py`: it prints "rig and PC
  channels: N of 9".
- Unchecked catalogue figures (12 products, marked in the list): mostly older Logitech and
  Thrustmaster bases and a few screens.

**Next**
- A real file through `check_ibt.py` to see which rig channels it carries.
- Main on the driver's word.

## 2026-12-18 · Bug sweep after the rig page

c0f1c3f went to main (Vercel prod and Render both live, CI green). Then a walk of every real session
on the live site: 17 sessions, each through the seven Lap pages and the Rig screen, checking page
errors, console errors, failed requests, stuck "Reading…" and NaN or "undefined" on screen. None.
The screenshots from that walk, a read through the rig code and a synthetic file with empty channels
found these:

**Fixed**
- **One empty channel lost the whole hardware payload.** A ThrottleRaw with no readings raised in
  `pedal_range`, and with it went the brake ceiling, noise floor and clipping rows. The throttle
  range now falls back to Throttle (and says so), and each rig block is guarded: a block that fails
  says it could not be read, and the rest stand (`hardware._guarded`).
- **"No gaps" with no clock.** A SessionTime with no readings while moving was reported as every
  tick recorded. It now says the clock has no readings.
- **Sensor jumps read 0 when nothing was checked.** Missing, not zero: a dash and the reason.
- **Seven "read before this was measured" rows** on every session read before the rig work. Now one
  line that names reingest.bat.
- **"Total g g".** A unit printed after a label that already ends in it (also Lateral and Long g).
- **The lane label struck through.** A trace at the top of its range (throttle at 100%) ran through
  its lane's name. The top 15 px of each lane is kept for the label (`traceChannels.laneY`).
- **Slips with no readings.** The slip module kept its readings only for the session's 50 sharpest
  slips of each kind, so a lap whose slips were not among them got a table of dashes on the Grip
  page, a G-circle legend of "wheelspin (0)" over a list of 11, and "no force reading" as the
  reason, which was not true (seen on a Road America session). Every slip now keeps seven readings
  beside its position (`per_lap[].lockup_readings` / `wheelspin_readings`, named by
  `readings_fields`). The legend counts every slip, and a session read before this says its
  readings were not kept, once, and how to get them.
- **Rows that did not add up.** The readout under the traces took B − A before rounding, so it
  printed "128, 128, −1" and "29, 30, +0". The difference is now taken between the figures as
  printed, and nothing prints as "+0". The corner table's "Brakes at" and "Most lock" rows had the
  same fault.

- **Grey wedges on the Line page's circuit** (asked about by the driver on Okayama). The grey is the
  surface: every place the sim called the car on track, built up across sessions. Every track so far
  has one session of 5–37 laps behind it, so the surface is the driver's own line plus wherever the
  car went once: the grid, a formation lap, a wide moment. Okayama's is 2.3 m wide over a 1.8 m band,
  and 8 m for a stretch of the main straight. Drawn 9× wide, those few metres became wedges that read
  as the track's shape. The widened circuit now draws the surface only once it has typically found
  2 m more road than the band (`line.surfaceSurvey`); until then it draws the band, titled "The road
  you used". The to-scale corner view still draws the surface. No track on the live site passes yet
  (median extra 0.2–1.7 m).
  The racing lines: the best lap is smooth because the circuit's centreline is built from it. Lap 9's
  wiggles are mostly real (1–3 m off the best lap, drawn 9–12× wide); up to about 0.7 m of each is
  rounding, because this session was stored at single precision (1.25 m east-west at Okayama), which
  a longer average cannot remove (simulated on Okayama: the error runs in long steps). Sending the
  file again restores full precision.

**Checked**
- Parser 250 pass, 7 golden skip (257 collected; +4). Render-service 80. Web 865 (+14). tsc clean.
  Browser smoke on a freshly seeded database: all 4 tests pass. The Throttle page clears its label at
  100% and the Grip page lists every slip with its readings.

**Not verified**
- Old sessions need their files sent again (reingest.bat) for the Rig and PC rows and the slip
  readings.
- Which rig channels a real file carries (`python -I parser/check_ibt.py "<file>"`), and the 12
  unchecked catalogue entries, as before.

**Next**
- Main on the driver's word.

