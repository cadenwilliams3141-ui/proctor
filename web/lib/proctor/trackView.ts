/* The Track panel's arithmetic (2026-12-15): the frame the road and the laps
 * are drawn in, the paths that draw them, the camera that frames them, and
 * the road's cross-section at the cursor. Pure, so it is tested
 * (trackView.test.ts); the panel is components/proctor/lap/TrackPanel.tsx and
 * the road itself is lib/proctor/road.ts.
 *
 * World coordinates are metres east (x) and north (y) of the frame's origin.
 * The camera puts them on screen: `s` pixels per metre, centred on (cx, cy),
 * turned by `rot` radians (0 is north up). */

import { bridgeRuns, smoothPiece, type Pt } from "@/lib/proctor/geometry";
import { float32Spacing, storedAsFloat32 } from "@/lib/proctor/line";
import { drawnPoint, LINE_CUT, LINE_SPIKE, LINE_STALL, measuredPoint } from "@/lib/proctor/lineCheck";
import { CAR_HALF_WIDTH_M, gaussRing, type Road } from "@/lib/proctor/road";
import { indexAt } from "@/lib/proctor/scrub";
import { SURFACE, type Corner, type Trace } from "@/lib/proctor/types";

const M_PER_DEG = 111320;

export interface Origin {
  lat: number;
  lon: number;
}

/** A lap's positions in the frame, metres; NaN where it has none. */
export interface Path {
  x: number[];
  y: number[];
  /** cut[i]: the step from sample i to the next is not in the file
   *  (lineCheck's CUT, or any step into or out of a STALL join). The line
   *  stops there, and cutBridges draws the gap. */
  cut?: boolean[];
  /** moved[i]: the line check put this point where it is (a spike put back,
   *  or a spin joined). Drawn, never read as where the car was. */
  moved?: boolean[];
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

/** A lap's positions in the frame. A dropout (0, 0 or not finite), and a
 *  point the line check found no fix for or held (Trace.line_faults), is NaN,
 *  so it draws as a gap, never as a line to the origin or across the infield.
 *  A cut step, and every step of a join, is carried in `cut`; a point the
 *  check moved, in `moved`.
 *
 *  A lap stored at single precision (line.ts storedAsFloat32) sits on a grid
 *  about 0.4 m by 0.7 m, and drawn as it is a curve is a staircase. Its
 *  measured points are eased toward their neighbours for drawing (easeGrid),
 *  never further than the rounding the file put them through. */
export function lapPath(t: Trace, origin: Origin): Path {
  const kx = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);
  const n = Math.min(t.lat_gps.length, t.lon_gps.length);
  const faults = t.line_faults?.length === n ? t.line_faults : null;
  const x = new Array<number>(n);
  const y = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const la = t.lat_gps[i];
    const lo = t.lon_gps[i];
    const ok = finite(la) && finite(lo) && drawnPoint(faults, i);
    x[i] = ok ? (lo - origin.lon) * kx : NaN;
    y[i] = ok ? (la - origin.lat) * M_PER_DEG : NaN;
  }
  const p: Path = { x, y };
  if (faults?.some((f) => f === LINE_CUT || f === LINE_STALL)) {
    p.cut = faults.map((f, i) => f === LINE_CUT || f === LINE_STALL || faults[(i + 1) % n] === LINE_STALL);
  }
  if (faults?.some((f) => f === LINE_SPIKE || f === LINE_STALL)) {
    p.moved = faults.map((f) => f === LINE_SPIKE || f === LINE_STALL);
  }
  if (n >= 5 && storedAsFloat32(t.lat_gps, faults) && storedAsFloat32(t.lon_gps, faults)) {
    const lat = medianOf(t.lat_gps);
    const gy = float32Spacing(lat) * M_PER_DEG;
    const gx = float32Spacing(medianOf(t.lon_gps)) * M_PER_DEG * Math.cos((lat * Math.PI) / 180);
    easeGrid(p, (i) => measuredPoint(faults, i), gx, gy);
  }
  return p;
}

function medianOf(v: ArrayLike<number>): number {
  const s: number[] = [];
  for (let i = 0; i < v.length; i++) if (finite(v[i])) s.push(v[i]);
  s.sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
}

const EASE = [1, 4, 6, 4, 1];

/** For drawing only: each measured point moved toward the 1-4-6-4-1 average
 *  of itself and the two points either side, but no further than half a grid
 *  step (gx east, gy north) from where the file has it. A position rounded
 *  to that grid was somewhere in that box, so the eased point says no more
 *  than the file does; it only stops the rounding drawing as steps. A point
 *  whose neighbours are not all measured, joined and placed stays put. */
export function easeGrid(p: Path, measured: (i: number) => boolean, gx: number, gy: number): void {
  const n = p.x.length;
  if (!(gx > 0) || !(gy > 0) || n < 5) return;
  const at = (k: number) => ((k % n) + n) % n;
  const ox = p.x.slice();
  const oy = p.y.slice();
  for (let i = 0; i < n; i++) {
    let sx = 0;
    let sy = 0;
    let usable = true;
    for (let d = -2; d <= 2 && usable; d++) {
      const k = at(i + d);
      if (!measured(k) || !Number.isFinite(ox[k]) || !Number.isFinite(oy[k])) usable = false;
      if (d < 2 && p.cut?.[k]) usable = false;
      sx += EASE[d + 2] * ox[k];
      sy += EASE[d + 2] * oy[k];
    }
    if (!usable) continue;
    const hx = gx / 2;
    const hy = gy / 2;
    p.x[i] = ox[i] + Math.max(-hx, Math.min(hx, sx / 16 - ox[i]));
    p.y[i] = oy[i] + Math.max(-hy, Math.min(hy, sy / 16 - oy[i]));
  }
}

const f2 = (v: number) => (Math.round(v * 100) / 100).toString();
const fmt2 = (q: Pt) => `${f2(q[0])} ${f2(q[1])}`;

/** A closed line round the lap as one path; a gap or a cut in it starts a
 *  new piece. */
export function loopPath(p: Path): string {
  return spanPath(p, 0, p.x.length);
}

/** Part of a line, samples `from` to `to` inclusive, unwrapped round the
 *  lap (to may pass n), as a smooth curve through the samples
 *  (geometry.smoothPiece) that meets the rest of the line without a corner.
 *  A gap or a cut starts a new piece. */
export function spanPath(p: Path, from: number, to: number): string {
  const n = p.x.length;
  if (n === 0) return "";
  const at = (k: number) => ((k % n) + n) % n;
  const ok = (k: number) => Number.isFinite(p.x[at(k)]) && Number.isFinite(p.y[at(k)]);
  const joined = (k: number) => ok(k) && ok(k + 1) && !p.cut?.[at(k)];
  const pt = (k: number): Pt => [p.x[at(k)], p.y[at(k)]];
  let d = "";
  for (let k = from; k <= to; k++) {
    if (!ok(k)) continue;
    const start = k;
    const pts: Pt[] = [pt(k)];
    while (k < to && joined(k)) pts.push(pt(++k));
    const before = start === from && joined(start - 1) ? pt(start - 1) : null;
    const after = k === to && joined(k) ? pt(k + 1) : null;
    d += smoothPiece(pts, before, after, fmt2);
  }
  return d;
}

/** The steps a lap's line is cut at, as one path, drawn dashed: a lone cut
 *  as a straight line between the two measured ends, so the gap shows
 *  without pretending to know the way the car went across it; a join (a
 *  spin, lineCheck's STALL) as the smooth curve the check put it on. */
export function cutBridges(p: Path): string {
  const n = p.x.length;
  if (!p.cut || n === 0) return "";
  const at = (k: number) => ((k % n) + n) % n;
  const ok = (k: number) => Number.isFinite(p.x[at(k)]) && Number.isFinite(p.y[at(k)]);
  const pt = (k: number): Pt => [p.x[at(k)], p.y[at(k)]];
  // Start the scan just after a step that is not cut, so no run is split
  // across the end of the lap.
  const first = p.cut.findIndex((c) => !c);
  if (first < 0) return "";
  return bridgeRuns(p.cut, n, first + 1, first + 1 + n, ok, pt, fmt2, "").join("");
}

/** Points as one path of dots: each a line of no length, which a round cap
 *  draws as a dot the stroke's width across, at any zoom. */
export function dotsPath(pts: { x: number; y: number }[]): string {
  let d = "";
  for (const p of pts) if (Number.isFinite(p.x) && Number.isFinite(p.y)) d += `M${f2(p.x)} ${f2(p.y)}h0`;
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
      if (Number.isFinite(x) && Number.isFinite(y) && !p.moved?.[i]) o.push((x - cx) * ux + (y - cy) * uy);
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

/** Marks on screen that would sit on one another, gathered: each group is
 *  the indices of the points within `r` pixels of its first one, in the
 *  order given. */
export function clusterMarks(pts: { sx: number; sy: number }[], r: number): number[][] {
  const groups: number[][] = [];
  for (let i = 0; i < pts.length; i++) {
    const g = groups.find((g) => Math.hypot(pts[g[0]].sx - pts[i].sx, pts[g[0]].sy - pts[i].sy) < r);
    if (g) g.push(i);
    else groups.push([i]);
  }
  return groups;
}

/** The lap a click on a group of marks shows next: the one after the lap
 *  shown now, round again at the end, else the first. */
export function nextLap(laps: number[], current: number | null): number {
  const k = current == null ? -1 : laps.indexOf(current);
  return laps[(k + 1) % laps.length];
}

// ─── what was under the car ──────────────────────────────────────────────────

/* The sim says what was under the middle of the car (Trace.surface, one code
 * per grid point). Where that was a kerb, a kerb is there; where it was the
 * paint near an edge, the white line ran under the middle of the car; where it
 * was off the track, the car had left it. Each is measured. A kerb under one
 * side's wheels only, with the middle still on the road, is not in the data,
 * so the kerbs drawn are the ones the car's middle rode, never the whole kerb. */

/** A lap's line and what was under it. */
export interface SurfaceLap {
  lap?: number;
  path: Path;
  surface?: number[];
}

/** Grid points either side of the line where paint is the start line or the
 *  grid's boxes, not the edge of the road. */
const LINE_PAINT_SKIP = 3;
/** A crossing of the paint counts as the edge's white line only this near the
 *  road's edge, metres: painted logos and the start line lie further in. */
const PAINT_NEAR_EDGE_M = 2.5;
/** A kerb this near the middle of the road could be on either side. */
const KERB_MIN_OFFSET_M = 1.5;
/** Grid points a kerb's run may miss and still be one kerb. */
const KERB_GAP = 2;

export interface SurfaceMarks {
  /** Each kerb the car's middle rode, as a line along its middle. */
  kerbs: { x: number[]; y: number[]; side: 1 | -1 }[];
  /** Each time a lap's middle crossed the white line at an edge. */
  paint: { x: number; y: number; side: 1 | -1; lap: number | null }[];
  /** How many laps carried the reading at all. */
  laps: number;
}

export function surfaceMarks(road: Road, laps: SurfaceLap[]): SurfaceMarks {
  const n = road.n;
  const read = laps.filter((l) => l.surface && l.surface.length === n && l.path.x.length === n);
  const left: (number | null)[] = new Array(n).fill(null);
  const right: (number | null)[] = new Array(n).fill(null);
  const paint: SurfaceMarks["paint"] = [];
  for (let i = 0; i < n; i++) {
    const { cx, cy, ux, uy, half } = frameAt(road, i);
    const kl: number[] = [];
    const kr: number[] = [];
    for (const l of read) {
      const code = l.surface![i];
      if (code !== SURFACE.kerb && code !== SURFACE.paint) continue;
      const x = l.path.x[i];
      const y = l.path.y[i];
      // A point the line check moved is not where the car touched anything.
      if (!Number.isFinite(x) || !Number.isFinite(y) || l.path.moved?.[i]) continue;
      const o = (x - cx) * ux + (y - cy) * uy;
      if (code === SURFACE.kerb) {
        if (o >= KERB_MIN_OFFSET_M) kl.push(o);
        else if (o <= -KERB_MIN_OFFSET_M) kr.push(o);
      } else if (i >= LINE_PAINT_SKIP && i < n - LINE_PAINT_SKIP && Math.abs(o) >= half - PAINT_NEAR_EDGE_M) {
        paint.push({ x, y, side: o > 0 ? 1 : -1, lap: l.lap ?? null });
      }
    }
    if (kl.length) left[i] = median(kl);
    if (kr.length) right[i] = median(kr);
  }
  const kerbs: SurfaceMarks["kerbs"] = [];
  for (const [side, offs] of [
    [1, left],
    [-1, right],
  ] as const) {
    for (const run of kerbRuns(offs)) {
      // A grid point stands for its slice of the lap, so a run reaches half
      // a point past its ends; one round the whole lap closes on itself.
      const loop = run.to - run.from >= n;
      const ks: number[] = [];
      if (!loop) ks.push(run.from - 0.5);
      for (let k = run.from; k <= run.to; k++) ks.push(k);
      if (!loop) ks.push(run.to + 0.5);
      const x: number[] = [];
      const y: number[] = [];
      for (const k of ks) {
        const o = run.at(Math.min(run.to, Math.max(run.from, Math.round(k))));
        const { cx, cy, ux, uy } = frameAtF(road, k);
        x.push(cx + o * ux);
        y.push(cy + o * uy);
      }
      kerbs.push({ x, y, side });
    }
  }
  return { kerbs, paint, laps: read.length };
}

/** frameAt between grid points: at a fractional index, round the lap. */
function frameAtF(road: Road, f: number): { cx: number; cy: number; ux: number; uy: number } {
  const n = road.n;
  const i0 = Math.floor(f);
  const t = f - i0;
  const a = frameAt(road, ((i0 % n) + n) % n);
  if (t === 0) return a;
  const b = frameAt(road, (((i0 + 1) % n) + n) % n);
  const ux = a.ux + (b.ux - a.ux) * t;
  const uy = a.uy + (b.uy - a.uy) * t;
  const u = Math.hypot(ux, uy) || 1;
  return { cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t, ux: ux / u, uy: uy / u };
}

/** Runs of grid points with a kerb, round the lap, a gap of up to KERB_GAP
 *  points bridged. `from` and `to` are unwrapped (to may pass n, and a run
 *  round the whole lap ends at n, back at its start); `at(k)` is the offset at
 *  k, read between the points either side of a bridged gap. */
function kerbRuns(offs: (number | null)[]): { from: number; to: number; at: (k: number) => number }[] {
  const n = offs.length;
  const wrap = (k: number) => ((k % n) + n) % n;
  const has = (k: number) => offs[wrap(k)] != null;
  if (!offs.some((v) => v != null)) return [];
  const at = (k: number) => {
    const v = offs[wrap(k)];
    if (v != null) return v;
    let a = k - 1;
    while (!has(a)) a--;
    let b = k + 1;
    while (!has(b)) b++;
    return offs[wrap(a)]! + ((offs[wrap(b)]! - offs[wrap(a)]!) * (k - a)) / (b - a);
  };
  // Start at a kerb with a gap too long to bridge before it, so no run is cut
  // where the lap closes; with none, every gap is bridged and it is one loop.
  const gapBefore = (k: number) => {
    let g = 0;
    while (g <= KERB_GAP && !has(k - 1 - g)) g++;
    return g;
  };
  let s = -1;
  for (let k = 0; k < n && s < 0; k++) if (has(k) && gapBefore(k) > KERB_GAP) s = k;
  if (s < 0) return [{ from: 0, to: n, at }];
  const out: { from: number; to: number; at: (k: number) => number }[] = [];
  let k = s;
  while (k < s + n) {
    if (!has(k)) {
      k++;
      continue;
    }
    const from = k;
    let to = k;
    let j = k + 1;
    while (j < s + n) {
      if (has(j)) {
        to = j++;
        continue;
      }
      let g = 0;
      while (g <= KERB_GAP && !has(j + g)) g++;
      if (g > KERB_GAP) break;
      j += g;
    }
    out.push({ from, to, at });
    k = to + 1;
  }
  return out;
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Where a lap left the track (track_edges' excursions): the middle of its car
 *  as the sim first said it was off, on that lap's own line. Laps with no time
 *  (the session's last, unfinished lap) are left out, and so are excursions
 *  with no line to put them on. */
export interface Excursion {
  lap: number;
  pct: number;
  x: number;
  y: number;
  surface: string | null;
  ms: number;
}

export function excursionMarks(
  excursions: { lap: number; start_pct: number; duration_ms: number; surface?: string }[],
  traces: Record<number, Trace | undefined>,
  timed: Set<number>,
  origin: Origin,
): Excursion[] {
  const out: Excursion[] = [];
  const paths = new Map<number, Path>();
  for (const e of excursions) {
    if (!timed.has(e.lap) || !Number.isFinite(e.start_pct)) continue;
    const t = traces[e.lap];
    if (!t) continue;
    let p = paths.get(e.lap);
    if (!p) {
      p = lapPath(t, origin);
      paths.set(e.lap, p);
    }
    const at = poseAt(p, e.start_pct);
    if (!at) continue;
    out.push({ lap: e.lap, pct: e.start_pct, x: at.x, y: at.y, surface: e.surface ?? null, ms: e.duration_ms });
  }
  return out;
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
    if (!p || p.moved?.[i]) return null;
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
