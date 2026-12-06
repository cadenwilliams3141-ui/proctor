import { describe, expect, it } from "vitest";

import { CH, INK } from "@/lib/proctor/channels";
import { cornerSpan, lossRate, mixHex, sliceWrapped, timeColors } from "@/lib/proctor/lapView";
import type { Corner, Trace } from "@/lib/proctor/types";

const N = 400;

/** A lap at a steady speed, except `slow` m/s slower over [from, to). */
function lap(n: number, slow = 0, from = 0, to = 0): Trace {
  const speed = Array.from({ length: N }, (_, i) => (i >= from && i < to ? 40 - slow : 40));
  const lapTime = speed.reduce((t, v) => t + 5 / v, 0);
  const z = new Array(N).fill(0);
  return {
    lap_number: n,
    lap_time_s: lapTime,
    grid_pct: speed.map((_, i) => (i + 0.5) / N),
    speed,
    throttle: z,
    brake: z,
    brake_raw: z,
    steer: z,
    gear: z,
    rpm: z,
    lat_accel: z,
    long_accel: z,
    lat_gps: z,
    lon_gps: z,
    abs_active: null,
  };
}

describe("mixHex", () => {
  it("blends end to end", () => {
    expect(mixHex("#000000", "#ffffff", 0)).toBe("#000000");
    expect(mixHex("#000000", "#ffffff", 1)).toBe("#ffffff");
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
  });
});

describe("timeColors", () => {
  const best = lap(1);
  const slower = lap(2, 8, 100, 160);

  it("is red where this lap lost time and grey where it matched", () => {
    const c = timeColors(best, slower);
    expect(c[130]).toBe(mixHex(INK.neutral700, CH.loss, 1));
    expect(c[300]).toBe(INK.neutral700);
  });

  it("is green where this lap gained", () => {
    const c = timeColors(slower, best);
    expect(c[130]).toBe(mixHex(INK.neutral700, CH.gain, 1));
  });

  it("is grey all round when the laps are the same", () => {
    expect(new Set(timeColors(best, lap(3)))).toEqual(new Set([INK.neutral700]));
  });

  it("adds up to the lap gap", () => {
    const total = lossRate(best, slower, 0).reduce((s, v) => s + v, 0);
    expect(total).toBeCloseTo(slower.lap_time_s - best.lap_time_s, 6);
  });
});

describe("cornerSpan and sliceWrapped", () => {
  const corners: Corner[] = [
    { id: 1, start_pct: 0.02, apex_pct: 0.05, end_pct: 0.1, radius_m: null, dir: null },
    { id: 2, start_pct: 0.5, apex_pct: 0.55, end_pct: 0.6, radius_m: null, dir: null },
  ];

  it("lets a corner near the line start before the lap does", () => {
    const span = cornerSpan(corners, 1, N)!;
    expect(span.from).toBeLessThan(0);
    const vals = sliceWrapped(Array.from({ length: N }, (_, i) => i), span.from, span.to);
    expect(vals[0]).toBe(N + span.from);
    expect(vals.length).toBe(span.to - span.from + 1);
  });

  it("is null for a corner that is not there", () => {
    expect(cornerSpan(corners, 9, N)).toBeNull();
  });
});
