# How Coach Dave Delta tracks the car, and how Proctor beats it

Written 2026-12-11. Part one is research, part two is the plan your answers chose. Part three (2026-12-17) lists what Delta has that Proctor still doesn't.

## Part one: how Delta works

### What Delta says about itself

These points come from Delta's own pages (sources at the end).

- **It's a desktop app that connects to the sim while you drive.** "Open Delta and connect to a live session". It shows a live delta to the reference lap and processes the telemetry in real time, so there's no file to upload.
- **400+ track maps**, "every circuit mapped corner by corner, with sector splits and named sequences" (SQ1, SQ2…). These maps are hand-made.
- **The line on the map:** yours in blue, the reference as a yellow dotted line. The line can be coloured by pedals: green on throttle, red on brake, see-through when coasting. You can drag across a corner to zoom in, and click a trace to jump to that point on the track.
- **Reference laps** come from Coach Dave pro drivers in your exact car and track, or from a teammate or a shared lap. By default your fastest lap is compared with the pro lap.
- **Auto Insights** splits every corner into braking, entry, apex and exit, and compares each phase with the reference. Green means close to the reference; red means losing time. It needs 2–3 clean laps. The sentences give advice: "Your exit speed was 5 kmh slower than the reference, evaluate if adjusting your racing line or getting a better apex could help." You review them in the garage between stints.
- It supports seven sims: iRacing, ACC, Le Mans Ultimate, GT7, AMS2, AC and AC Evo. It costs £12.49 a month, or £109 a year.

### What Delta doesn't say, and the likely answer

Delta never says how it finds where the car is. What each sim offers an app pins down most of it.

| | iRacing, live (what Delta reads) | iRacing `.ibt` file (what Proctor reads) | LMU, ACC, AC, GT7 live |
|---|---|---|---|
| Distance round the lap | `LapDistPct`, 60 Hz | `LapDistPct` | yes |
| Position on the map | **none**: no x/y and no latitude/longitude, for any car | `Lat`, `Lon`, `Alt` for your car | world x/y/z for every car |
| Heading and velocity | `Yaw`, `VelocityX/Y` (in the car's own frame) | same | yes |
| On track or off | `PlayerTrackSurface` | same | varies |

So for iRacing, Delta most likely does two things. **This is inference, not something Delta publishes.**

1. **The car marker:** takes your fraction of the lap and places it along its own hand-made map of the track. That's a 1-D position on a stored outline.
2. **The line:** rebuilds your path by turning the velocity into map directions with the yaw, then adding it up tick by tick ("dead reckoning"). The error grows round the lap, so the path is pinned back to the map by lap distance each lap.

In the sims that give real positions (LMU, ACC, AC, GT7), the line is exact and needs none of this.

Laps are almost certainly lined up by distance round the lap, and the delta is the time difference at the same point. That's the standard method, and the one Proctor already uses.

### Where Proctor is already ahead

- **An exact line.** The `.ibt` carries the car's real latitude and longitude every tick, so Proctor's line needs no rebuilding and doesn't drift.
- **Track edges that are measured.** `track_edges` takes the outermost points where iRacing still said "on track" and keeps them per track, so the outline sharpens with every session. Delta's maps are drawn by hand.
- **Your line against your best is already measured.** `track_width` stacks every clean lap against the best one. The card's Line pillar reports the widest gap at an apex.
- **Every number is the driver's own,** and the card says what happened instead of what to do.

### The problem this research turned up

Every lap's path is resampled to 1,000 points and stored as **4-byte floats**:
- in the parser, `laps.py` (`.astype(np.float32)`);
- in the database, `lap_traces.lat_gps REAL[]`.

At these latitudes a 4-byte float can only step in fixed amounts:

| Track | North–south step | East–west step |
|---|---|---|
| Long Beach | 0.42 m | 0.71 m |
| Road Atlanta | 0.42 m | 0.70 m |
| Mugello | 0.42 m | 0.08 m |

So the line on screen, the band of road used, and "0.8 m nearer the inside" are all rounded to about half a metre. A line-distance chart would be charting the rounding. **This gets fixed before any line feature.**

## Part two: the plan

### Your answers

| Question | Answer |
|---|---|
| Reference laps | **You, plus laps you add.** Your own best stays the default. You can add another driver's `.ibt` as a labelled reference. |
| Matching references | **Same car, same layout** only. |
| Live or after | **Fast after each stint.** Climb out, and the card is on the rig monitor. |
| Sims | **iRacing only.** |
| Line view | **All four:** a line-distance chart, the line coloured by pedals, scrub-and-jump, and real corner names. |
| Corner names | **I seed them, you can rename or merge them.** |

### Phase 0: foundations (built 2026-12-11; see the build log)

1. **Full-precision positions.**
   - Keep `lat_gps`/`lon_gps` as 8-byte floats through the parser's grid.
   - Store them as `DOUBLE PRECISION[]` (migration 003). That's about 16 KB more per lap.
   - The web query already rounds to 7 decimal places, which is about 1 cm.
   - Check on a golden file that iRacing itself writes `Lat`/`Lon` as 8-byte values. This needs the rig.
2. **Track and car identity.**
   - Read `TrackID`, `TrackConfigName`, `CarID` and the driver's `UserName`/`UserID` from the file's YAML.
   - Store them on `sessions`.
   - Key track edges and corner names by track ID and layout, not by display name. Today, two layouts of one track share a name, and only a 60 m distance check keeps them apart.
3. **Re-ingest on the rig** (`reingest.bat`), so old sessions carry the new fields.

### Phase 1: the line view

*Built 2026-12-12 (build log, "Phase 1"). Where it differs from the plan below: Long Beach is not seeded,
because no source we could check gives its turn numbers with confidence; Road America and VIR are.*

1. **Scrub and jump.**
   - One shared cursor, a fraction of the lap, drives the car marker on the map, every trace and the corner chart.
   - Drag along any of them, click a trace, or use the arrow keys; everything moves together.
2. **The line coloured by pedals.** Throttle, brake and coasting each get their own colour along the path, from the channels already on the grid. Both pedals at once gets a fourth colour, because left-foot braking is real in this data.
3. **A line-distance chart.**
   - Metres between lap A's line and lap B's, all the way round the lap.
   - In corners it reads **toward the inside / toward the outside**, taken from the way the corner turns, instead of a bare left or right.
   - It works for any pair of laps, including a reference from another driver.
4. **Real corner names.**
   - A table of names, short names and sequences per track layout, matched to the detected corners by where the apex falls.
   - I seed the tracks you drive: Long Beach, Mugello and Road Atlanta first. Corner names are public facts.
   - A rename-and-merge control in the app saves to Neon per track.

### Phase 2: references you add

*Built 2026-12-12 (build log, "Phase 2"). Where it differs from the plan below: the name is the one the
driver types when adding the lap, never the one in the file. "Your ideal lap" joined the picker later the
same day, once it could be drawn as one trace (build log, "The ideal lap as lap A").*

- **"Add a reference lap"** uses the same browser-to-Render upload as today. The file is marked as a reference, and the driver's name is read from the file.
- It's refused unless the car and layout match a session of yours. The refusal says why.
- **The Lap screen gets one picker:** your best this session · your ideal lap · your best ever here · *Alex's best*. Every view follows the pick: card, delta, map, line distance and traces.
- **The card's wording stays descriptive and names whose lap it is:** "Alex's lap braked 6 m later at T1." It describes, never advises.
- **Grades don't change:** they stay a rank among your own clean laps. A reference from someone else is never graded and never feeds your progress.
- **Alignment is by lap fraction,** which iRacing measures along the track, not along your path. So two drivers on different lines still line up. This gets checked on real files before it's trusted.

### Phase 3: fast after each stint

*Built 2026-12-12 (build log, "Phase 3"). Where it differs from the plan below: the compression ratio has
not been measured on a golden file, because none is on this machine; the rig's `uploader.log` reports the
real ratio and every step's time for each stint. Step 5 waits for those numbers.*

iRacing writes a new `.ibt` each time you get out of the car. So the loop is: get out, the file closes, upload, parse, then the card shows on the rig monitor.

1. **Measure each step first.** Log when the file closed, the upload started and ended, and the parse ended.
2. **Keep the ingest service awake while iRacing runs.** The free Render plan sleeps after 15 idle minutes and takes a while to wake. The uploader can ping it while the sim is open. This costs nothing.
3. **Compress the upload.** An `.ibt` is 54–136 MB of repetitive numbers, so it should shrink several times. Measure the ratio on a golden file.
4. **Open the stint on the rig monitor** as soon as it's parsed. This is a setting, on by default.
5. **If parsing turns out to be the slow step,** Render's free tier has 0.1 CPU. A faster plan would cost money, so that's your call, and only once the numbers show it matters.

### What we won't copy

- **Advice-style sentences** ("consider a later exit"). Proctor describes; that was settled in round two.
- **A live delta in the car, and other sims.** Not chosen now. Both need a live app on the rig, and iRacing's live line would be rebuilt rather than measured.
- **Pro setups and setup tuning.** They aren't analysis of your driving.

## Part three: what Delta has that Proctor doesn't (2026-12-17)

Checked against Delta's pages as they stood in December 2026 (sources at the end). Each row says whether Proctor has it, whether it fits Proctor's rule (the driver against themselves, observations not verdicts), and what it would take.

### Side by side

| Delta has | Proctor today | Verdict |
|---|---|---|
| Auto Insights: braking, entry, apex and exit per corner, green or red, after 2–3 clean laps | The report card: the same phases per corner, graded among your own clean laps, plus the ledger of time per corner | **Have.** Delta's sentences advise; Proctor's describe. Settled in round two. |
| Pro reference laps for every car and track | References you add (another driver's lap, same car and layout, named as theirs) | **Won't copy** a pro library: the thesis is you against you. You can still add a pro's lap file yourself as a labelled reference. |
| Share a session with a teammate or coach | Since today, a link names the session, the laps, the tab and the compare-against lap. The app has no login, so anyone with the link sees what you see. | **Half have.** Missing: a file to send (an export of the card and the numbers). |
| Session history, PBs over time, laps driven, weekly streak, total time saved | The Sessions list (each session's pace line), corner history across sessions, "since last session" | **Gap that fits:** your best lap here, session by session, same car and layout, on one chart. The numbers are already stored. Streaks and "time saved" totals are gamified, so they are a lower priority. |
| 400+ hand-drawn track maps with sector splits and named sequences | Measured maps and edges from the file's own positions, seeded and renameable corner names, time per corner | **Ahead** on maps. **Small gap:** sector times. The ledger already splits the lap finer than sectors, so this is a display question, not new data. |
| Stint view: setup used, tyre compound, tread per stint (iRacing) | Fuel used per lap; no setup at all | **Gap that fits, if the file carries it.** An `.ibt`'s session text usually includes the car's setup sheet. Showing what you ran, and what changed since last time, describes your car without tuning it. The parser doesn't read it yet; check on a golden file first. |
| Live delta in the car; trace toggles; click a trace to jump | Scrub and jump across every view; no live delta | **Have** the review half. **Won't copy** the live half (see "What we won't copy"). |
| Records in the background | The rig watcher uploads each file when it closes and opens the new stint on the rig monitor | **Have.** |
| Video synced with telemetry | None | **Can't:** there is no video in an `.ibt`. A synced replay would need a capture tool on the rig. |
| Fuel calculator (mostly Le Mans Ultimate) | Fuel used, per lap on average | **Small gap that fits:** litres for a race of N laps or minutes, from your own consumption, labelled as an estimate. |
| Leaderboards and leaderboard challenges | None | **Won't copy:** other drivers' times, and challenges that set targets. |
| Eleven languages; Windows app | English; any browser, phones included | Language is a later question; the web app is ahead on reach. |

Not found in Delta, and worth having: **notes** on a session or a corner ("new brake pads", "tried a later turn-in at T5"), kept with the session so the next one can be read against them.

### The order I'd build them in

1. **Your progress here.** Best clean lap per session, same car and layout, on one chart, with the spread of each session's clean laps. Uses stored numbers only. This is Delta's session history, but it shows the driver against themselves. *Built 2026-12-18: the "Progress here" panel (build log).*
2. **Notes.** One short note per session and per corner, stored with the layout like corner names. A note is the driver's own words, so it never risks becoming a verdict.
3. **Setup sheet.** Read the setup from the file, show it per session, and mark what changed since the previous session in the same car. Needs a golden-file check that the values are there.
4. **Export.** The card and the per-corner numbers as a file to send to a coach.
5. **Fuel for a race,** from your own consumption, labelled as an estimate.
6. **Sector times,** if wanted, as a view of the ledger.

## Sources

- [Delta: how to use Auto Insights](https://coachdaveacademy.com/documentation/how-to-use-auto-insights-ai-coaching-in-delta/)
- [Delta: how to compare against the pros](https://coachdaveacademy.com/documentation/how-to-compare-against-the-pros-in-delta/)
- [Delta: learn a new track faster](https://coachdaveacademy.com/tutorials/learn-a-new-track-faster-using-coach-dave-delta/)
- [Delta Data telemetry tool](https://coachdaveacademy.com/announcements/delta-data-telemetry-tool/)
- [Delta landing page](https://coachdaveacademy.com/delta/)
- [RaceEngineerOverlays issue 23: where iRacing gives positions](https://github.com/jwh3times/RaceEngineerOverlays/issues/23)
- [Garage 61 review (line distance view)](https://projectgrs.com/blog/garage-61-review-iracing-telemetry/)
- [Sim racing telemetry tools compared](https://simracingmanual.com/resources/telemetry-and-overlays/)
- [Delta: five features in the quality-of-life update](https://coachdaveacademy.com/announcements/5-big-features-in-new-qol-delta-update/)
- [Coach Dave Academy: iRacing Season 4 2026](https://coachdaveacademy.com/announcements/iracing-season-4-2026-news/)
- [Coach Dave Academy: iRacing Season 3 2026 plan](https://coachdaveacademy.com/announcements/coach-dave-academy-iracing-season-3-2026-plan/)
- [Delta vs VRS](https://coachdaveacademy.com/tutorials/coach-dave-delta-vs-vrs-which-one-is-best-for-you/)
