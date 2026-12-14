/* Turning the distance grid back into time.
 *
 * ┌ THE BUG THIS EXISTS TO FIX ─────────────────────────────────────────────┐
 * │ Every trace in this app is resampled onto a grid that is uniform in     │
 * │ DISTANCE — 1000 samples evenly spaced around the lap. The Live screen   │
 * │ used to sweep that grid at a constant rate, which meant the car crossed │
 * │ every sample in the same number of milliseconds. On screen that is a    │
 * │ car travelling at one fixed speed the whole way round: it crawls down   │
 * │ the straights and flies through the hairpin, which is backwards.        │
 * │                                                                         │
 * │ The fix does not need a schema change or a re-ingest, because the time  │
 * │ base was never actually lost. The speed at each sample is recorded, and │
 * │ so is where the car was, so the time to cross sample i is ds_i/v_i with │
 * │ ds_i the path the car drove there, and the running sum of that IS the   │
 * │ elapsed time around the lap. The curve is normalised so its total       │
 * │ equals the lap time that was actually recorded, which pins both ends to │
 * │ a measurement.                                                          │
 * │                                                                         │
 * │ What this is NOT: a re-simulation. Between two grid samples the         │
 * │ position is interpolated, because that is all the stored data can say.  │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * The clock is the delta traces' own (ledger.ts elapsedCurve, which says how
 * ds is measured), so a lap's sweep finishes at the same moment its delta
 * curve does.
 */

import { elapsedCurve, integrateClock } from "@/lib/proctor/ledger";
import type { Trace } from "@/lib/proctor/types";

export interface Timebase {
  /** Seconds elapsed at each distance sample. Monotonic, starts at 0. */
  elapsed: number[];
  /** The lap's own recorded time — the last value the curve reaches. */
  lapTime: number;
  /** Fractional distance-grid index at `seconds` into the lap. */
  indexAt(seconds: number): number;
  /** Seconds into the lap at a fractional distance-grid index. */
  timeAt(index: number): number;
}

export function buildTimebase(trace: Trace): Timebase {
  const n = trace.speed.length;

  if (n === 0) {
    return {
      elapsed: [0],
      lapTime: 0,
      indexAt: () => 0,
      timeAt: () => 0,
    };
  }

  /* The recorded lap time wins: the clock is stretched onto it (elapsedCurve).
     A partial lap reaches the UI with no time recorded, and scaling onto zero
     would freeze the marker, so it keeps its own integral instead: seconds
     when its GPS gives the path, in proportion to them when it does not. */
  let elapsed: number[];
  let lapTime: number;
  if (trace.lap_time_s > 0) {
    elapsed = elapsedCurve(trace);
    lapTime = trace.lap_time_s;
  } else {
    const clock = integrateClock(trace);
    elapsed = clock.raw;
    lapTime = clock.total;
  }

  const indexAt = (seconds: number): number => {
    if (!Number.isFinite(seconds) || seconds <= 0) return 0;
    if (seconds >= lapTime) return n - 1;

    // Binary search the monotonic curve, then interpolate inside the cell so
    // the car glides rather than stepping from sample to sample.
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (elapsed[mid] <= seconds) lo = mid;
      else hi = mid;
    }
    const span = elapsed[hi] - elapsed[lo];
    return span > 0 ? lo + (seconds - elapsed[lo]) / span : lo;
  };

  const timeAt = (index: number): number => {
    if (!Number.isFinite(index) || index <= 0) return 0;
    if (index >= n - 1) return lapTime;
    const lo = Math.floor(index);
    const f = index - lo;
    return elapsed[lo] + (elapsed[lo + 1] - elapsed[lo]) * f;
  };

  return { elapsed, lapTime, indexAt, timeAt };
}

/** Read a channel at a fractional grid index, interpolating between samples.
 *
 *  The playhead now lands between samples most of the time — it is driven by
 *  wall-clock time, not by the grid — so rounding to the nearest sample would
 *  put visible stair-steps into the speed readout on a fast straight. */
export function sampleAt(values: number[], index: number): number {
  const n = values.length;
  if (n === 0) return 0;
  const wrapped = ((index % n) + n) % n;
  const lo = Math.floor(wrapped);
  const hi = (lo + 1) % n;
  const f = wrapped - lo;
  return values[lo] + (values[hi] - values[lo]) * f;
}

/** The same, for a channel where interpolating would invent a value that never
 *  existed — gear is 3 or 4, never 3.4. */
export function stepAt(values: number[], index: number): number {
  const n = values.length;
  if (n === 0) return 0;
  return values[((Math.round(index) % n) + n) % n];
}
