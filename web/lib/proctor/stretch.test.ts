/* The stretch read: a highlighted piece of the lap, read the card's way.
 *
 *   - the time over the stretch is lap B's gap at its end less its gap at its
 *     start, so the stretches of a lap add up to the lap;
 *   - a later braking point is "braked N m later", with the distance;
 *   - nothing below NOTICE is shown, and a quiet stretch says so;
 *   - at most three notes, in road order;
 *   - no note gives advice. */

import { describe, expect, it } from "vitest";

import { brakeRuns, lowestGear, readStretch, stretchIndices, stretchTitle, toStretch } from "./stretch";
import type { Corner, Trace, TrackEvent } from "./types";

const N = 1000;
/** 3000 m, so one sample is 3 m. */
const MPS = 3;

interface Shape {
  lap: number;
  brakeOn: number;
  vMin: number;
  pickup: number;
  full: number;
  lock?: number;
  gearMin?: number;
}

const corner: Corner = { id: 1, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };
const corner2: Corner = { id: 2, start_pct: 0.72, apex_pct: 0.78, end_pct: 0.84, radius_m: 60, dir: "right" };

function lap(s: Shape): Trace {
  const speed: number[] = [];
  const throttle: number[] = [];
  const brake: number[] = [];
  const steer: number[] = [];
  const gear: number[] = [];
  const vMax = 60;
  for (let i = 0; i < N; i++) {
    const p = i / (N - 1);
    let v = vMax;
    if (p >= s.brakeOn && p <= 0.5) v = vMax - ((vMax - s.vMin) * (p - s.brakeOn)) / (0.5 - s.brakeOn);
    else if (p > 0.5 && p <= s.full) v = s.vMin + ((vMax - s.vMin) * (p - 0.5)) / (s.full - 0.5);
    speed.push(v);
    brake.push(p >= s.brakeOn && p < 0.48 ? 1 : 0);
    throttle.push(p < s.brakeOn ? 1 : p < s.pickup ? 0 : p < s.full ? 0.6 : 1);
    steer.push(p > 0.44 && p < 0.58 ? (s.lock ?? 1.5) : 0);
    gear.push(p > 0.46 && p < 0.54 ? (s.gearMin ?? 3) : 5);
  }
  const lapTime = speed.reduce((t, v) => t + MPS / v, 0);
  const zeros = new Array(N).fill(0);
  return {
    lap_number: s.lap,
    lap_time_s: lapTime,
    grid_pct: speed.map((_, i) => (i + 0.5) / N),
    speed,
    throttle,
    brake,
    brake_raw: brake,
    steer,
    gear,
    rpm: zeros,
    lat_accel: zeros,
    long_accel: zeros,
    lat_gps: [],
    lon_gps: [],
    abs_active: null,
  };
}

/** The same lap with its speed changed, and its time to match. */
function respeed(t: Trace, f: (v: number, i: number) => number): Trace {
  const speed = t.speed.map(f);
  return { ...t, speed, lap_time_s: speed.reduce((s, v) => s + MPS / v, 0) };
}

const best = lap({ lap: 4, brakeOn: 0.44, vMin: 30, pickup: 0.52, full: 0.56 });
const read = (b: Trace, from = 0.38, to = 0.66, extra: Partial<Parameters<typeof readStretch>[0]> = {}) =>
  readStretch({
    stretch: { from, to },
    a: best,
    b,
    corners: [corner, corner2],
    events: [],
    metresPerSample: MPS,
    who: "Your best lap",
    ...extra,
  });

describe("stretch indices", () => {
  it("maps fractions onto the drawn grid and orders them", () => {
    expect(stretchIndices({ from: 0.5, to: 0.25 }, 1001)).toEqual({ i0: 250, i1: 500 });
    expect(stretchIndices({ from: 0, to: 1 }, 1000)).toEqual({ i0: 0, i1: 999 });
  });

  it("refuses a drag too short to read", () => {
    expect(toStretch(0.5, 0.5005, 1000)).toBeNull();
    expect(toStretch(0.6, 0.5, 1000)).toEqual({ from: 0.5, to: 0.6 });
  });
});

describe("the time over a stretch", () => {
  it("is the change in lap B's gap, and stretches add up to the lap", () => {
    const slow = lap({ lap: 7, brakeOn: 0.43, vMin: 26, pickup: 0.54, full: 0.6 });
    const whole = read(slow, 0, 1);
    const first = read(slow, 0, 0.5);
    const second = read(slow, 0.5, 1);
    expect(first.change + second.change).toBeCloseTo(whole.change, 9);
    expect(whole.change).toBeCloseTo(slow.lap_time_s - best.lap_time_s, 9);
    expect(whole.timeB - whole.timeA).toBeCloseTo(whole.change, 9);
  });

  it("names lap A in the head and says which way the time went", () => {
    const slow = lap({ lap: 7, brakeOn: 0.43, vMin: 26, pickup: 0.54, full: 0.6 });
    expect(read(slow).head).toMatch(/^Your best lap was \d+\.\d\d s quicker here\.$/);
    const quick = lap({ lap: 8, brakeOn: 0.45, vMin: 33, pickup: 0.51, full: 0.55 });
    expect(read(quick).head).toMatch(/^Your best lap was .* slower here\.$/);
    expect(read(best).head).toBe("Your best lap matched this lap’s time here.");
  });

  it("splits the time between corners when the stretch spans more than one", () => {
    const slow = lap({ lap: 7, brakeOn: 0.43, vMin: 26, pickup: 0.54, full: 0.6 });
    // Only T1 differs: all of it is there, and the head does not split it.
    expect(read(slow, 0.3, 0.95).head).toMatch(/quicker here\.$/);
    // A little slower through T2 as well: the head says how much was T1.
    const both = respeed(slow, (v, i) => (i > 740 && i < 820 ? v * 0.97 : v));
    expect(read(both, 0.3, 0.95).head).toMatch(/^Your best lap was \d\.\d\d s quicker here, \d\.\d\d s of it at T1\.$/);
    // Quicker through T2 instead: the head says it went both ways.
    const mixed = respeed(slow, (v, i) => (i > 740 && i < 820 ? v * 1.03 : v));
    expect(read(mixed, 0.3, 0.95).head).toMatch(/quicker here: quicker at T1, slower at T2\.$/);
  });
});

describe("the notes", () => {
  it("reads an earlier braking point as the best lap braking later, in metres", () => {
    // 0.01 of the lap earlier is 10 samples, 30 m.
    const early = lap({ lap: 7, brakeOn: 0.43, vMin: 30, pickup: 0.52, full: 0.56 });
    const r = read(early);
    const brake = [...r.top, ...r.more].find((x) => x.key === "brake");
    expect(brake?.say).toMatch(/^braked (29|30|31|32) m later$/);
  });

  it("pairs braking runs that start before the stretch", () => {
    const p = new Array(100).fill(0).map((_, i) => (i >= 20 && i < 40 ? 1 : 0));
    expect(brakeRuns(p, 30, 60)).toEqual([{ on: 20, off: 39 }]);
    expect(brakeRuns(p, 50, 60)).toEqual([]);
  });

  it("reads slowest-point speed, throttle, lock and gear", () => {
    const b = lap({ lap: 7, brakeOn: 0.44, vMin: 24, pickup: 0.55, full: 0.6, lock: 1.8, gearMin: 2 });
    const r = read(b);
    const all = [...r.top, ...r.more].map((x) => x.say);
    expect(all).toContain("22 km/h quicker at the slowest point");
    expect(all.some((s) => /^flat out \d+ m sooner$/.test(s))).toBe(true);
    expect(all.some((s) => /^back on the throttle \d+ m sooner$/.test(s))).toBe(true);
    expect(all.some((s) => /^17° less lock$/.test(s))).toBe(true);
    expect(all).toContain("down to 3rd; this lap 2nd");
  });

  it("counts a gear only once it is held, not a sample passed through mid-shift", () => {
    // Road Atlanta, lap 22: 4 → 1 → 5 for one sample on an upshift.
    expect(lowestGear([4, 4, 4, 1, 5, 5, 5], 0, 6)).toEqual({ gear: 4, at: 0 });
    expect(lowestGear([3, 3, 3, 0, 0, 4, 4, 4], 0, 7)).toEqual({ gear: 3, at: 0 });
    expect(lowestGear([3, 3, 0, 0, 0, 4, 4, 4], 0, 7)).toEqual({ gear: 4, at: 5 });
    expect(lowestGear([3, 3, 3, 2, 2, 2, 2], 0, 6)).toEqual({ gear: 2, at: 3 });
    expect(lowestGear([2, 5], 0, 1)).toBeNull();
  });

  it("shows three at most, in road order, and keeps the rest", () => {
    const b = lap({ lap: 7, brakeOn: 0.43, vMin: 24, pickup: 0.55, full: 0.6, lock: 1.8, gearMin: 2 });
    const r = read(b);
    expect(r.top.length).toBe(3);
    expect(r.more.length).toBeGreaterThan(0);
    const at = r.top.map((x) => x.at);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(Math.min(...r.top.map((x) => x.score))).toBeGreaterThanOrEqual(Math.max(...r.more.map((x) => x.score)));
  });

  it("says so when nothing differs past its line", () => {
    const r = read(best);
    expect(r.top).toEqual([]);
    expect(r.quiet).toMatch(/^Nothing else differed by more than 6 m, 2 km\/h or 5° of lock\.$/);
  });

  it("gives no distances without a lap length, and says why", () => {
    const early = lap({ lap: 7, brakeOn: 0.43, vMin: 30, pickup: 0.52, full: 0.56 });
    const r = read(early, 0.38, 0.66, { metresPerSample: null });
    expect(r.noDistance).toBe(true);
    expect(r.lengthM).toBeNull();
    expect([...r.top, ...r.more].some((x) => / m /.test(x.say))).toBe(false);
  });

  it("counts slips inside the stretch only, from each lap's own events", () => {
    const ev = (lap: number, pct: number): TrackEvent => ({ kind: "lockup", pct, lap_number: lap });
    const b = lap({ lap: 7, brakeOn: 0.44, vMin: 30, pickup: 0.52, full: 0.56 });
    const r = read(b, 0.38, 0.66, { events: [ev(7, 0.47), ev(7, 0.48), ev(7, 0.9), ev(4, 0.2)] });
    expect([...r.top, ...r.more].find((x) => x.key === "slips")?.say).toBe("no slips; this lap 2 slips");
  });

  it("never gives advice", () => {
    const shapes = [
      lap({ lap: 7, brakeOn: 0.43, vMin: 24, pickup: 0.55, full: 0.6, lock: 1.8, gearMin: 2 }),
      lap({ lap: 8, brakeOn: 0.45, vMin: 34, pickup: 0.51, full: 0.55, lock: 1.2, gearMin: 4 }),
    ];
    for (const b of shapes) {
      const r = read(b, 0.3, 0.95);
      for (const s of [r.head, ...r.top.map((x) => x.say), ...r.more.map((x) => x.say)]) {
        expect(s).not.toMatch(/\b(should|try|need to|must|brake later|brake earlier)\b/i);
      }
    }
  });

  it("counts joins of the ideal lap inside the stretch", () => {
    expect(read(best, 0.38, 0.66, { joins: [0.2, 0.4, 0.65, 0.9] }).joins).toBe(2);
  });
});

describe("stretch titles", () => {
  it("names the corners covered, or the one it leads into or out of", () => {
    expect(stretchTitle([corner, corner2], 400, 600, N)).toBe("T1");
    expect(stretchTitle([corner, corner2], 400, 850, N)).toBe("T1 to T2");
    expect(stretchTitle([corner, corner2], 380, 420, N)).toBe("Into T1");
    expect(stretchTitle([corner, corner2], 560, 620, N)).toBe("Out of T1");
  });
});
