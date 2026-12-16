/* The limits lap is a model built from the driver's own laps. What matters:
 *
 *   - it is never slower than the best lap, anywhere on it;
 *   - laps that all did the same thing give back that lap;
 *   - a corner taken faster on any lap is taken that fast, and two corners
 *     from two different laps both are, which the joined ideal lap can only
 *     do when the laps meet in between;
 *   - kerb chatter, a force held for a sample or two at a time, is not grip;
 *   - it uses the quickest LIMITS_LAPS laps and needs MIN_LIMITS_LAPS. */

import { describe, expect, it } from "vitest";

import { LIMITS_LAPS, limitsLap, MIN_LIMITS_LAPS } from "./limits";
import type { Corner, Trace } from "./types";

/** A stadium: two 400 m straights and two 60 m-radius half circles. */
const STRAIGHT = 400;
const R = 60;
const LENGTH = 2 * STRAIGHT + 2 * Math.PI * R;
const N = 400;
const DS = LENGTH / N;
const DRIVE = 4; // m/s², full throttle
const BRAKE = 10; // m/s²
const V_TOP = 70;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);

/** Where the track is at distance s: position and whether it is in a turn. */
function at(s: number): { x: number; y: number; turn: 0 | 1 | 2 } {
  const arc = Math.PI * R;
  if (s < STRAIGHT) return { x: s, y: 0, turn: 0 };
  if (s < STRAIGHT + arc) {
    const a = (s - STRAIGHT) / R;
    return { x: STRAIGHT + R * Math.sin(a), y: R - R * Math.cos(a), turn: 1 };
  }
  if (s < 2 * STRAIGHT + arc) return { x: STRAIGHT - (s - STRAIGHT - arc), y: 2 * R, turn: 0 };
  const a = (s - 2 * STRAIGHT - arc) / R;
  return { x: -R * Math.sin(a), y: R + R * Math.cos(a), turn: 2 };
}

/** One lap at `v1` round turn 1 and `v2` round turn 2: flat out between,
 *  braking as late as BRAKE allows. */
function lap(lapNumber: number, v1: number, v2: number): Trace {
  const arc = Math.PI * R;
  const turns = [
    { from: STRAIGHT, to: STRAIGHT + arc, v: v1 },
    { from: 2 * STRAIGHT + arc, to: LENGTH, v: v2 },
  ];
  const speedAt = (s: number) => {
    const t = at(s).turn;
    if (t) return turns[t - 1].v;
    // Out of the turn behind, into the turn ahead (wrapping round the line).
    const behind = s < STRAIGHT ? turns[1] : turns[0];
    const ahead = s < STRAIGHT ? turns[0] : turns[1];
    const since = s < STRAIGHT ? s : s - behind.to;
    const until = ahead.from - s;
    return Math.min(V_TOP, Math.sqrt(behind.v ** 2 + 2 * DRIVE * since), Math.sqrt(ahead.v ** 2 + 2 * BRAKE * until));
  };
  const s = Array.from({ length: N }, (_, i) => i * DS);
  const speed = s.map(speedAt);
  const kin = speed.map((v, i) => (speed[(i + 1) % N] ** 2 - v ** 2) / (2 * DS));
  const pos = s.map(at);
  const lap_time_s = speed.reduce((t, v, i) => t + DS / ((v + speed[(i + 1) % N]) / 2), 0);
  return {
    lap_number: lapNumber,
    lap_time_s,
    grid_pct: s.map((_, i) => (i + 0.5) / N),
    speed,
    throttle: kin.map((a, i) => (pos[i].turn ? 0.6 : a > 0.1 ? 1 : 0)),
    brake: kin.map((a) => (a < -0.1 ? 1 : 0)),
    brake_raw: kin.map((a) => (a < -0.1 ? 1 : 0)),
    steer: s.map(() => 0),
    gear: s.map(() => 3),
    rpm: s.map(() => 7000),
    lat_accel: speed.map((v, i) => (pos[i].turn ? (v * v) / R : 0)),
    long_accel: kin,
    lat_gps: pos.map((p) => LAT0 + p.y / 111320),
    lon_gps: pos.map((p) => 140 + p.x / SX),
    abs_active: null,
  };
}

const corners: Corner[] = [
  { id: 1, start_pct: 0.3, apex_pct: 0.42, end_pct: 0.5, radius_m: R, dir: "left" },
  { id: 2, start_pct: 0.8, apex_pct: 0.92, end_pct: 0.99, radius_m: R, dir: "left" },
];
const minIn = (v: number[], lo: number, hi: number) => Math.min(...v.slice(Math.round(lo * N), Math.round(hi * N)));
// Turn 2 runs from 800 + 188 m to the line: the last 16% of the lap.
const T2 = [0.86, 0.99] as const;

describe("limitsLap", () => {
  it("gives back the lap when every lap did the same", () => {
    const same = [lap(1, 25, 25), lap(2, 25, 25), lap(3, 25, 25)];
    const r = limitsLap(corners, same)!;
    expect(r.time).toBeLessThanOrEqual(same[0].lap_time_s + 1e-9);
    expect(r.time).toBeGreaterThan(same[0].lap_time_s * 0.995);
  });

  it("takes a corner as fast as any lap took it, and keeps the rest", () => {
    const best = lap(1, 25, 25);
    const laps = [best, lap(2, 20, 27), lap(3, 24, 24)];
    expect(laps.slice(1).every((t) => t.lap_time_s > best.lap_time_s)).toBe(true);
    const r = limitsLap(corners, laps)!;
    expect(minIn(r.speed, ...T2)).toBeCloseTo(27, 0);
    // Turn 1 is the best lap's: no other lap took it faster.
    expect(minIn(r.speed, 0.36, 0.48)).toBeCloseTo(25, 1);
    expect(r.time).toBeLessThan(best.lap_time_s - 0.1);
    const [c1, c2] = r.corners;
    expect(c2.gain).toBeGreaterThan(c1.gain);
    expect(c2.minLimits).toBeGreaterThan(c2.minBest + 1.5);
  });

  it("takes each corner from the lap that took it fastest", () => {
    const best = lap(1, 25, 25);
    const r = limitsLap(corners, [best, lap(2, 20, 27), lap(3, 27, 20)])!;
    expect(minIn(r.speed, 0.36, 0.48)).toBeCloseTo(27, 0);
    expect(minIn(r.speed, ...T2)).toBeCloseTo(27, 0);
  });

  it("does not take kerb chatter as grip", () => {
    const best = lap(1, 25, 25);
    const kerb = lap(2, 24, 24);
    // Every other sample through turn 2 reads twice the force: a car rattling
    // over a kerb, not one turning harder.
    kerb.lat_accel = kerb.lat_accel.map((a, i) => (i > N / 2 && a > 0 && i % 2 ? 2 * a : a));
    const r = limitsLap(corners, [best, kerb])!;
    // Read in the middle of the turn: its edges are held by the straights.
    expect(Math.max(...r.speed.slice(Math.round(T2[0] * N), Math.round(T2[1] * N)))).toBeCloseTo(25, 1);
    // Nothing found in turn 2 beyond what the same laps give without it.
    const plain = limitsLap(corners, [best, lap(2, 24, 24)])!;
    expect(r.corners[1].gain).toBeLessThan(plain.corners[1].gain + 0.002);
  });

  it("is never slower than the best lap at any point", () => {
    const laps = [lap(1, 25, 24), lap(2, 26, 22), lap(3, 23, 26), lap(4, 24, 25), lap(5, 22, 23)];
    const best = laps.reduce((b, t) => (t.lap_time_s < b.lap_time_s ? t : b));
    const r = limitsLap(corners, laps)!;
    r.speed.forEach((v, i) => expect(v).toBeGreaterThanOrEqual(best.speed[i] - 1e-6));
    expect(r.underBest).toBeGreaterThan(0);
  });

  it(`uses the quickest ${LIMITS_LAPS} laps and needs ${MIN_LIMITS_LAPS}`, () => {
    const laps = [20, 21, 22, 23, 24, 25, 26].map((v, i) => lap(i + 1, v, v));
    const r = limitsLap(corners, laps)!;
    expect(r.laps).toEqual([7, 6, 5, 4, 3]);
    expect(limitsLap(corners, laps.slice(0, MIN_LIMITS_LAPS - 1))).toBeNull();
  });

  it("leaves out a lap with a gap in its channels, and needs the path", () => {
    const broken = lap(2, 26, 26);
    broken.lat_accel[10] = Number.NaN;
    const r = limitsLap(corners, [lap(1, 25, 25), broken, lap(3, 24, 24), lap(4, 23, 23)])!;
    expect(r.laps).not.toContain(2);
    const noPath = [lap(1, 25, 25), lap(2, 24, 24), lap(3, 23, 23)].map((t) => ({ ...t, lat_gps: [], lon_gps: [] }));
    expect(limitsLap(corners, noPath)).toBeNull();
  });
});
