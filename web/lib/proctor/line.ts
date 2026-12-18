/* Where the car was across the road, and how sure the file lets us be.
 *
 * One measurement, used by two screens: the report card's "your best lap ran
 * 1.2 m wider at the T4 apex" and the Line tab's distance chart are both read
 * off `insideGap` here, so the card and the chart cannot disagree about a
 * corner. Pure, so it is tested.
 *
 * THE PRECISION QUESTION. A position is only as fine as the number it is stored
 * in. Until 2026-12-11 every lap's latitude and longitude were stored as 32-bit
 * floats, which lands them on a grid about 0.4 m by 0.7 m at the latitude of
 * most US circuits. A sideways gap is a difference of two such positions, so it
 * carries that rounding as noise. Sessions ingested since then keep whatever
 * precision the .ibt itself recorded, and the parser says which in
 * track_map.position_resolution. This file works out the grid for any session,
 * old or new, and only averages as much as that grid calls for. */

import { cornerWindows } from "@/lib/proctor/ledger";
import { smoothRing } from "@/lib/proctor/geometry";
import { measuredPoint } from "@/lib/proctor/lineCheck";
import type { Corner, MetricPayloads, Trace, TrackBoundary, TrackWidthData } from "@/lib/proctor/types";

const M_PER_DEG = 111320;
const wrap = (i: number, n: number) => ((i % n) + n) % n;

export interface PositionResolution {
  /** Metres between neighbouring representable positions, each way. */
  northSouthM: number;
  eastWestM: number;
  /** Why the grid is this coarse (or fine):
   *  stored   the session was stored before full precision was kept;
   *  file     the parser read the .ibt's own number type;
   *  assumed  neither is known, so single precision is assumed. */
  why: "stored" | "file" | "assumed";
}

/** Gap between a 32-bit float and the next one up, at this value. */
export function float32Spacing(v: number): number {
  const a = Math.abs(v);
  if (!(a > 0) || !Number.isFinite(a)) return 2 ** -149;
  return 2 ** (Math.floor(Math.log2(a)) - 23);
}

/** How far the API may have moved a value: positions are sent rounded to 7
 *  decimal places (server/queries.ts TRACE_DP), half a unit of which is 5e-8°. */
const SENT_ROUNDING_DEG = 6e-8;

/** True when every value sits on a 32-bit float: the mark of a lap stored as
 *  REAL[] before 2026-12-11.
 *
 *  "Sits on" allows for the API's own rounding to 7 decimals, which moves a
 *  value by at most 5e-8° — tiny beside the float grid, about 4e-6° at these
 *  latitudes. A full-precision value lands anywhere within half a grid step of
 *  its nearest float, so the chance that two hundred of them all fall within
 *  6e-8° of one by luck is nil.
 *
 *  Only measured points are read (Trace.line_faults): a spike put back on the
 *  line sits between two floats, and would read as full precision. */
export function storedAsFloat32(values: ArrayLike<number>, faults?: readonly number[] | null): boolean {
  let seen = 0;
  const step = Math.max(1, Math.floor(values.length / 200));
  for (let i = 0; i < values.length; i += step) {
    const v = values[i];
    if (!Number.isFinite(v) || !measuredPoint(faults, i)) continue;
    if (Math.abs(Math.fround(v) - v) > SENT_ROUNDING_DEG) return false;
    seen++;
  }
  return seen >= 20;
}

function median(values: ArrayLike<number>): number {
  const seen: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) seen.push(values[i]);
  if (seen.length === 0) return 0;
  seen.sort((p, q) => p - q);
  return seen[Math.floor(seen.length / 2)];
}

function float32Grid(t: Trace): { ns: number; ew: number } {
  const lat = median(t.lat_gps);
  const lon = median(t.lon_gps);
  return {
    ns: float32Spacing(lat) * M_PER_DEG,
    ew: float32Spacing(lon) * M_PER_DEG * Math.cos((lat * Math.PI) / 180),
  };
}

/** The position grid for a session's laps. `metrics` is the bundle's raw module
 *  payloads, read for track_map.position_resolution. */
export function positionResolution(trace: Trace | null, metrics: MetricPayloads | null): PositionResolution | null {
  if (!trace || trace.lat_gps.length === 0) return null;
  if (storedAsFloat32(trace.lat_gps, trace.line_faults) && storedAsFloat32(trace.lon_gps, trace.line_faults)) {
    const g = float32Grid(trace);
    return { northSouthM: g.ns, eastWestM: g.ew, why: "stored" };
  }
  const pr = (metrics?.track_map as Record<string, unknown> | undefined)?.position_resolution as
    | Record<string, unknown>
    | undefined;
  const ns = Number(pr?.north_south_m);
  const ew = Number(pr?.east_west_m);
  if (Number.isFinite(ns) && Number.isFinite(ew)) return { northSouthM: ns, eastWestM: ew, why: "file" };
  const g = float32Grid(trace);
  return { northSouthM: g.ns, eastWestM: g.ew, why: "assumed" };
}

/** The coarser of two laps' grids, direction by direction. Since Phase 2 lap A
 *  can come from another session, stored at another precision, and a gap
 *  between two lines is only as fine as the coarser of them. */
export function coarserOf(
  a: PositionResolution | null,
  b: PositionResolution | null,
): PositionResolution | null {
  if (!a) return b;
  if (!b) return a;
  const ca = Math.max(a.northSouthM, a.eastWestM);
  const cb = Math.max(b.northSouthM, b.eastWestM);
  const worse = ca >= cb ? a : b;
  return {
    northSouthM: Math.max(a.northSouthM, b.northSouthM),
    eastWestM: Math.max(a.eastWestM, b.eastWestM),
    why: worse.why,
  };
}

/** The coarser of the two directions, which is what limits a sideways gap. */
export const coarsest = (r: PositionResolution | null) => (r ? Math.max(r.northSouthM, r.eastWestM) : null);

/** Below this a position grid is finer than anything a lap can show. */
export const FINE_ENOUGH_M = 0.02;

/** How many samples to average a sideways gap over so the rounding noise drops
 *  to about `targetM`.
 *
 *  Rounding to a grid of size r leaves an error of about r/√12 per coordinate,
 *  and a gap is the difference of two positions, so about 0.41·r of noise. A
 *  centred mean over w samples divides that by √w. Odd so it stays centred;
 *  capped so it never averages away a real change of line, which takes
 *  hundreds of metres rather than a few samples. */
export function smoothingWindow(resolutionM: number | null, targetM = 0.1): number {
  if (resolutionM == null || resolutionM <= FINE_ENOUGH_M) return 1;
  const w = Math.ceil(((0.41 * resolutionM) / targetM) ** 2);
  const odd = w % 2 === 0 ? w + 1 : w;
  return Math.max(1, Math.min(15, odd));
}

function localXY(t: Trace, lat0: number): { x: Float64Array; y: Float64Array } {
  const n = Math.min(t.lat_gps.length, t.lon_gps.length);
  const sx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = t.lon_gps[i] * sx;
    y[i] = t.lat_gps[i] * M_PER_DEG;
  }
  return { x, y };
}

/** Lap B's sideways offset from lap A at every sample, in metres along lap A's
 *  left normal (positive = B to the LEFT of A).
 *
 *  The grids are aligned by distance, so B's same sample is close; the nearest
 *  of a few either side ALONG the road is taken, so a small distance mismatch
 *  between the two laps is not read as a sideways one.
 *
 *  Only measured points are read (Trace.line_faults): null where lap A's own
 *  point, or either end of its tangent, is not one, and lap B's candidates
 *  skip any that is not. A spike put back on the line is drawn, never
 *  measured. */
export function sidewaysSeries(a: Trace, b: Trace): (number | null)[] {
  const n = a.lat_gps.length;
  if (n < 10 || b.lat_gps.length !== n) return new Array(Math.max(0, n)).fill(null);
  const lat0 = a.lat_gps[0];
  const A = localXY(a, lat0);
  const B = localXY(b, lat0);
  const fa = a.line_faults?.length === n ? a.line_faults : null;
  const fb = b.line_faults?.length === n ? b.line_faults : null;
  const out: (number | null)[] = new Array(n);
  for (let k = 0; k < n; k++) {
    const p = wrap(k - 2, n);
    const q = wrap(k + 2, n);
    if (!measuredPoint(fa, k) || !measuredPoint(fa, p) || !measuredPoint(fa, q)) {
      out[k] = null;
      continue;
    }
    const tx = A.x[q] - A.x[p];
    const ty = A.y[q] - A.y[p];
    const tl = Math.hypot(tx, ty);
    if (!(tl > 0)) {
      out[k] = null;
      continue;
    }
    const ux = tx / tl;
    const uy = ty / tl;
    // Left of travel is the tangent turned a quarter anticlockwise.
    const nx = -uy;
    const ny = ux;
    const ax = A.x[k];
    const ay = A.y[k];
    let best = Infinity;
    let off: number | null = null;
    for (let d = -6; d <= 6; d++) {
      const j = wrap(k + d, n);
      if (!measuredPoint(fb, j)) continue;
      const along = (B.x[j] - ax) * ux + (B.y[j] - ay) * uy;
      if (Math.abs(along) < best) {
        best = Math.abs(along);
        off = (B.x[j] - ax) * nx + (B.y[j] - ay) * ny;
      }
    }
    out[k] = off != null && Number.isFinite(off) ? off : null;
  }
  return out;
}

/** Which side is the inside at every sample: +1 where the corner the car is in,
 *  or heading for next, turns left; −1 where it turns right; null where that
 *  corner's direction was not fitted. On a straight the NEXT corner decides,
 *  because that is the corner the driver is lining up for. */
export function insideSide(corners: Corner[], n: number): (1 | -1 | null)[] {
  const out: (1 | -1 | null)[] = new Array(n).fill(null);
  if (corners.length === 0 || n === 0) return out;
  const win = cornerWindows(corners, n);
  const sign = (c: Corner) => (c.dir === "left" ? 1 : c.dir === "right" ? -1 : null);
  // Corner windows in lap order, with each one's start wrapped onto the lap.
  const order = corners
    .map((c, i) => ({ c, from: win[i].from, to: win[i].to }))
    .sort((p, q) => wrap(p.from, n) - wrap(q.from, n));
  for (let k = 0; k < n; k++) {
    let hit: Corner | null = null;
    for (const w of order) {
      if ((k >= w.from && k <= w.to) || (k - n >= w.from && k - n <= w.to) || (k + n >= w.from && k + n <= w.to)) {
        hit = w.c;
        break;
      }
    }
    if (!hit) {
      // The next window to start after k, wrapping past the line.
      hit = (order.find((w) => wrap(w.from, n) > k) ?? order[0]).c;
    }
    out[k] = sign(hit);
  }
  return out;
}

/** Metres lap B's line sat nearer the inside (+) or wider (−) than lap A's, at
 *  every sample, averaged over `window` samples first (see smoothingWindow).
 *  null where either lap's position or the corner's direction is missing. */
export function insideGap(a: Trace, b: Trace, corners: Corner[], window = 1): (number | null)[] {
  const side = sidewaysSeries(a, b);
  const settled = smoothRing(side, window);
  const inside = insideSide(corners, settled.length);
  return settled.map((v, k) => (v == null || inside[k] == null ? null : v * inside[k]!));
}

// ─── Whether the surveyed road is worth drawing on the widened circuit ──────

/** How much more road than the driver's own band the survey must typically
 *  have found before the widened circuit draws it, in metres: about a car's
 *  width. */
export const SURFACE_EXTRA_M = 2;

export interface SurfaceSurvey {
  /** Draw the surface on the widened circuit. */
  draw: boolean;
  /** The road found so far, median width. */
  foundM: number;
  /** The band the driver's clean laps used, median width; null with no band. */
  usedM: number | null;
}

const medianOf = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Whether the measured surface says more than the driver's own band.
 *
 *  The surface is every place the sim called the car on track, so a survey of
 *  a few laps is the driver's own line plus wherever the car went once: the
 *  grid, a formation lap, a wide moment in traffic. Filled in as a road and
 *  widened to be legible round a whole lap, those few metres became wedges
 *  that read as the shape of the track (Okayama, 2026-12-18: 2.3 m found over
 *  a 1.8 m band, drawn 9 times wide). Until the survey has found about a car's
 *  width more road than the band, the widened circuit draws the band alone;
 *  the corner view keeps the surface at true scale. With no band, the surface
 *  is all there is, and is drawn. */
export function surfaceSurvey(tb: TrackBoundary | null, tw: TrackWidthData | null): SurfaceSurvey | null {
  if (!tb) return null;
  const width = (l: number | null | undefined, r: number | null | undefined) =>
    l == null || r == null || !Number.isFinite(l) || !Number.isFinite(r) ? null : l - r;
  const found: number[] = [];
  for (let i = 0; i < tb.left_m.length; i++) {
    const w = width(tb.left_m[i], tb.right_m[i]);
    if (w != null) found.push(w);
  }
  const foundM = medianOf(found);
  if (!tw) return { draw: found.length > 0, foundM, usedM: null };

  const used: number[] = [];
  const extra: number[] = [];
  const n = Math.min(tb.left_m.length, tw.left_m.length);
  for (let i = 0; i < tw.left_m.length; i++) {
    const u = width(tw.left_m[i], tw.right_m[i]);
    if (u == null) continue;
    used.push(u);
    if (i >= n) continue;
    const f = width(tb.left_m[i], tb.right_m[i]);
    if (f != null) extra.push(f - u);
  }
  const usedM = used.length ? medianOf(used) : null;
  return { draw: extra.length > 0 && medianOf(extra) >= SURFACE_EXTRA_M, foundM, usedM };
}

