/* The stretch read: a highlighted piece of the lap, read the card's way.
 *
 *   - the time over the stretch is lap B's gap at its end less its gap at its
 *     start, so the stretches of a lap add up to the lap;
 *   - a later braking point is "braked N m later", with the distance;
 *   - nothing below NOTICE is shown, and a quiet stretch says so;
 *   - at most three notes, in road order;
 *   - no note gives advice. */

import { describe, expect, it } from "vitest";

import { readCorners } from "./card";
import {
  brakeRuns,
  corneringPeak,
  gWindow,
  lowestGear,
  readStretch,
  stretchIndices,
  stretchTitle,
  toStretch,
} from "./stretch";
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
    // onAt: where the pedal rose through the hold level, between samples 19
    // and 20 (0 → 1, so a twentieth of the way).
    expect(brakeRuns(p, 30, 60)).toEqual([{ on: 20, off: 39, onAt: 19.05 }]);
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
    // 5 m: the floor, since one 3 m grid step is shorter. The card's rule.
    expect(r.quiet).toMatch(/^Nothing else differed by more than 5 m, 2 km\/h or 5° of lock\.$/);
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

/* The line and cornering notes (2026-12-14). The test track is a circle driven
 * anticlockwise, so every corner turns left and the inside is the centre. Its
 * length is the fixture's 3000 m. */
const R = 3000 / (2 * Math.PI);
const LAT0 = 34.15;
const M_PER_DEG = 111320;

/** The lap with GPS on the circle, `inward(i)` metres nearer the centre. */
function onCircle(t: Trace, inward: (i: number) => number): Trace {
  const lat: number[] = [];
  const lon: number[] = [];
  for (let i = 0; i < N; i++) {
    const th = (2 * Math.PI * i) / N;
    const r = R - inward(i);
    lat.push(LAT0 + (r * Math.sin(th)) / M_PER_DEG);
    lon.push((r * Math.cos(th)) / (M_PER_DEG * Math.cos((LAT0 * Math.PI) / 180)));
  }
  return { ...t, lat_gps: lat, lon_gps: lon };
}

/** The lap with lateral g, in g, from `g(i)`. */
const withG = (t: Trace, g: (i: number) => number): Trace => ({
  ...t,
  lat_accel: t.speed.map((_, i) => g(i) * 9.80665),
});

const leftCorners = [corner, { ...corner2, dir: "left" as const }];
const bump = (peak: number, at: number, width = 30) => (i: number) => peak * Math.exp(-(((i - at) / width) ** 2));
const allNotes = (r: ReturnType<typeof readStretch>) => [...r.top, ...r.more];

describe("the line note", () => {
  const a = onCircle(best, () => 0);
  // Lap A's slowest point in T1 is sample 499 or 500: the line is read there.

  it("reads lap B nearer the inside as lap A running wider, at the apex", () => {
    const b = onCircle({ ...best, lap_number: 7 }, bump(1.2, 500));
    const r = read(b, 0.38, 0.66, { a, corners: leftCorners });
    expect(r.lineChecked).toBe(true);
    expect(allNotes(r).find((x) => x.key === "line")?.say).toBe("ran 1.2 m wider at the apex");
  });

  it("reads lap B wider as lap A nearer the inside", () => {
    const b = onCircle({ ...best, lap_number: 7 }, bump(-0.9, 500));
    const r = read(b, 0.38, 0.66, { a, corners: leftCorners });
    expect(allNotes(r).find((x) => x.key === "line")?.say).toBe("ran 0.9 m nearer the inside at the apex");
  });

  it("is the card's own figure at that apex", () => {
    const b = onCircle({ ...best, lap_number: 7 }, bump(1.7, 505));
    const r = read(b, 0.38, 0.66, { a, corners: leftCorners, lineWindow: 5 });
    const card = readCorners(leftCorners, a, b, MPS, 5).reads[0];
    expect([499, 500]).toContain(card.apexAt);
    expect(allNotes(r).find((x) => x.key === "line")?.say).toBe(`ran ${card.apexOffsetM!.toFixed(1)} m wider at the apex`);
  });

  it("reads only the apex: a gap on the approach is not the line note", () => {
    const b = onCircle({ ...best, lap_number: 7 }, bump(3, 440, 8));
    const r = read(b, 0.38, 0.66, { a, corners: leftCorners });
    expect(allNotes(r).some((x) => x.key === "line")).toBe(false);
  });

  it("names the corner when the stretch has several", () => {
    const b = onCircle({ ...best, lap_number: 7 }, bump(1.2, 500));
    const r = read(b, 0.3, 0.95, { a, corners: leftCorners });
    expect(allNotes(r).find((x) => x.key === "line")?.say).toBe("ran 1.2 m wider at the T1 apex");
  });

  it("stays quiet under the card's 0.3 m, and says the line was checked", () => {
    const b = onCircle({ ...best, lap_number: 7 }, bump(0.2, 500));
    const r = read(b, 0.38, 0.66, { a, corners: leftCorners });
    expect(allNotes(r).some((x) => x.key === "line")).toBe(false);
    expect(r.quiet).toBe("Nothing else differed by more than 5 m, 2 km/h, 5° of lock or 0.3 m of line.");
  });

  it("says why it was not compared: no apex in the stretch, or no GPS", () => {
    const b = onCircle({ ...best, lap_number: 7 }, bump(1.2, 500));
    const entry = read(b, 0.38, 0.47, { a, corners: leftCorners });
    expect(entry.lineChecked).toBe(false);
    expect(entry.unchecked).toContain("No apex lies inside the stretch, so lines and cornering aren’t compared.");
    const noGps = read(best);
    expect(noGps.lineChecked).toBe(false);
    expect(noGps.unchecked).toContain("The line can’t be measured at this apex on these laps.");
  });
});

describe("the cornering note", () => {
  it("averages over about 20 m, odd so it stays centred", () => {
    expect(gWindow(3)).toBe(7);
    expect(gWindow(4.06)).toBe(5);
    expect(gWindow(10)).toBe(3);
    expect(gWindow(null)).toBe(5);
  });

  it("reads the averaged peak, so a one-sample kerb strike is not a corner", () => {
    const t = withG(best, (i) => (i === 300 ? 4 : bump(1.5, 500)(i)));
    const p = corneringPeak(t, 250, 600, 7)!;
    expect(p.at).toBeGreaterThan(490);
    // Averaging takes a little off the bump's top; the 4 g sample is gone.
    expect(p.g).toBeGreaterThan(1.48);
    expect(p.g).toBeLessThanOrEqual(1.5);
  });

  it("treats a missing or all-zero channel as unknown, not as no cornering", () => {
    expect(corneringPeak(best, 380, 660, 7)).toBeNull();
    expect(corneringPeak({ ...best, lat_accel: [] }, 380, 660, 7)).toBeNull();
    const r = read(withG({ ...best, lap_number: 7 }, bump(1.5, 500)));
    expect(r.gChecked).toBe(false);
    expect(r.unchecked).toContain("Lateral g isn’t recorded on one of these laps here, so cornering isn’t compared.");
    expect(allNotes(r).some((x) => x.key === "g")).toBe(false);
  });

  it("reads a higher peak on lap A as more cornering", () => {
    const a = withG(best, bump(1.8, 500));
    const b = withG({ ...best, lap_number: 7 }, bump(1.6, 505));
    const r = read(b, 0.38, 0.66, { a });
    expect(r.gChecked).toBe(true);
    expect(allNotes(r).find((x) => x.key === "g")?.say).toBe("0.20 g more cornering");
    const less = read(withG({ ...best, lap_number: 7 }, bump(2.05, 500)), 0.38, 0.66, { a });
    expect(allNotes(less).find((x) => x.key === "g")?.say).toBe("0.25 g less cornering");
  });

  it("compares the same corner on both laps, names it, and leaves the road between corners out", () => {
    // Lap A pulls 2.5 g between the corners (Road Atlanta's lap 22 in the
    // Esses); both laps are level there in T2. Only T1's difference is read.
    const a = withG(best, (i) => bump(1.8, 500)(i) + bump(2.5, 660, 10)(i) + bump(1.2, 780)(i));
    const b = withG({ ...best, lap_number: 7 }, (i) => bump(1.5, 500)(i) + bump(1.2, 780)(i));
    const r = read(b, 0.3, 0.95, { a });
    expect(allNotes(r).find((x) => x.key === "g")?.say).toBe("0.30 g more cornering in T1");
  });

  it("reads only corners whose apex the stretch holds, not a sliver of the next one", () => {
    // Lap A pulls 2.5 g on T2's turn-in, which the stretch's far end clips;
    // T2's apex (0.78) is outside it, and T1 is level on both laps.
    const a = withG(best, (i) => bump(1.8, 500)(i) + bump(2.5, 715, 5)(i));
    const b = withG({ ...best, lap_number: 7 }, bump(1.8, 500));
    const r = read(b, 0.38, 0.73, { a });
    expect(r.gChecked).toBe(true);
    expect(allNotes(r).some((x) => x.key === "g")).toBe(false);
  });

  it("says so when no apex lies inside the stretch", () => {
    const a = withG(best, bump(1.8, 500));
    const r = read(withG({ ...best, lap_number: 7 }, bump(1.5, 500)), 0.63, 0.69, { a });
    expect(r.gChecked).toBe(false);
    expect(r.unchecked).toEqual(["No apex lies inside the stretch, so lines and cornering aren’t compared."]);
  });

  it("stays quiet under 0.1 g, and when a peak sits on an end", () => {
    const a = withG(best, bump(1.8, 500));
    const close = read(withG({ ...best, lap_number: 7 }, bump(1.75, 500)), 0.38, 0.66, { a });
    expect(allNotes(close).some((x) => x.key === "g")).toBe(false);
    expect(close.quiet).toBe("Nothing else differed by more than 5 m, 2 km/h, 5° of lock or 0.1 g.");
    // The stretch ends before either peak: the end's value is not a peak.
    const cut = read(withG({ ...best, lap_number: 7 }, bump(1.4, 500)), 0.38, 0.47, { a });
    expect(allNotes(cut).some((x) => x.key === "g")).toBe(false);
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

// ─────────────────────────────────────────────────────────────────────────────
// The 2026-12-14 audit: each of these failed before its fix.
// ─────────────────────────────────────────────────────────────────────────────

describe("the stretch, measured as the card measures", () => {
  /** The best lap with its brake ramping from 0 to full over 10 samples from x0. */
  const ramped = (lapNumber: number, x0: number): Trace => {
    const brake = best.brake.map((_, i) => (i >= 420 && i < 480 ? Math.min(1, Math.max(0, (i - x0) / 10)) : 0));
    return { ...best, lap_number: lapNumber, brake, brake_raw: brake };
  };

  it("places braking points between samples", () => {
    // 2.5 samples apart: 7.5 m. Whole samples can say only 6 m or 9 m.
    const r = readStretch({
      stretch: { from: 0.38, to: 0.66 },
      a: ramped(4, 442.5),
      b: ramped(7, 440),
      corners: [corner, corner2],
      events: [],
      metresPerSample: MPS,
      who: "Your best lap",
    });
    expect([...r.top, ...r.more].find((x) => x.key === "brake")?.say).toBe("braked 8 m later");
  });

  it("does not count a catch the other way as lock, in a stretch of left-handers", () => {
    const steer = best.steer.map((v, i) => (i === 560 || i === 561 ? -2.2 : v));
    const r = read({ ...best, lap_number: 7, steer });
    expect([...r.top, ...r.more].some((x) => x.key === "lock")).toBe(false);
  });

  it("reads lock either way across corners that turn both ways", () => {
    // 0.38 to 0.9 holds the left at 0.5 and the right at 0.78.
    const steer = best.steer.map((v, i) => (i === 560 ? -2.2 : v));
    const r = read({ ...best, lap_number: 7, steer }, 0.38, 0.9);
    expect([...r.top, ...r.more].find((x) => x.key === "lock")?.say).toMatch(/^\d+° less lock$/);
  });
});

describe("slips in a stretch when the counts are incomplete", () => {
  it("does not compare slip counts a session did not keep in full, and says why", () => {
    const events: TrackEvent[] = [{ kind: "lockup", pct: 0.45, lap_number: 7 }];
    const r = read({ ...best, lap_number: 7 }, 0.38, 0.66, { events, slipsComplete: false });
    expect([...r.top, ...r.more].some((x) => x.key === "slips")).toBe(false);
    expect(r.unchecked.join(" ")).toMatch(/incomplete/);
  });
});
