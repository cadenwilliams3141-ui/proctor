/* "Your limits lap" (2026-12-16, docs/coaching/pro-ideal-lap.md, option B).
 *
 * WHAT IT IS. A model, not a lap anyone drove, built only from the driver's own
 * quickest clean laps of this session. At each place on the lap it allows the
 * most the driver ever used there:
 *   - turning: the hardest sideways force at that place;
 *   - braking: the hardest the car slowed there, carried to other speeds along
 *     the driver's own braking at each speed;
 *   - drive: the hardest the car gathered speed there, carried to other speeds
 *     along the driver's own full-throttle pull at each speed.
 * It then drives the best lap's line as fast as those limits allow: corner
 * speed from grip and the line's curvature, then a pass forwards under drive
 * and backwards under braking (a quasi-steady-state lap-time calculation).
 *
 * WHY IT IS FAIR TO THE DRIVER.
 *   - Every limit is one of their own laps', at that place: the most any of
 *     them used there, held for a stretch (a running median over MEDIAN_SIDEWAYS
 *     samples sideways, MEDIAN_KINEMATIC along), so a kerb strike or a bump is
 *     not grip. One lap is enough, as one lap is enough for a corner of the
 *     joined ideal lap: the limits lap recombines the same laps more finely, place
 *     by place where the ideal lap goes corner by corner.
 *     (A first version needed a limit on two laps. Measured on eight sessions, that
 *     put the limits lap behind the joined ideal lap of the same laps in four.)
 *   - The hill is in it. Drive and braking are read from the speed trace
 *     (v·dv/ds), which the slope speeds up or slows down; the accelerometer
 *     feels only the tyres and the air, and the difference between the two,
 *     place by place, is the hill.
 *   - The best lap fits inside every limit, so the model is never slower than
 *     it at any point. Its time is scaled by the same factor that turns the
 *     best lap's own speed and path into its recorded time.
 *
 * WHAT IT IS NOT. A professional's lap, or the car's limit. It knows nothing
 * of grip the driver never used. It is never graded, never lap A, and never
 * counts toward progress. It grows with the number of laps it is built from
 * (measured 2026-12-16 on 24 clean laps at Road Atlanta: 0.24% under the best
 * lap from the quickest 2, 0.55% from 3, 0.83% from 5, 2.06% from all 24; Long
 * Beach, 19 laps: 0.79%, 1.12%, 1.52%, 3.48%): more laps hold more best moments,
 * and the most of many noisy readings sits above the most of a few. So it is
 * held to the quickest LIMITS_LAPS, and says how many.
 *
 * MEASURED on eight sessions, six tracks, seven cars (quickest five laps): 0.65%
 * to 1.52% under the best lap; never under the best lap's speed anywhere; at or
 * under the joined ideal lap of the same laps in every one; 10-29 ms. */

import { cornerBoundaries, cornerWindows } from "@/lib/proctor/ledger";
import type { Corner, Trace } from "@/lib/proctor/types";

/** Clean laps it is built from: the session's quickest this many. */
export const LIMITS_LAPS = 5;
/** Fewer clean laps than this and it is not built: one lap's limits are that
 *  lap. Two, as for the joined ideal lap. */
export const MIN_LIMITS_LAPS = 2;

/** Samples averaged in the accelerometer channels (about 12 m on a 4 km lap). */
const AVG_FORCE = 3;
/** Samples in the running median of sideways force (about 20 m): a force
 *  counts as grip when it was held over most of that, not for a kerb strike. */
const MEDIAN_SIDEWAYS = 5;
/** Samples in the running median of v·dv/ds taken before any maximum: the
 *  most of many noisy readings sits above the most of a few. A median, not an
 *  average: an average spreads a corner exit's drive back into the corner and
 *  a brake onset forward onto the straight, and the model would use both. */
const MEDIAN_KINEMATIC = 9;
/** Samples averaged in the hill. */
const AVG_HILL = 7;
/** Speed bands for the driver's own braking and drive curves, m/s. */
const BAND_MS = 4;
const BAND_FROM_MS = 8;
const BAND_MIN_SAMPLES = 15;
/** Percentiles of each band that stand for "your braking" and "your drive". */
const P_BRAKE = 0.9;
const P_DRIVE = 0.95;
const FULL_THROTTLE = 0.95;
/** Hard braking: the pedal past this share of the session's own most. */
const HARD_BRAKE = 0.5;
/** Below this speed the line's curvature is not read from the sideways force. */
const MIN_CURVE_SPEED = 5;

export interface LimitsCorner {
  cornerId: number;
  /** Seconds the model is quicker over the corner's share of the lap. */
  gain: number;
  /** m/s: the best lap's and the model's slowest point in the corner. */
  minBest: number;
  minLimits: number;
}

export interface LimitsLap {
  /** Seconds, on the best lap's clock scale. */
  time: number;
  underBest: number;
  /** m/s at each grid sample. */
  speed: number[];
  /** The laps it was built from, quickest first. */
  laps: number[];
  corners: LimitsCorner[];
}

const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** Running median round the lap, `w` samples (odd). */
function ringMedian(a: number[], w: number): number[] {
  const n = a.length;
  const h = Math.floor(w / 2);
  const win = new Array<number>(w);
  return a.map((_, i) => {
    for (let k = -h; k <= h; k++) win[k + h] = a[wrap(i + k, n)];
    return win.sort((x, y) => x - y)[h];
  });
}

/** Moving average round the lap, `w` samples (odd). */
function ring(a: number[], w: number): number[] {
  const n = a.length;
  const h = Math.floor(w / 2);
  const out = new Array<number>(n);
  let s = 0;
  for (let k = -h; k <= h; k++) s += a[wrap(k, n)];
  for (let i = 0; i < n; i++) {
    out[i] = s / w;
    s += a[wrap(i + h + 1, n)] - a[wrap(i - h, n)];
  }
  return out;
}

/** Linear between neighbours, as numpy reads a percentile by default. */
function quantile(sorted: number[], p: number): number {
  const x = p * (sorted.length - 1);
  const lo = Math.floor(x);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (x - lo);
}

/** Piecewise linear through (xs, ys), held flat past the first point and
 *  `right` past the last. */
function interp(xs: number[], ys: number[], right: number | null = null) {
  return (x: number): number => {
    if (x <= xs[0]) return ys[0];
    const last = xs.length - 1;
    if (x >= xs[last]) return right ?? ys[last];
    let k = 1;
    while (xs[k] < x) k++;
    const t = (x - xs[k - 1]) / (xs[k] - xs[k - 1]);
    return ys[k - 1] + t * (ys[k] - ys[k - 1]);
  };
}

/** Per place: the most any lap used. */
function most(rows: number[][]): number[] {
  const n = rows[0].length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let a = -Infinity;
    for (const r of rows) if (r[i] > a) a = r[i];
    out[i] = a;
  }
  return out;
}

/** The step from each sample to the next along the best lap's GPS path,
 *  metres. null when the path cannot say. */
function steps(t: Trace): number[] | null {
  const n = t.speed.length;
  if (t.lat_gps.length !== n || t.lon_gps.length !== n) return null;
  const lat0 = t.lat_gps[0];
  if (!Number.isFinite(lat0) || Math.abs(lat0) > 89) return null;
  const sx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const seg = t.speed.map((_, i) => {
    const j = (i + 1) % n;
    return Math.hypot((t.lon_gps[j] - t.lon_gps[i]) * sx, (t.lat_gps[j] - t.lat_gps[i]) * 111320);
  });
  const ok = seg.filter((s) => Number.isFinite(s) && s > 0).sort((x, y) => x - y);
  if (ok.length < n * 0.95) return null;
  const med = ok[ok.length >> 1];
  // A step far from the rest is a glitch in the position, read as the median.
  return seg.map((s) => (Number.isFinite(s) && s > med * 0.25 && s < med * 4 ? s : med));
}

const finite = (t: Trace) =>
  [t.speed, t.lat_accel, t.long_accel, t.throttle, t.brake].every((ch) => ch.length === t.speed.length && ch.every(Number.isFinite));

/** Seconds to drive `v` over the steps, sample i to i+1 at their mean speed. */
function timeOf(v: number[], seg: number[], from = 0, to = v.length): number {
  const n = v.length;
  let s = 0;
  for (let u = from; u < to; u++) {
    const i = wrap(u, n);
    s += seg[i] / ((v[i] + v[(i + 1) % n]) / 2);
  }
  return s;
}

/** The limits lap of a session's clean laps. null with fewer than
 *  MIN_LIMITS_LAPS usable laps, laps on different grids, or no path. */
export function limitsLap(corners: Corner[], clean: Trace[], maxLaps: number = LIMITS_LAPS): LimitsLap | null {
  const laps = clean
    .filter(finite)
    .sort((a, b) => a.lap_time_s - b.lap_time_s)
    .slice(0, maxLaps);
  if (laps.length < MIN_LIMITS_LAPS) return null;
  const best = laps[0];
  const n = best.speed.length;
  if (n < 50 || laps.some((t) => t.speed.length !== n)) return null;
  const seg = steps(best);
  if (!seg) return null;

  const V = laps.map((t) => t.speed);
  const AY = laps.map((t) => ringMedian(t.lat_accel.map(Math.abs), MEDIAN_SIDEWAYS));
  const AX = laps.map((t) => ring(t.long_accel, AVG_FORCE));
  // v·dv/ds over each step: what the car actually did, hill included.
  const AK = V.map((v) => v.map((vi, i) => (v[(i + 1) % n] ** 2 - vi ** 2) / (2 * seg[i])));
  const AKs = AK.map((a) => ringMedian(a, MEDIAN_KINEMATIC));
  // The hill, per place: the speed trace's pull minus the accelerometer's,
  // both averaged alike. Averaged differently, a sharp brake onset reads as a
  // steep hill for a few metres, and the model brakes harder than any lap did.
  const AXs = laps.map((t) => ringMedian(t.long_accel.map((a, i) => (a + t.long_accel[(i + 1) % n]) / 2), MEDIAN_KINEMATIC));
  const hillRaw = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const d = laps.map((_, l) => AKs[l][i] - AXs[l][i]).sort((x, y) => x - y);
    hillRaw[i] = quantile(d, 0.5);
  }
  const hill = ring(hillRaw, AVG_HILL);
  // The best lap's line, as curvature, from its own sideways force, read
  // through the same median as the grip: read through different filters, a
  // corner's edges have curvature but no grip, and the best lap would not fit.
  const kappa = AY[0].map((a, i) => a / Math.max(V[0][i], MIN_CURVE_SPEED) ** 2);

  // The driver's own braking and drive at each speed, from every lap used.
  const brakeTop = Math.max(...laps.flatMap((t) => t.brake));
  const bands: { v: number; brake: number[]; drive: number[] }[] = [];
  const vTop = Math.max(...V.flat());
  for (let lo = BAND_FROM_MS; lo < vTop; lo += BAND_MS) bands.push({ v: lo + BAND_MS / 2, brake: [], drive: [] });
  laps.forEach((t, l) => {
    for (let i = 0; i < n; i++) {
      const b = Math.floor((V[l][i] - BAND_FROM_MS) / BAND_MS);
      if (b < 0 || b >= bands.length) continue;
      if (t.brake[i] > HARD_BRAKE * brakeTop) bands[b].brake.push(Math.max(-AX[l][i], 0));
      if (t.throttle[i] > FULL_THROTTLE) bands[b].drive.push(AX[l][i]);
    }
  });
  const curve = (key: "brake" | "drive", p: number) => {
    const rows = bands.filter((b) => b[key].length >= BAND_MIN_SAMPLES);
    return { xs: rows.map((b) => b.v), ys: rows.map((b) => quantile(b[key].sort((x, y) => x - y), p)) };
  };
  const bc = curve("brake", P_BRAKE);
  const dc = curve("drive", P_DRIVE);
  if (bc.xs.length === 0 || dc.xs.length === 0) return null;
  const brakeAt = interp(bc.xs, bc.ys);
  const driveAt = interp(dc.xs, dc.ys, 0);

  // Each place's limits. Sideways force is read at the place itself: allowing
  // the force from a few metres on let every corner's edges use its middle.
  // The best lap's own reading is one of the rows, so it always fits.
  const side = most(AY);
  // How far each place's drive and braking ran past the driver's own curve:
  // averaged readings for the laps, and the best lap's own step as it was, so
  // the best lap always fits inside and the model is never slower than it.
  const driveOver = most(AKs.map((a, l) => a.map((x, i) => x - driveAt(V[l][i])))).map((m, i) =>
    Math.max(m, AK[0][i] - driveAt(V[0][i])),
  );
  // Braking is carried from the speed at the END of each step, the speed the
  // backward pass knows when it reads it.
  const brakeOver = most(AKs.map((a, l) => a.map((x, i) => -x - brakeAt(V[l][(i + 1) % n])))).map((m, i) =>
    Math.max(m, -AK[0][i] - brakeAt(V[0][(i + 1) % n])),
  );

  const vLim = kappa.map((k, i) => (k < 1e-6 ? vTop : Math.min(vTop, Math.sqrt(side[i] / k))));
  // Turning harder leaves less for braking and drive: the generic fall-back
  // shares the tyre on an ellipse; a place's own reading needs no share.
  const left = (i: number, v: number) => {
    const y = kappa[i] > 0 && side[i] > 0 ? Math.min(1, (v * v * kappa[i]) / side[i]) : 0;
    return Math.sqrt(Math.max(0, 1 - y * y));
  };
  const drive = (i: number, v: number) => Math.max(driveAt(v) + driveOver[i], driveAt(v) * left(i, v) + hill[i]);
  const brake = (i: number, v: number) => Math.max(brakeAt(v) + brakeOver[i], brakeAt(v) * left(i, v) - hill[i]);

  let i0 = 0;
  for (let i = 1; i < n; i++) if (vLim[i] < vLim[i0]) i0 = i;
  const v = vLim.slice();
  for (let k = 0; k < 2 * n; k++) {
    const i = (i0 + k) % n;
    const j = (i + 1) % n;
    v[j] = Math.min(vLim[j], Math.sqrt(Math.max(v[i] ** 2 + 2 * drive(i, v[i]) * seg[i], 1)));
  }
  for (let k = 0; k < 2 * n; k++) {
    const j = wrap(i0 - k, n);
    const i = wrap(j - 1, n);
    v[i] = Math.min(v[i], Math.sqrt(Math.max(v[j] ** 2 + 2 * brake(i, v[j]) * seg[i], 1)));
  }

  // On the best lap's clock scale: its own speed and path, against its time.
  const scale = best.lap_time_s / timeOf(V[0], seg);
  const time = timeOf(v, seg) * scale;
  const bound = cornerBoundaries(corners, n);
  const win = cornerWindows(corners, n);
  const last = corners.length - 1;
  const lowest = (s: number[], from: number, to: number) => {
    let m = Infinity;
    for (let u = from; u <= to; u++) m = Math.min(m, s[wrap(u, n)]);
    return m;
  };
  return {
    time,
    underBest: Math.max(0, best.lap_time_s - time),
    speed: v,
    laps: laps.map((t) => t.lap_number),
    corners: corners.map((c, i) => {
      const lo = i === 0 ? bound[last] - n : bound[i - 1];
      return {
        cornerId: c.id,
        gain: (timeOf(V[0], seg, lo, bound[i]) - timeOf(v, seg, lo, bound[i])) * scale,
        minBest: lowest(V[0], win[i].from, win[i].to),
        minLimits: lowest(v, win[i].from, win[i].to),
      };
    }),
  };
}
