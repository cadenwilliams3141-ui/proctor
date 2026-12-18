import { describe, expect, it } from "vitest";

import { CAR_HALF_WIDTH_M, type Road } from "./road";
import {
  advanceRun,
  camMatrix,
  clockAt,
  clockIndex,
  clusterMarks,
  cornerIndices,
  cornerSpan,
  cutBridges,
  dotsPath,
  edgeRuns,
  excursionMarks,
  fitCam,
  fitTurned,
  followCam,
  frameAt,
  ghostIndex,
  grooveBand,
  labelAnchor,
  lapPath,
  loopPath,
  nextLap,
  panBy,
  poseAt,
  poseAtIndex,
  ribbonPath,
  roadHeading,
  roadOrigin,
  runGap,
  scaleBar,
  sectionAt,
  spanPath,
  startRun,
  surfaceMarks,
  toScreen,
  toWorld,
  zoomAt,
  type Cam,
  type Path,
} from "./trackView";
import { SURFACE, type Corner, type Trace } from "./types";

const N = 400;
const R = 100;
const HALF = 6;

/** A round road, radius R, driven anticlockwise: every corner a left-hander,
 *  the left edge on the inside. */
function ring(): Road {
  const at = (r: number) => ({
    x: Array.from({ length: N }, (_, i) => r * Math.cos((2 * Math.PI * i) / N)),
    y: Array.from({ length: N }, (_, i) => r * Math.sin((2 * Math.PI * i) / N)),
  });
  const l = at(R - HALF);
  const r = at(R + HALF);
  const c = at(R);
  return {
    n: N,
    leftX: l.x,
    leftY: l.y,
    rightX: r.x,
    rightY: r.y,
    centreX: c.x,
    centreY: c.y,
    width: new Array(N).fill(2 * HALF),
    reachedLeft: Array.from({ length: N }, (_, i) => i % 100 < 30),
    reachedRight: new Array(N).fill(false),
    laps: 3,
    fromBoundary: 0,
    contacts: 0,
    medianWidth: 2 * HALF,
    reachedShare: 0.15,
    lengthM: 2 * Math.PI * R,
  };
}

/** A lap round the ring `off` metres left of its middle. */
const lapAt = (off: number): Path => ({
  x: Array.from({ length: N }, (_, i) => (R - off) * Math.cos((2 * Math.PI * i) / N)),
  y: Array.from({ length: N }, (_, i) => (R - off) * Math.sin((2 * Math.PI * i) / N)),
});

const trace = (lat: number[], lon: number[]) => ({ lat_gps: lat, lon_gps: lon }) as unknown as Trace;

describe("the frame", () => {
  it("is the parser's own, else the boundary's, else a lap's first position", () => {
    const own = { lat: 34.1, lon: -83.8 };
    const b = { lat: 34.2, lon: -83.9 };
    const t = trace([0, 34.3, 34.4], [0, -83.7, -83.6]);
    expect(roadOrigin(own, b, [t])).toEqual(own);
    expect(roadOrigin(null, b, [t])).toEqual(b);
    expect(roadOrigin(null, undefined, [t])).toEqual({ lat: 34.3, lon: -83.7 });
    expect(roadOrigin(null, null, [trace([0, 0], [0, 0])])).toBeNull();
  });

  it("puts a lap in metres from it, and a dropout nowhere", () => {
    const o = { lat: 34, lon: -84 };
    const p = lapPath(trace([34.001, 0, 34], [-84, 0, -83.999]), o);
    expect(p.y[0]).toBeCloseTo(111.32, 2);
    expect(p.x[0]).toBeCloseTo(0, 6);
    expect(Number.isNaN(p.x[1]) && Number.isNaN(p.y[1])).toBe(true);
    expect(p.x[2]).toBeCloseTo(111.32 * Math.cos((34 * Math.PI) / 180), 2);
  });
});

describe("the paths", () => {
  it("draw a gap in a lap as a gap", () => {
    const p = lapAt(0);
    expect(loopPath(p).match(/M/g)?.length).toBe(1);
    p.x[50] = NaN;
    expect(loopPath(p).match(/M/g)?.length).toBe(2);
    // A curve through the points, a step at a time, round the end of the lap.
    expect(spanPath(p, N - 2, N + 2).match(/C/g)?.length).toBe(4);
  });

  it("leave out what the line check could not place, and stop at a cut", () => {
    const o = { lat: 34, lon: -84 };
    const t = { ...trace([34.001, 34.002, 34.003, 34.004], [-84, -84, -84, -84]), line_faults: [1, 0, 4, 2] } as Trace;
    const p = lapPath(t, o);
    // No fix and held: not drawn. The cut point itself is measured.
    expect(Number.isNaN(p.x[0]) && Number.isNaN(p.x[3])).toBe(true);
    expect(p.y[2]).toBeCloseTo(333.96, 1);
    expect(p.cut).toEqual([false, false, true, false]);
    // Marks of another length are not this lap's: read as none.
    expect(lapPath({ ...t, line_faults: [1] } as Trace, o).cut).toBeUndefined();
  });

  it("break a line at a cut, and bridge it apart", () => {
    const p = lapAt(0);
    p.cut = new Array(N).fill(false);
    p.cut[100] = true;
    // One piece from 101 round to 100, and no step drawn from 100 to 101.
    const d = loopPath(p);
    expect(d.match(/M/g)?.length).toBe(2);
    expect(d.match(/C/g)?.length).toBe(N - 1);
    expect(spanPath(p, 98, 103).match(/M/g)?.length).toBe(2);
    expect(spanPath(p, 101, 103).match(/M/g)?.length).toBe(1);
    // A lone cut is bridged by a straight line: the way across is not known.
    const f2 = (v: number) => (Math.round(v * 100) / 100).toString();
    expect(cutBridges(p)).toBe(`M${f2(p.x[100])} ${f2(p.y[100])}L${f2(p.x[101])} ${f2(p.y[101])}`);
    // The step round the end of the lap: the loop does not close.
    p.cut[100] = false;
    p.cut[N - 1] = true;
    expect(loopPath(p).match(/C/g)?.length).toBe(N - 1);
    expect(cutBridges(lapAt(0))).toBe("");
  });

  it("draw a spin's join dashed, as one curve, and never in the solid line", () => {
    const o = { lat: 34, lon: -84 };
    const n = 12;
    // A quarter circle, 40 m round, with points 4 to 7 joined by the check.
    const lat = Array.from({ length: n }, (_, i) => 34 + (40 * Math.sin((i * Math.PI) / 2 / (n - 1))) / 111320);
    const kx = 111320 * Math.cos((34 * Math.PI) / 180);
    const lon = Array.from({ length: n }, (_, i) => -84 + (40 * (1 - Math.cos((i * Math.PI) / 2 / (n - 1)))) / kx);
    const faults = new Array(n).fill(0);
    for (let i = 4; i <= 7; i++) faults[i] = 5;
    const p = lapPath({ ...trace(lat, lon), line_faults: faults } as Trace, o);
    // Every step from 3 (the last point before) to 8 (the first after).
    expect(p.cut?.map((c, i) => (c ? i : -1)).filter((i) => i >= 0)).toEqual([3, 4, 5, 6, 7]);
    expect(p.moved?.map((m, i) => (m ? i : -1)).filter((i) => i >= 0)).toEqual([4, 5, 6, 7]);
    // The solid line has nothing between 3 and 8 but lone points.
    const solid = spanPath(p, 0, n - 1);
    expect(solid.match(/C/g)?.length).toBe(3 + 3);
    // The dashed join: one piece, a curve through the five steps.
    const dashed = cutBridges(p);
    expect(dashed.match(/M/g)?.length).toBe(1);
    expect(dashed.match(/C/g)?.length).toBe(5);
  });

  it("ease a lap stored at single precision off its staircase, within the rounding", () => {
    // A 30 m circle, 2 m apart, rounded to 32-bit floats as laps were stored
    // until 2026-12-11.
    const o = { lat: 34, lon: -84 };
    const kx = 111320 * Math.cos((34 * Math.PI) / 180);
    const n = 94;
    const true_ = Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n;
      return [30 * Math.cos(a), 30 * Math.sin(a)];
    });
    const lat = true_.map(([, y]) => Math.fround(34.0005 + y / 111320));
    const lon = true_.map(([x]) => Math.fround(-84.0005 + x / kx));
    const p = lapPath(trace(lat, lon), o);
    const gy = 2 ** (Math.floor(Math.log2(34)) - 23) * 111320;
    const gx = 2 ** (Math.floor(Math.log2(84)) - 23) * kx;
    let rawErr = 0;
    let easedErr = 0;
    for (let i = 0; i < n; i++) {
      const rx = (lon[i] - o.lon) * kx;
      const ry = (lat[i] - o.lat) * 111320;
      // Never further than half a grid step from where the file has it.
      expect(Math.abs(p.x[i] - rx)).toBeLessThanOrEqual(gx / 2 + 1e-9);
      expect(Math.abs(p.y[i] - ry)).toBeLessThanOrEqual(gy / 2 + 1e-9);
      // And closer, on the whole, to the circle the car drove.
      const cx = (-84.0005 - o.lon) * kx;
      const cy = (34.0005 - o.lat) * 111320;
      rawErr += Math.abs(Math.hypot(rx - cx, ry - cy) - 30);
      easedErr += Math.abs(Math.hypot(p.x[i] - cx, p.y[i] - cy) - 30);
    }
    expect(easedErr).toBeLessThan(rawErr * 0.7);
    // A lap at full precision is drawn where it is.
    const full = lapPath(trace(true_.map(([, y]) => 34.0005 + y / 111320 + 1e-9), true_.map(([x]) => -84.0005 + x / kx + 1e-9)), o);
    expect(full.x[5]).toBeCloseTo((true_[5][0] / kx + 1e-9 - 0.0005) * kx, 6);
  });

  it("fill the road one piece per grid step", () => {
    const road = ring();
    expect(ribbonPath(road.leftX, road.leftY, road.rightX, road.rightY).match(/Z/g)?.length).toBe(N);
  });

  it("split an edge into reached and assumed runs that meet", () => {
    const road = ring();
    const reached = edgeRuns(road.leftX, road.leftY, road.reachedLeft, true);
    const assumed = edgeRuns(road.leftX, road.leftY, road.reachedLeft, false);
    // Four reached stretches of 30 and four assumed ones of 70.
    expect(reached.match(/M/g)?.length).toBe(4);
    expect(assumed.match(/M/g)?.length).toBe(4);
    // Each reached run is 30 samples and runs on to the next one's first.
    expect(reached.split("M")[1].match(/C/g)?.length).toBe(30);
    // An edge of one kind all round is one closed line.
    expect(edgeRuns(road.rightX, road.rightY, road.reachedRight, false).match(/M/g)?.length).toBe(1);
    expect(edgeRuns(road.rightX, road.rightY, road.reachedRight, true)).toBe(loopPath({ x: [], y: [] }));
  });
});

describe("across the road", () => {
  it("finds the middle, the way across and the half-width", () => {
    const f = frameAt(ring(), 0);
    expect(f.cx).toBeCloseTo(R, 9);
    expect(f.ux).toBeCloseTo(-1, 9);
    expect(f.half).toBeCloseTo(HALF, 9);
  });

  it("reads where each car was, from the driver's seat", () => {
    const laps = [lapAt(1), lapAt(-2), lapAt(3.5)];
    const s = sectionAt(ring(), 10, laps, lapAt(0.5), lapAt(-4));
    expect(s.width).toBeCloseTo(12, 9);
    expect(s.reachedLeft).toBe(true);
    expect(s.reachedRight).toBe(false);
    expect(s.widestLeft).toBeCloseTo(3.5, 6);
    expect(s.widestRight).toBeCloseTo(-2, 6);
    expect(s.a).toBeCloseTo(0.5, 6);
    expect(s.b).toBeCloseTo(-4, 6);
  });

  it("never reads a point the line check moved as where a car was", () => {
    const moved = lapAt(3.5);
    moved.moved = new Array(N).fill(false);
    moved.moved[10] = true;
    const s = sectionAt(ring(), 10, [lapAt(1), lapAt(-2), moved], lapAt(0.5), moved);
    expect(s.widestLeft).toBeCloseTo(1, 6);
    expect(s.laps).toHaveLength(2);
    expect(s.b).toBeNull();
    expect(sectionAt(ring(), 11, [moved], null, moved).b).toBeCloseTo(3.5, 6);
  });

  it("draws the band the laps ran in, a car wide, and never off the road", () => {
    const laps = [-2, -1, 0, 1, 2, 5.5].map(lapAt);
    const band = grooveBand(ring(), laps)!;
    const r = (x: number, y: number) => Math.hypot(x, y);
    // Left of travel is inward here: the band's left side is the smaller radius.
    const left = R - r(band.lx[0], band.ly[0]);
    const right = R - r(band.rx[0], band.ry[0]);
    // 90th percentile of the six (2 + 0.5 * 3.5 = 3.75) plus a half-width.
    expect(left).toBeCloseTo(3.75 + CAR_HALF_WIDTH_M, 1);
    expect(right).toBeCloseTo(-1.5 - CAR_HALF_WIDTH_M, 1);
    const wide = grooveBand(ring(), [lapAt(5.9), lapAt(5.9)])!;
    expect(R - r(wide.lx[0], wide.ly[0])).toBeLessThanOrEqual(HALF + 1e-9);
    expect(grooveBand(ring(), [])).toBeNull();
  });

  it("puts a corner's number on the outside of the bend", () => {
    const a = labelAnchor(ring(), 0);
    expect(Math.hypot(a.x, a.y)).toBeCloseTo(R + HALF, 6);
    expect(a.dx).toBeCloseTo(1, 6);
  });

  it("frames a corner with some road either side, across the line", () => {
    const c = { id: 1, start_pct: 0.95, apex_pct: 0.0, end_pct: 0.05 } as Corner;
    const idx = cornerIndices(c, 100, { pad: 0.3, min: 2 });
    expect(idx[0]).toBe(92);
    expect(idx[idx.length - 1]).toBe(8);
    expect(idx.length).toBe(17);
  });

  it("keeps a long corner's frame to the bend round its apex", () => {
    // Road Atlanta's first detected corner, before the esses were split:
    // 19% of a 4 km lap from the first braking to the last exit.
    const c = { id: 1, start_pct: 0.0795, apex_pct: 0.2035, end_pct: 0.2695 } as Corner;
    const whole = cornerSpan(c, 1000);
    expect(whole.to - whole.from).toBeGreaterThan(190);
    const ds = 4;
    const kept = cornerSpan(c, 1000, { ds, min: 0, pad: 0 });
    // 220 m before the apex (55 samples) and 160 m after (40), inside the corner.
    expect(kept.from).toBe(204 - 55);
    expect(kept.to).toBe(204 + 40);
    expect([kept.lo, kept.hi]).toEqual([204 - 55, 204 + 40]);
    // A short corner is framed whole: the caps only shorten.
    const short = { id: 2, start_pct: 0.5, apex_pct: 0.52, end_pct: 0.55 } as Corner;
    expect(cornerSpan(short, 1000, { ds })).toEqual(cornerSpan(short, 1000));
    expect(cornerSpan(short, 1000)).toMatchObject({ lo: 500, hi: 550 });
  });
});

describe("the car", () => {
  it("sits between samples at a fraction of the lap and points along the line", () => {
    const p: Path = { x: Array.from({ length: 10 }, (_, i) => i * 10), y: new Array(10).fill(5) };
    // Sample i is the middle of its slice: 0.3 of the lap is sample 2.5.
    const pose = poseAt(p, 0.3)!;
    expect(pose.x).toBeCloseTo(25, 9);
    expect(pose.y).toBe(5);
    expect(pose.heading).toBeCloseTo(0, 9);
    p.x[2] = NaN;
    expect(poseAt(p, 0.3)).toBeNull();
  });

  it("is read round the loop past either end of the lap", () => {
    const p = lapAt(0);
    const a = poseAtIndex(p, 10.25)!;
    const b = poseAtIndex(p, 10.25 + N)!;
    const c = poseAtIndex(p, 10.25 - N)!;
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(c.y).toBeCloseTo(a.y, 9);
    // Anticlockwise round the ring: at angle θ the car points θ + 90°.
    const th = (2 * Math.PI * 10.25) / N;
    expect(Math.hypot(a.x, a.y)).toBeCloseTo(R, 1);
    expect(Math.cos(a.heading - (th + Math.PI / 2))).toBeCloseTo(1, 3);
  });

  it("follows the road's heading smoothly between samples", () => {
    const road = ring();
    const h = (f: number) => roadHeading(road, f);
    // Round the ring the heading turns 2π/N a sample, evenly.
    const step = (2 * Math.PI) / N;
    for (const f of [0, 0.5, 7.3, N - 0.4]) {
      const d = h(f + 0.1) - h(f);
      expect(d - 2 * Math.PI * Math.round(d / (2 * Math.PI))).toBeCloseTo(0.1 * step, 6);
    }
  });
});

describe("a lap's clock", () => {
  // Ten samples, a second apart, then two seconds back to the line.
  const clock = Array.from({ length: 10 }, (_, i) => i);
  const T = 11;

  it("reads between samples and on over the line into the lap again", () => {
    expect(clockAt(clock, T, 3.5)).toBeCloseTo(3.5, 12);
    // From the last sample back to sample 0 the clock runs on to T.
    expect(clockAt(clock, T, 9.5)).toBeCloseTo(10, 12);
    expect(clockAt(clock, T, 12.25)).toBeCloseTo(T + 2.25, 12);
    expect(clockAt(clock, T, -1)).toBeCloseTo(9 - T, 12);
  });

  it("finds where the lap is at a time, the other way round", () => {
    for (const u of [0, 0.4, 3.5, 8.99, 9.5, 13.2, 27.7, -2.5]) {
      expect(clockIndex(clock, T, clockAt(clock, T, u))).toBeCloseTo(u, 9);
    }
  });

  it("holds still where the car stood still", () => {
    const stopped = [0, 1, 2, 2, 2, 3];
    expect(clockIndex(stopped, 4, 2)).toBeGreaterThanOrEqual(2);
    expect(clockIndex(stopped, 4, 2)).toBeLessThanOrEqual(4);
    expect(clockIndex(stopped, 4, 2.5)).toBeCloseTo(4.5, 9);
  });
});

describe("a replay", () => {
  // Lap B: a second a sample. Lap A: quicker everywhere, 0.8 s a sample.
  const n = 20;
  const clockB = Array.from({ length: n }, (_, i) => i);
  const clockA = Array.from({ length: n }, (_, i) => 0.8 * i);
  const TB = n;
  const TA = 0.8 * n;

  it("starts both laps level and runs each on its own clock", () => {
    let r = startRun(clockB, TB, clockA, TA, 5, 5 + n, false);
    expect(ghostIndex(r)).toBeCloseTo(5, 9);
    expect(runGap(r)).toBeCloseTo(0, 9);
    r = advanceRun(r, 4);
    // Four seconds on, lap B has done four samples and lap A five.
    expect(r.uB).toBeCloseTo(9, 9);
    expect(ghostIndex(r)).toBeCloseTo(10, 9);
    // Lap A did those four samples in 3.2 s: lap B is 0.8 s behind.
    expect(runGap(r)).toBeCloseTo(0.8, 9);
  });

  it("carries on over the line and stops a lap on", () => {
    let r = startRun(clockB, TB, clockA, TA, 15, 15 + n, false);
    r = advanceRun(r, 10);
    expect(r.uB).toBeCloseTo(25, 9);
    expect(r.playing).toBe(true);
    r = advanceRun(r, 30);
    expect(r.uB).toBe(15 + n);
    expect(r.playing).toBe(false);
    // Lap A got there first and waits at the end.
    expect(ghostIndex(r)).toBe(15 + n);
    expect(runGap(r)).toBeCloseTo(n - 0.8 * n, 9);
  });

  it("goes round a corner again and again", () => {
    let r = startRun(clockB, TB, clockA, TA, -3, 4, true);
    r = advanceRun(r, 6.5);
    expect(r.uB).toBeCloseTo(3.5, 9);
    r = advanceRun(r, 1);
    expect(r.uB).toBe(-3);
    expect(r.tau).toBe(0);
    expect(r.playing).toBe(true);
  });

  it("runs lap B alone without a lap A", () => {
    const r = advanceRun(startRun(clockB, TB, null, 0, 0, n, false), 3);
    expect(r.uB).toBeCloseTo(3, 9);
    expect(ghostIndex(r)).toBeNull();
    expect(runGap(r)).toBeNull();
  });
});

describe("the camera", () => {
  const W = 400;
  const H = 300;
  const cam: Cam = { cx: 50, cy: -20, s: 2.5, rot: 0.7 };

  it("goes from world to screen and back", () => {
    const [sx, sy] = toScreen(cam, W, H, 80, 15);
    const [x, y] = toWorld(cam, W, H, sx, sy);
    expect(x).toBeCloseTo(80, 9);
    expect(y).toBeCloseTo(15, 9);
  });

  it("draws with the same matrix the pointer is read with", () => {
    const [a, b, c, d, e, f] = camMatrix(cam, W, H);
    const [sx, sy] = toScreen(cam, W, H, 80, 15);
    expect(a * 80 + c * 15 + e).toBeCloseTo(sx, 9);
    expect(b * 80 + d * 15 + f).toBeCloseTo(sy, 9);
  });

  it("keeps the point under the pointer there when it zooms", () => {
    const [x, y] = toWorld(cam, W, H, 120, 70);
    const z = zoomAt(cam, W, H, 120, 70, 1.8);
    expect(z.s).toBeCloseTo(4.5, 9);
    const [sx, sy] = toScreen(z, W, H, x, y);
    expect(sx).toBeCloseTo(120, 9);
    expect(sy).toBeCloseTo(70, 9);
  });

  it("moves the world with a drag", () => {
    const [x, y] = toWorld(cam, W, H, 100, 100);
    const [sx, sy] = toScreen(panBy(cam, 30, -12), W, H, x, y);
    expect(sx).toBeCloseTo(130, 9);
    expect(sy).toBeCloseTo(88, 9);
  });

  it("fits what it is given inside the panel", () => {
    const f = fitCam([0, 100, 40], [0, 50, 10], W, H, 20)!;
    for (const [x, y] of [
      [0, 0],
      [100, 50],
    ]) {
      const [sx, sy] = toScreen(f, W, H, x, y);
      expect(sx).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(sx).toBeLessThanOrEqual(W - 20 + 1e-9);
      expect(sy).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(sy).toBeLessThanOrEqual(H - 20 + 1e-9);
    }
    // North is up.
    expect(toScreen(f, W, H, 0, 50)[1]).toBeLessThan(toScreen(f, W, H, 0, 0)[1]);
    expect(fitCam([NaN], [NaN], W, H, 20)).toBeNull();
  });

  it("turns a long, thin shape to fill a wide panel, and leaves a round one north up", () => {
    // A strip 400 m north-south and 60 m across, in a panel twice as wide as tall.
    const xs = [0, 60, 60, 0];
    const ys = [0, 0, 400, 400];
    const f = fitTurned(xs, ys, W, H, 20)!;
    expect(f.s).toBeGreaterThan(fitCam(xs, ys, W, H, 20)!.s * 1.15);
    // A thin shape fits largest along the panel's diagonal, not across it.
    expect(Math.abs(f.rot)).toBeGreaterThan(0.5);
    for (let k = 0; k < 4; k++) {
      const [sx, sy] = toScreen(f, W, H, xs[k], ys[k]);
      expect(sx).toBeGreaterThanOrEqual(20 - 1e-6);
      expect(sx).toBeLessThanOrEqual(W - 20 + 1e-6);
      expect(sy).toBeGreaterThanOrEqual(20 - 1e-6);
      expect(sy).toBeLessThanOrEqual(H - 20 + 1e-6);
    }
    const ring = Array.from({ length: 72 }, (_, i) => (2 * Math.PI * i) / 72);
    const r = fitTurned(
      ring.map((a) => 100 * Math.cos(a)),
      ring.map((a) => 100 * Math.sin(a)),
      W,
      H,
      20,
    )!;
    expect(r.rot).toBe(0);
  });

  it("follows the car with the road ahead above it and its left on the left", () => {
    const heading = 2.1;
    const f = followCam(10, 20, heading, 150, H);
    const [cx, cy] = toScreen(f, W, H, 10, 20);
    expect(cx).toBeCloseTo(W / 2, 6);
    expect(cy).toBeCloseTo(H * 0.68, 6);
    const [ax, ay] = toScreen(f, W, H, 10 + 30 * Math.cos(heading), 20 + 30 * Math.sin(heading));
    expect(ax).toBeCloseTo(W / 2, 6);
    expect(ay).toBeLessThan(cy);
    const [lx] = toScreen(f, W, H, 10 - 5 * Math.sin(heading), 20 + 5 * Math.cos(heading));
    expect(lx).toBeLessThan(cx);
  });

  it("measures itself with a round length", () => {
    expect(scaleBar(1)).toEqual({ m: 100, px: 100 });
    expect(scaleBar(3).m).toBe(20);
    expect(scaleBar(0.2).m).toBe(500);
  });
});

describe("what was under the car", () => {
  const { road: ROAD, paint: PAINT, kerb: KERB } = SURFACE;
  /** Road all round, with [from, to, code] runs over it (indices wrap). */
  const codes = (...runs: [number, number, number][]) => {
    const a = new Array<number>(N).fill(ROAD);
    for (const [from, to, c] of runs) for (let i = from; i <= to; i++) a[((i % N) + N) % N] = c;
    return a;
  };
  /** How far left of the ring's middle a point is, and where round it. */
  const leftOf = (x: number, y: number) => R - Math.hypot(x, y);
  const indexOf = (x: number, y: number) => {
    const a = (Math.atan2(y, x) / (2 * Math.PI)) * N;
    return a < 0 ? a + N : a;
  };

  it("draws a kerb where the middle of a car rode one, on its side, at the laps' middle offset", () => {
    const m = surfaceMarks(ring(), [
      { path: lapAt(4.5), surface: codes([40, 49, KERB]) },
      { path: lapAt(5.5), surface: codes([43, 46, KERB]) },
      { path: lapAt(0), surface: codes() },
    ]);
    expect(m.laps).toBe(3);
    expect(m.kerbs).toHaveLength(1);
    const k = m.kerbs[0];
    expect(k.side).toBe(1);
    // Grid points 40 to 49, and half a point past each end: each point
    // stands for its slice of the lap.
    expect(k.x).toHaveLength(12);
    expect(indexOf(k.x[0], k.y[0])).toBeCloseTo(39.5, 6);
    expect(indexOf(k.x[11], k.y[11])).toBeCloseTo(49.5, 6);
    // One lap on it at 40: its own offset. Both at 43: the middle of the two.
    expect(leftOf(k.x[1], k.y[1])).toBeCloseTo(4.5, 6);
    expect(leftOf(k.x[4], k.y[4])).toBeCloseTo(5, 6);
  });

  it("joins a kerb across a short gap, reading it between the two sides, and splits it at a long one", () => {
    const m = surfaceMarks(ring(), [
      { path: lapAt(-4), surface: codes([100, 104, KERB], [200, 203, KERB]) },
      { path: lapAt(-5), surface: codes([107, 110, KERB], [207, 209, KERB]) },
    ]);
    expect(m.kerbs.map((k) => k.side)).toEqual([-1, -1, -1]);
    const joined = m.kerbs.find((k) => Math.abs(indexOf(k.x[0], k.y[0]) - 99.5) < 1e-6)!;
    // 100 to 110 is one kerb, 13 points with the half points at the ends.
    expect(joined.x).toHaveLength(13);
    // In the gap, 105 and 106, between -4 m at 104 and -5 m at 107.
    expect(leftOf(joined.x[6], joined.y[6])).toBeCloseTo(-4 - 1 / 3, 6);
    expect(leftOf(joined.x[7], joined.y[7])).toBeCloseTo(-4 - 2 / 3, 6);
    // 200 to 203 and 207 to 209: three points missing is two kerbs.
    const starts = m.kerbs.map((k) => Math.round(indexOf(k.x[0], k.y[0]) * 2) / 2).sort((a, b) => a - b);
    expect(starts).toEqual([99.5, 199.5, 206.5]);
  });

  it("keeps a kerb over the start line in one piece", () => {
    const m = surfaceMarks(ring(), [{ path: lapAt(5), surface: codes([N - 5, N + 3, KERB]) }]);
    expect(m.kerbs).toHaveLength(1);
    expect(m.kerbs[0].x).toHaveLength(11);
    expect(indexOf(m.kerbs[0].x[0], m.kerbs[0].y[0])).toBeCloseTo(N - 5.5, 6);
    expect(indexOf(m.kerbs[0].x[10], m.kerbs[0].y[10])).toBeCloseTo(3.5, 6);
  });

  it("closes a kerb that runs the whole way round on itself", () => {
    const m = surfaceMarks(ring(), [{ path: lapAt(5), surface: codes([0, N - 1, KERB]) }]);
    expect(m.kerbs).toHaveLength(1);
    const k = m.kerbs[0];
    expect(k.x).toHaveLength(N + 1);
    expect(k.x[N]).toBeCloseTo(k.x[0], 9);
    expect(k.y[N]).toBeCloseTo(k.y[0], 9);
  });

  it("leaves out a kerb under a car in the middle of the road: it could be either side", () => {
    const m = surfaceMarks(ring(), [{ path: lapAt(1), surface: codes([40, 60, KERB]) }]);
    expect(m.kerbs).toEqual([]);
  });

  it("marks the white line where a car's middle crossed it near an edge, not the start line or paint mid-road", () => {
    const m = surfaceMarks(ring(), [
      { path: lapAt(5), surface: codes([50, 50, PAINT], [1, 1, PAINT]) },
      { path: lapAt(-4), surface: codes([80, 80, PAINT]) },
      { path: lapAt(0), surface: codes([60, 60, PAINT]) },
    ]);
    expect(m.paint).toHaveLength(2);
    const [inside, outside] = m.paint;
    expect(inside.side).toBe(1);
    expect(inside.lap).toBeNull();
    expect(inside.x).toBeCloseTo(lapAt(5).x[50], 9);
    expect(inside.y).toBeCloseTo(lapAt(5).y[50], 9);
    expect(outside.side).toBe(-1);
    expect(indexOf(outside.x, outside.y)).toBeCloseTo(80, 6);
  });

  it("reads only laps that carry a reading for every grid point, and counts them", () => {
    const m = surfaceMarks(ring(), [
      { path: lapAt(5) },
      { path: lapAt(5), surface: codes([40, 49, KERB]).slice(1) },
      { path: lapAt(5), surface: codes() },
    ]);
    expect(m.laps).toBe(1);
    expect(m.kerbs).toEqual([]);
    expect(m.paint).toEqual([]);
  });

  it("puts a trip off the track on that lap's own line, where it began", () => {
    const origin = { lat: 10, lon: 20 };
    // North along a line, 1.1132 m a grid point.
    const lat = Array.from({ length: N }, (_, i) => 10 + i * 1e-5);
    const lon = new Array<number>(N).fill(20);
    const lap3 = { ...trace(lat, lon), lap_number: 3 } as Trace;
    const marks = excursionMarks(
      [
        { lap: 3, start_pct: (120 + 0.5) / N, duration_ms: 850, surface: "grass" },
        { lap: 3, start_pct: (300 + 0.5) / N, duration_ms: 120 },
      ],
      { 3: lap3 },
      new Set([3]),
      origin,
    );
    expect(marks).toHaveLength(2);
    expect(marks[0]).toMatchObject({ lap: 3, surface: "grass", ms: 850 });
    expect(marks[0].x).toBeCloseTo(0, 6);
    expect(marks[0].y).toBeCloseTo(120 * 1e-5 * 111320, 6);
    expect(marks[1].surface).toBeNull();
    expect(marks[1].y).toBeCloseTo(300 * 1e-5 * 111320, 6);
  });

  it("leaves out a lap with no time, a lap with no line, and a trip with no place", () => {
    const origin = { lat: 10, lon: 20 };
    const lat = Array.from({ length: N }, (_, i) => 10 + i * 1e-5);
    const lap = trace(lat, new Array<number>(N).fill(20));
    const marks = excursionMarks(
      [
        { lap: 36, start_pct: 0.5, duration_ms: 295_000, surface: "grass" },
        { lap: 5, start_pct: 0.5, duration_ms: 400 },
        { lap: 3, start_pct: Number.NaN, duration_ms: 400 },
      ],
      { 3: lap, 36: lap },
      new Set([3, 5]),
      origin,
    );
    expect(marks).toEqual([]);
  });
});

describe("marks on the map", () => {
  it("draws points as dots, leaving out any with no position", () => {
    expect(dotsPath([{ x: 1.234, y: -5 }, { x: Number.NaN, y: 1 }, { x: 3, y: 4 }])).toBe("M1.23 -5h0M3 4h0");
    expect(dotsPath([])).toBe("");
  });

  it("gathers the ones that would sit on one another", () => {
    const pts = [
      { sx: 0, sy: 0 },
      { sx: 100, sy: 0 },
      { sx: 5, sy: 3 },
      { sx: 104, sy: 0 },
      { sx: 50, sy: 50 },
    ];
    expect(clusterMarks(pts, 9)).toEqual([[0, 2], [1, 3], [4]]);
    expect(clusterMarks(pts, 2)).toEqual([[0], [1], [2], [3], [4]]);
  });

  it("shows each lap of a group in turn, from the one after the lap shown", () => {
    expect(nextLap([4, 9, 17], null)).toBe(4);
    expect(nextLap([4, 9, 17], 4)).toBe(9);
    expect(nextLap([4, 9, 17], 17)).toBe(4);
    expect(nextLap([4, 9, 17], 12)).toBe(4);
  });

  it("says which lap crossed the white line", () => {
    const codes = new Array<number>(N).fill(SURFACE.road);
    codes[50] = SURFACE.paint;
    const m = surfaceMarks(ring(), [{ lap: 7, path: lapAt(5), surface: codes }]);
    expect(m.paint.map((p) => p.lap)).toEqual([7]);
  });
});
