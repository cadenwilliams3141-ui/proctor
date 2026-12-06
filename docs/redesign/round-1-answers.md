# Redesign, round one — answers (2026-12-06)

Source: the "Proctor redesign questions" artifact, saved answers. Recorded here because
the Notion Build Log / Decisions databases were not reachable from the session.

"Axe" means hidden from the app only. Every analysis module keeps computing and storing.

## Locked before the questions
Keep the 3D exploded car (Anatomy) and the rig setup (3D rig + guided setup).
Keep five pillars: Steering, Braking, Throttle, Racing line, Grip.
Grip = wheel speed against ground speed (lockups and wheelspin).

## The shape
| Question | Answer |
|---|---|
| What "Grip" means | Wheel vs ground, plus the G-circle. "g per g" numbers go (see open conflict below) |
| How the five live together | One Lap screen, five tabs over one track map |
| First thing on opening a session | Gap to your best, map coloured by where time went, ranked corners beside it |
| Comparing laps | This lap against your best by default; second lap swappable |
| Views that survive | Ranked corners, traces on one distance axis, racing line overlay. Map & delta and Live replay go |
| Session report screen | Folded into Sessions (lap bars, best lap, fuel per session row) |
| Physics screen | Axed; keepers move to the tabs or Rig |
| Rig health numbers | On the Rig screen next to the 3D rig |
| Exploded car | Becomes the way in: tap a car part to open its tab (**changed from suggestion**) |
| Phone app | Desktop only (**changed from suggestion**) |
| Detail levels | Axed; one short version; setup skips the detail step |

## The words
- Style: one short sentence, under ~12 words.
- Fine print: a small (i) on each number; "not in the file" items become one line at the foot.
- Units: keep g, km/h, %, seconds; explain g once.
- Swaps taken: reference lap → your best lap · spread → lap-to-lap spread · Δ time → time gained or lost ·
  flagged → left-out lap · envelope use → how much of your grip you used · lateral g → cornering force ·
  ABS engaged → ABS on · deceleration per unit of pedal → stopping power per pedal · wear masked → tire wear frozen.
- Kept as today: slip angle · pedal noise floor · torque against lock.
- Own word: wheel against its stops / clipping → "Clipping, maxed force feedback".

## Items (79, all decided)
Keep: best clean lap, gap to best, lap chart, lap picker, spread, ranked corners, time gained/lost on map,
corner speeds, brake trace, brake point vs best, brake ceiling, ABS on, peak braking, left-foot braking,
peak braking with hill removed, throttle trace, shift points, steering trace, most lock, where more lock
stopped helping, understeer/oversteer, steering activity late in run, line overlay, track edges, road used at
apex, speed on line, lockups/wheelspin on map, inputs at the slip moment, G-circle, grip vs speed, grip change
over the run, force vs load curve, fuel, ingest queue, "Show…" fold-outs.

Merge: clean laps count, flagged laps card, flagged banner, biggest loss, time taken back, corner peak g,
pressure ABS took back, wheelspin % and worst wheelspin (into Grip), slip angle (into balance), FFB torque and
clipping (into Rig), road used across laps, slip patterns, envelope use (into G-circle), pace first-5/last-5,
pedal noise, brake sensor check, brake bias changes, watch list (into Rig), upload (into Sessions),
"not possible from disk telemetry" panel (into fine print).

Axe: corner count, summary paragraph, pace card, reference lap card, "corners costing time", time-loss stacked
bar, mini corner traces, lap technique notes, stopping power per pedal, peak acceleration, peak grip (g per g),
typical grip, grip by state, grip per corner, "everything you demonstrated", what drifted, left-front tire temp,
hills, launch screen, "In plain English" panels, technique notes, "wear masked" tag.

G-circle note: "Make sure wheelspin is marked outside of the oval for a visual of wheel grip."

## Last word (verbatim)
- Missing: "take a look at motec and what they can do in the analysis and ask more questions if needed.
  I want the brain of this to be in depth but easily digestable."
- Other: "think easy to read report card. Like a way for a coach to give feedback to a student."

## Open going into round two
1. Report-card voice vs the "observations, not verdicts / describe, don't prescribe" rule.
2. Kept three g-per-g items (grip vs speed, grip drift, force vs load) while the grip answer axed g per g.
3. How wheelspin is drawn "outside the oval" on the G-circle.
4. Car-as-navigation: which part opens Line; where the car sits.
5. MoTeC-style depth: which analyses to add, and how deep "More" goes.
