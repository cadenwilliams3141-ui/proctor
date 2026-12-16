import { describe, expect, it } from "vitest";

import {
  MIN_VIEW,
  buildLanes,
  cornerBands,
  distanceTicks,
  extent,
  linePath,
  niceStep,
  panView,
  symmetric,
  ticks,
  zoomView,
} from "./lapTraces";
import { MATCHED_BAND_S } from "./channels";
import type { Corner, Trace } from "./types";

const n = 50;
function trace(lap: number, over: Partial<Trace> = {}): Trace {
  const z = () => Array.from({ length: n }, () => 0);
  return {
    lap_number: lap,
    lap_time_s: 90,
    grid_pct: Array.from({ length: n }, (_, i) => i / (n - 1)),
    speed: Array.from({ length: n }, (_, i) => 30 + i),
    throttle: z(),
    brake: z(),
    brake_raw: z(),
    steer: z(),
    gear: z(),
    rpm: z(),
    lat_accel: z(),
    long_accel: z(),
    lat_gps: z(),
    lon_gps: z(),
    abs_active: null,
    ...over,
  };
}

const corner = (id: number, start: number, end: number): Corner =>
  ({ id, start_pct: start, apex_pct: (start + end) / 2, end_pct: end, radius_m: null, dir: null }) as Corner;

describe("lanes", () => {
  it("draws the two laps' own channels in display units", () => {
    const a = trace(1, { steer: Array.from({ length: n }, () => Math.PI / 6) });
    const b = trace(2, { throttle: Array.from({ length: n }, () => 0.5) });
    const lanes = buildLanes(a, b, Array.from({ length: n }, () => 0));
    expect(lanes.map((l) => l.key)).toEqual(["gap", "speed", "throttle", "brake", "steer"]);
    const speed = lanes[1];
    expect(speed.a[0]).toBeCloseTo(108);
    expect(speed.domain[0]).toBeLessThan(108);
    expect(speed.domain[1]).toBeGreaterThan((30 + n - 1) * 3.6);
    expect(lanes[2].b![0]).toBe(50);
    expect(lanes[4].a[0]).toBeCloseTo(30);
    expect(lanes[0].b).toBeNull();
  });

  it("draws the brake from the pedal before the ABS when the car records it", () => {
    const a = trace(1, { brake: Array.from({ length: n }, () => 0.3), brake_raw: Array.from({ length: n }, () => 0.9) });
    const b = trace(2, { brake: Array.from({ length: n }, () => 0.4) });
    const brake = buildLanes(a, b, Array.from({ length: n }, () => 0))[3];
    expect(brake.a[0]).toBeCloseTo(90);
    // Lap B has no pre-ABS pressure, so its post-ABS channel stands in.
    expect(brake.b![0]).toBeCloseTo(40);
  });

  it("centres the gap and steering on zero, and never zooms the gap past the level band", () => {
    const gap = Array.from({ length: n }, (_, i) => (i < 10 ? -0.2 : 0.5));
    const lanes = buildLanes(trace(1), trace(2), gap);
    expect(lanes[0].domain[0]).toBeCloseTo(-lanes[0].domain[1]);
    expect(lanes[0].domain[1]).toBeGreaterThan(0.5);
    const flat = buildLanes(trace(1), trace(2), Array.from({ length: n }, () => 0.0001))[0];
    expect(flat.domain[1]).toBeGreaterThanOrEqual(MATCHED_BAND_S * 5);
  });

  it("draws the limits lap's speed in the speed lane only, and widens the scale to hold it", () => {
    const zero = Array.from({ length: n }, () => 0);
    const model = Array.from({ length: n }, (_, i) => 40 + i);
    const lanes = buildLanes(trace(1), trace(2), zero, model);
    expect(lanes[1].model![0]).toBeCloseTo(144);
    expect(lanes[1].domain[1]).toBeGreaterThan((40 + n - 1) * 3.6);
    expect(lanes.filter((l) => l.model).map((l) => l.key)).toEqual(["speed"]);
    // Without it the scale is the two laps' own.
    expect(buildLanes(trace(1), trace(2), zero)[1].domain[1]).toBeLessThan((40 + n - 1) * 3.6);
    // One on another grid is left out, not stretched to fit.
    expect(buildLanes(trace(1), trace(2), zero, model.slice(1))[1].model).toBeNull();
  });

  it("ignores missing values when fitting a scale", () => {
    expect(extent([1, NaN, 3], [Infinity, -2])).toEqual([-2, 3]);
    expect(extent([NaN])).toBeNull();
    expect(symmetric([[NaN]], 2)).toEqual([-2 * 1.08, 2 * 1.08]);
  });
});

describe("ticks", () => {
  it("steps by 1, 2 or 5 of a power of ten", () => {
    expect(niceStep(4057, 6)).toBe(500);
    expect(niceStep(100, 4)).toBe(20);
    expect(niceStep(1, 5)).toBe(0.2);
    expect(niceStep(0, 5)).toBe(1);
  });

  it("covers the range at that step", () => {
    expect(ticks(0, 1000, 4)).toEqual([0, 200, 400, 600, 800, 1000]);
    expect(ticks(130, 960, 4)).toEqual([200, 400, 600, 800]);
  });
});

describe("corner bands", () => {
  it("shades each corner from its start to its end, splitting one across the line", () => {
    expect(cornerBands([corner(1, 0.1, 0.2), corner(2, 0.95, 0.03)])).toEqual([
      { id: 1, from: 0.1, to: 0.2, labelled: true },
      { id: 2, from: 0.95, to: 1, labelled: true },
      { id: 2, from: 0, to: 0.03, labelled: false },
    ]);
  });
});

describe("zoom and pan", () => {
  it("zooms about the point under the pointer", () => {
    const [lo, hi] = zoomView([0, 1], 0.5, 0.5);
    expect(lo).toBeCloseTo(0.25);
    expect(hi).toBeCloseTo(0.75);
  });

  it("keeps the view inside the lap and no narrower than the floor", () => {
    // The point under the pointer stays put...
    const near = zoomView([0, 1], 0.99, 0.5);
    expect((0.99 - near[0]) / (near[1] - near[0])).toBeCloseTo(0.99);
    // ...unless that would run the view past the end of the lap.
    expect(zoomView([0.5, 1], 0.99, 1.5)).toEqual([0.25, 1]);
    const tiny = zoomView([0.4, 0.42], 0.41, 0.1);
    expect(tiny[1] - tiny[0]).toBeCloseTo(MIN_VIEW);
    expect(zoomView([0.2, 0.6], 0.4, 10)).toEqual([0, 1]);
  });

  it("pans without leaving the lap", () => {
    const close = (got: [number, number], want: [number, number]) => {
      expect(got[0]).toBeCloseTo(want[0]);
      expect(got[1]).toBeCloseTo(want[1]);
    };
    close(panView([0.2, 0.4], 0.1), [0.3, 0.5]);
    close(panView([0.2, 0.4], -1), [0, 0.2]);
    close(panView([0.7, 0.9], 1), [0.8, 1]);
  });
});

describe("line path", () => {
  const x = (i: number) => i;
  const y = (v: number) => v;

  it("lifts the pen at a join and at a missing value", () => {
    expect(linePath([1, 2, 3, 4], 0, 3, x, y, new Set([2]))).toBe("M0.0,1.0L1.0,2.0M2.0,3.0L3.0,4.0");
    expect(linePath([1, NaN, 3, 4], 0, 3, x, y)).toBe("M0.0,1.0M2.0,3.0L3.0,4.0");
  });

  it("draws only the samples asked for", () => {
    expect(linePath([1, 2, 3, 4], 1, 2, x, y)).toBe("M1.0,2.0L2.0,3.0");
    expect(linePath([1, 2], -5, 9, x, y)).toBe("M0.0,1.0L1.0,2.0");
  });
});

describe("distance ticks", () => {
  it("reads in kilometres when ticks are far apart, metres when close, and never twice the same", () => {
    expect(distanceTicks(0, 4000, 4).map((t) => t.label)).toEqual(["0 m", "1 km", "2 km", "3 km", "4 km"]);
    expect(distanceTicks(900, 1700, 4).map((t) => t.label)).toEqual(["1.0 km", "1.2 km", "1.4 km", "1.6 km"]);
    const close = distanceTicks(1380, 1620, 5).map((t) => t.label);
    expect(close).toEqual(["1400 m", "1450 m", "1500 m", "1550 m", "1600 m"]);
    expect(new Set(close).size).toBe(close.length);
  });
});
