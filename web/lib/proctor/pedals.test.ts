/* Colouring a line by pedal: four states from the two pedals, and the runs
 * that draw them must cover the span with no gaps, so the coloured line is one
 * unbroken line. */

import { describe, expect, it } from "vitest";

import { pedalRuns, pedalShares, pedalStates, PEDAL_ON } from "./pedals";
import type { Trace } from "./types";

function trace(throttle: number[], brake: number[], raw?: number[]): Trace {
  const n = throttle.length;
  const z = new Array(n).fill(0);
  return {
    lap_number: 1,
    lap_time_s: 90,
    grid_pct: z.map((_, i) => (i + 0.5) / n),
    speed: new Array(n).fill(40),
    throttle,
    brake,
    brake_raw: raw ?? brake,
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

describe("pedalStates", () => {
  it("tells brake, throttle, both and neither apart at the threshold", () => {
    const t = trace([1, 0, 0.5, 0, PEDAL_ON], [0, 1, 0.5, 0, 0]);
    expect(pedalStates(t)).toEqual(["throttle", "brake", "both", "coast", "coast"]);
  });

  it("reads the pedal under the foot, not what the ABS left of it", () => {
    // Applied brake dips to zero under ABS; the raw pedal stays down.
    const t = trace([0, 0], [0, 0.6], [0.9, 0.9]);
    expect(pedalStates(t)).toEqual(["brake", "brake"]);
  });

  it("falls back to the applied brake on a car with no raw channel", () => {
    const t = trace([0, 0], [0.8, 0], [0, 0]);
    expect(pedalStates(t)).toEqual(["brake", "coast"]);
  });
});

describe("pedalRuns", () => {
  const states = pedalStates(trace([1, 1, 0, 0, 0, 1], [0, 0, 1, 1, 0, 0]));

  it("covers the span end to end, each run starting where the last ended", () => {
    const runs = pedalRuns(states);
    expect(runs.map((r) => r.state)).toEqual(["throttle", "brake", "coast", "throttle"]);
    expect(runs[0].from).toBe(0);
    expect(runs[runs.length - 1].to).toBe(5);
    for (let i = 1; i < runs.length; i++) expect(runs[i].from).toBe(runs[i - 1].to);
  });

  it("follows a span past the line", () => {
    const runs = pedalRuns(states, 4, 7);
    expect(runs).toEqual([
      { state: "coast", from: 4, to: 5 },
      { state: "throttle", from: 5, to: 7 },
    ]);
  });

  it("splits a span into shares that add up to one", () => {
    const s = pedalShares(states);
    expect(s.throttle).toBeCloseTo(3 / 6);
    expect(s.brake).toBeCloseTo(2 / 6);
    expect(s.coast).toBeCloseTo(1 / 6);
    expect(s.throttle + s.brake + s.both + s.coast).toBeCloseTo(1);
  });
});
