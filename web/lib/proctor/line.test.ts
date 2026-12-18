/* The sideways gap between two lines is read by the report card and drawn by
 * the Line tab, so both are pinned to this one measurement:
 *
 *   - the sign follows the corner: nearer the inside is positive whichever way
 *     the corner turns, and on a straight the next corner decides;
 *   - the card's apex figure IS the chart's value at that apex;
 *   - the position grid is worked out for old and new sessions alike, and only
 *     a coarse grid is averaged. */

import { describe, expect, it } from "vitest";

import { readCorners } from "./card";
import {
  float32Spacing,
  insideGap,
  insideSide,
  positionResolution,
  sidewaysSeries,
  smoothingWindow,
  storedAsFloat32,
  SURFACE_EXTRA_M,
  surfaceSurvey,
} from "./line";
import type { Corner, Trace, TrackBoundary, TrackWidthData } from "./types";

const N = 1000;
const LEN = 3000;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);

/** A straight east; `north(p)` metres to the north (the left of travel). */
function lap(north: (p: number) => number, round = false, n = N): Trace {
  const lat: number[] = [];
  const lon: number[] = [];
  const speed: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i + 0.5) / n;
    const la = LAT0 + north(p) / 111320;
    const lo = 140 + (p * LEN) / SX;
    lat.push(round ? Math.fround(la) : la);
    lon.push(round ? Math.fround(lo) : lo);
    // A clear slowest point at the middle of the lap: the apex.
    speed.push(30 + Math.abs(p - 0.5) * 60);
  }
  const z = new Array(n).fill(0);
  return {
    lap_number: 1,
    lap_time_s: 90,
    grid_pct: z.map((_, i) => (i + 0.5) / n),
    speed,
    throttle: new Array(n).fill(1),
    brake: z,
    brake_raw: z,
    steer: z,
    gear: new Array(n).fill(3),
    rpm: z,
    lat_accel: z,
    long_accel: z,
    lat_gps: lat,
    lon_gps: lon,
    abs_active: null,
  };
}

const left: Corner = { id: 1, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };
const right: Corner = { ...left, dir: "right" };

describe("sidewaysSeries", () => {
  it("measures lap B to the left of lap A as positive metres", () => {
    const s = sidewaysSeries(lap(() => 0), lap(() => 1.5));
    expect(s[300]).toBeCloseTo(1.5, 3);
    expect(sidewaysSeries(lap(() => 0), lap(() => -0.8))[700]).toBeCloseTo(-0.8, 3);
  });

  it("reads only measured points, never a repaired or missing one", () => {
    const a = lap(() => 0);
    const b = lap(() => 1.5);
    // Lap A's own point has no fix: nothing to measure from.
    const fa = new Array(N).fill(0);
    fa[300] = 1;
    expect(sidewaysSeries({ ...a, line_faults: fa }, b)[300]).toBeNull();
    // ...nor where its tangent would run from one.
    expect(sidewaysSeries({ ...a, line_faults: fa }, b)[302]).toBeNull();
    expect(sidewaysSeries({ ...a, line_faults: fa }, b)[303]).toBeCloseTo(1.5, 3);
    // Lap B's point at 500 was a spike, put back 9 m out of true here to show
    // it is never the one read: the nearest measured one is.
    const spiked = { ...b, lat_gps: b.lat_gps.slice(), line_faults: new Array(N).fill(0) };
    spiked.lat_gps[500] = LAT0 + 10.5 / 111320;
    spiked.line_faults[500] = 3;
    expect(sidewaysSeries(a, spiked)[500]).toBeCloseTo(1.5, 3);
    // Every candidate unmeasured: no reading at all.
    const none = { ...b, line_faults: new Array(N).fill(2) };
    expect(sidewaysSeries(a, none).every((v) => v == null)).toBe(true);
  });

  it("is empty-handed rather than wrong when the laps are not on one grid", () => {
    expect(sidewaysSeries(lap(() => 0), lap(() => 1, false, 500)).every((v) => v == null)).toBe(true);
  });
});

describe("insideSide and insideGap", () => {
  it("counts nearer the inside as positive whichever way the corner turns", () => {
    const a = lap(() => 0);
    const b = lap(() => 1);
    expect(insideGap(a, b, [left])[500]).toBeCloseTo(1, 3);
    expect(insideGap(a, b, [right])[500]).toBeCloseTo(-1, 3);
  });

  it("lets the next corner decide on a straight, past the line", () => {
    const corners: Corner[] = [
      { id: 1, start_pct: 0.2, apex_pct: 0.25, end_pct: 0.3, radius_m: 40, dir: "left" },
      { id: 2, start_pct: 0.6, apex_pct: 0.65, end_pct: 0.7, radius_m: 40, dir: "right" },
    ];
    const side = insideSide(corners, N);
    expect(side[450]).toBe(-1); // heading for corner 2, a right
    expect(side[900]).toBe(1); // past corner 2, heading round to corner 1, a left
    expect(side[250]).toBe(1);
  });

  it("has no inside where the corner's direction was never fitted", () => {
    const blind: Corner = { ...left, dir: null };
    expect(insideGap(lap(() => 0), lap(() => 1), [blind])[500]).toBeNull();
  });

  it("gives the card's apex figure exactly", () => {
    const a = lap(() => 0);
    const b = lap((p) => -1.2 * Math.exp(-(((p - 0.5) / 0.03) ** 2)));
    for (const w of [1, 9]) {
      const { reads } = readCorners([left], a, b, LEN / N, w);
      const apex = 499; // the slowest sample of lap A
      expect(reads[0].apexOffsetM).toBeCloseTo(insideGap(a, b, [left], w)[apex]!, 9);
    }
  });
});

describe("the position grid", () => {
  it("knows a 32-bit float when it sees one, even after the API's rounding", () => {
    const floats = Array.from({ length: 300 }, (_, i) => Math.fround(33.77 + i * 1.3e-5));
    expect(storedAsFloat32(floats)).toBe(true);
    // Sent at 7 decimal places, as server/queries.ts does.
    expect(storedAsFloat32(floats.map((v) => Math.round(v * 1e7) / 1e7))).toBe(true);
    const doubles = Array.from({ length: 300 }, (_, i) => 33.77 + i * 1.3e-5 + 1e-9 * i);
    expect(storedAsFloat32(doubles.map((v) => Math.round(v * 1e7) / 1e7))).toBe(false);
    expect(storedAsFloat32([NaN])).toBe(false);
  });

  it("reads the grid off measured points only", () => {
    const floats = Array.from({ length: 300 }, (_, i) => Math.fround(33.77 + i * 1.3e-5));
    // A spike put back on the line, halfway between two floats.
    floats[0] = (floats[0] + floats[1]) / 2;
    expect(storedAsFloat32(floats)).toBe(false);
    const faults = new Array(300).fill(0);
    faults[0] = 3;
    expect(storedAsFloat32(floats, faults)).toBe(true);
  });

  it("works out the grid of a session stored at single precision", () => {
    const r = positionResolution(lap(() => 0, true), null);
    expect(r?.why).toBe("stored");
    expect(r!.northSouthM).toBeCloseTo(float32Spacing(LAT0) * 111320, 9);
    // 2^-18 degrees of latitude at 45°.
    expect(r!.northSouthM).toBeCloseTo(0.4247, 3);
  });

  it("takes the parser's reading of the file for a full-precision session", () => {
    const metrics = { track_map: { position_resolution: { north_south_m: 7.9e-10, east_west_m: 1.2e-9 } } };
    const r = positionResolution(lap(() => 0), metrics);
    expect(r).toEqual({ northSouthM: 7.9e-10, eastWestM: 1.2e-9, why: "file" });
  });

  it("says when it is only assuming", () => {
    expect(positionResolution(lap(() => 0), {})?.why).toBe("assumed");
  });

  it("averages only as much as the grid calls for", () => {
    expect(smoothingWindow(null)).toBe(1);
    expect(smoothingWindow(1e-9)).toBe(1);
    expect(smoothingWindow(0.42)).toBe(3);
    expect(smoothingWindow(0.7)).toBe(9);
    expect(smoothingWindow(10)).toBe(15);
  });

  it("brings single-precision rounding back down toward the target", () => {
    // A road that wanders, as real ones do, so the rounding varies sample to
    // sample instead of being one constant offset along a dead-straight line.
    const wander = (p: number) => 10 * Math.sin(2 * Math.PI * 3 * p);
    const exact = insideGap(lap(wander), lap((p) => wander(p) + 1), [left], 1);
    const a = lap(wander, true);
    const b = lap((p) => wander(p) + 1, true);
    const err = (w: number) => {
      const g = insideGap(a, b, [left], w);
      let s = 0;
      let k = 0;
      g.forEach((v, i) => {
        if (v == null || exact[i] == null) return;
        s += (v - exact[i]!) ** 2;
        k++;
      });
      return Math.sqrt(s / k);
    };
    const w = smoothingWindow(positionResolution(a, null)!.northSouthM);
    expect(w).toBeGreaterThan(1);
    expect(err(w)).toBeLessThan(err(1));
    expect(err(w)).toBeLessThan(0.12);
  });
});

describe("surfaceSurvey", () => {
  const N = 200;
  const surface = (left: (i: number) => number | null, right: (i: number) => number | null): TrackBoundary =>
    ({
      left_m: Array.from({ length: N }, (_, i) => left(i)),
      right_m: Array.from({ length: N }, (_, i) => right(i)),
    }) as unknown as TrackBoundary;
  const band = (half: number): TrackWidthData =>
    ({
      left_m: Array.from({ length: N }, () => half),
      right_m: Array.from({ length: N }, () => -half),
    }) as unknown as TrackWidthData;

  it("leaves off a survey that is the driver's own line plus a wedge", () => {
    // Okayama, 2026-12-18: the road found was barely wider than the band, but
    // 8 m wide for a stretch of the start where the car sat on the grid.
    const tb = surface(
      () => 1.15,
      (i) => (i > 150 ? -8 : -1.15),
    );
    const s = surfaceSurvey(tb, band(0.9))!;
    expect(s.draw).toBe(false);
    expect(s.foundM).toBeCloseTo(2.3, 5);
    expect(s.usedM).toBeCloseTo(1.8, 5);
  });

  it("draws a survey that has found a car's width more road than was used", () => {
    const tb = surface(
      () => 1 + SURFACE_EXTRA_M,
      () => -1,
    );
    expect(surfaceSurvey(tb, band(0.9))!.draw).toBe(true);
  });

  it("draws the surface when there is no band to draw instead", () => {
    expect(surfaceSurvey(surface(() => 1, () => -1), null)).toEqual({ draw: true, foundM: 2, usedM: null });
  });

  it("reads a gap in the survey as unmeasured, not as zero width", () => {
    const tb = surface(
      (i) => (i % 2 ? null : 4),
      (i) => (i % 2 ? null : -4),
    );
    const s = surfaceSurvey(tb, band(1))!;
    expect(s.foundM).toBe(8);
    expect(s.draw).toBe(true);
  });

  it("has nothing to say with no survey", () => {
    expect(surfaceSurvey(null, band(1))).toBeNull();
  });
});

