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

import { brakingSentence, buildCard, gradeOf, idealLap, readCorners } from "./card";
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

// ─────────────────────────────────────────────────────────────────────────────
// The 2026-12-14 audit: each of these failed before its fix.
// ─────────────────────────────────────────────────────────────────────────────

/** Recompute a test lap's recorded time after its speed was changed. */
function retimed(t: Trace): Trace {
  return { ...t, lap_time_s: t.speed.reduce((s, v) => s + LEN / N / v, 0) };
}

describe("readCorners, phase cuts", () => {
  // A corner whose share starts long before anyone brakes, as Road Atlanta's
  // first detected corner does: its window opens 0.08 into the lap and the
  // brakes come on at 0.19.
  const long: Corner = { id: 1, start_pct: 0.25, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };

  it("does not bill a slower run down the approach to braking", () => {
    // Lap B is 2 m/s slower from 0.26 until both laps brake at 0.40, and
    // identical from there on: its braking zone cost nothing.
    const slow = retimed({ ...best, lap_number: 9, speed: best.speed.map((v, i) => (i >= 260 && i < 400 ? v - 2 : v)) });
    const { reads, split, lapDelta } = readCorners([long], best, slow, LEN / N);
    expect(lapDelta).toBeGreaterThan(0.1);
    expect(Math.abs(reads[0].braking)).toBeLessThan(0.004);
    expect(split.straights).toBeCloseTo(lapDelta, 3);
  });

  it("starts the braking zone where the first of the two laps braked", () => {
    // `early` braked from 0.38, the best lap from 0.40, so the zone runs from
    // 0.38. Slowing `early` down the approach before that changes the
    // straights by what it cost, and the braking zone not at all.
    const plain = readCorners([long], best, early, LEN / N);
    const slowIn = retimed({ ...early, speed: early.speed.map((v, i) => (i >= 260 && i < 380 ? v - 2 : v)) });
    const both = readCorners([long], best, slowIn, LEN / N);
    expect(plain.reads[0].braking).toBeGreaterThan(0.05);
    // To a hundredth of a millisecond: each lap's clock is scaled onto its own
    // recorded time, which moves every sample by a few parts in ten million.
    expect(both.reads[0].braking).toBeCloseTo(plain.reads[0].braking, 5);
    expect(both.split.straights - plain.split.straights).toBeCloseTo(slowIn.lap_time_s - early.lap_time_s, 5);
  });

  it("closes on the recorded lap gap", () => {
    const { lapDelta } = readCorners([corner], best, early, LEN / N);
    expect(lapDelta).toBeCloseTo(early.lap_time_s - best.lap_time_s, 12);
  });
});

describe("readCorners, points between grid samples", () => {
  /** A brake that ramps from 0 to full over 10 samples from `x0`. */
  const ramped = (t: Trace, lapNumber: number, x0: number): Trace => {
    const brake = t.brake.map((_, i) => (i >= 380 && i < 480 ? Math.min(1, Math.max(0, (i - x0) / 10)) : 0));
    return { ...t, lap_number: lapNumber, brake, brake_raw: brake };
  };

  it("places a braking point between samples, not on the next one", () => {
    // Braking points 1.5 samples apart: 4.5 m on a 3 m grid. Whole samples
    // can only say 3 m or 6 m.
    const a = ramped(best, 5, 401.5);
    const b = ramped(best, 9, 400);
    const { reads } = readCorners([corner], a, b, LEN / N);
    expect(reads[0].brakeAtA! - reads[0].brakeAtB!).toBeCloseTo(4.5, 1);
  });
});

describe("buildCard, what counts as a difference", () => {
  it("does not print a braking difference inside the grid's resolution", () => {
    // One sample apart (3 m): within one step of the grid and under 5 m.
    const a = lap({ lap: 5, brakeOn: 0.401, vMin: 22, pickup: 0.52, full: 0.6 });
    const b = lap({ lap: 9, brakeOn: 0.4, vMin: 21, pickup: 0.52, full: 0.6 });
    const card = buildCard({ corners: [corner], a, b, clean: [a, b], events: [] });
    expect(card.lines.find((l) => l.pillar === "braking")!.say).not.toMatch(/\d+ m (later|earlier)/);
  });
});

describe("grades, the middle of the field", () => {
  it("spreads the letters evenly instead of piling laps into F", () => {
    const all = Array.from({ length: 11 }, (_, i) => i / 10);
    const letters = all.map((v) => gradeOf(v, all.filter((x) => x !== v)));
    const count = (g: string) => letters.filter((l) => l === g).length;
    expect([count("A"), count("B"), count("C"), count("D"), count("F")]).toEqual([2, 2, 3, 2, 2]);
  });

  it("gives the fifth of six laps a D", () => {
    const all = [1, 2, 3, 4, 5, 6];
    expect(gradeOf(5, [1, 2, 3, 4, 6])).toBe("D");
    expect(gradeOf(6, all.slice(0, 5))).toBe("F");
    expect(gradeOf(1, all.slice(1))).toBe("A");
  });
});

describe("readCorners, steering lock", () => {
  it("does not count a catch in the other direction as lock", () => {
    // Both laps hold the same left lock; lap B also snaps the wheel the other
    // way for two samples (a slide caught). That is not more lock into a left.
    const steer = best.steer.map((v, i) => (i === 560 || i === 561 ? -2.2 : v));
    const caught = { ...best, lap_number: 9, steer };
    const { reads } = readCorners([corner], best, caught, LEN / N);
    expect(reads[0].lockB).toBeCloseTo(reads[0].lockA, 6);
  });

  it("reads lock either way when the corner has no direction", () => {
    const steer = best.steer.map((v, i) => (i === 560 ? -2.2 : v));
    const caught = { ...best, lap_number: 9, steer };
    const { reads } = readCorners([{ ...corner, dir: null }], best, caught, LEN / N);
    expect(reads[0].lockB).toBeCloseTo((2.2 * 180) / Math.PI, 6);
  });
});

describe("readCorners, a window holding more than one turn", () => {
  // The detected corner can hold several turns (Miami's "T3" ran 0.55 to
  // 0.78 of the lap). Lap A is slowest in the second turn, lap B in the first.
  const twoTurns: Corner = { id: 1, start_pct: 0.28, apex_pct: 0.35, end_pct: 0.75, radius_m: 40, dir: "left" };
  /** Speed dips at 0.35 and 0.65, braking from on1 and on2. */
  const dips = (lapNumber: number, on1: number, v1: number, on2: number, v2: number): Trace => {
    const t = lap({ lap: lapNumber, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 });
    const speed = t.speed.map((_, i) => {
      const p = i / N;
      const dip = (on: number, apex: number, v: number) =>
        p >= on && p <= apex ? 60 - ((60 - v) * (p - on)) / (apex - on) : p > apex && p <= apex + 0.06 ? v + ((60 - v) * (p - apex)) / 0.06 : 60;
      return Math.min(dip(on1, 0.35, v1), dip(on2, 0.65, v2));
    });
    const brake = speed.map((_, i) => {
      const p = i / N;
      return (p >= on1 && p < 0.34) || (p >= on2 && p < 0.64) ? 1 : 0;
    });
    return retimed({ ...t, speed, brake, brake_raw: brake, throttle: brake.map((b) => (b ? 0 : 1)) });
  };

  it("compares the braking for the same turn, not each lap's slowest one", () => {
    const a = dips(5, 0.3, 27, 0.6, 25); // slowest at 0.65
    const b = dips(9, 0.298, 26, 0.598, 28); // slowest at 0.35; brakes 2 samples earlier at both
    const { reads } = readCorners([twoTurns], a, b, LEN / N);
    expect(reads[0].brakeAtA! - reads[0].brakeAtB!).toBeCloseTo(6, 0);
    // Slowest points from the same turn too: A's 25 against B's 28 at 0.65.
    expect((reads[0].minSpeedB - reads[0].minSpeedA) * 1).toBeCloseTo(3, 0);
  });
});

describe("sentences when this lap was quicker", () => {
  it("does not call a phase this lap gained time in 'close to your best lap'", () => {
    // `early` read as lap A against `best`: the lap being read is the one
    // that braked later, and gained time braking.
    const card = buildCard({ corners: [corner], a: early, b: best, clean: [best, early], events: [] });
    const braking = card.lines.find((l) => l.pillar === "braking")!;
    expect(braking.mark.tone).toBe("gain");
    expect(braking.say).not.toMatch(/close to/);
  });
});

describe("grip when a session's slip counts are incomplete", () => {
  // Sessions ingested before 2026-12-14 kept only the 50 worst slips of each
  // kind; when that overflowed, no lap's count can be trusted.
  const clean = [11, 12, 13, 14].map((n) => lap({ lap: n, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 }));
  const events: TrackEvent[] = [{ kind: "wheelspin", pct: 0.55, lap_number: 9 }];

  it("neither counts nor grades this session's slips", () => {
    const card = buildCard({ corners: [corner], a: best, b: early, clean: [best, ...clean], events, slipsComplete: false });
    const grip = card.lines.find((l) => l.pillar === "grip")!;
    expect(grip.grade).toBeNull();
    expect(grip.say).toBeNull();
    expect(grip.missing).toMatch(/incomplete/);
    expect(card.slipsComplete).toBe(false);
  });

  it("still counts this lap when only lap A's session is incomplete, and says so", () => {
    const alex = lap({ lap: 5, brakeOn: 0.43, vMin: 26, pickup: 0.5, full: 0.56 });
    const who = { kind: "reference" as const, short: "Alex", sentence: "Alex's lap", mid: "Alex's lap", line: "Alex's line" };
    const card = buildCard({
      corners: [corner], a: alex, b: early, clean: [best, ...clean], events, own: best, who, eventsA: [], slipsCompleteA: false,
    });
    const grip = card.lines.find((l) => l.pillar === "grip")!;
    expect(grip.say).toBe("This lap had 1 slip; the count for Alex's lap is incomplete.");
    expect(grip.grade).not.toBeNull();
    expect(card.slipsCompleteA).toBe(false);
  });
});

describe("readCorners, a bend lifted through", () => {
  // Speed climbs all the way through it (Road America's Carousel), so its
  // slowest point is wherever its window began. A lift corner is read at its
  // own apex, both laps at the same point.
  const bend: Corner = { ...corner, kind: "lift" };
  const climb = (lapNumber: number, v0: number): Trace => {
    const t = lap({ lap: lapNumber, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 });
    const speed = t.speed.map((_, i) => v0 + (20 * i) / N);
    const off = speed.map(() => 0);
    return retimed({ ...t, speed, brake: off, brake_raw: off, throttle: speed.map((_, i) => (i > 450 && i < 550 ? 0.5 : 1)) });
  };
  const a = climb(5, 40);
  const b = climb(9, 38);

  it("reads both laps' speed at the apex", () => {
    const { reads } = readCorners([bend], a, b, LEN / N);
    const k = Math.round(0.5 * (N - 1));
    expect(reads[0].apexAt).toBe(k);
    expect(reads[0].minSpeedA).toBeCloseTo(a.speed[k], 9);
    expect(reads[0].minSpeedB).toBeCloseTo(b.speed[k], 9);
  });

  it("where a corner found by speed reads the first sample of its window", () => {
    const plain = readCorners([corner], a, b, LEN / N).reads[0];
    const lifted = readCorners([bend], a, b, LEN / N).reads[0];
    expect(plain.minSpeedA).toBeLessThan(lifted.minSpeedA - 1);
  });
});

describe("readCorners and the card, a corner taken on the throttle", () => {
  // Neither lap braked, so the lift is how each slowed for it: it stands in for
  // the braking zone, and the sentence is about the lift.
  const onThrottle = (lapNumber: number, liftOn: number | null, depth: number, vMin: number): Trace => {
    const t = lap({ lap: lapNumber, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 });
    const speed = t.speed.map((_, i) => {
      const p = i / N;
      if (liftOn == null) return 60;
      if (p >= liftOn && p <= 0.5) return 60 - ((60 - vMin) * (p - liftOn)) / (0.5 - liftOn);
      if (p > 0.5 && p <= 0.6) return vMin + ((60 - vMin) * (p - 0.5)) / 0.1;
      return 60;
    });
    const throttle = speed.map((_, i) => (liftOn != null && i / N >= liftOn && i / N < 0.52 ? depth : 1));
    const off = speed.map(() => 0);
    return retimed({ ...t, speed, throttle, brake: off, brake_raw: off });
  };

  it("a lap that lifted sooner: the best lap lifted later, and the lift is timed as the way in", () => {
    const a = onThrottle(5, 0.46, 0.4, 50);
    const b = onThrottle(9, 0.44, 0.4, 49);
    const { reads, split, lapDelta } = readCorners([corner], a, b, LEN / N);
    const r = reads[0];
    expect(r.brakeAtA).toBeNull();
    expect(r.liftAtA! - r.liftAtB!).toBeCloseTo(60, 0);
    expect(r.braking).toBeGreaterThan(0);
    expect(split.braking + split.mid + split.exit + split.straights).toBeCloseTo(lapDelta, 9);
    expect(brakingSentence(reads).say).toMatch(/^Your best lap lifted 60 m later into /);
  });

  it("a best lap that stayed flat says so", () => {
    const a = onThrottle(5, null, 1, 60);
    const b = onThrottle(9, 0.45, 0.5, 52);
    const r = readCorners([corner], a, b, LEN / N).reads[0];
    expect(r.liftAtA).toBeNull();
    expect(r.liftAtB).not.toBeNull();
    expect(brakingSentence([r]).say).toMatch(/^Your best lap stayed flat through /);
  });

  it("a lift at the same place but deeper reads as throttle kept", () => {
    const a = onThrottle(5, 0.45, 0.7, 54);
    const b = onThrottle(9, 0.45, 0.4, 50);
    const { reads } = readCorners([corner], a, b, LEN / N);
    expect(reads[0].leastThrottleA).toBeCloseTo(0.7, 9);
    expect(brakingSentence(reads).say).toMatch(/^Your best lap kept 30% more throttle through /);
  });

  it("a corner either lap braked for has no lift reading", () => {
    const r = readCorners([corner], best, early, LEN / N).reads[0];
    expect([r.liftAtA, r.liftAtB, r.leastThrottleA, r.leastThrottleB]).toEqual([null, null, null, null]);
  });
});

describe("a best lap that lifted after the turn did not stay flat", () => {
  it("is not called flat", () => {
    const flatIn = (lapNumber: number, liftFrom: number, depth: number, vMin: number): Trace => {
      const t = lap({ lap: lapNumber, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 });
      const speed = t.speed.map((_, i) => (i / N > 0.45 && i / N < 0.55 ? vMin : 60));
      const throttle = speed.map((_, i) => (i / N >= liftFrom && i / N < liftFrom + 0.02 ? depth : 1));
      const off = speed.map(() => 0);
      return retimed({ ...t, speed, throttle, brake: off, brake_raw: off });
    };
    // Lap A's only lift is past the corner's apex, so none is found on the way
    // in; it still was not flat through the corner.
    const a = flatIn(5, 0.56, 0.3, 58);
    const b = flatIn(9, 0.45, 0.5, 55);
    const r = readCorners([corner], a, b, LEN / N).reads[0];
    expect(r.liftAtA).toBeNull();
    expect(r.leastThrottleA).toBeCloseTo(0.3, 9);
    expect(brakingSentence([r]).say).not.toMatch(/stayed flat/);
  });
});

describe("a lap that lifted twice into a corner", () => {
  it("is read by its deeper lift, not the correction nearest the apex", () => {
    const shaped = (lapNumber: number, lifts: [number, number, number][], vMin: number): Trace => {
      const t = lap({ lap: lapNumber, brakeOn: 0.4, vMin: 22, pickup: 0.52, full: 0.6 });
      const speed = t.speed.map((_, i) => (i / N > 0.45 && i / N < 0.55 ? vMin : 60));
      const throttle = speed.map((_, i) => {
        const p = i / N;
        const hit = lifts.find(([a, b]) => p >= a && p < b);
        return hit ? hit[2] : 1;
      });
      const off = speed.map(() => 0);
      return retimed({ ...t, speed, throttle, brake: off, brake_raw: off });
    };
    // Both laps lift right off at 0.44. Lap B goes back to full, then eases
    // to 55% once more just before the apex.
    const a = shaped(5, [[0.44, 0.5, 0]], 50);
    const b = shaped(9, [[0.44, 0.46, 0], [0.48, 0.5, 0.55]], 49);
    const r = readCorners([corner], a, b, LEN / N).reads[0];
    expect(r.liftAtB! - r.liftAtA!).toBeCloseTo(0, 0);
    expect(brakingSentence([r]).say).not.toMatch(/lifted \d+ m/);
  });
});
