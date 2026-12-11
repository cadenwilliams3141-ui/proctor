/* The shared cursor: one position along the lap that the map, the corner traces
 * and the line view all point at. Pure, so it is tested.
 *
 * The cursor is a lap FRACTION (0..1), not a sample index, because the screens
 * that read it do not all hold arrays of the same length: the traces sit on the
 * parser's grid, the accumulated track surface on its own bins. A fraction means
 * the same place on all of them.
 *
 * The parser's grid puts sample i at the MIDDLE of its slice of the lap,
 * (i + 0.5) / n (laps.py), so the conversions below carry that half-sample. */

import { cornerWindows } from "@/lib/proctor/ledger";
import type { Corner, Trace } from "@/lib/proctor/types";

const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** Lap fraction to a fractional sample index on an n-sample grid, in [0, n). */
export function indexAt(pct: number, n: number): number {
  if (n <= 0) return 0;
  return wrap(pct * n - 0.5, n);
}

/** Sample index (any integer or fraction, wrapped) to a lap fraction in [0, 1). */
export function pctAt(i: number, n: number): number {
  if (n <= 0) return 0;
  return wrap(i + 0.5, n) / n;
}

/** The nearest whole sample to a lap fraction. */
export function sampleAt(pct: number, n: number): number {
  return wrap(Math.round(indexAt(pct, n)), n);
}

/** Move the cursor by whole samples, wrapping past the line in either direction. */
export function stepCursor(pct: number, n: number, samples: number): number {
  return pctAt(Math.round(indexAt(pct, n)) + samples, n);
}

/** Put a wrapped sample index inside a span that may run past either end of the
 *  lap, the way a corner window can straddle the line. null when it is not in
 *  the span at all. */
export function unwrapInto(i: number, n: number, from: number, to: number): number | null {
  for (const k of [i, i - n, i + n]) if (k >= from && k <= to) return k;
  return null;
}

/** The sample nearest a point, among already-projected sample positions.
 *
 *  `around` limits the search to `reach` samples either side of a known index.
 *  Dragging uses it: where a circuit crosses itself or doubles back alongside
 *  itself, the nearest sample overall can be on the other road, and a cursor
 *  that jumps across to it mid-drag reads as broken. A fresh press searches the
 *  whole lap. Samples that are not finite (survey gaps) are skipped.
 *
 *  Returns the index and how far away it was, in the same units as the points. */
export function nearestSample(
  px: number,
  py: number,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  around: number | null = null,
  reach = 60,
): { index: number; dist: number } | null {
  const n = Math.min(xs.length, ys.length);
  if (n === 0) return null;
  let best = -1;
  let bestD = Infinity;
  const visit = (k: number) => {
    const x = xs[k];
    const y = ys[k];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const d = (x - px) ** 2 + (y - py) ** 2;
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  };
  if (around == null || reach * 2 + 1 >= n) {
    for (let k = 0; k < n; k++) visit(k);
  } else {
    const c = Math.round(around);
    for (let d = -reach; d <= reach; d++) visit(wrap(c + d, n));
  }
  return best < 0 ? null : { index: best, dist: Math.sqrt(bestD) };
}

/** The corner whose share of the lap holds this fraction, or null on a straight.
 *  Uses the ledger's own windows, so it agrees with which corner a tenth was
 *  billed to. */
export function cornerAt(corners: Corner[], pct: number, n: number): Corner | null {
  if (corners.length === 0 || n <= 0) return null;
  const i = sampleAt(pct, n);
  const win = cornerWindows(corners, n);
  for (let c = 0; c < corners.length; c++) {
    if (unwrapInto(i, n, win[c].from, win[c].to) != null) return corners[c];
  }
  return null;
}

/** The apex after (dir 1) or before (dir -1) the cursor, wrapping round the lap.
 *  Ties go past the corner the cursor is already sitting on, so pressing the key
 *  twice moves twice. */
export function adjacentApex(corners: Corner[], pct: number, dir: 1 | -1): Corner | null {
  if (corners.length === 0) return null;
  const eps = 1e-6;
  const sorted = [...corners].sort((p, q) => p.apex_pct - q.apex_pct);
  if (dir === 1) return sorted.find((c) => c.apex_pct > pct + eps) ?? sorted[0];
  return [...sorted].reverse().find((c) => c.apex_pct < pct - eps) ?? sorted[sorted.length - 1];
}

export interface CursorReading {
  /** Metres from the line, or null when the lap length is unknown. */
  metres: number | null;
  speedA: number;
  speedB: number;
  gearA: number;
  gearB: number;
  /** Seconds lap B was behind (+) or ahead of (−) lap A at this point. */
  delta: number;
}

/** What both laps were doing at the cursor, read straight off the traces.
 *  `delta` is the precomputed deltaCurve(a, b), passed in so a pointer move
 *  does not rebuild it. */
export function readAt(
  a: Trace,
  b: Trace,
  delta: number[],
  pct: number,
  lapLengthM: number | null,
): CursorReading | null {
  const n = Math.min(a.speed.length, b.speed.length, delta.length);
  if (n === 0) return null;
  const i = sampleAt(pct, n);
  return {
    metres: lapLengthM == null ? null : pct * lapLengthM,
    speedA: a.speed[i],
    speedB: b.speed[i],
    gearA: a.gear[i],
    gearB: b.gear[i],
    delta: delta[i],
  };
}

