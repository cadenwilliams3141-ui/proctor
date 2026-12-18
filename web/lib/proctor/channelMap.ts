/* The track map coloured by a channel (2026-12-18, the Analysis page).
 *
 * Pure: which channels the map can be coloured by, the scale both laps share
 * (so switching between lap A and lap B never re-scales the colours under the
 * driver), and the colour of each grid point. Missing stays missing: a point
 * with no value is drawn as bare road, never as the scale's low end. */

import { LINE_HELD, LINE_NO_FIX } from "@/lib/proctor/lineCheck";
import { VARIABLES } from "@/lib/proctor/mathChannels";
import { fmtGear } from "@/lib/proctor/traceChannels";
import type { Trace } from "@/lib/proctor/types";

export type MapKind = "scale" | "flag";

export interface MapChannel {
  id: string;
  label: string;
  unit: string;
  kind: MapKind;
  /** What the colours mean, in a few words: the legend's line. */
  blurb: string;
  fmt: (v: number) => string;
  values: (t: Trace) => number[] | null;
  /** Why a lap may have none, for the legend. */
  absent?: string;
}

const READ_BEFORE = "laps read before 18 December 2026 carry none; upload the file again to add it";

const r0 = (v: number) => `${Math.round(v)}`;
const r2 = (v: number) => v.toFixed(2);
const r1 = (v: number) => v.toFixed(1);
const abs = (xs: number[] | null) => xs?.map(Math.abs) ?? null;

export const MAP_CHANNELS: MapChannel[] = [
  { id: "speed", label: "Speed", unit: "km/h", kind: "scale", blurb: "slow to fast", fmt: r0, values: VARIABLES.speed.of },
  { id: "gear", label: "Gear", unit: "", kind: "scale", blurb: "low gear to high", fmt: fmtGear, values: VARIABLES.gear.of },
  { id: "throttle", label: "Throttle", unit: "%", kind: "scale", blurb: "off to flat out", fmt: r0, values: VARIABLES.throttle.of },
  { id: "pedal", label: "Brake pedal", unit: "%", kind: "scale", blurb: "off to the hardest you pressed", fmt: r0, values: VARIABLES.pedal.of },
  { id: "lat_g", label: "Cornering g", unit: "g", kind: "scale", blurb: "either way, none to the most", fmt: r2, values: (t) => abs(VARIABLES.lat_g.of(t)) },
  { id: "long_g", label: "Long g", unit: "g", kind: "scale", blurb: "hardest braking to hardest accelerating", fmt: r2, values: VARIABLES.long_g.of },
  { id: "rpm", label: "Revs", unit: "rpm", kind: "scale", blurb: "low to high", fmt: r0, values: VARIABLES.rpm.of },
  { id: "steer", label: "Steering", unit: "°", kind: "scale", blurb: "either way, straight to the most lock", fmt: r0, values: (t) => abs(VARIABLES.steer.of(t)) },
  { id: "abs", label: "ABS", unit: "", kind: "flag", blurb: "where the ABS was working", fmt: (v) => (v ? "on" : "off"), values: VARIABLES.abs.of, absent: "this car records no ABS channel" },
  // Wheel slip and ride height (2026-12-18, migration 010): laps ingested
  // before, or files without the channel, have none, and the map says so.
  { id: "slip_front", label: "Front slip", unit: "%", kind: "scale", blurb: "front wheels off the car's speed, either way, none to the most", fmt: r1, values: (t) => abs(VARIABLES.slip_front.of(t)), absent: READ_BEFORE },
  { id: "slip_rear", label: "Rear slip", unit: "%", kind: "scale", blurb: "rear wheels off the car's speed, either way, none to the most", fmt: r1, values: (t) => abs(VARIABLES.slip_rear.of(t)), absent: READ_BEFORE },
  { id: "ride_front", label: "Front ride height", unit: "mm", kind: "scale", blurb: "lowest to highest", fmt: r1, values: VARIABLES.ride_front.of, absent: `the file has no ride-height channel, or ${READ_BEFORE}` },
  { id: "ride_rear", label: "Rear ride height", unit: "mm", kind: "scale", blurb: "lowest to highest", fmt: r1, values: VARIABLES.ride_rear.of, absent: `the file has no ride-height channel, or ${READ_BEFORE}` },
];

/** Where a lap's own line cannot be drawn: no GPS fix there, or a point held
 *  over a gap (lineCheck). */
export function drawable(t: Trace, i: number): boolean {
  const f = t.line_faults?.[i];
  if (f === LINE_NO_FIX || f === LINE_HELD) return false;
  return Number.isFinite(t.lat_gps[i]) && Number.isFinite(t.lon_gps[i]);
}

/** The range both laps share: the least and most finite value in either. */
export function sharedRange(...series: (number[] | null)[]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) {
    if (!s) continue;
    for (const v of s) {
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** 0..1 along the shared range; NaN for a missing value. A flat range (one
 *  value everywhere) sits in the middle rather than at an end. */
export function position(v: number, [lo, hi]: [number, number]): number {
  if (!Number.isFinite(v)) return NaN;
  if (hi === lo) return 0.5;
  return Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
}

/** Runs of neighbouring points that land in the same colour step, so a lap is
 *  drawn as a few hundred paths rather than a thousand. `step` is how many
 *  colour steps the scale has. A missing value ends a run. */
export function colourRuns(pos: number[], ok: (i: number) => boolean, steps = 24): { from: number; to: number; step: number }[] {
  const out: { from: number; to: number; step: number }[] = [];
  let cur: { from: number; to: number; step: number } | null = null;
  for (let i = 0; i < pos.length; i++) {
    const p = pos[i];
    if (!ok(i) || !Number.isFinite(p)) {
      cur = null;
      continue;
    }
    const s = Math.min(steps - 1, Math.floor(p * steps));
    if (cur && cur.step === s && cur.to === i - 1) cur.to = i;
    else {
      // Each run starts at the previous point, so neighbouring runs join.
      cur = { from: cur && cur.to === i - 1 ? i - 1 : i, to: i, step: s };
      out.push(cur);
    }
  }
  return out;
}
