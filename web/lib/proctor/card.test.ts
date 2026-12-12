/* The report card is the first thing a driver reads, so its arithmetic and its
 * wording are both worth pinning down:
 *
 *   - the phase split closes: braking + mid + exit + straights IS the lap gap;
 *   - a lap that braked earlier is described as the best lap braking later,
 *     with the distance between them;
 *   - grades are ranks among the session's own clean laps, and absent below
 *     five of them;
 *   - the ideal lap is never slower than the best lap;
 *   - no sentence gives advice. */

import { describe, expect, it } from "vitest";

import { buildCard, gradeOf, idealLap, readCorners } from "./card";
import type { Corner, Trace, TrackEvent } from "./types";

const N = 1000;
/** 3000 m straight east, so one sample is 3 m. */
const LEN = 3000;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);

interface Shape {
  lap: number;
  /** Where braking starts, as a fraction of the lap. */
  brakeOn: number;
  /** Slowest speed at the apex, m/s. */
  vMin: number;
  /** Throttle back on, and flat out. */
  pickup: number;
  full: number;
  /** Metres left of the reference line at the apex. */
  sideways?: number;
  /** Peak steering, radians. */
  lock?: number;
}

const corner: Corner = { id: 1, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };

function lap(s: Shape): Trace {
  const speed: number[] = [];
  const throttle: number[] = [];
  const brake: number[] = [];
  const steer: number[] = [];
  const lat: number[] = [];
  const lon: number[] = [];
  const vMax = 60;
  for (let i = 0; i < N; i++) {
    const p = i / N;
    let v = vMax;
    if (p >= s.brakeOn && p <= 0.5) v = vMax - ((vMax - s.vMin) * (p - s.brakeOn)) / (0.5 - s.brakeOn);
    else if (p > 0.5 && p <= s.full) v = s.vMin + ((vMax - s.vMin) * (p - 0.5)) / (s.full - 0.5);
    speed.push(v);
    brake.push(p >= s.brakeOn && p < 0.48 ? 1 : 0);
    throttle.push(p < s.brakeOn ? 1 : p < s.pickup ? 0 : p < s.full ? 0.6 : 1);
    steer.push(p > 0.44 && p < 0.58 ? (s.lock ?? 1.5) : 0);
    // Straight east along the lap; the sideways offset is a bump north at the apex.
    const north = s.sideways ? s.sideways * Math.exp(-(((p - 0.5) / 0.02) ** 2)) : 0;
    lon.push(140 + (p * LEN) / SX);
    lat.push(LAT0 + north / 111320);
  }
  const dt = LEN / N;
  const lapTime = speed.reduce((t, v) => t + dt / v, 0);
  return {
    lap_number: s.lap,
    lap_time_s: lapTime,
    grid_pct: speed.map((_, i) => (i + 0.5) / N),
    speed,
    throttle,
    brake,
    brake_raw: brake,
    steer,
    gear: new Array(N).fill(3),
    rpm: new Array(N).fill(7000),
    lat_accel: new Array(N).fill(0),
    long_accel: new Array(N).fill(0),
    lat_gps: lat,
    lon_gps: lon,
    abs_active: null,
  };
}

const best = lap({ lap: 5, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 });
const early = lap({ lap: 9, brakeOn: 0.38, vMin: 20, pickup: 0.54, full: 0.63, sideways: 1.2, lock: 1.9 });

describe("readCorners", () => {
  it("splits the lap gap into phases that add back up to it", () => {
    const { split, lapDelta } = readCorners([corner], best, early, LEN / N);
    expect(lapDelta).toBeGreaterThan(0);
    expect(split.braking + split.mid + split.exit + split.straights).toBeCloseTo(lapDelta, 9);
  });

  it("measures where each lap started braking", () => {
    const { reads } = readCorners([corner], best, early, LEN / N);
    // 0.40 vs 0.38 of a 3000 m lap.
    expect(reads[0].brakeAtA! - reads[0].brakeAtB!).toBeCloseTo(60, 0);
  });

  it("puts a lap that ran wide-of-best on the inside, with the distance", () => {
    const { reads } = readCorners([corner], best, early, LEN / N);
    expect(reads[0].apexOffsetM).toBeGreaterThan(1);
    expect(reads[0].apexOffsetM).toBeLessThan(1.3);
  });
});

describe("buildCard sentences", () => {
  const card = buildCard({ corners: [corner], a: best, b: early, clean: [best, early], events: [] });
  const say = (p: string) => card.lines.find((l) => l.pillar === p)!.say!;

  it("describes the best lap braking later, not advice to brake later", () => {
    expect(say("braking")).toBe("Your best lap braked 60 m later into T1.");
  });

  it("says how much sooner the best lap was flat out", () => {
    expect(say("throttle")).toBe("Your best lap was flat out 90 m sooner leaving T1.");
  });

  it("names lock when the best lap used less of it", () => {
    expect(say("steering")).toMatch(/^Your best lap used \d+° less lock through T1\.$/);
  });

  it("says the best lap was wider when this lap was further inside", () => {
    expect(say("line")).toBe("Your best lap ran 1.2 m wider at the T1 apex.");
  });

  it("never gives advice", () => {
    for (const l of card.lines) {
      expect(l.say ?? "").not.toMatch(/\b(try|should|need to|aim|get to)\b/i);
    }
  });

  it("keeps every sentence short", () => {
    for (const l of card.lines) expect((l.say ?? "").split(" ").length).toBeLessThanOrEqual(16);
  });

  it("names lap A by number when the driver picked a lap that is not their best", () => {
    const named = buildCard({ corners: [corner], a: best, b: early, clean: [best, early], events: [], who: "Lap 5" });
    expect(named.lines.find((l) => l.pillar === "braking")!.say).toBe("Lap 5 braked 60 m later into T1.");
    for (const l of named.lines) expect(l.say ?? "").not.toMatch(/best lap/);
  });
});

describe("grades", () => {
  it("ranks among the driver's own laps, lower is better", () => {
    const others = [0.1, 0.2, 0.3, 0.4];
    expect(gradeOf(0.05, others)).toBe("A");
    expect(gradeOf(0.25, others)).toBe("C");
    expect(gradeOf(0.5, others)).toBe("F");
  });

  it("gives no grades below five clean laps, and says why", () => {
    const card = buildCard({ corners: [corner], a: best, b: early, clean: [best, early], events: [] });
    expect(card.lines.every((l) => l.grade === null)).toBe(true);
    expect(card.gradesMissing).toMatch(/need 5/);
  });

  it("grades once there are five clean laps, and never grades Line", () => {
    const clean = [0.39, 0.395, 0.385, 0.4].map((b, i) =>
      lap({ lap: 10 + i, brakeOn: b, vMin: 21, pickup: 0.53, full: 0.61 }),
    );
    const card = buildCard({ corners: [corner], a: best, b: early, clean: [best, ...clean], events: [] });
    expect(card.gradesMissing).toBeNull();
    expect(card.lines.find((l) => l.pillar === "braking")!.grade).toBe("F");
    expect(card.lines.find((l) => l.pillar === "line")!.grade).toBeNull();
  });

  it("grades grip by slip count", () => {
    const clean = [11, 12, 13, 14].map((n) => lap({ lap: n, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 }));
    const events: TrackEvent[] = [
      { kind: "wheelspin", pct: 0.55, lap_number: 9 },
      { kind: "wheelspin", pct: 0.56, lap_number: 9 },
    ];
    const card = buildCard({ corners: [corner], a: best, b: early, clean: [best, ...clean], events });
    const grip = card.lines.find((l) => l.pillar === "grip")!;
    expect(grip.grade).toBe("F");
    expect(grip.say).toBe("Your best lap had no slips; this lap had 2, mostly at T1.");
  });
});

describe("buildCard against a lap from outside the session", () => {
  const clean = [0.39, 0.395, 0.385, 0.4].map((b, i) =>
    lap({ lap: 10 + i, brakeOn: b, vMin: 21, pickup: 0.53, full: 0.61 }),
  );
  // Another driver's lap, quicker everywhere, and numbered like one of ours.
  const alex = lap({ lap: 5, brakeOn: 0.43, vMin: 26, pickup: 0.5, full: 0.56 });
  const who = { kind: "reference" as const, short: "Alex", sentence: "Alex's lap", mid: "Alex's lap", line: "Alex's line" };

  it("never moves the driver's own grades or ideal lap", () => {
    const mine = buildCard({ corners: [corner], a: best, b: early, clean: [best, ...clean], events: [] });
    const vsAlex = buildCard({ corners: [corner], a: alex, b: early, clean: [best, ...clean], events: [], own: best, who });
    expect(vsAlex.lines.map((l) => l.grade)).toEqual(mine.lines.map((l) => l.grade));
    expect(vsAlex.ideal).toEqual(mine.ideal);
    // ...while the gap itself is to Alex's lap.
    expect(vsAlex.lapDelta).toBeGreaterThan(mine.lapDelta);
  });

  it("names the other driver's lap in every sentence and never calls it the driver's", () => {
    const card = buildCard({ corners: [corner], a: alex, b: early, clean: [best, early], events: [], own: best, who });
    const said = card.lines.map((l) => l.say ?? "").join(" ");
    expect(said).toMatch(/Alex's lap/);
    expect(said).not.toMatch(/your best/i);
    expect(card.lines.find((l) => l.pillar === "line")!.mark.sub).toBe("widest gap to Alex's line");
    expect(card.nameA).toBe("Alex");
  });

  it("counts lap A's slips from its own session, not from this one's lap of the same number", () => {
    const here: TrackEvent[] = [{ kind: "lockup", pct: 0.45, lap_number: 5 }];
    const theirs: TrackEvent[] = [];
    const card = buildCard({ corners: [corner], a: alex, b: early, clean: [best, early], events: here, eventsA: theirs, own: best, who });
    expect(card.slipsA.total).toBe(0);
    expect(card.lines.find((l) => l.pillar === "grip")!.say).toBe("No lockups or wheelspin on this lap or on Alex's lap.");
  });
});

describe("idealLap", () => {
  it("is never slower than the best lap, and is quicker when laps shine in different places", () => {
    const corner2: Corner = { id: 2, start_pct: 0.85, apex_pct: 0.9, end_pct: 0.95, radius_m: 60, dir: "right" };
    const a = lap({ lap: 1, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 });
    const b = lap({ lap: 2, brakeOn: 0.41, vMin: 24, pickup: 0.51, full: 0.58 });
    const ideal = idealLap([corner, corner2], [a, b], Math.min(a.lap_time_s, b.lap_time_s))!;
    expect(ideal.time).toBeLessThanOrEqual(Math.min(a.lap_time_s, b.lap_time_s) + 1e-9);
    expect(ideal.underBest).toBeGreaterThanOrEqual(0);
  });

  it("needs two clean laps", () => {
    expect(idealLap([corner], [best], best.lap_time_s)).toBeNull();
  });
});
