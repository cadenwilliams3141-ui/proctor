/* The ideal lap joined into one lap. What matters:
 *
 *   - every sample is a driven one, copied from the lap that was quickest
 *     through that corner's share, and nothing is changed;
 *   - its time is the card's ideal time;
 *   - a slip is kept only where its lap supplied the stretch;
 *   - the joins are where the laps hand over, and nowhere else;
 *   - it is named "your ideal lap", never "your best". */

import { describe, expect, it } from "vitest";

import { whoForAgainst } from "./against";
import { idealLap, JOIN_KMH } from "./card";
import { IDEAL_LAP, idealAgainstLap, joinIdealLap, lapsWords, sampleOwners } from "./ideal";
import { elapsedCurve } from "./ledger";
import type { Corner, Trace, TrackEvent } from "./types";

const N = 400;
const DX = 5; // metres per sample

/** Speed at the two samples where the laps hand over (0 and N/2): the same on
 *  every lap, so a join between them is matched (card.JOIN_KMH). */
const AT_JOIN = 45;

/** A lap at one speed before the halfway sample and another after it, at
 *  AT_JOIN on the first sample of each half. */
function lap(n: number, first: number, second: number, size = N): Trace {
  const speed = Array.from({ length: size }, (_, k) => (k === 0 || k === size / 2 ? AT_JOIN : k < size / 2 ? first : second));
  const ramp = (f: number) => Array.from({ length: size }, (_, k) => n * 1000 + k * f);
  return {
    lap_number: n,
    lap_time_s: speed.reduce((t, v) => t + DX / v, 0),
    grid_pct: speed.map((_, k) => (k + 0.5) / size),
    speed,
    throttle: ramp(1),
    brake: ramp(2),
    brake_raw: ramp(3),
    steer: ramp(4),
    gear: ramp(5),
    rpm: ramp(6),
    lat_accel: ramp(7),
    long_accel: ramp(8),
    lat_gps: ramp(9),
    lon_gps: ramp(10),
    abs_active: ramp(11),
  };
}

// Corner 1 owns samples 0..199 and corner 2 owns 200..399 (ledger.cornerBoundaries).
const corners: Corner[] = [
  { id: 1, start_pct: 0.2, apex_pct: 0.25, end_pct: 0.3, radius_m: 40, dir: "left" },
  { id: 2, start_pct: 0.7, apex_pct: 0.75, end_pct: 0.8, radius_m: 40, dir: "right" },
];
// Lap 3 is quicker through the first corner, lap 5 through the second.
const quickFirst = lap(3, 50, 40);
const quickSecond = lap(5, 40, 50);
const best = Math.min(quickFirst.lap_time_s, quickSecond.lap_time_s);

const ev = (lap_number: number, pct: number, kind: TrackEvent["kind"] = "lockup"): TrackEvent => ({ kind, pct, lap_number });

describe("joinIdealLap", () => {
  const j = joinIdealLap(corners, [quickFirst, quickSecond], [ev(3, 0.25), ev(3, 0.75, "wheelspin"), ev(5, 0.75)], best)!;

  it("takes each corner's share from the lap that was quickest there, unchanged", () => {
    expect(j.laps).toEqual([3, 5]);
    for (let k = 0; k < N; k++) {
      const src = k < 200 ? quickFirst : quickSecond;
      expect(j.trace.speed[k]).toBe(src.speed[k]);
      expect(j.trace.steer[k]).toBe(src.steer[k]);
      expect(j.trace.lat_gps[k]).toBe(src.lat_gps[k]);
      expect(j.trace.abs_active![k]).toBe(src.abs_active![k]);
    }
  });

  it("keeps each stretch's own line marks, and has none when no lap had any", () => {
    expect(j.trace.line_faults).toBeUndefined();
    const marks = new Array(N).fill(0);
    marks[10] = 3; // in the first lap's share
    marks[300] = 4; // in the second lap's: not this lap's to give
    const jj = joinIdealLap(corners, [{ ...quickFirst, line_faults: marks }, quickSecond], [], best)!;
    expect(jj.trace.line_faults![10]).toBe(3);
    expect(jj.trace.line_faults![300]).toBe(0);
    expect(jj.trace.line_faults!.filter((f) => f !== 0)).toEqual([3]);
  });

  it("is as quick as the card's ideal lap, and no lap at all by number", () => {
    const card = idealLap(corners, [quickFirst, quickSecond], best)!;
    expect(j.trace.lap_time_s).toBeCloseTo(card.time, 9);
    expect(j.trace.lap_time_s).toBeCloseTo(((N - 2) * DX) / 50 + (2 * DX) / AT_JOIN, 9);
    expect(j.trace.lap_number).toBe(IDEAL_LAP);
    // Time spread along it by the rule every lap uses adds up to the same.
    const e = elapsedCurve(j.trace);
    expect(e[N - 1] + DX / 50).toBeCloseTo(card.time, 6);
  });

  it("times each stretch by the clock of the lap that supplied it", () => {
    // A lap whose recorded time is 2% longer than its speed says: its clock
    // runs on a different scale from the other lap's, as real laps' do.
    const slowClock = { ...quickFirst, lap_time_s: quickFirst.lap_time_s * 1.02 };
    const both = [slowClock, quickSecond];
    const card = idealLap(corners, both, Math.min(...both.map((t) => t.lap_time_s)))!;
    const jj = joinIdealLap(corners, both, [], card.time)!;
    const e = elapsedCurve(jj.trace);
    const es = elapsedCurve(slowClock);
    const eq = elapsedCurve(quickSecond);
    // Corner 1 (samples 0..199) is lap 3's, to the microsecond; corner 2 is lap 5's.
    expect(e[200] - e[0]).toBeCloseTo(es[200] - es[0], 9);
    expect(e[399] - e[200]).toBeCloseTo(eq[399] - eq[200], 9);
    // And the whole of it is the card's ideal time.
    expect(e[399] + (quickSecond.lap_time_s - eq[399])).toBeCloseTo(card.time, 9);
    expect(jj.trace.lap_time_s).toBeCloseTo(card.time, 9);
  });

  it("keeps a slip only where its own lap supplied the stretch", () => {
    expect(j.events).toEqual([
      { kind: "lockup", pct: 0.25, lap_number: IDEAL_LAP },
      { kind: "lockup", pct: 0.75, lap_number: IDEAL_LAP },
    ]);
  });

  it("marks the joins where one lap hands over to the next, and only there", () => {
    expect(j.seams).toEqual([0, 200 / (N - 1)]);
    // Both corners from one lap: no join at all.
    const one = joinIdealLap(corners, [lap(3, 50, 50), lap(5, 40, 40)], [], best)!;
    expect(one.laps).toEqual([3]);
    expect(one.seams).toEqual([]);
  });

  it("says a channel is missing when any lap it was joined from is missing it", () => {
    const noAbs = { ...quickSecond, abs_active: null };
    expect(joinIdealLap(corners, [quickFirst, noAbs], [], best)!.trace.abs_active).toBeNull();
  });

  it("is not built from one lap, without corners, or across grids", () => {
    expect(joinIdealLap(corners, [quickFirst], [], best)).toBeNull();
    expect(joinIdealLap([], [quickFirst, quickSecond], [], best)).toBeNull();
    expect(joinIdealLap(corners, [quickFirst, lap(5, 40, 50, N + 10)], [], best)).toBeNull();
  });
});

describe("matched joins", () => {
  // Lap 7 is quickest through corner 1 and lap 8 through corner 2, but where
  // they would hand over they are 36 km/h apart: a lap no car could drive.
  const step = (n: number, first: number, second: number): Trace => {
    const speed = Array.from({ length: N }, (_, k) => (k < N / 2 ? first : second));
    return { ...lap(n, first, second), speed, lap_time_s: speed.reduce((t, v) => t + DX / v, 0) };
  };
  const fastIn = step(7, 50, 40);
  const fastOut = step(8, 40, 50);
  const both = [fastIn, fastOut];
  const bestTime = Math.min(fastIn.lap_time_s, fastOut.lap_time_s);

  it("does not hand over between laps more than JOIN_KMH apart", () => {
    expect(JOIN_KMH).toBe(5);
    const ideal = idealLap(corners, both, bestTime)!;
    expect(new Set(ideal.sources.map((s) => s.lap)).size).toBe(1);
    expect(ideal.time).toBeCloseTo(bestTime, 9);
    const j = joinIdealLap(corners, both, [], bestTime)!;
    expect(j.seams).toEqual([]);
  });

  it("joins them when they agree at the join, and is quicker for it", () => {
    const loose = idealLap(corners, both, bestTime, Infinity)!;
    expect(loose.sources.map((s) => s.lap)).toEqual([7, 8]);
    expect(loose.time).toBeLessThan(bestTime - 1);
  });

  it("chooses the quickest lap it can join, round the line as well", () => {
    // Lap 9 agrees with lap 7 at the halfway join and is quicker after it,
    // but differs at the line: lap 9 cannot follow lap 7 round to its corner 1.
    const nine = step(9, 40, 49);
    nine.speed[N / 2] = 40;
    nine.speed[0] = 30;
    nine.lap_time_s = nine.speed.reduce((t, v) => t + DX / v, 0);
    const seven = step(7, 50, 40);
    seven.speed[0] = 30;
    seven.lap_time_s = seven.speed.reduce((t, v) => t + DX / v, 0);
    const ideal = idealLap(corners, [seven, nine], Math.min(seven.lap_time_s, nine.lap_time_s))!;
    expect(ideal.sources.map((s) => s.lap)).toEqual([7, 9]);
    for (const [from, to, at] of [[7, 9, N / 2], [9, 7, 0]] as const) {
      const v = (lapNo: number) => [seven, nine].find((t) => t.lap_number === lapNo)!.speed[at];
      expect(Math.abs(v(from) - v(to)) * 3.6).toBeLessThanOrEqual(JOIN_KMH);
    }
  });
});

describe("sampleOwners", () => {
  it("gives every sample exactly one lap, wrapping the first corner over the line", () => {
    const owners = sampleOwners(corners, [{ cornerId: 1, lap: 3 }, { cornerId: 2, lap: 5 }], N);
    expect(owners.length).toBe(N);
    expect(owners.slice(0, 200).every((l) => l === 3)).toBe(true);
    expect(owners.slice(200).every((l) => l === 5)).toBe(true);
  });
});

describe("naming", () => {
  it("is your ideal lap in every sentence, never your best", () => {
    const j = joinIdealLap(corners, [quickFirst, quickSecond], [], best)!;
    const who = whoForAgainst(idealAgainstLap(j, {}));
    expect(who).toEqual({
      kind: "ideal",
      short: "ideal lap",
      sentence: "Your ideal lap",
      mid: "your ideal lap",
      line: "your ideal lap's line",
    });
    expect(idealAgainstLap(j, {}).traction_used).toBeNull();
  });
  it("lists the laps it was joined from", () => {
    expect(lapsWords([8, 3, 4])).toBe("laps 3, 4 and 8");
    expect(lapsWords([3, 5])).toBe("laps 3 and 5");
    expect(lapsWords([3])).toBe("lap 3");
  });
});
