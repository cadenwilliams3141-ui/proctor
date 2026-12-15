/* How widely the driver's own clean laps spread through each corner
 * (2026-12-15).
 *
 * The corner history shows each session by its quickest clean lap; this is
 * every other clean lap too. Each one is read through each corner exactly as
 * the history and the report card read one (history.readCornerMarks): the
 * lap's clock across the corner's stretch, its slowest point in the turn,
 * where its braking began, its speed at the exit.
 *
 * The spread is the MIDDLE HALF: from the 25th percentile of the laps to the
 * 75th, read between laps the way numpy reads them by default. A lap with a
 * moment in it moves the full range as far as the moment went; it moves the
 * middle half by at most one lap's place. It needs MIN_SPREAD_LAPS clean
 * laps, the number grades need: with fewer, a quarter of the laps is less
 * than one lap, and the band would be drawn between laps that were never
 * driven.
 *
 * Described, never graded. A wide spread says the laps differed there, not
 * which of them was right, and a narrow one says they were alike, not good. */

import { readCornerMarks, windowTimes, type CornerMark } from "@/lib/proctor/history";
import { elapsedCurve } from "@/lib/proctor/ledger";
import type { Corner, Trace } from "@/lib/proctor/types";

/** Clean laps a spread needs (= MIN_GRADED_LAPS, card.ts). */
export const MIN_SPREAD_LAPS = 5;

/** The middle half and the ends of a set of laps' numbers. */
export interface Spread {
  n: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  /** q3 − q1: the width of the middle half. */
  mid: number;
}

/** The p-quantile of ascending numbers, linear between neighbours (numpy's
 *  default, "type 7"). */
export function quantile(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const h = (n - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(h);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

/** The spread of some laps' numbers; null below MIN_SPREAD_LAPS. Numbers
 *  that are not finite are no lap's and are left out first. */
export function spreadOf(values: number[]): Spread | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (v.length < MIN_SPREAD_LAPS) return null;
  const q1 = quantile(v, 0.25);
  const q3 = quantile(v, 0.75);
  return { n: v.length, min: v[0], q1, median: quantile(v, 0.5), q3, max: v[v.length - 1], mid: q3 - q1 };
}

/** Where a lap stops being part of the spread's shape and starts being a
 *  moment: one and a half middle halves past the slow end of it (Tukey's
 *  fence). Charts keep their scale to this, and draw a lap beyond it at the
 *  edge, so one slide does not flatten every other lap into a line. */
export function upperFence(s: Spread): number {
  return s.q3 + 1.5 * s.mid;
}

/** The top of a time scale that draws several sessions' laps through one
 *  corner: each session with a spread counts up to its fence (or its slowest
 *  lap, if that is nearer), so one lap with a moment in it does not squash
 *  every other session's laps into a line. A session too small for a spread
 *  sets nothing here. Null when no session has a spread: then nothing is
 *  known to be a moment, and every lap belongs on the scale. */
export function spreadCeiling(groups: (number[] | null | undefined)[]): number | null {
  let top: number | null = null;
  for (const g of groups) {
    const s = g ? spreadOf(g) : null;
    if (!s) continue;
    const reach = Math.min(s.max, upperFence(s));
    top = top == null ? reach : Math.max(top, reach);
  }
  return top;
}

/** One clean lap read through one corner. */
export interface LapMark {
  lap: number;
  mark: CornerMark;
}

/** One corner, every clean lap of a session through it. */
export interface CornerSpread {
  corner: Corner;
  /** Lap order. */
  laps: LapMark[];
  /** The lap with the lowest time through the corner; the earliest on a tie. */
  quickest: LapMark | null;
  /** Seconds through the corner's stretch. */
  time: Spread | null;
  /** Metres before the apex the braking began, over the laps that braked
   *  for this turn. A lap that did not is left out, not counted as zero. */
  brake: Spread | null;
  /** The slowest point in the turn, m/s. */
  slowest: Spread | null;
}

/** Every corner, every clean lap, in corner order. `clean` is the session's
 *  clean laps (types.isUsable); a lap with no recorded time is left out, as
 *  readCornerMarks leaves it. */
export function sessionSpreads(corners: Corner[], clean: Trace[], metresPerSample: number | null): CornerSpread[] {
  const read = [...clean]
    .sort((a, b) => a.lap_number - b.lap_number)
    .map((t) => ({ lap: t.lap_number, marks: readCornerMarks(corners, t, metresPerSample) }));
  return corners.map((corner) => {
    const laps: LapMark[] = [];
    for (const r of read) {
      const mark = r.marks[corner.id];
      if (mark && Number.isFinite(mark.timeS)) laps.push({ lap: r.lap, mark });
    }
    let quickest: LapMark | null = null;
    for (const l of laps) if (!quickest || l.mark.timeS < quickest.mark.timeS) quickest = l;
    return {
      corner,
      laps,
      quickest,
      time: spreadOf(laps.map((l) => l.mark.timeS)),
      brake: spreadOf(laps.flatMap((l) => (l.mark.brakeM == null ? [] : [l.mark.brakeM]))),
      slowest: spreadOf(laps.map((l) => l.mark.minSpeed)),
    };
  });
}

/** Widest middle half of time first. Corners without a spread go last, in
 *  corner order, so the list never reads as if they were the steadiest. */
export function bySpread(rows: CornerSpread[]): CornerSpread[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const x = a.r.time?.mid;
      const y = b.r.time?.mid;
      if (x == null || y == null) return x == null && y == null ? a.i - b.i : x == null ? 1 : -1;
      return y - x || a.i - b.i;
    })
    .map(({ r }) => r);
}

/** Every clean lap of one session through each corner, seconds, ascending,
 *  keyed by corner id: what the history's spread of a session is read from.
 *  Each lap's clock is read as the history reads it (elapsedCurve), so the
 *  session's quickest lap appears among these at the time its own row shows. */
export function lapTimesByCorner(corners: Corner[], laps: Trace[]): Record<number, number[]> {
  const out: Record<number, number[]> = {};
  for (const c of corners) out[c.id] = [];
  for (const t of laps) {
    const times = windowTimes(corners, elapsedCurve(t), t.lap_time_s);
    times.forEach((s, i) => {
      if (Number.isFinite(s)) out[corners[i].id].push(Math.round(s * 1000) / 1000);
    });
  }
  for (const c of corners) out[c.id].sort((a, b) => a - b);
  return out;
}

/** How the middle half of a corner reads in a sentence or a cell, at the
 *  precision the history prints times. */
export const fmtMid = (s: Spread) => `${s.mid.toFixed(2)} s`;

/** Lanes that keep dots along one axis off each other. In position order,
 *  each dot takes the first lane (0, −1, +1, −2, +2, …) whose last dot is at
 *  least `gap` behind it; when every lane is taken it goes in lane 0 and
 *  overlaps. Lanes come back in the input's order; multiply by the distance
 *  between lanes to draw. */
export function swarmLanes(positions: number[], gap: number, lanes = 5): number[] {
  const order = positions.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p || a.i - b.i);
  const seq = Array.from({ length: lanes }, (_, k) => (k % 2 === 0 ? k / 2 : -(k + 1) / 2));
  const last = new Map<number, number>();
  const out = new Array<number>(positions.length).fill(0);
  for (const { p, i } of order) {
    const lane = seq.find((l) => !last.has(l) || p - (last.get(l) as number) >= gap) ?? 0;
    last.set(lane, p);
    out[i] = lane;
  }
  return out;
}
