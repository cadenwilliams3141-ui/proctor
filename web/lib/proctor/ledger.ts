/* The corner ledger: what one lap cost against the reference, corner by corner.
 *
 * This is the arithmetic behind the most important screen in the product, so
 * it is worth being precise about what it does and does not claim.
 *
 * It works from `speed` alone, which means it works identically on fixture data
 * and on real traces out of Neon — no fixture-only assumptions leak in. When
 * the parser starts emitting per-corner sub-section deltas for arbitrary lap
 * pairs, `sections` below should be replaced by that field rather than split
 * here; everything else stays.
 */

import type {
  Corner,
  CornerDelta,
  CornerLedger,
  Trace,
} from "@/lib/proctor/types";
import { MATCHED_BAND_S } from "@/lib/proctor/channels";
import { SECTION_LABEL } from "@/lib/proctor/types";

/** Below this a speed sample is read as this floor rather than inverted: a
 *  sample at zero (a spin, a stop) would otherwise take forever to cross. */
export const MIN_SPEED_MS = 0.5;

/** A GPS step this far from the lap's median step is not the car moving: a
 *  dropout, a glitch, or the open end of a lap whose path does not close. */
const STEP_PLAUSIBLE: readonly [number, number] = [0.25, 4];
/** More implausible steps than this share of the lap and its GPS is not
 *  trusted for distance at all. */
const STEP_BAD_SHARE = 0.05;

/** How far the car drove across each grid sample, in metres, from its own GPS.
 *
 *  The grid is uniform in the sim's lap distance, which is measured along the
 *  track, not along the car: a lap that runs wide through a hairpin drives
 *  further between the same two grid points, at the same speed, and takes
 *  longer. So the step is the car's own path: half the way to the previous
 *  position plus half the way to the next (the lap closes, so the last sample's
 *  next is the first).
 *
 *  Measured on the Long Beach golden file, a clock with a fixed step put a
 *  corner up to 880 ms away from one built on the path, with the sign flipped
 *  (corner 8, a lap that drove 13.7 m more). Against a simulated car with a
 *  known clock, the fixed step was out by up to 320 ms per corner and the path
 *  by under 13 ms (28 ms with positions stored at single precision).
 *
 *  null when the GPS cannot say: missing, or more than STEP_BAD_SHARE of the
 *  steps implausible. A step that is implausible on its own is read as the
 *  lap's median step. */
export function drivenSteps(t: Trace): number[] | null {
  const n = t.speed.length;
  if (n < 10 || t.lat_gps.length !== n || t.lon_gps.length !== n) return null;
  const lat0 = t.lat_gps[0];
  if (!Number.isFinite(lat0) || Math.abs(lat0) > 89) return null;
  const sx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const seg = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1;
    seg[i] = Math.hypot((t.lon_gps[j] - t.lon_gps[i]) * sx, (t.lat_gps[j] - t.lat_gps[i]) * 111320);
  }
  const sorted = seg.filter((s) => Number.isFinite(s)).sort((x, y) => x - y);
  if (sorted.length < n * (1 - STEP_BAD_SHARE)) return null;
  const med = sorted[sorted.length >> 1];
  if (!(med > 0)) return null;
  const lo = med * STEP_PLAUSIBLE[0];
  const hi = med * STEP_PLAUSIBLE[1];
  let bad = 0;
  for (let i = 0; i < n; i++) {
    if (!(seg[i] >= lo && seg[i] <= hi)) {
      seg[i] = med;
      bad++;
    }
  }
  if (bad > n * STEP_BAD_SHARE) return null;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = 0.5 * (seg[i === 0 ? n - 1 : i - 1] + seg[i]);
  return out;
}

/** The lap's clock before it is pinned to the stopwatch: the running sum of
 *  step / speed, each sample crossed at its own speed. `raw[i]` is the time to
 *  reach sample i from sample 0; `total` is the time to come round to sample 0
 *  again. With GPS steps both are seconds; without, they are only in
 *  proportion to time, and `metres` is false. */
export function integrateClock(t: Trace): { raw: number[]; total: number; metres: boolean } {
  const n = t.speed.length;
  const steps = drivenSteps(t);
  const raw = new Array<number>(n).fill(0);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    raw[i] = acc;
    acc += (steps ? steps[i] : 1) / Math.max(t.speed[i], MIN_SPEED_MS);
  }
  return { raw, total: acc, metres: steps != null };
}

/** Elapsed time at each grid point, from sample 0.
 *
 *  dt = ds/v, with ds the path the car drove (drivenSteps). Integrating that
 *  will not land exactly on the recorded lap_time_s — resampling loses a
 *  little — so the curve is scaled until coming round to sample 0 again takes
 *  the recorded lap time. A lap gap read off two of these is then the
 *  difference of the recorded times, which is what the headline claims.
 *
 *  A lap that carries its own clock (`elapsed_s`) is read by that clock. */
export function elapsedCurve(trace: Trace): number[] {
  if (trace.elapsed_s && trace.elapsed_s.length === trace.speed.length) return trace.elapsed_s;
  const { raw, total } = integrateClock(trace);
  const scale = total > 0 ? trace.lap_time_s / total : 0;
  return raw.map((v) => v * scale);
}

/** A stored clock (lap_traces.elapsed_s), if it can be read as one: a
 *  finite number per sample, starting at 0, never running backwards, and
 *  reaching its last sample before the recorded lap time. Kept to 0.1 ms.
 *  Anything else is null, and the lap's clock is rebuilt from its speed and
 *  path instead (elapsedCurve): a broken clock must not become a delta. */
export function measuredClock(values: unknown, n: number, lapTime: number): number[] | null {
  if (!Array.isArray(values) || values.length !== n || n === 0 || !(lapTime > 0)) return null;
  const out = new Array<number>(n);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(values[i]);
    if (!Number.isFinite(v) || v < prev) return null;
    out[i] = Math.round(v * 1e4) / 1e4;
    prev = v;
  }
  if (out[0] !== 0 || out[n - 1] >= lapTime) return null;
  return out;
}

/** Lap B's recorded time minus lap A's: what the cumulative delta reaches on
 *  coming round to sample 0, and what crossing the line adds to it. (Not the
 *  curve's last sample, which is one cell short of the line.) */
export function recordedGap(a: Trace, b: Trace): number {
  return b.lap_time_s - a.lap_time_s;
}

/** Cumulative time lost by lap B against lap A at each point of the lap.
 *  Positive means B is behind. */
export function deltaCurve(a: Trace, b: Trace): number[] {
  const ta = elapsedCurve(a);
  const tb = elapsedCurve(b);
  const n = Math.min(ta.length, tb.length);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = tb[i] - ta[i];
  return out;
}

/** Padding either side of a corner, in samples. A corner's cost begins at the
 *  braking point, which is before the geometry turns in. */
const PAD = 14;

/** Windows must not overlap.
 *
 *  Two corners that share samples both bill the same tenth, the per-corner
 *  deltas then sum to more than the lap gap, and the "straights" remainder goes
 *  negative — which would show the driver time appearing from nowhere. So a
 *  padded window is clamped at the midpoint of the gap to its neighbour: every
 *  sample of the lap belongs to at most one corner, and the arithmetic closes.
 */
/** Where each corner's share of the lap ends: boundary[i] closes corner i.
 *
 *  One boundary per gap between consecutive corners, placed at the midpoint.
 *  The midpoint is the right answer whether the corners are separated (it sits
 *  on the straight between them) or slightly overlapping (it sits inside the
 *  overlap and splits it) — a complex layout has corners that run into each
 *  other, and the ledger still has to divide every sample exactly once.
 *
 *  Corner i owns [boundary[i-1], boundary[i]] (the first corner's start is
 *  boundary[last] - n), so the boundaries partition the whole lap. The report
 *  card leans on that for the ideal lap. */
export function cornerBoundaries(corners: Corner[], n: number): number[] {
  const at = (pct: number) => Math.round(pct * (n - 1));
  const seg = corners.map((c) => ({ s: at(c.start_pct), e: at(c.end_pct) }));
  const last = seg.length - 1;
  return seg.map((cur, i) =>
    Math.round((cur.e + (i === last ? seg[0].s + n : seg[i + 1].s)) / 2),
  );
}

/** A corner's own apex as a grid index inside its window [from, to],
 *  unwrapped as the window is (below 0 or past n where it crosses the line). */
export function apexIndex(corner: Pick<Corner, "apex_pct">, from: number, to: number, n: number): number {
  const fixed = Math.round(corner.apex_pct * (n - 1));
  const at = fixed + n * Math.round((from + to) / 2 / n - fixed / n);
  return Math.min(to, Math.max(from, at));
}

/** Where a corner's speed is read, in words: its slowest point, or the apex
 *  of a bend lifted through (types.ts Corner.kind), whose speed may rise all
 *  the way round. */
export const speedPointOf = (c: Pick<Corner, "kind">): "slowest point" | "apex" =>
  c.kind === "lift" ? "apex" : "slowest point";

export function cornerWindows(corners: Corner[], n: number): { from: number; to: number }[] {
  const at = (pct: number) => Math.round(pct * (n - 1));
  const seg = corners.map((c) => ({ s: at(c.start_pct), e: at(c.end_pct) }));
  const last = seg.length - 1;
  const boundary = cornerBoundaries(corners, n);

  // Indices are left unwrapped on purpose; readAt() below unwraps the
  // cumulative delta curve across the start/finish line.
  return seg.map(({ s, e }, i) => ({
    from: Math.max(s - PAD, i === 0 ? boundary[last] - n : boundary[i - 1]),
    to: Math.min(e + PAD, boundary[i]),
  }));
}

export function buildLedger(
  corners: Corner[],
  a: Trace,
  b: Trace,
): CornerLedger {
  const n = Math.min(a.speed.length, b.speed.length);
  const delta = deltaCurve(a, b);
  const wrap = (i: number) => ((i % n) + n) % n;
  const win = cornerWindows(corners, n);

  // Reading the cumulative curve across a window that crosses the start/finish
  // line would subtract the whole lap's delta. Unwrap by adding the lap total
  // back on for the part that has already crossed.
  const lapDelta = recordedGap(a, b);
  const readAt = (i: number): number => {
    const k = wrap(i);
    return i < 0 ? delta[k] - lapDelta : i >= n ? delta[k] + lapDelta : delta[k];
  };

  const list: CornerDelta[] = corners.map((corner, idx) => {
    const { from, to } = win[idx];

    // Four equal sub-sections: entry, run to the apex, apex out, exit.
    const step = (to - from) / 4;
    const bounds = [0, 1, 2, 3, 4].map((q) => Math.round(from + step * q));
    const sections = [0, 1, 2, 3].map(
      (q) => readAt(bounds[q + 1]) - readAt(bounds[q]),
    ) as [number, number, number, number];

    const total = sections.reduce((s, v) => s + v, 0);

    let minA = Infinity;
    let minB = Infinity;
    if (corner.kind === "lift") {
      // A bend lifted through: both laps at its apex (speedPointOf).
      const k = wrap(apexIndex(corner, from, to, n));
      minA = a.speed[k];
      minB = b.speed[k];
    } else {
      for (let i = from; i <= to; i++) {
        const k = wrap(i);
        minA = Math.min(minA, a.speed[k]);
        minB = Math.min(minB, b.speed[k]);
      }
    }

    // "Most of it" means the sub-section that contributed most in the direction
    // the corner actually went. For a loss that is the largest positive slice;
    // for a gain, the largest negative one.
    const dominant =
      total > 0
        ? sections.indexOf(Math.max(...sections))
        : sections.indexOf(Math.min(...sections));

    return {
      corner,
      sections,
      delta: total,
      dominant,
      minSpeedA: minA,
      minSpeedB: minB,
      from,
      to,
    };
  });

  const cornerSum = list.reduce((s, c) => s + c.delta, 0);

  return {
    lapA: a.lap_number,
    lapB: b.lap_number,
    corners: list,
    lapDelta,
    // NOT distributed into the corners. See the caption this drives.
    remainder: lapDelta - cornerSum,
    maxAbs: Math.max(...list.map((c) => Math.abs(c.delta)), 1e-6),
  };
}

/** The observation copy for one corner.
 *
 *  Every phrasing here describes; none prescribes. There is no "you should
 *  brake later" in this function and there must never be one — the setup and
 *  technique call stays with the driver. */
export function observation(c: CornerDelta): string {
  const ms = Math.abs(c.delta * 1000).toFixed(0);
  const where = SECTION_LABEL[c.dominant];

  if (c.delta > MATCHED_BAND_S) {
    const kmh = Math.abs((c.minSpeedA - c.minSpeedB) * 3.6).toFixed(0);
    const sense = c.minSpeedB < c.minSpeedA ? "slower" : "faster";
    return `${ms} ms, most of it ${where} · ${kmh} km/h ${sense} at the ${speedPointOf(c.corner)}`;
  }
  if (c.delta < -MATCHED_BAND_S) {
    return `${ms} ms taken back, mostly ${where}`;
  }
  return "matched the reference lap here, inside 4 ms";
}

/** Shortened for the phone's single-line row. Same claim, fewer words. */
export function observationShort(c: CornerDelta): string {
  const ms = Math.abs(c.delta * 1000).toFixed(0);
  const where = SECTION_LABEL[c.dominant];
  if (c.delta > MATCHED_BAND_S) return `${ms} ms, most of it ${where}`;
  if (c.delta < -MATCHED_BAND_S) return `${ms} ms taken back, mostly ${where}`;
  return "matched, inside 4 ms";
}

/** Ranked worst-first — the order the product leads with. */
export function ranked(ledger: CornerLedger): CornerDelta[] {
  return [...ledger.corners].sort((x, y) => y.delta - x.delta);
}
