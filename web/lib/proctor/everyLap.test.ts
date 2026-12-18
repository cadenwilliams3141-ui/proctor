/* Every lap at a corner: the order is the card's time through the corner, the
 * thirds are read the card's way, a reading sets the quicker laps apart only
 * when it clears both a floor and the laps' own spread, too few laps say so,
 * and no sentence gives advice. */

import { describe, expect, it } from "vitest";

import { CH, INK } from "./channels";
import {
  cornerStart,
  everyLap,
  lapsAtCorner,
  MIN_FOR_THIRDS,
  rankColor,
  rebaseAt,
} from "./everyLap";
import type { Corner, Trace } from "./types";

const N = 1000;
/** 3000 m, so one sample is 3 m. */
const MPS = 3;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const corner: Corner = { id: 1, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };

interface Shape {
  lap: number;
  brakeOn: number;
  vMin: number;
  pickup?: number;
  full?: number;
}

/** A straight with one corner at half distance: brake from `brakeOn` down to
 *  vMin at 0.5, then back up to full speed by `full`. */
function lap(s: Shape): Trace {
  const full = s.full ?? 0.56;
  const pickup = s.pickup ?? 0.51;
  const speed: number[] = [];
  const throttle: number[] = [];
  const brake: number[] = [];
  const vMax = 60;
  for (let i = 0; i < N; i++) {
    const p = i / N;
    let v = vMax;
    if (p >= s.brakeOn && p <= 0.5) v = vMax - ((vMax - s.vMin) * (p - s.brakeOn)) / (0.5 - s.brakeOn);
    else if (p > 0.5 && p <= full) v = s.vMin + ((vMax - s.vMin) * (p - 0.5)) / (full - 0.5);
    speed.push(v);
    brake.push(p >= s.brakeOn && p < 0.48 ? 1 : 0);
    throttle.push(p < s.brakeOn ? 1 : p < pickup ? 0 : p < full ? 0.6 : 1);
  }
  const zeros = new Array(N).fill(0);
  return {
    lap_number: s.lap,
    lap_time_s: speed.reduce((t, v) => t + MPS / v, 0),
    grid_pct: speed.map((_, i) => (i + 0.5) / N),
    speed,
    throttle,
    brake,
    brake_raw: brake,
    steer: zeros,
    gear: new Array(N).fill(3),
    rpm: new Array(N).fill(7000),
    lat_accel: zeros,
    long_accel: zeros,
    // Straight east, 3 m a sample: the clock is integrated along the GPS.
    lat_gps: new Array(N).fill(LAT0),
    lon_gps: speed.map((_, i) => 140 + (i * MPS) / SX),
    abs_active: null,
  } as unknown as Trace;
}

const read = (laps: Trace[]) => everyLap(corner, lapsAtCorner(corner.id, [corner], laps[0], laps, MPS), MPS);
const ADVICE = /\b(should|try|you need|aim|must|brake later|brake earlier)\b/i;

describe("lapsAtCorner", () => {
  it("orders the laps by their time through the corner, quickest first", () => {
    const laps = [lap({ lap: 1, brakeOn: 0.44, vMin: 26 }), lap({ lap: 2, brakeOn: 0.44, vMin: 32 }), lap({ lap: 3, brakeOn: 0.44, vMin: 29 })];
    const order = lapsAtCorner(corner.id, [corner], laps[0], laps, MPS);
    expect(order.map((l) => l.lap)).toEqual([2, 3, 1]);
    // The reference lap costs nothing against itself; the others are measured from it.
    expect(order.find((l) => l.lap === 1)!.cost).toBeCloseTo(0, 6);
    expect(order[0].cost).toBeLessThan(0);
  });

  it("reads each lap's own brake point and slowest point", () => {
    const laps = [lap({ lap: 1, brakeOn: 0.44, vMin: 28 }), lap({ lap: 2, brakeOn: 0.45, vMin: 28 })];
    const [l2] = lapsAtCorner(corner.id, [corner], laps[0], laps, MPS).filter((l) => l.lap === 2);
    expect(l2.brakeAt).toBeCloseTo(0.45 * N * MPS, -1);
    expect(l2.apexAt).toBeGreaterThanOrEqual(495);
    expect(l2.apexAt).toBeLessThanOrEqual(505);
    expect(l2.minSpeed).toBeCloseTo(28, 0);
  });

  it("is empty for a corner that is not there", () => {
    expect(lapsAtCorner(99, [corner], lap({ lap: 1, brakeOn: 0.44, vMin: 28 }), [], MPS)).toEqual([]);
  });
});

describe("everyLap", () => {
  it("says the quicker third kept more speed, and that both braked in the same place", () => {
    const laps = [32, 32, 32, 29, 29, 29, 26, 26, 26].map((v, k) => lap({ lap: k + 1, brakeOn: 0.44, vMin: v }));
    const e = read(laps);
    expect(e.third).toBe(3);
    expect(e.say).toMatch(/^Your quickest 3 laps through here kept 22 km\/h more at the slowest point/);
    expect(e.say).toMatch(/than your slowest 3\./);
    expect(e.say).toMatch(/Both braked in the same place\./);
    expect(e.say).not.toMatch(ADVICE);
    const slowest = e.rows.find((r) => r.label === "Slowest point")!;
    expect(slowest.quick).toBe("115 km/h");
    expect(slowest.slow).toBe("94 km/h");
    expect(slowest.range).toBe("94–115 km/h");
  });

  it("says the quicker third braked later when that is what set it apart", () => {
    const laps = [0.46, 0.46, 0.46, 0.45, 0.45, 0.45, 0.44, 0.44, 0.44].map((b, k) => lap({ lap: k + 1, brakeOn: b, vMin: 28 }));
    const e = read(laps);
    expect(e.say).toMatch(/braked 60 m later/);
    expect(e.say).not.toMatch(/Both braked in the same place/);
    expect(e.say).not.toMatch(ADVICE);
  });

  it("reports a negative result when no reading clears the floor", () => {
    // Laps a fraction of a km/h apart: an order, but nothing to tell them by.
    const laps = Array.from({ length: 9 }, (_, k) => lap({ lap: k + 1, brakeOn: 0.44, vMin: 28 + k * 0.05 }));
    const e = read(laps);
    expect(e.say).toMatch(/^No one reading sets your quickest 3 laps through here apart from your slowest 3/);
    expect(e.say).not.toMatch(ADVICE);
  });

  it("does not call out a reading whose thirds differ by less than the laps' own spread", () => {
    // Slowest-point speed sets the order. The brake point wanders on its own:
    // its thirds are 6 m apart (past the floor) but the middle half of the
    // laps spreads 21 m, so it is not what set the quicker laps apart.
    const shapes = [
      [32, 0.44], [32, 0.448], [32, 0.442],
      [29, 0.437], [29, 0.451], [29, 0.445],
      [26, 0.444], [26, 0.441], [26, 0.449],
    ];
    const laps = shapes.map(([v, b], k) => lap({ lap: k + 1, brakeOn: b, vMin: v }));
    const e = read(laps);
    expect(e.say).toMatch(/kept \d+ km\/h more at the slowest point than your slowest 3\.$/);
    expect(e.say).not.toMatch(/braked/);
  });

  it("says how many laps thirds need below the minimum, and still lists all of them", () => {
    const laps = [32, 30, 28, 26].map((v, k) => lap({ lap: k + 1, brakeOn: 0.44, vMin: v }));
    const e = read(laps);
    expect(e.third).toBe(0);
    expect(e.say).toBe(`Thirds need ${MIN_FOR_THIRDS} clean laps through this corner; this session has 4.`);
    expect(e.rows.every((r) => r.quick == null && r.slow == null)).toBe(true);
    expect(e.rows.find((r) => r.label === "Slowest point")!.all).toBe("104 km/h");
  });

  it("leads with time through the corner against the quickest lap there", () => {
    const laps = [32, 32, 32, 29, 29, 29, 26, 26, 26].map((v, k) => lap({ lap: k + 1, brakeOn: 0.44, vMin: v }));
    const t = read(laps).rows[0];
    expect(t.label).toBe("Time, vs quickest");
    expect(t.quick).toBe("+0.00 s");
    expect(t.range).toMatch(/^0\.00–0\.\d\d s$/);
    expect(Number(t.slow!.slice(1, -2))).toBeGreaterThan(0);
  });

  it("drops a reading fewer than two laps have", () => {
    // No lap lifts without braking, so there is no "Lifts at" row.
    const laps = [32, 30, 28].map((v, k) => lap({ lap: k + 1, brakeOn: 0.44, vMin: v }));
    expect(read(laps).rows.map((r) => r.label)).not.toContain("Lifts at");
  });
});

describe("rankColor", () => {
  it("runs from the gained colour through gray to the lost colour", () => {
    expect(rankColor(0, 9)).toBe(CH.gain.toLowerCase());
    expect(rankColor(8, 9)).toBe(CH.loss.toLowerCase());
    expect(rankColor(4, 9)).toBe(INK.neutral500.toLowerCase());
    expect(rankColor(0, 1)).toBe(INK.neutral500);
  });
});

describe("cornerStart and rebaseAt", () => {
  it("starts a corner at the boundary after the corner before it", () => {
    const two: Corner[] = [corner, { ...corner, id: 2, start_pct: 0.8, apex_pct: 0.85, end_pct: 0.9 }];
    // Halfway between corner 1's end (599) and corner 2's start (799).
    expect(cornerStart(2, two, N)).toBe(699);
    // The first corner's share begins after the last one, across the line.
    expect(cornerStart(1, two, N)).toBe(((Math.round((899 + 420 + N) / 2) % N) + N) % N);
    expect(cornerStart(9, two, N)).toBe(-1);
  });

  it("moves a line to meet another at one sample, keeping its shape", () => {
    const g = [0, 0.1, 0.3, 0.6];
    const onto = [1, 1, 1, 1];
    expect(rebaseAt(g, onto, 1)).toEqual([0.9, 1, 1.2, 1.5].map((v) => expect.closeTo(v, 9)));
    expect(rebaseAt(g, onto, -1)).toBe(g);
  });
});
