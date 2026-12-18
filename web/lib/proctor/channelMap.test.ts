import { describe, expect, it } from "vitest";

import { MAP_CHANNELS, colourRuns, drawable, position, sharedRange } from "./channelMap";
import { LINE_CUT, LINE_HELD, LINE_NO_FIX } from "./lineCheck";
import type { Trace } from "./types";

const n = 4;
const z = () => new Array<number>(n).fill(0);
function trace(over: Partial<Trace> = {}): Trace {
  return {
    lap_number: 1,
    lap_time_s: 90,
    grid_pct: Array.from({ length: n }, (_, i) => (i + 0.5) / n),
    speed: [10, 20, 30, 40],
    throttle: z(),
    brake: z(),
    brake_raw: z(),
    steer: [0.1, -0.2, 0, 0],
    gear: [2, 3, 4, 5],
    rpm: z(),
    lat_accel: [-9.80665, 0, 0, 0],
    long_accel: z(),
    lat_gps: [1, 2, 3, 4],
    lon_gps: [1, 2, 3, 4],
    abs_active: null,
    ...over,
  };
}

const ch = (id: string) => MAP_CHANNELS.find((c) => c.id === id)!;

describe("MAP_CHANNELS", () => {
  it("reads either-way channels as their size", () => {
    expect(ch("lat_g").values(trace())![0]).toBeCloseTo(1, 9);
    expect(ch("steer").values(trace())![1]).toBeCloseTo((0.2 * 180) / Math.PI, 9);
  });

  it("answers null, not zeros, for a channel the car does not have", () => {
    expect(ch("abs").values(trace())).toBeNull();
    expect(ch("abs").values(trace({ abs_active: [0, 1, 0.7, 0] }))).toEqual([0, 1, 1, 0]);
  });

  it("maps slip by its size, and says why a lap has none", () => {
    expect(ch("slip_front").values(trace({ slip_front: [-0.4, 0.1, null, 0] }))).toEqual([40, 10, NaN, 0]);
    expect(ch("slip_rear").values(trace())).toBeNull();
    for (const id of ["abs", "slip_front", "slip_rear", "ride_front", "ride_rear"]) expect(ch(id).absent).toBeTruthy();
  });

  it("has one entry per id", () => {
    expect(new Set(MAP_CHANNELS.map((c) => c.id)).size).toBe(MAP_CHANNELS.length);
  });
});

describe("drawable", () => {
  it("skips points with no fix, held over a gap, or not finite", () => {
    const t = trace({ line_faults: [LINE_NO_FIX, LINE_HELD, LINE_CUT, 0], lat_gps: [1, 2, 3, NaN] });
    expect([0, 1, 2, 3].map((i) => drawable(t, i))).toEqual([false, false, true, false]);
  });
});

describe("sharedRange and position", () => {
  it("spans both laps so switching laps never re-scales", () => {
    expect(sharedRange([1, 5, NaN], [0, 3], null)).toEqual([0, 5]);
    expect(sharedRange(null, [NaN])).toBeNull();
  });

  it("places values on the shared range, missing as missing", () => {
    expect(position(2.5, [0, 5])).toBe(0.5);
    expect(position(9, [0, 5])).toBe(1);
    expect(Number.isNaN(position(NaN, [0, 5]))).toBe(true);
    expect(position(3, [3, 3])).toBe(0.5);
  });
});

describe("colourRuns", () => {
  const ok = () => true;
  it("joins neighbouring points of one step and links each run to the last", () => {
    expect(colourRuns([0, 0.01, 0.99, 1], ok, 2)).toEqual([
      { from: 0, to: 1, step: 0 },
      { from: 1, to: 3, step: 1 },
    ]);
  });

  it("breaks the line where a value is missing or the point cannot be drawn", () => {
    expect(colourRuns([0, NaN, 0, 0], ok, 2)).toEqual([
      { from: 0, to: 0, step: 0 },
      { from: 2, to: 3, step: 0 },
    ]);
    expect(colourRuns([0, 0, 0], (i) => i !== 1, 2)).toEqual([
      { from: 0, to: 0, step: 0 },
      { from: 2, to: 2, step: 0 },
    ]);
  });
});
