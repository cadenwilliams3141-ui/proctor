/* The lap clock is under every time on screen: the delta curve, the corner
 * ledger, the card's phases, the ideal lap and the stretch notes all read it.
 * So the properties it has to hold are pinned here:
 *
 *   - a cell of the grid takes as long as the car took to drive it, which is
 *     the path the car drove there over its speed — not a fixed distance, as
 *     a lap that runs wide through a hairpin drives further;
 *   - the clock still ends on the recorded lap time;
 *   - GPS that cannot say how far the car went is not trusted, and the clock
 *     falls back to equal steps rather than inventing a path;
 *   - the corner ledger closes on the recorded gap between the two laps. */

import { describe, expect, it } from "vitest";

import { buildLedger, deltaCurve, drivenSteps, elapsedCurve, measuredClock, observation } from "./ledger";
import type { Corner, Trace } from "./types";

const N = 1000;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);

/** A lap driven east along a straight road, `step(i)` metres between samples,
 *  at `speed(i)` m/s. Its lap time is what that path at that speed takes. */
function lap(
  lapNumber: number,
  step: (i: number) => number,
  speed: (i: number) => number,
): Trace {
  const lat: number[] = [];
  const lon: number[] = [];
  const v: number[] = [];
  let x = 0;
  let time = 0;
  for (let i = 0; i < N; i++) {
    lon.push(140 + x / SX);
    lat.push(LAT0);
    v.push(speed(i));
    // The cell from sample i to i+1, at sample i's speed: the convention the
    // clock integrates by.
    const ds = step(i);
    time += ds / speed(i);
    x += ds;
  }
  const zeros = new Array<number>(N).fill(0);
  return {
    lap_number: lapNumber,
    lap_time_s: time,
    grid_pct: v.map((_, i) => (i + 0.5) / N),
    speed: v,
    throttle: zeros,
    brake: zeros,
    brake_raw: zeros,
    steer: zeros,
    gear: zeros,
    rpm: zeros,
    lat_accel: zeros,
    long_accel: zeros,
    lat_gps: lat,
    lon_gps: lon,
    abs_active: null,
  };
}

describe("elapsedCurve", () => {
  it("puts the time a longer path cost where the path was longer", () => {
    // Same speed everywhere. Lap B drives 20% further in the second half only
    // (a wider line). Through the first half the two laps are identical.
    const a = lap(1, () => 4, () => 50);
    const b = lap(2, (i) => (i < N / 2 ? 4 : 4.8), () => 50);
    expect(b.lap_time_s - a.lap_time_s).toBeCloseTo(8, 6);
    const d = deltaCurve(a, b);
    // A clock that ignores the path spreads B's 8 s evenly: 4 s by halfway.
    expect(Math.abs(d[N / 2 - 1])).toBeLessThan(0.05);
    expect(d[N - 1]).toBeGreaterThan(7.8);
  });

  it("still ends on the recorded lap time", () => {
    const b = lap(2, (i) => (i < N / 2 ? 4 : 4.8), (i) => 30 + (i % 50));
    const e = elapsedCurve(b);
    const last = b.lap_time_s - e[N - 1];
    // What is left after the last sample is one cell's worth, not a gap.
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThan(0.2);
    for (let i = 1; i < N; i++) expect(e[i]).toBeGreaterThan(e[i - 1]);
  });

  it("falls back to equal steps when the lap has no GPS", () => {
    const a = lap(1, () => 4, (i) => (i < N / 2 ? 20 : 80));
    const blind = { ...a, lat_gps: new Array<number>(N).fill(0), lon_gps: new Array<number>(N).fill(0) };
    expect(drivenSteps(blind)).toBeNull();
    const e = elapsedCurve(blind);
    // Equal steps: the slow half takes four times the fast half.
    expect(e[N / 2] / blind.lap_time_s).toBeCloseTo(0.8, 2);
  });

  it("is not thrown by one bad GPS sample", () => {
    const a = lap(1, () => 4, () => 50);
    const glitch = { ...a, lat_gps: a.lat_gps.slice(), lon_gps: a.lon_gps.slice() };
    glitch.lat_gps[300] = 0;
    glitch.lon_gps[300] = 0;
    const steps = drivenSteps(glitch)!;
    expect(steps).not.toBeNull();
    for (const s of steps) expect(s).toBeLessThan(5);
    const e = elapsedCurve(glitch);
    const clean = elapsedCurve(a);
    for (let i = 0; i < N; i += 50) expect(e[i]).toBeCloseTo(clean[i], 6);
  });

  it("does not trust GPS that is mostly wrong", () => {
    const a = lap(1, () => 4, () => 50);
    const bad = { ...a, lat_gps: a.lat_gps.slice(), lon_gps: a.lon_gps.slice() };
    for (let i = 0; i < N; i += 10) bad.lat_gps[i] += 0.01; // 1 km jumps, 10% of samples
    expect(drivenSteps(bad)).toBeNull();
  });

  it("reads a lap that carries its own clock by that clock", () => {
    const a = lap(1, () => 4, () => 50);
    const own = Array.from({ length: N }, (_, i) => i * 0.08);
    expect(elapsedCurve({ ...a, elapsed_s: own })).toBe(own);
  });
});

describe("buildLedger", () => {
  const corners: Corner[] = [
    { id: 1, start_pct: 0.2, apex_pct: 0.25, end_pct: 0.3, radius_m: 40, dir: "left" },
    { id: 2, start_pct: 0.6, apex_pct: 0.65, end_pct: 0.7, radius_m: 40, dir: "right" },
    // Crosses the line, so the unwrap is exercised.
    { id: 3, start_pct: 0.97, apex_pct: 0.99, end_pct: 0.995, radius_m: 40, dir: "left" },
  ];

  it("closes on the recorded gap between the two laps, to the microsecond", () => {
    const a = lap(1, () => 4, (i) => 40 + 20 * Math.sin(i / 30));
    // A different speed at the very last sample is exactly what an
    // endpoint-of-the-curve lap gap gets wrong.
    const b = lap(2, (i) => (i > 600 ? 4.3 : 4), (i) => (i === N - 1 ? 15 : 41 + 20 * Math.sin(i / 30)));
    const l = buildLedger(corners, a, b);
    expect(l.lapDelta).toBeCloseTo(b.lap_time_s - a.lap_time_s, 9);
    const sum = l.corners.reduce((s, c) => s + c.delta, 0);
    expect(sum + l.remainder).toBeCloseTo(b.lap_time_s - a.lap_time_s, 9);
  });
});

describe("measuredClock", () => {
  const n = 5;
  const good = [0, 1.00004, 2.5, 4, 7.25];

  it("reads a stored clock as the lap's own, kept to 0.1 ms", () => {
    expect(measuredClock(good, n, 8)).toEqual([0, 1, 2.5, 4, 7.25]);
  });

  it("refuses anything that is not a clock, so the rebuilt one is used", () => {
    expect(measuredClock(null, n, 8)).toBeNull(); // ingested before migration 008
    expect(measuredClock(good.slice(1), n, 8)).toBeNull(); // wrong length
    expect(measuredClock([0, 1, Number.NaN, 4, 7], n, 8)).toBeNull();
    expect(measuredClock([0, 1, 0.9, 4, 7], n, 8)).toBeNull(); // runs backwards
    expect(measuredClock([0.2, 1, 2, 4, 7], n, 8)).toBeNull(); // not from sample 0
    expect(measuredClock(good, n, 7.25)).toBeNull(); // past the lap time
    expect(measuredClock(good, n, 0)).toBeNull(); // no lap time to close on
  });
});

describe("buildLedger, a bend lifted through", () => {
  const bend: Corner = { id: 1, start_pct: 0.4, apex_pct: 0.5, end_pct: 0.6, radius_m: 110, dir: "right", kind: "lift" };
  const a = lap(1, () => 4, (i) => 40 + (20 * i) / N);
  const b = lap(2, () => 4, (i) => 38 + (20 * i) / N);

  it("compares the two laps' speed at its apex", () => {
    const l = buildLedger([bend], a, b);
    const k = Math.round(0.5 * (N - 1));
    expect(l.corners[0].minSpeedA).toBeCloseTo(a.speed[k], 9);
    expect(l.corners[0].minSpeedB).toBeCloseTo(b.speed[k], 9);
  });

  it("and says so", () => {
    const c = buildLedger([bend], a, b).corners[0];
    expect(c.delta).toBeGreaterThan(0.004);
    expect(observation(c)).toMatch(/km\/h slower at the apex$/);
    const plain = buildLedger([{ ...bend, kind: undefined }], a, b).corners[0];
    expect(observation(plain)).toMatch(/at the slowest point$/);
  });
});
