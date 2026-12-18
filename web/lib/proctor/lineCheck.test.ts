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
  LINE_STALL,
  lineStalls,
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

function stadium(s: number, r = R, straight = STRAIGHT): [number, number] {
  const P = 2 * straight + 2 * Math.PI * r;
  let u = ((s % P) + P) % P;
  if (u < straight) return [u, -r];
  u -= straight;
  if (u < Math.PI * r) {
    const a = -Math.PI / 2 + u / r;
    return [straight + r * Math.cos(a), r * Math.sin(a)];
  }
  u -= Math.PI * r;
  if (u < straight) return [straight - u, r];
  u -= straight;
  const a = Math.PI / 2 + u / r;
  return [r * Math.cos(a), r * Math.sin(a)];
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

/* Miami (session 47) lap 3, grid points 915 to 945, through the T5 hairpin
   where the car spun: metres east and north of a point near the circuit, and
   the lap's own clock. Lap distance moved 5 m while the clock ran 7.7 s
   (points 929 to 931), so the grid holds three places the car passed through
   while it turned round: the line ran in, stopped, and left at 98 degrees. The
   point at 930 is put back 12 m out, where the file had it. */
const MIAMI_FROM = 915;
const MIAMI: [number, number, number][] = [
  [-131.28, 73.54, 60.781], [-133.32, 73.22, 60.875], [-135.32, 72.8, 60.97], [-137.25, 72.3, 61.068],
  [-139.14, 71.71, 61.168], [-141.01, 70.98, 61.274], [-142.89, 70.06, 61.389], [-144.77, 68.91, 61.519],
  [-146.62, 67.44, 61.665], [-148.27, 65.65, 61.828], [-149.59, 63.56, 62.009], [-150.41, 61.24, 62.213],
  [-150.52, 58.8, 62.442], [-149.66, 56.46, 62.704], [-147.5, 54.71, 63.044], [-159.48, 52.24, 67.696],
  [-147.46, 49.77, 70.775], [-142.87, 50.47, 71.216], [-140.06, 50.7, 71.447], [-138.01, 50.78, 71.603],
  [-136.27, 50.81, 71.728], [-134.56, 50.8, 71.845], [-132.87, 50.76, 71.957], [-131.16, 50.7, 72.066],
  [-129.36, 50.59, 72.176], [-127.5, 50.46, 72.287], [-125.56, 50.27, 72.398], [-123.55, 50.06, 72.51],
  [-121.46, 49.79, 72.624], [-119.3, 49.47, 72.737], [-117.13, 49.13, 72.848],
];
const MIAMI_LAT0 = 25.958;
const MIAMI_KX = 111320 * Math.cos((MIAMI_LAT0 * Math.PI) / 180);

function miami() {
  return {
    lat: MIAMI.map(([, y]) => MIAMI_LAT0 + y / 111320),
    lon: MIAMI.map(([x]) => -80.24 + x / MIAMI_KX),
    elapsed: MIAMI.map(([, , t]) => t),
  };
}
/** Index into the Miami fixture of a grid point of the real lap. */
const at = (gridPoint: number) => gridPoint - MIAMI_FROM;

/** The sharpest turn, degrees, from one step to the next at points from..to. */
function sharpest(lat: number[], lon: number[], kx: number, from: number, to: number): number {
  let most = 0;
  for (let i = from; i <= to; i++) {
    const ax = (lon[i] - lon[i - 1]) * kx;
    const ay = (lat[i] - lat[i - 1]) * 111320;
    const bx = (lon[i + 1] - lon[i]) * kx;
    const by = (lat[i + 1] - lat[i]) * 111320;
    const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * (180 / Math.PI);
    most = Math.max(most, turn);
  }
  return most;
}

describe("a spin, where lap distance stalled while the car turned", () => {
  it("joins Miami lap 3's line through T5 smoothly, from where the clock stalled to past the turn", () => {
    const { lat, lon, elapsed } = miami();
    const out = checkLine(lat, lon, elapsed);
    // Before: a 98 degree corner in one grid step.
    expect(sharpest(lat, lon, MIAMI_KX, at(926), at(934))).toBeGreaterThan(90);
    // The join runs from three points before the clock stalled (929) to three
    // past the turn (931): 927 to 933 are put on a curve, 926 and 934 kept.
    for (let g = 927; g <= 933; g++) expect(out.faults?.[at(g)], `point ${g}`).toBe(LINE_STALL);
    expect(out.faults?.[at(926)]).toBe(LINE_OK);
    expect(out.faults?.[at(934)]).toBe(LINE_OK);
    // After: no turn sharper than the hairpin itself needs.
    expect(sharpest(out.lat, out.lon, MIAMI_KX, at(924), at(936))).toBeLessThan(30);
    // Everything outside the join is where the file had it.
    for (let i = 0; i < MIAMI.length; i++) {
      if (i >= at(927) && i <= at(933)) continue;
      expect(out.lat[i]).toBe(lat[i]);
      expect(out.lon[i]).toBe(lon[i]);
    }
    // Drawn, but never measured: no sideways distance is read off a join.
    expect(drawnPoint(out.faults, at(930))).toBe(true);
    expect(measuredPoint(out.faults, at(930))).toBe(false);
    // Evenly along the curve: no step in the join under half or over twice
    // the steps the car drove either side.
    for (let i = at(926); i < at(934); i++) {
      const m = metres(out.lat, out.lon, i, i + 1) * (MIAMI_KX / KX);
      expect(m).toBeGreaterThan(1);
      expect(m).toBeLessThan(5);
    }
  });

  it("joins a spin that left a long step, and the step goes with it", () => {
    // Road Atlanta (session 48) lap 1, grid points 370 to 392: lap distance
    // stopped while the car went 17 m (point 381 to 382, the clock 4.3 s), and
    // the line left at 139 degrees. Until now that step was a dashed straight.
    const RA: [number, number, number][] = [
      [17218.49, 38229.61, 28.39], [17215.61, 38228.23, 28.524], [17212.87, 38227.12, 28.651],
      [17210.34, 38226.27, 28.768], [17208.0, 38225.62, 28.876], [17205.58, 38225.07, 28.989],
      [17202.92, 38224.58, 29.115], [17199.92, 38224.18, 29.258], [17196.31, 38223.99, 29.44],
      [17191.57, 38224.24, 29.702], [17184.73, 38225.44, 30.179], [17177.95, 38225.74, 31.4],
      [17190.33, 38213.92, 35.662], [17189.86, 38210.9, 35.875], [17189.24, 38208.06, 36.062],
      [17188.49, 38205.31, 36.233], [17187.61, 38202.62, 36.394], [17186.61, 38199.94, 36.548],
      [17185.5, 38197.25, 36.697], [17184.3, 38194.57, 36.842], [17183.01, 38191.88, 36.983],
      [17181.61, 38189.23, 37.12], [17180.15, 38186.6, 37.252],
    ];
    const lat = RA.map(([, y]) => LAT0 + (y - 38200) / 111320);
    const lon = RA.map(([x]) => LON0 + (x - 17200) / KX);
    const elapsed = RA.map(([, , t]) => t);
    expect(metres(lat, lon, 11, 12)).toBeGreaterThan(17);
    const out = checkLine(lat, lon, elapsed);
    // 378 to 384 on the curve; 377 and 385 kept.
    for (let i = 8; i <= 14; i++) expect(out.faults?.[i], `point ${370 + i}`).toBe(LINE_STALL);
    expect(out.faults?.[7]).toBe(LINE_OK);
    expect(out.faults?.[15]).toBe(LINE_OK);
    // (The fixture's last point back to its first is a cut of its own.)
    expect(out.faults?.slice(0, -1).includes(LINE_CUT)).toBe(false);
    expect(sharpest(lat, lon, KX, 5, 17)).toBeGreaterThan(130);
    expect(sharpest(out.lat, out.lon, KX, 5, 17)).toBeLessThan(45);
    expect(lineStalls(out.faults, elapsed)[0].seconds).toBeCloseTo(36.233 - 29.258, 3);
  });

  it("finds the same spin from the turn alone when the lap has no clock", () => {
    const { lat, lon } = miami();
    const out = checkLine(lat, lon);
    // Three points either side of the turn at 931.
    for (let g = 929; g <= 933; g++) expect(out.faults?.[at(g)], `point ${g}`).toBe(LINE_STALL);
    expect(out.faults?.[at(928)]).toBe(LINE_OK);
    expect(sharpest(out.lat, out.lon, MIAMI_KX, at(926), at(936))).toBeLessThan(45);
  });

  it("says where each join is and how long the clock ran across it", () => {
    const { lat, lon, elapsed } = miami();
    const out = checkLine(lat, lon, elapsed);
    const stalls = lineStalls(out.faults, elapsed);
    expect(stalls).toHaveLength(1);
    expect(stalls[0]).toMatchObject({ from: at(926), to: at(934) });
    expect(stalls[0].seconds).toBeCloseTo(71.603 - 62.213, 3);
    expect(lineStalls(out.faults, undefined)[0].seconds).toBeNull();
    expect(lineStalls(null, elapsed)).toEqual([]);
  });

  it("leaves a lap alone where the clock stalled but the line ran on smoothly", () => {
    // The car slowed nearly to a stop on a straight: 3 s over one step, and no
    // turn. Its positions are where it was.
    const { lat, lon } = lap();
    const elapsed = Array.from({ length: N }, (_, i) => i * 0.05 + (i > 200 ? 3 : 0));
    const out = checkLine(lat, lon, elapsed);
    expect(out.faults).toBeNull();
    expect(out.lat).toEqual(lat);
  });

  it("does not take a tight hairpin stored at single precision for a spin", () => {
    // 10 m hairpins on 2.5 m steps (14 degrees a step), every position on the
    // 0.42 m by 0.70 m grid a 32-bit float leaves at this latitude.
    const r = 10;
    const straight = (2500 - 2 * Math.PI * r) / 2;
    const gy = 0.42;
    const gx = 0.7;
    const lat: number[] = [];
    const lon: number[] = [];
    for (let i = 0; i < N; i++) {
      const [x, y] = stadium(i * 2.5, r, straight);
      lat.push(toLat(Math.round(y / gy) * gy));
      lon.push(toLon(Math.round(x / gx) * gx));
    }
    expect(sharpest(lat, lon, KX, 1, N - 2)).toBeGreaterThan(20);
    expect(checkLine(lat, lon).faults).toBeNull();
  });

  it("widens the join to cover the whole stall the clock shows", () => {
    // A 74 degree kink on the straight at 300 (one point 3 m aside), and the
    // clock stalled over the four steps after it.
    const { lat, lon } = lap();
    lat[300] += 3 / 111320;
    const elapsed: number[] = [];
    let t = 0;
    for (let i = 0; i < N; i++) {
      elapsed.push(t);
      t += i >= 302 && i < 306 ? 2 : 0.05;
    }
    const out = checkLine(lat, lon, elapsed);
    // The turn alone would join 298 to 302 (kept: 297 and 303); the stall
    // runs to 306, so the join runs to 308, and 309 is kept.
    for (let i = 298; i <= 308; i++) expect(out.faults?.[i], `point ${i}`).toBe(LINE_STALL);
    expect(out.faults?.[297]).toBe(LINE_OK);
    expect(out.faults?.[309]).toBe(LINE_OK);
    // On a straight the join is the straight.
    const was = lap();
    for (let i = 298; i <= 308; i++) {
      const off = Math.hypot((out.lon[i] - was.lon[i]) * KX, (out.lat[i] - was.lat[i]) * 111320);
      expect(off, `point ${i}`).toBeLessThan(0.05);
    }
  });
});

describe("a lap as read from the store, with its clock", () => {
  it("joins a spin using the lap's own clock", () => {
    const { lat, lon, elapsed } = miami();
    const t: { lat_gps: number[]; lon_gps: number[]; elapsed_s: number[]; line_faults?: number[] } = {
      lat_gps: lat,
      lon_gps: lon,
      elapsed_s: elapsed,
    };
    const out = checkedTrace(t);
    expect(out.line_faults?.[at(927)]).toBe(LINE_STALL);
  });
});
