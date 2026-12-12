# Redesign, round two — answers (2026-12-06)

Source: the "Proctor redesign, round two" artifact. All 29 answered.

## The report card
| Question | Answer |
|---|---|
| Voice | **What your best lap did differently** — "On your best lap you braked 6 m later at T1." Describes laps the driver drove; no advice |
| Marks | **Letter grades, A to F, against the driver's own best** (scale defined below) |
| Spine | The five, with the lap gap split by corner phase (braking zones · mid-corner · exits) |
| What went well | Yes, one line |
| Earlier sessions | One line on the card ("your best here is 0.3 s quicker than last session") |
| Who writes it | Proctor, automatically, after every session |
| Where | Beside the map, on the first screen *(superseded 2026-12-12: the Lap screen is a panel workspace the driver arranges; see build-log.md)* |

## Second looks
| Question | Answer |
|---|---|
| g-per-g keepers | Keep grip vs speed, grip change over the run, force vs load in Grip's More, reworded without "g per g" |
| Wheelspin on the G-circle | Marks on the rim, outside the oval, placed by direction |
| Line's part on the car | The floor and splitter. Note: "can we take engine RPM and make the engine the button for that, gear changes as the transmission and the throttle for the throttle" |
| Where the car sits | On the Lap screen as the tab picker; the full exploded view stays its own screen *(superseded 2026-12-12: an optional panel, off by default)* |
| Rig tags on the car | Keep |
| Phone app code | Delete (git keeps the history) |
| How deep More goes | One level: sentence → More with numbers and one chart; the traces view is the deep end |

## MoTeC depth
Up front: ideal lap, corner phases against your best.
In More: pedal time split, most inconsistent corners, brake release, steering corrections, throttle
histogram, time in gear and rpm per gear, top speed per straight, more than two laps overlaid, lap table
with corner times, draw-your-own sectors, user math channels, suspension (needs a file check), car setup
from the file and what changed (needs a file check).

## Decision: letter grades (changes the honesty rule)
Round two chose grades. A grade is a verdict, so "observations, not verdicts" now has one exception:
- A grade is only ever a **rank among the driver's own clean laps of the same session**, never against
  anyone else or any model.
- Scale: rank this lap's time in a phase among the session's clean laps. Quickest fifth = A, then B, C, D,
  slowest fifth = F. Grip ranks by slip count (fewer is better). Line has no time of its own and is not graded.
- Fewer than 5 clean laps: no grades, and the card says why.
- The scale is stated in the (i) beside every grade.
- The voice stays descriptive: sentences say what the best lap did, never what to try.

## Car parts → tabs
Brakes → Braking · steering rack and wheel → Steering · intake/throttle → Throttle · engine → RPM ·
gearbox → gear changes · suspension and tires → Grip · floor and splitter → Line.
RPM and gear changes are views inside the Throttle tab.
