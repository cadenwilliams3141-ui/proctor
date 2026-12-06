# Redesign build log

Kept in the repo because Notion was not reachable from the sessions that did the
work. Copy each entry to the Notion Build Log (and the grades decision to
Decisions) when it is.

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
