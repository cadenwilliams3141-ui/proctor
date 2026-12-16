/* The most grip used in each corner is a reading of the driver's own laps:
 * the peak is smoothed so a one-sample spike is not grip, it is read inside
 * the corner's own stretch, and the lap that set it is named. */

import { describe, expect, it } from "vitest";

import { G, gripUsed, peakLateralG, SMOOTH_SAMPLES } from "./gripUsed";
import type { Corner, Trace } from "./types";

const N = 1000;
const corner: Corner = { id: 1, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };
const other: Corner = { id: 2, start_pct: 0.8, apex_pct: 0.85, end_pct: 0.9, radius_m: 40, dir: "right" };

/** A lap whose sideways force is `g1` g through corner 1 and `g2` through corner 2. */
function lap(lapNumber: number, g1: number, g2 = 1): Trace {
  const lat = Array.from({ length: N }, (_, i) => {
    const p = i / N;
    if (p > 0.45 && p < 0.55) return g1 * G;
    if (p > 0.82 && p < 0.88) return -g2 * G;
    return 0;
  });
  const z = new Array(N).fill(0);
  return {
    lap_number: lapNumber,
    lap_time_s: 90,
    grid_pct: z.map((_, i) => (i + 0.5) / N),
    speed: new Array(N).fill(40),
    throttle: z,
    brake: z,
    brake_raw: z,
    steer: z,
    gear: new Array(N).fill(3),
    rpm: new Array(N).fill(7000),
    lat_accel: lat,
    long_accel: z,
    lat_gps: null,
    lon_gps: null,
    abs_active: null,
  } as unknown as Trace;
}

describe("peakLateralG", () => {
  it("reads a held force at its level, either direction", () => {
    expect(peakLateralG(lap(1, 1.5), 400, 600)).toBeCloseTo(1.5, 9);
    expect(peakLateralG(lap(1, 1, 1.8), 800, 900)).toBeCloseTo(1.8, 9);
  });

  it("does not take a one-sample spike as grip", () => {
    const t = lap(1, 1.2);
    t.lat_accel[500] = 3 * G;
    const p = peakLateralG(t, 400, 600)!;
    expect(p).toBeLessThan(1.2 + (3 - 1.2) / SMOOTH_SAMPLES + 1e-9);
    expect(p).toBeGreaterThan(1.2);
  });

  it("is null without a finite sample", () => {
    const t = lap(1, 1.2);
    t.lat_accel = t.lat_accel.map(() => Number.NaN);
    expect(peakLateralG(t, 400, 600)).toBeNull();
  });
});

describe("gripUsed", () => {
  const laps = [lap(3, 1.4), lap(4, 1.62), lap(5, 1.6), lap(6, 1.3)];

  it("names the lap that turned hardest, and counts the laps near it", () => {
    const [r] = gripUsed([corner], laps, laps[0], laps[3]);
    expect(r.mostLap).toBe(4);
    expect(r.most).toBeCloseTo(1.62, 9);
    expect(r.near).toBe(2); // 1.62 and 1.60
    expect(r.laps).toBe(4);
    expect(r.a).toBeCloseTo(1.4, 9);
    expect(r.b).toBeCloseTo(1.3, 9);
  });

  it("reads each corner inside its own stretch", () => {
    const rows = gripUsed([corner, other], [lap(3, 1.2, 1.9), lap(4, 1.5, 1.1)], lap(3, 1.2, 1.9), lap(4, 1.5, 1.1));
    expect(rows.map((r) => r.mostLap)).toEqual([4, 3]);
    expect(rows[1].most).toBeCloseTo(1.9, 9);
  });

  it("is empty without corners", () => {
    expect(gripUsed([], laps, laps[0], laps[1])).toEqual([]);
  });
});
