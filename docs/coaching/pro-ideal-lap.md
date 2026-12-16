# A professional-level ideal lap: what can be built, measured

2026-12-16. Asked for on 2026-12-15: "start thinking about how you can calculate the 'ideal' lap that is
professional level". This note sets out the options, measures each one on eight stored sessions, and
ends with a decision for Caden. **Nothing here is built into the product yet.** Every option past the
first one changes the self-comparison rule, so building one is his call.

## The wall, first

A professional lap is faster because a pro gets grip out of the car that the driver has never used.
That grip is in no channel of the driver's own files. Only two things can show it:

- **A per-car physics model.** Mass, aero map, tyre curves. This is what the core thesis rules out
  (CLAUDE.md: "no per-car physics models").
- **A pro's own lap.** Since 2026-12-11 a reference lap from another driver can be added, same car and
  same layout, named as theirs. This is already built.

So "professional level" built from the driver's own data is really "the driver's own limits, used
everywhere at once". It can say how much of the grip the driver has already shown goes unused. It
cannot say how much grip the car has beyond that. Any option below that is labelled "pro" without a
pro's lap would claim more than the data holds.

## Four options, measured

All four were prototyped in a scratch script over the stored lap traces: 8 sessions, 6 tracks, 7 cars,
3 to 24 clean laps each. None of the prototype code is in the repo.

- **A. Joined ideal (built, 2026-12-12).** Your quickest stretch of each corner, copied unchanged and
  joined halfway between corners.
- **B. Your limits, every place.** A lap built point by point from the most you ever used at that
  place:
  - grip: the most sideways force any clean lap used there;
  - braking: the hardest any lap slowed there;
  - drive: the hardest any lap accelerated there.

  These limits are joined into one consistent lap by a standard quasi-steady-state lap-time pass on
  your best lap's line: corner speed from grip ÷ curvature, then forward and backward passes limited
  by drive and braking. The details:
  - **The hill.** Longitudinal limits come from the speed trace (v·dv/ds), so a downhill braking zone
    keeps its own number. The hill is measured place by place as the speed trace's acceleration
    minus the accelerometer's.
  - **Other speeds.** A place's limits are carried to other speeds along the driver's own power and
    braking curves, so going faster through a place costs drive, as it would in the car.
  - **Braking anywhere.** Braking is allowed anywhere at your usual braking for that speed, so the
    lap can brake earlier than you ever did when it needs to.
  - **The best lap fits inside.** Your best lap always fits inside these limits, so this lap is never
    slower than it at any point. Checked: 0.0–0.7% of points, all within a 0.3 m/s tolerance.
  - **No single spikes.** A limit counts if it was used on at least two laps, never below the best
    lap's own; one kerb strike is not grip.
- **C. Your best grip everywhere.** As B, but every corner gets the grip the car showed at that speed
  anywhere in the session: the 98th percentile of sideways g across all laps, by speed band. It
  assumes every corner grips like your best one.
- **D. A pro's lap (built, 2026-12-11).** Their actual lap, named as theirs.

The table compares each lap with the best lap.

| Track | Car | Clean laps | Best | A. Joined ideal | B. Your limits, every place | C. Best grip everywhere (P90 / P95 / P98) |
|---|---|---|---|---|---|---|
| Road Atlanta | Porsche 911 GT3 R (992) | 24 | 79.600 | 79.184 (−0.5%) | 77.240 (−3.0%) | −4.4% / −4.8% / −5.9% |
| Road Atlanta | Porsche 911 GT3 R (992) | 4 | 80.900 | 80.105 (−1.0%) | 79.931 (−1.2%) | −4.2% / −4.8% / −6.2% |
| Long Beach | Porsche 718 Cayman GT4 | 19 | 86.400 | 85.830 (−0.7%) | 82.772 (−4.2%) | −5.4% / −5.9% / −7.2% |
| Mugello | Ford Mustang GT3 | 4 | 109.600 | 108.880 (−0.7%) | 108.474 (−1.0%) | −3.2% / −4.0% / −6.8% |
| Hungaroring | FIA F4 | 5 | 106.483 | 106.190 (−0.3%) | 105.146 (−1.3%) | −4.1% / −4.1% / −4.4% |
| Miami | Porsche 911 Cup (992.2) | 3 | 120.683 | 120.266 (−0.3%) | 118.215 (−2.0%) | −5.0% / −6.3% / −7.4% |
| VIR | Ligier JS P320 | 3 | 107.517 | 107.273 (−0.2%) | 105.855 (−1.5%) | −4.5% / −5.2% / −6.8% |
| Okayama | BMW M2 Racing (G87) | 3 | 104.833 | 104.542 (−0.3%) | 104.075 (−0.7%) | −6.9% / −7.1% / −7.2% |

### What the numbers say

- **A is small and solid.** It saves 0.2–1.0%, and it is real laps throughout.
- **B is two to four times A,** because it recombines finer than a whole corner: braking from one
  lap, mid-corner from another, exit from a third. The higher exit speeds then carry down the
  straights. At Road Atlanta (24 laps) 0.15 s of its 2.36 s comes in corners at the grip limit,
  0.63 s under braking, and 1.59 s accelerating, most of that the carried-over exit speed.
- **B grows with the number of laps.** Measured on the 24-lap Road Atlanta session by dropping laps:

  | Laps used | B's saving |
  |---|---|
  | 3 | 0.9% |
  | 5 | 1.3% |
  | 10 | 2.0% |
  | 24 | 3.0% |

  Some of that is real: more laps, more best moments. Some is harvested noise: the most of 24 noisy
  readings sits above the most of 3. **B on its own is not comparable between sessions** unless it
  is held to a fixed number of laps, for example the quickest five.
- **C depends on a number we would have to choose.** On the first prototype (Road Atlanta, global
  envelope only) the 90th, 95th, 98th and 99.5th percentiles gave −1.2%, −4.1%, −6.9% and −10.2%.
  It also assumes grip is the same in every corner. It is not:
  - Road Atlanta's T3 peaked at 1.7 g where T1 reached 2.2 g;
  - Long Beach's hairpin best lap used 0.9 g where another lap reached 1.3 g, partly a different
    line through the same lap fraction.

  Crests, camber and the line change grip, and C treats those differences as the driver's to find.
  As a lap time it is a guess with a dial on it.
- **D is the only true "professional level".** It needs a pro's file.

### A's seams (measured 2026-12-15)

Where the joined ideal hands over from one lap to another, the speed steps by:

- median: 0.9–2.4 km/h;
- largest seen: 5.3 km/h at Road Atlanta, 7.4 at Mugello, 13.4 at Okayama and 16.3 at VIR.

A 16 km/h step is a lap no car could drive. A **matched join** only hands over where both laps are
within 5 km/h of each other, and otherwise keeps the corner from the same lap as its neighbour. It
costs:

- 0.000–0.072 s at 5 km/h;
- 0.2–0.85 s at 1 km/h.

At 5 km/h it removes every impossible step at almost no cost. This would re-open the settled
2026-12-12 definition ("joined halfway between corners"), so it is a proposal too.

## What each would need, and what it would say

| | Honest name | Self-comparison | New work |
|---|---|---|---|
| A + matched join | "your ideal lap" | unchanged: real laps only | small: ideal.ts picks the hand-over |
| B, quickest 5 laps | "your limits lap" | a model, built only from your own laps; a speed trace with no pedals | moderate: one analysis module + a trace and a number on the card |
| C | — | a model plus an assumption (every corner grips like your best) | not recommended as a number |
| D | "Alex's lap" | already allowed | none: upload a pro's file |

B would show as:
- **On the card:** a number ("your own limits, used everywhere: 1:17.2"), with an (i) saying how it
  is built and that it is a model.
- **On the traces:** a speed line, but no pedals. A model has no inputs, so it cannot be lap A for the
  pedal tabs.
- **Per corner:** where its time comes from ("T3: the grip you used on lap 14, 8 km/h more at the
  slowest point").

That last part is the most useful thing B gives. It is also **self-referenced and needs no
simulation**, so it is built now (2026-12-16, web/lib/proctor/gripUsed.ts): the Grip tab lists,
for each corner, the hardest this lap, lap A and any clean lap of the session turned there, and
which lap. Road Atlanta, 24 laps: the best lap's peaks sit 0.00–0.15 g under the most in each
corner, the slowest clean lap's 0.24–0.38 g under.

## Recommendation

1. **Matched join for the joined ideal (5 km/h).** It costs under 0.1 s and removes the impossible
   steps.
2. **Per-corner "grip you've used here".** These are observations, all from the driver's own laps,
   with no model. **Built** as a Grip-tab table, since it needs no decision; a card sentence could
   follow.
3. **B as "your limits lap", held to the quickest five laps.** It is a speed trace and a number,
   labelled as a model built from your own laps, never graded, never "pro".
4. **Not C.** Its answer is mostly the percentile we pick.
5. **"Professional level" means D.** Upload a pro's lap for this car and track. Nothing built from
   your own files should claim it.

**Decision needed:** whether to build 1 and 3. 1 changes the settled join rule (2026-12-12). 3 adds
the first modelled lap to the product, so it needs a line in decisions.md if chosen.
