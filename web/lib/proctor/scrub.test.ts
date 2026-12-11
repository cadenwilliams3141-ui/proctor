/* The shared cursor is the one position every chart on the Lap screen points
 * at, so its arithmetic is pinned down here: fractions and samples convert both
 * ways on the parser's half-sample grid, steps wrap past the line, a drag
 * cannot jump to a different road, and the readout is read off the traces. */

import { describe, expect, it } from "vitest";

import {
  adjacentApex,
  cornerAt,
  indexAt,
  nearestSample,
  pctAt,
  readAt,
  sampleAt,
  stepCursor,
  unwrapInto,
} from "./scrub";
import type { Corner, Trace } from "./types";

const corner = (id: number, start: number, apex: number, end: number, dir: "left" | "right" = "left"): Corner => ({
  id,
  start_pct: start,
  apex_pct: apex,
  end_pct: end,
  radius_m: 40,
  dir,
});

describe("fractions and samples", () => {
  it("puts sample i at the middle of its slice, as laps.py does", () => {
    expect(pctAt(0, 1000)).toBeCloseTo(0.0005, 9);
    expect(indexAt(0.0005, 1000)).toBeCloseTo(0, 9);
    expect(sampleAt(0.5, 1000)).toBe(500);
  });

  it("round-trips every sample", () => {
    for (const i of [0, 1, 499, 998, 999]) expect(sampleAt(pctAt(i, 1000), 1000)).toBe(i);
  });

  it("wraps a step past the line in both directions", () => {
    const n = 1000;
    expect(sampleAt(stepCursor(pctAt(998, n), n, 5), n)).toBe(3);
    expect(sampleAt(stepCursor(pctAt(2, n), n, -10), n)).toBe(992);
  });

  it("unwraps an index into a span that straddles the line", () => {
    expect(unwrapInto(995, 1000, -20, 30)).toBe(-5);
    expect(unwrapInto(10, 1000, 980, 1030)).toBe(1010);
    expect(unwrapInto(500, 1000, -20, 30)).toBeNull();
  });
});

describe("nearestSample", () => {
  // Two parallel roads 10 units apart: samples 0-49 along y=0, 50-99 back along y=10.
  const xs = [...Array(50).keys(), ...[...Array(50).keys()].reverse()];
  const ys = [...new Array(50).fill(0), ...new Array(50).fill(10)];

  it("finds the closest sample anywhere on a fresh press", () => {
    // Sample 79 is the return road's x=20.
    expect(nearestSample(20, 9, xs, ys)?.index).toBe(79);
    expect(nearestSample(20, 1, xs, ys)?.index).toBe(20);
  });

  it("stays on the road being dragged along even when the other is closer", () => {
    // Dragging along the y=0 road from sample 20, the pointer strays to y=9.
    const hit = nearestSample(22, 9, xs, ys, 20, 10);
    expect(hit?.index).toBe(22);
  });

  it("skips survey gaps", () => {
    expect(nearestSample(0, 0, [NaN, 5], [NaN, 0])?.index).toBe(1);
    expect(nearestSample(0, 0, [NaN], [NaN])).toBeNull();
  });
});

describe("corners", () => {
  const corners = [corner(1, 0.1, 0.15, 0.2), corner(2, 0.5, 0.55, 0.6), corner(3, 0.94, 0.98, 1.02)];

  it("names the corner whose window holds the cursor, and none on a straight", () => {
    expect(cornerAt(corners, 0.55, 1000)?.id).toBe(2);
    expect(cornerAt(corners, 0.35, 1000)).toBeNull();
    // Corner 3 straddles the line.
    expect(cornerAt(corners, 0.005, 1000)?.id).toBe(3);
  });

  it("jumps apex to apex and wraps at either end", () => {
    expect(adjacentApex(corners, 0.3, 1)?.id).toBe(2);
    expect(adjacentApex(corners, 0.3, -1)?.id).toBe(1);
    expect(adjacentApex(corners, 0.99, 1)?.id).toBe(1);
    expect(adjacentApex(corners, 0.05, -1)?.id).toBe(3);
    // Sitting on an apex, the next press moves on rather than staying put.
    expect(adjacentApex(corners, 0.55, 1)?.id).toBe(3);
    expect(adjacentApex(corners, 0.55, -1)?.id).toBe(1);
  });
});

describe("readAt", () => {
  const trace = (n: number, v: number, g: number): Trace => ({
    lap_number: 1,
    lap_time_s: 90,
    grid_pct: Array.from({ length: n }, (_, i) => (i + 0.5) / n),
    speed: Array.from({ length: n }, (_, i) => v + i),
    throttle: new Array(n).fill(1),
    brake: new Array(n).fill(0),
    brake_raw: new Array(n).fill(0),
    steer: new Array(n).fill(0),
    gear: new Array(n).fill(g),
    rpm: new Array(n).fill(7000),
    lat_accel: new Array(n).fill(0),
    long_accel: new Array(n).fill(0),
    lat_gps: new Array(n).fill(0),
    lon_gps: new Array(n).fill(0),
    abs_active: null,
  });

  it("reads both laps and the gap at the cursor's sample", () => {
    const a = trace(100, 30, 3);
    const b = trace(100, 28, 4);
    const delta = Array.from({ length: 100 }, (_, i) => i / 100);
    const r = readAt(a, b, delta, pctAt(40, 100), 4000);
    expect(r).toEqual({ metres: pctAt(40, 100) * 4000, speedA: 70, speedB: 68, gearA: 3, gearB: 4, delta: 0.4 });
  });

  it("gives no distance when the lap length is unknown", () => {
    const a = trace(10, 30, 3);
    expect(readAt(a, a, new Array(10).fill(0), 0.5, null)?.metres).toBeNull();
  });
});
