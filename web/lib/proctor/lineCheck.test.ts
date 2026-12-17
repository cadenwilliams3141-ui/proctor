import { describe, expect, it } from "vitest";

import {
  checkedTrace,
  checkLine,
  cutAfter,
  drawnPoint,
  LINE_CUT,
  LINE_HELD,
  LINE_NO_FIX,
  LINE_OK,
  LINE_SPIKE,
  measuredPoint,
} from "@/lib/proctor/lineCheck";

/* A 4 km stadium: two straights joined by 40 m hairpins. A lap is 1000 grid
   points along it, 4 m apart unless a test says otherwise. */
const LAT0 = 33.8;
const LON0 = -84.2;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const N = 1000;
const R = 40;
const STRAIGHT = (4000 - 2 * Math.PI * R) / 2;

function stadium(s: number): [number, number] {
  const P = 2 * STRAIGHT + 2 * Math.PI * R;
  let u = ((s % P) + P) % P;
  if (u < STRAIGHT) return [u, -R];
  u -= STRAIGHT;
  if (u < Math.PI * R) {
    const a = -Math.PI / 2 + u / R;
    return [STRAIGHT + R * Math.cos(a), R * Math.sin(a)];
  }
  u -= Math.PI * R;
  if (u < STRAIGHT) return [STRAIGHT - u, R];
  u -= STRAIGHT;
  const a = Math.PI / 2 + u / R;
  return [R * Math.cos(a), R * Math.sin(a)];
}

const toLat = (y: number) => LAT0 + y / 111320;
const toLon = (x: number) => LON0 + x / KX;

/** A lap with the given step lengths (metres), as the parser's grid. */
function lap(steps = new Array<number>(N).fill(4)) {
  const lat: number[] = [];
  const lon: number[] = [];
  let s = 0;
  for (let i = 0; i < N; i++) {
    const [x, y] = stadium(s);
    lat.push(toLat(y));
    lon.push(toLon(x));
    s += steps[i];
  }
  return { lat, lon };
}

const metres = (lat: number[], lon: number[], i: number, j: number) =>
  Math.hypot((lon[j] - lon[i]) * KX, (lat[j] - lat[i]) * 111320);

describe("checkLine", () => {
  it("passes a clean lap untouched", () => {
    const { lat, lon } = lap();
    const out = checkLine(lat, lon);
    expect(out.faults).toBeNull();
    expect(out.lat).toEqual(lat);
    expect(out.lon).toEqual(lon);
  });

  it("does not call the long steps on the outside of a hairpin a jump", () => {
    // Steps grow smoothly to 2.8 times the rest and back, as they do where the
    // car runs wide of the line lap distance is measured on.
    const bump = new Array<number>(N).fill(4).map((v, i) => v * (1 + 1.8 * Math.exp(-(((i - 500) / 6) ** 2))));
    // Scaled so the lap still closes on itself.
    const total = bump.reduce((p, q) => p + q, 0);
    const { lat, lon } = lap(bump.map((v) => (v * 4000) / total));
    expect(checkLine(lat, lon).faults).toBeNull();
  });

  it("puts a point thrown off the line back between its neighbours", () => {
    const { lat, lon } = lap();
    const k = 300;
    const was = { lat: lat[k], lon: lon[k] };
    lat[k] += 13 / 111320; // 13 m off, and straight back
    const out = checkLine(lat, lon);
    expect(out.faults?.[k]).toBe(LINE_SPIKE);
    expect(out.faults?.filter((f) => f !== LINE_OK)).toHaveLength(1);
    // Back on the straight between the points either side: within centimetres
    // of where the clean lap had it.
    expect(metres(out.lat, out.lon, k, k)).toBe(0);
    expect(Math.hypot((out.lon[k] - was.lon) * KX, (out.lat[k] - was.lat) * 111320)).toBeLessThan(0.05);
    expect(measuredPoint(out.faults, k)).toBe(false);
    expect(drawnPoint(out.faults, k)).toBe(true);
  });

  it("catches a spike two points long", () => {
    const { lat, lon } = lap();
    lat[600] += 12 / 111320;
    lat[601] += 12 / 111320;
    const out = checkLine(lat, lon);
    expect(out.faults?.[600]).toBe(LINE_SPIKE);
    expect(out.faults?.[601]).toBe(LINE_SPIKE);
    expect(metres(out.lat, out.lon, 599, 600)).toBeLessThan(5);
    expect(metres(out.lat, out.lon, 600, 601)).toBeLessThan(5);
  });

  it("marks a step the car did not drive in one go as a cut, and moves nothing", () => {
    // Lap distance stalled while the car went 17 m: one long step that does
    // not come back.
    const steps = new Array<number>(N).fill(4);
    steps[400] = 17;
    // 13 m given back elsewhere, a metre a step, so the lap still closes.
    for (let i = 800; i < 813; i++) steps[i] = 3;
    const { lat, lon } = lap(steps);
    const out = checkLine(lat, lon);
    expect(out.faults?.[400]).toBe(LINE_CUT);
    expect(out.faults?.filter((f) => f !== LINE_OK)).toHaveLength(1);
    expect(out.lat).toEqual(lat);
    expect(cutAfter(out.faults, 400)).toBe(true);
    expect(cutAfter(out.faults, 399)).toBe(false);
    // Both ends are measured places.
    expect(measuredPoint(out.faults, 400)).toBe(true);
    expect(measuredPoint(out.faults, 401)).toBe(true);
  });

  it("will not draw or measure positions with no fix, and never draws a line in from 0, 0", () => {
    const { lat, lon } = lap();
    // What the parser used to store: a ramp from a 0, 0 sample to the first
    // real one, then the lap.
    for (let i = 0; i < 40; i++) {
      lat[i] = (lat[40] * (i + 0.5)) / 40.5;
      lon[i] = (lon[40] * (i + 0.5)) / 40.5;
    }
    lat[700] = 0;
    lon[700] = 0;
    lat[701] = NaN;
    const out = checkLine(lat, lon);
    for (const i of [0, 20, 39, 700, 701]) {
      expect(out.faults?.[i]).toBe(LINE_NO_FIX);
      expect(drawnPoint(out.faults, i)).toBe(false);
      expect(Number.isFinite(out.lat[i]) && Number.isFinite(out.lon[i])).toBe(true);
    }
    expect(out.faults?.[40]).toBe(LINE_OK);
    // Held at the nearest measured place, so no reader sees a kilometre step.
    expect(metres(out.lat, out.lon, 39, 40)).toBe(0);
    expect(metres(out.lat, out.lon, 699, 700)).toBe(0);
  });

  it("marks the parser's fill either side of a partial lap as not driven", () => {
    const { lat, lon } = lap();
    for (let i = 0; i < 120; i++) {
      lat[i] = lat[120];
      lon[i] = lon[120];
    }
    for (let i = 951; i < N; i++) {
      lat[i] = lat[950];
      lon[i] = lon[950];
    }
    const out = checkLine(lat, lon);
    expect(out.faults?.slice(0, 120).every((f) => f === LINE_HELD)).toBe(true);
    expect(out.faults?.[120]).toBe(LINE_OK);
    expect(out.faults?.[950]).toBe(LINE_OK);
    expect(out.faults?.slice(951).every((f) => f === LINE_HELD)).toBe(true);
    // The closing step from 950 round to 120 is not a cut: it is not drawn.
    expect(out.faults?.some((f) => f === LINE_CUT)).toBe(false);
  });

  it("calls a lap with no position at all no fix, end to end", () => {
    const zeros = new Array<number>(N).fill(0);
    const out = checkLine(zeros, zeros);
    expect(out.faults?.every((f) => f === LINE_NO_FIX)).toBe(true);
  });

  it("reads an empty lap as nothing wrong", () => {
    expect(checkLine([], []).faults).toBeNull();
  });
});

describe("a lap as read from the store", () => {
  it("is handed back as it was when its line is sound", () => {
    const { lat, lon } = lap();
    const t = { lap_number: 1, lat_gps: lat, lon_gps: lon };
    expect(checkedTrace(t)).toBe(t);
  });

  it("comes back with its spike put back, rounded as the read rounds, and marked", () => {
    const { lat, lon } = lap();
    const k = 300;
    lat[k] += 13 / 111320;
    const t: { lat_gps: number[]; lon_gps: number[]; speed: number[]; line_faults?: number[] } = {
      lat_gps: lat.slice(),
      lon_gps: lon.slice(),
      speed: [1],
    };
    const out = checkedTrace(t);
    expect(out).not.toBe(t);
    expect(t.lat_gps[k]).toBe(lat[k]); // the lap it was given is left alone
    expect(out.line_faults?.[k]).toBe(LINE_SPIKE);
    expect(Math.abs(out.lat_gps[k] - lat[k]) * 111320).toBeGreaterThan(12.9);
    expect(Math.round(out.lat_gps[k] * 1e7) / 1e7).toBe(out.lat_gps[k]);
    expect(out.speed).toBe(t.speed);
  });
});
