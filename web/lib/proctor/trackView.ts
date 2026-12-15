/* The Track panel's arithmetic (2026-12-15): the frame the road and the laps
 * are drawn in, the paths that draw them, the camera that frames them, and
 * the road's cross-section at the cursor. Pure, so it is tested
 * (trackView.test.ts); the panel is components/proctor/lap/TrackPanel.tsx and
 * the road itself is lib/proctor/road.ts.
 *
 * World coordinates are metres east (x) and north (y) of the frame's origin.
 * The camera puts them on screen: `s` pixels per metre, centred on (cx, cy),
 * turned by `rot` radians (0 is north up). */

import { CAR_HALF_WIDTH_M, gaussRing, type Road } from "@/lib/proctor/road";
import { indexAt } from "@/lib/proctor/scrub";
import type { Corner, Trace } from "@/lib/proctor/types";

const M_PER_DEG = 111320;

export interface Origin {
  lat: number;
  lon: number;
}

/** A lap's positions in the frame, metres; NaN where it has none. */
export interface Path {
  x: number[];
  y: number[];
}

const finite = (v: number) => Number.isFinite(v) && v !== 0;

/** The frame: the parser's own when it wrote one (the track-width payload's
 *  origin, which the other maps share), else the stored boundary's, else the
 *  first position any of these laps has. Null when none has a position. */
export function roadOrigin(own: Origin | null | undefined, boundary: Origin | null | undefined, laps: Trace[]): Origin | null {
  if (own && finite(own.lat) && finite(own.lon)) return own;
  if (boundary && finite(boundary.lat) && finite(boundary.lon)) return boundary;
  for (const t of laps) {
    for (let i = 0; i < Math.min(t.lat_gps.length, t.lon_gps.length); i++) {
      if (finite(t.lat_gps[i]) && finite(t.lon_gps[i])) return { lat: t.lat_gps[i], lon: t.lon_gps[i] };
    }
  }
  return null;
}

/** A lap's positions in the frame. A dropout (0, 0 or not finite) is NaN, so
 *  it draws as a gap, never as a line to the origin. */
export function lapPath(t: Trace, origin: Origin): Path {
  const kx = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);
  const n = Math.min(t.lat_gps.length, t.lon_gps.length);
  const x = new Array<number>(n);
  const y = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const la = t.lat_gps[i];
    const lo = t.lon_gps[i];
    const ok = finite(la) && finite(lo);
    x[i] = ok ? (lo - origin.lon) * kx : NaN;
    y[i] = ok ? (la - origin.lat) * M_PER_DEG : NaN;
  }
  return { x, y };
}

const f2 = (v: number) => (Math.round(v * 100) / 100).toString();

/** A closed line round the lap as one path; a gap in it starts a new piece. */
export function loopPath(p: Path): string {
  const n = p.x.length;
  let d = "";
  let open = false;
  for (let k = 0; k <= n; k++) {
    const i = k % n;
    const x = p.x[i];
    const y = p.y[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      open = false;
      continue;
    }
    d += `${open ? "L" : "M"}${f2(x)} ${f2(y)}`;
    open = true;
  }
  return d;
}

/** Part of a line, samples `from` to `to` inclusive, unwrapped round the
 *  lap (to may pass n). */
export function spanPath(p: Path, from: number, to: number): string {
  const n = p.x.length;
  let d = "";
  let open = false;
  for (let k = from; k <= to; k++) {
    const i = ((k % n) + n) % n;
    const x = p.x[i];
    const y = p.y[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      open = false;
      continue;
    }
    d += `${open ? "L" : "M"}${f2(x)} ${f2(y)}`;
    open = true;
  }
  return d;
}

/** The road's surface: one quadrilateral per grid step between the edges,
 *  all in one path. Filled nonzero, it is right even where a circuit
 *  crosses itself, which a single outline filled even-odd is not. */
export function ribbonPath(lx: number[], ly: number[], rx: number[], ry: number[]): string {
  const n = lx.length;
  let d = "";
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const pts = [lx[i], ly[i], lx[j], ly[j], rx[j], ry[j], rx[i], ry[i]];
    if (!pts.every(Number.isFinite)) continue;
    d += `M${f2(pts[0])} ${f2(pts[1])}L${f2(pts[2])} ${f2(pts[3])}L${f2(pts[4])} ${f2(pts[5])}L${f2(pts[6])} ${f2(pts[7])}Z`;
  }
  return d;
}

/** The stretches of an edge where `flags` is `want`, as one path. Each
 *  stretch runs on to the first point of the next, so a reached run and an
 *  assumed one meet without a gap between them. */
export function edgeRuns(x: number[], y: number[], flags: boolean[], want: boolean): string {
  const n = x.length;
  if (n === 0) return "";
  if (flags.every((f) => f === want)) return loopPath({ x, y });
  // Start where the flag changes, so no run is cut in two at sample 0.
  let s = 0;
  while (s < n && flags[s] === flags[(s - 1 + n) % n]) s++;
  let d = "";
  for (let k = 0; k < n; ) {
    const i = (s + k) % n;
    if (flags[i] !== want) {
      k++;
      continue;
    }
    let len = 0;
    while (len < n - k && flags[(i + len) % n] === want) len++;
    d += spanPath({ x, y }, i, i + len);
    k += len;
  }
  return d;
}

/** The band the clean laps ran in: at each grid point the middle 80% of
 *  their cars (10th to 90th percentile of where their centres were across
 *  the road, plus a car's half-width either side), lightly smoothed. Null
 *  without laps. */
export function grooveBand(road: Road, laps: Path[]): { lx: number[]; ly: number[]; rx: number[]; ry: number[] } | null {
  const n = road.n;
  if (laps.length === 0) return null;
  const hiO = new Array<number>(n).fill(NaN);
  const loO = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const { cx, cy, ux, uy } = frameAt(road, i);
    const o: number[] = [];
    for (const p of laps) {
      const x = p.x[i];
      const y = p.y[i];
      if (Number.isFinite(x) && Number.isFinite(y)) o.push((x - cx) * ux + (y - cy) * uy);
    }
    if (o.length === 0) continue;
    o.sort((a, b) => a - b);
    hiO[i] = quantile(o, 0.9) + CAR_HALF_WIDTH_M;
    loO[i] = quantile(o, 0.1) - CAR_HALF_WIDTH_M;
  }
  const hi = gaussRing(hiO, 1.5);
  const lo = gaussRing(loO, 1.5);
  const lx: number[] = [];
  const ly: number[] = [];
  const rx: number[] = [];
  const ry: number[] = [];
  for (let i = 0; i < n; i++) {
    const { cx, cy, ux, uy, half } = frameAt(road, i);
    // Never drawn off the road: the band is where the laps ran on it.
    const a = Math.min(hi[i], half);
    const b = Math.max(lo[i], -half);
    lx.push(cx + a * ux);
    ly.push(cy + a * uy);
    rx.push(cx + b * ux);
    ry.push(cy + b * uy);
  }
  return { lx, ly, rx, ry };
}

/** The road's cross-section at grid point i: its middle, the unit vector
 *  across it (pointing left of travel) and its half-width. */
export function frameAt(road: Road, i: number): { cx: number; cy: number; ux: number; uy: number; half: number } {
  const dx = road.leftX[i] - road.rightX[i];
  const dy = road.leftY[i] - road.rightY[i];
  const w = Math.hypot(dx, dy) || 1;
  return { cx: road.centreX[i], cy: road.centreY[i], ux: dx / w, uy: dy / w, half: w / 2 };
}

/** The value at fraction q of sorted values, read between neighbours. */
function quantile(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** What the road looks like across, at grid point i, from the driver's seat
 *  (left of travel positive, metres from the road's middle). */
export interface Section {
  width: number;
  reachedLeft: boolean;
  reachedRight: boolean;
  /** Each clean lap's car centre. */
  laps: number[];
  a: number | null;
  b: number | null;
  /** The furthest any clean lap's car centre went either way. */
  widestLeft: number | null;
  widestRight: number | null;
}

export function sectionAt(road: Road, i: number, laps: Path[], a: Path | null, b: Path | null): Section {
  const { cx, cy, ux, uy, half } = frameAt(road, i);
  const off = (p: Path | null) => {
    if (!p) return null;
    const x = p.x[i];
    const y = p.y[i];
    return Number.isFinite(x) && Number.isFinite(y) ? (x - cx) * ux + (y - cy) * uy : null;
  };
  const o = laps.map(off).filter((v): v is number => v != null);
  return {
    width: half * 2,
    reachedLeft: road.reachedLeft[i],
    reachedRight: road.reachedRight[i],
    laps: o,
    a: off(a),
    b: off(b),
    widestLeft: o.length ? Math.max(...o) : null,
    widestRight: o.length ? Math.min(...o) : null,
  };
}

/** Where a car is at a lap fraction (between samples, read between them;
 *  sample i is the middle of its slice, as scrub.ts has it) and which way it
 *  points, radians from east. Null without positions there. */
export function poseAt(p: Path, pct: number): { x: number; y: number; heading: number } | null {
  const n = p.x.length;
  if (n < 5 || !Number.isFinite(pct)) return null;
  return poseAtIndex(p, indexAt(pct, n));
}

/** The same at a fractional sample index, which may run past either end of
 *  the lap (it is read round the loop). */
export function poseAtIndex(p: Path, f: number): { x: number; y: number; heading: number } | null {
  const n = p.x.length;
  if (n < 5 || !Number.isFinite(f)) return null;
  const base = Math.floor(f);
  const t = f - base;
  const at = (k: number) => {
    const i = ((k % n) + n) % n;
    return [p.x[i], p.y[i]];
  };
  const [x0, y0] = at(base);
  const [x1, y1] = at(base + 1);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  const [ax, ay] = at(base - 2);
  const [bx, by] = at(base + 3);
  const heading = [ax, ay, bx, by].every(Number.isFinite) ? Math.atan2(by - ay, bx - ax) : Math.atan2(y1 - y0, x1 - x0);
  return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, heading };
}

/** The road's heading at a fractional sample index, radians from east: its
 *  middle line across `k` samples either side, turned smoothly from one
 *  sample to the next, so a camera that follows it does not jump each step. */
export function roadHeading(road: Road, f: number, k = 5): number {
  const n = road.n;
  const w = (i: number) => ((i % n) + n) % n;
  const at = (i: number) =>
    Math.atan2(road.centreY[w(i + k)] - road.centreY[w(i - k)], road.centreX[w(i + k)] - road.centreX[w(i - k)]);
  const base = Math.floor(f);
  const h0 = at(base);
  let d = at(base + 1) - h0;
  // The short way round.
  d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
  return h0 + d * (f - base);
}

/** Where a corner's number goes: on the outside edge of the road at the
 *  apex, with the direction away from the road there. */
export function labelAnchor(road: Road, i: number): { x: number; y: number; dx: number; dy: number } {
  const n = road.n;
  const a = (i - 4 + n) % n;
  const b = (i + 4) % n;
  // Which way the road bends here: its middle's turn from a to b.
  const turn =
    (road.centreX[i] - road.centreX[a]) * (road.centreY[b] - road.centreY[i]) -
    (road.centreY[i] - road.centreY[a]) * (road.centreX[b] - road.centreX[i]);
  const { cx, cy, ux, uy, half } = frameAt(road, i);
  // A left-hander's outside is on the right.
  const side = turn > 0 ? -1 : 1;
  return { x: cx + side * half * ux, y: cy + side * half * uy, dx: side * ux, dy: side * uy };
}

/** How a corner is framed: its stretch, widened by `pad` of its own length
 *  either side (at least `min` samples). A detected corner runs from where
 *  the speed starts to fall to where it has come back, which through a run
 *  of bends, or out onto a long straight, can be most of a kilometre. Given
 *  the metres per sample (`ds`), the frame keeps to `before` metres ahead of
 *  the apex and `after` past it, so the bend itself fills the view. */
export interface CornerFrame {
  pad?: number;
  min?: number;
  ds?: number;
  before?: number;
  after?: number;
}

/** A corner's frame as unwrapped grid indices: `from` may be below 0 and
 *  `to` past n where it crosses the line. `lo` and `hi` are the stretch
 *  before the padding. */
export function cornerSpan(c: Corner, n: number, o: CornerFrame = {}): { from: number; to: number; lo: number; hi: number } {
  const { pad = 0.3, min = 12, ds, before = 220, after = 160 } = o;
  const at = (pct: number) => Math.round((((pct % 1) + 1) % 1) * n) % n;
  const s = at(c.start_pct);
  let e = at(c.end_pct);
  if (e < s) e += n;
  let a = at(c.apex_pct);
  if (a < s) a += n;
  if (a > e) a = e;
  let lo = s;
  let hi = e;
  if (ds != null && ds > 0) {
    lo = Math.max(s, a - Math.round(before / ds));
    hi = Math.min(e, a + Math.round(after / ds));
  }
  const grow = Math.max(min, Math.round((hi - lo) * pad));
  return { from: lo - grow, to: hi + grow, lo, hi };
}

/** A corner's frame as grid indices in order, round the lap. */
export function cornerIndices(c: Corner, n: number, o: CornerFrame = {}): number[] {
  const { from, to } = cornerSpan(c, n, o);
  const out: number[] = [];
  for (let k = from; k <= to; k++) out.push(((k % n) + n) % n);
  return out;
}

// ─── a lap's clock ──────────────────────────────────────────────────────────

/* A lap's clock (ledger.elapsedCurve) reads 0 at sample 0 and comes round to
 * sample 0 again at the lap time T. Read round the loop, index u (unwrapped:
 * u + n is the same place a lap later) is at time clockAt(u), and
 * clockIndex is its inverse. A replay runs both laps this way, so a lap
 * started mid-way carries on over the line into its own start. */

/** The lap's clock at unwrapped fractional index u, seconds. */
export function clockAt(clock: number[], T: number, u: number): number {
  const n = clock.length;
  const k = Math.floor(u / n);
  const f = u - k * n;
  const i = Math.min(n - 1, Math.floor(f));
  const c0 = clock[i];
  const c1 = i + 1 < n ? clock[i + 1] : T;
  return k * T + c0 + (c1 - c0) * (f - i);
}

/** Where the lap is when its clock reads t (any t: a lap later is n on). */
export function clockIndex(clock: number[], T: number, t: number): number {
  const n = clock.length;
  const k = Math.floor(t / T);
  const r = t - k * T;
  // The last sample at or before r: the clock only goes forward.
  let lo = 0;
  let hi = n - 1;
  if (r >= clock[n - 1]) lo = n - 1;
  else {
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (clock[mid] <= r) lo = mid;
      else hi = mid;
    }
  }
  const c0 = clock[lo];
  const c1 = lo + 1 < n ? clock[lo + 1] : T;
  const f = c1 > c0 ? Math.min(1, Math.max(0, (r - c0) / (c1 - c0))) : 0;
  return k * n + lo + f;
}

/* A replay: both laps start level at one place and run on their own clocks,
 * so lap A's car ends up where lap A was at the same time from there, and the
 * gap between the cars is the time between them. Lap B sets the pace of the
 * replay; it stops at `end`, or starts again from the beginning with `loop`. */
export interface Run {
  clockB: number[];
  TB: number;
  /** Null without a lap A: lap B runs alone. */
  clockA: number[] | null;
  TA: number;
  /** Where both started, as an unwrapped grid index. */
  from: number;
  end: number;
  loop: boolean;
  tB0: number;
  tA0: number;
  /** Seconds of lap B's clock since the start. */
  tau: number;
  /** Where lap B is now, unwrapped. */
  uB: number;
  playing: boolean;
}

export function startRun(
  clockB: number[],
  TB: number,
  clockA: number[] | null,
  TA: number,
  from: number,
  end: number,
  loop: boolean,
): Run {
  return {
    clockB,
    TB,
    clockA,
    TA,
    from,
    end,
    loop,
    tB0: clockAt(clockB, TB, from),
    tA0: clockA ? clockAt(clockA, TA, from) : 0,
    tau: 0,
    uB: from,
    playing: true,
  };
}

/** The replay `dt` seconds of lap B's clock later. */
export function advanceRun<R extends Run>(r: R, dt: number): R {
  const tau = r.tau + dt;
  const uB = clockIndex(r.clockB, r.TB, r.tB0 + tau);
  if (uB < r.end) return { ...r, tau, uB };
  if (r.loop) return { ...r, tau: 0, uB: r.from };
  return { ...r, tau: clockAt(r.clockB, r.TB, r.end) - r.tB0, uB: r.end, playing: false };
}

/** Where lap A is at the same time: on its own clock from the same start,
 *  waiting at the end once it gets there first. */
export function ghostIndex(r: Run): number | null {
  if (!r.clockA) return null;
  return Math.min(r.end, clockIndex(r.clockA, r.TA, r.tA0 + r.tau));
}

/** How much longer lap B has taken than lap A from the start to where lap B
 *  is now, seconds: positive when lap B is behind. */
export function runGap(r: Run): number | null {
  if (!r.clockA) return null;
  return r.tau - (clockAt(r.clockA, r.TA, r.uB) - r.tA0);
}

// ─── the camera ─────────────────────────────────────────────────────────────

export interface Cam {
  cx: number;
  cy: number;
  /** Pixels per metre. */
  s: number;
  /** Radians the world is turned on screen; 0 is north up. */
  rot: number;
}

/** The SVG matrix (a b c d e f) that puts world metres on screen. */
export function camMatrix(cam: Cam, w: number, h: number): [number, number, number, number, number, number] {
  const c = Math.cos(cam.rot);
  const s = Math.sin(cam.rot);
  return [
    cam.s * c,
    -cam.s * s,
    -cam.s * s,
    -cam.s * c,
    w / 2 - cam.s * (c * cam.cx - s * cam.cy),
    h / 2 + cam.s * (s * cam.cx + c * cam.cy),
  ];
}

export function toScreen(cam: Cam, w: number, h: number, x: number, y: number): [number, number] {
  const c = Math.cos(cam.rot);
  const s = Math.sin(cam.rot);
  const qx = c * (x - cam.cx) - s * (y - cam.cy);
  const qy = s * (x - cam.cx) + c * (y - cam.cy);
  return [w / 2 + cam.s * qx, h / 2 - cam.s * qy];
}

export function toWorld(cam: Cam, w: number, h: number, sx: number, sy: number): [number, number] {
  const c = Math.cos(cam.rot);
  const s = Math.sin(cam.rot);
  const qx = (sx - w / 2) / cam.s;
  const qy = -(sy - h / 2) / cam.s;
  return [cam.cx + c * qx + s * qy, cam.cy - s * qx + c * qy];
}

/** North up, fitting these points inside the panel less `pad` pixels. */
export function fitCam(xs: number[], ys: number[], w: number, h: number, pad: number): Cam | null {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let k = 0; k < Math.min(xs.length, ys.length); k++) {
    const x = xs[k];
    const y = ys[k];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  if (!(x1 >= x0 && y1 >= y0)) return null;
  const bw = Math.max(1, x1 - x0);
  const bh = Math.max(1, y1 - y0);
  const s = Math.min(Math.max(1, w - 2 * pad) / bw, Math.max(1, h - 2 * pad) / bh);
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s, rot: 0 };
}

/** Turned to fill the panel: the turn that fits these points largest, if it
 *  fits them at least `gain` times larger than north up; else north up.
 *  Among turns within a hair of the best, the one nearest north. */
export function fitTurned(xs: number[], ys: number[], w: number, h: number, pad: number, gain = 1.15): Cam | null {
  const north = fitCam(xs, ys, w, h, pad);
  if (!north) return null;
  const pts: [number, number][] = [];
  for (let k = 0; k < Math.min(xs.length, ys.length); k++) {
    if (Number.isFinite(xs[k]) && Number.isFinite(ys[k])) pts.push([xs[k], ys[k]]);
  }
  const fit = (rot: number): Cam => {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const [x, y] of pts) {
      // Screen right and screen down, before the scale.
      const u = c * x - s * y;
      const v = -(s * x + c * y);
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const scale = Math.min(Math.max(1, w - 2 * pad) / Math.max(1, u1 - u0), Math.max(1, h - 2 * pad) / Math.max(1, v1 - v0));
    const uc = (u0 + u1) / 2;
    const vc = (v0 + v1) / 2;
    return { cx: c * uc - s * vc, cy: -s * uc - c * vc, s: scale, rot };
  };
  const fits: Cam[] = [];
  for (let deg = -89; deg <= 90; deg++) fits.push(fit((deg * Math.PI) / 180));
  const top = Math.max(...fits.map((f) => f.s));
  const best = fits
    .filter((f) => f.s >= top * 0.99)
    .reduce((p, q) => (Math.abs(q.rot) < Math.abs(p.rot) ? q : p));
  return best.s >= north.s * gain ? best : north;
}

/** Zoom by k, keeping the world point under (sx, sy) under it. */
export function zoomAt(cam: Cam, w: number, h: number, sx: number, sy: number, k: number): Cam {
  const [px, py] = toWorld(cam, w, h, sx, sy);
  const next = { ...cam, s: cam.s * k };
  const [qx, qy] = toWorld(next, w, h, sx, sy);
  return { ...next, cx: next.cx + px - qx, cy: next.cy + py - qy };
}

/** Move the camera with a drag of (dx, dy) pixels: the world moves with it. */
export function panBy(cam: Cam, dx: number, dy: number): Cam {
  const c = Math.cos(cam.rot);
  const s = Math.sin(cam.rot);
  const qx = dx / cam.s;
  const qy = -dy / cam.s;
  return { ...cam, cx: cam.cx - (c * qx + s * qy), cy: cam.cy - (-s * qx + c * qy) };
}

/** Behind the car, the way it is pointing: the car a little below the
 *  middle and `span` metres of road from the bottom of the panel to the top. */
export function followCam(x: number, y: number, heading: number, span: number, h: number): Cam {
  const ahead = 0.18 * span;
  return {
    cx: x + Math.cos(heading) * ahead,
    cy: y + Math.sin(heading) * ahead,
    s: Math.max(1, h) / span,
    rot: Math.PI / 2 - heading,
  };
}

/** A round length (1, 2 or 5 times a power of ten metres) near `target`
 *  pixels long at `s` pixels per metre. */
export function scaleBar(s: number, target = 90): { m: number; px: number } {
  const raw = target / s;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = [1, 2, 5, 10].map((k) => k * p).reduce((best, v) => (Math.abs(v - raw) < Math.abs(best - raw) ? v : best));
  return { m, px: m * s };
}
