/* The most grip the driver has used in each corner (2026-12-16).
 *
 * For every clean lap of the session, the hardest it cornered through each
 * corner: the peak of its sideways force, averaged over SMOOTH_SAMPLES grid
 * samples first so that one kerb strike is not counted as grip. Per corner:
 * the most any clean lap used there, which lap, and how many laps came within
 * NEAR_G of it, next to lap A's and lap B's own.
 *
 * This compares the driver with themselves, not with a model: "lap 14 turned
 * at 1.63 g through T3; this lap 1.36 g". It says the car was turned that hard
 * there once, not that it can be every lap, and not why. A different line
 * through the same stretch turns harder too, and a car sliding wide turns
 * less hard than one that grips. So it is shown as a reading, never graded,
 * and the lap count beside it shows how often it happened. Measured on Road
 * Atlanta, 24 clean laps: the best lap's peaks sit 0.00–0.15 g under the most
 * in each corner, the slowest clean lap's 0.24–0.38 g under
 * (docs/coaching/pro-ideal-lap.md). */

import { cornerWindows } from "@/lib/proctor/ledger";
import type { Corner, Trace } from "@/lib/proctor/types";

/** Standard gravity: lat_accel is m/s², a reading is in g. */
export const G = 9.80665;
/** Grid samples averaged before the peak is taken: about 20 m on a 4 km lap,
 *  a quarter to half a second at corner speeds. */
export const SMOOTH_SAMPLES = 5;
/** Laps within this of the most count as having used it too. */
export const NEAR_G = 0.05;
/** Lap B this far under the most is worth marking. */
export const SHORT_G = 0.1;

export interface CornerGripUsed {
  cornerId: number;
  /** Peak sideways force through the corner, g. null: no usable samples. */
  a: number | null;
  b: number | null;
  /** The most any clean lap used here, and the lap that did it. */
  most: number | null;
  mostLap: number | null;
  /** Clean laps within NEAR_G of the most, the one that set it included. */
  near: number;
  /** Clean laps read. */
  laps: number;
}

const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** The peak of |lat_accel| over [from, to] (unwrapped indices), each sample
 *  first averaged with its neighbours; g. null when none are finite. */
export function peakLateralG(t: Trace, from: number, to: number, smooth = SMOOTH_SAMPLES): number | null {
  const v = t.lat_accel;
  const n = v.length;
  if (n === 0 || to < from) return null;
  const half = Math.floor(smooth / 2);
  let peak: number | null = null;
  for (let i = from; i <= to; i++) {
    let sum = 0;
    let k = 0;
    for (let j = i - half; j <= i + half; j++) {
      const x = v[wrap(j, n)];
      if (Number.isFinite(x)) {
        sum += Math.abs(x);
        k++;
      }
    }
    // A sample with fewer than half its neighbours is not averaged: skip it.
    if (k * 2 <= smooth) continue;
    const g = sum / k / G;
    if (peak == null || g > peak) peak = g;
  }
  return peak;
}

/** Each corner's peak sideways force on lap A, lap B and every clean lap. */
export function gripUsed(corners: Corner[], clean: Trace[], a: Trace, b: Trace): CornerGripUsed[] {
  const n = Math.min(a.lat_accel.length, b.lat_accel.length, ...clean.map((t) => t.lat_accel.length));
  if (corners.length === 0 || !(n > 0)) return [];
  const win = cornerWindows(corners, n);
  return corners.map((c, i) => {
    const { from, to } = win[i];
    let most: number | null = null;
    let mostLap: number | null = null;
    const peaks: number[] = [];
    for (const t of clean) {
      const p = peakLateralG(t, from, to);
      if (p == null) continue;
      peaks.push(p);
      if (most == null || p > most) {
        most = p;
        mostLap = t.lap_number;
      }
    }
    return {
      cornerId: c.id,
      a: peakLateralG(a, from, to),
      b: peakLateralG(b, from, to),
      most,
      mostLap,
      near: most == null ? 0 : peaks.filter((p) => p >= most! - NEAR_G).length,
      laps: peaks.length,
    };
  });
}
