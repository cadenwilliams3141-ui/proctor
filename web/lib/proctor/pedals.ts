/* Which pedal the driver was on, sample by sample, for colouring a line.
 * Pure, so it is tested.
 *
 * Four states, not two: both pedals at once is its own thing (left-foot
 * braking, or a trail of throttle into a corner), and neither pedal is coasting,
 * which is worth seeing on a line because it is distance spent not braking and
 * not accelerating. */

import { pedal } from "@/lib/proctor/card";
import { CH, INK } from "@/lib/proctor/channels";
import type { Trace } from "@/lib/proctor/types";

export type PedalState = "brake" | "throttle" | "both" | "coast";

/** How each state is drawn on a line, and named in its key. */
export const PEDAL_COLOR: Record<PedalState, string> = {
  // Getters: the colours are the look's at the moment they are drawn.
  get brake() {
    return CH.loss;
  },
  get throttle() {
    return CH.gain;
  },
  get both() {
    return CH.warn;
  },
  get coast() {
    return INK.neutral500;
  },
};
export const PEDAL_LABEL: Record<PedalState, string> = {
  brake: "brake",
  throttle: "throttle",
  both: "both",
  coast: "neither",
};

/** A pedal counts as pressed above this fraction of its travel. Below it is
 *  sensor noise and a resting foot, not an input. */
export const PEDAL_ON = 0.05;

/** The brake channel is the pedal under the foot (brake_raw, before the ABS),
 *  falling back to the applied channel on a car without it, as the card does. */
export function pedalStates(t: Trace): PedalState[] {
  const br = pedal(t);
  const n = Math.min(br.length, t.throttle.length);
  const out: PedalState[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const b = br[i] > PEDAL_ON;
    const th = t.throttle[i] > PEDAL_ON;
    out[i] = b && th ? "both" : b ? "brake" : th ? "throttle" : "coast";
  }
  return out;
}

export interface PedalRun {
  state: PedalState;
  /** Inclusive sample range, unwrapped like the span it came from. Each run
   *  shares its first sample with the end of the run before it, so the runs
   *  drawn one after another make one unbroken line. */
  from: number;
  to: number;
}

/** Consecutive runs of one state across a span that may wrap past the line. */
export function pedalRuns(states: PedalState[], from = 0, to = states.length - 1): PedalRun[] {
  const n = states.length;
  if (n === 0 || to < from) return [];
  const at = (i: number) => states[((i % n) + n) % n];
  const runs: PedalRun[] = [];
  let start = from;
  for (let i = from + 1; i <= to; i++) {
    if (at(i) !== at(start)) {
      runs.push({ state: at(start), from: start, to: i });
      start = i;
    }
  }
  runs.push({ state: at(start), from: start, to });
  return runs;
}

/** How much of a span each state took, as fractions of its samples. */
export function pedalShares(states: PedalState[], from = 0, to = states.length - 1): Record<PedalState, number> {
  const n = states.length;
  const out: Record<PedalState, number> = { brake: 0, throttle: 0, both: 0, coast: 0 };
  if (n === 0 || to < from) return out;
  for (let i = from; i <= to; i++) out[states[((i % n) + n) % n]]++;
  const total = to - from + 1;
  for (const k of Object.keys(out) as PedalState[]) out[k] /= total;
  return out;
}
