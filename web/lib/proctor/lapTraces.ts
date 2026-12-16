/* The whole lap, start to finish, as stacked lanes: the arithmetic behind the
 * "Whole lap" panel (components/proctor/lap/LapTraces.tsx).
 *
 * Every lane is the two laps' own channels on the shared distance grid, and
 * every scale is fitted to what the two laps did, except the pedals, which are
 * drawn on their full travel so "flat out" always sits at the top of the lane.
 * The gap lane is ledger.deltaCurve, the same curve the map colours and the
 * card adds up, so the three cannot disagree. */

import { pedal } from "@/lib/proctor/card";
import { MATCHED_BAND_S } from "@/lib/proctor/channels";
import type { Corner, Trace } from "@/lib/proctor/types";

export type LaneKey = "gap" | "speed" | "throttle" | "brake" | "steer";

export interface Lane {
  key: LaneKey;
  label: string;
  unit: string;
  /** Lap A's values, or for the gap lane the one gap curve. */
  a: number[];
  /** Lap B's values; null for the gap lane, which is already B against A. */
  b: number[] | null;
  /** A modelled line drawn with the laps (the limits lap's speed), or null. */
  model?: number[] | null;
  domain: [number, number];
  /** Relative height. */
  weight: number;
  fmt: (v: number) => string;
}

export const LANE_KEYS: LaneKey[] = ["gap", "speed", "throttle", "brake", "steer"];

const finite = (v: number) => Number.isFinite(v);

/** The lowest and highest finite value across the given series, or null. */
export function extent(...series: number[][]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series)
    for (const v of s)
      if (finite(v)) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
  return lo <= hi ? [lo, hi] : null;
}

/** A range with room above and below, so a line never runs along an edge. */
export function padded([lo, hi]: [number, number], frac = 0.06): [number, number] {
  const span = hi - lo || Math.abs(hi) || 1;
  return [lo - span * frac, hi + span * frac];
}

/** A range centred on zero that holds every value: steering left and right,
 *  and the gap ahead and behind, read the same distance from the middle. */
export function symmetric(series: number[][], floor: number): [number, number] {
  const e = extent(...series);
  const m = Math.max(floor, e ? Math.max(Math.abs(e[0]), Math.abs(e[1])) : 0);
  return [-m * 1.08, m * 1.08];
}

const deg = (t: Trace) => t.steer.map((r) => (r * 180) / Math.PI);
const kmhOf = (t: Trace) => t.speed.map((v) => v * 3.6);
const pctOf = (xs: number[]) => xs.map((v) => v * 100);

/** The five lanes, top to bottom. `gap` is deltaCurve(a, b): seconds lap B
 *  was behind (+) or ahead (−) of lap A at each sample. */
/** The lanes for laps A and B. `modelSpeed` (m/s per sample, the limits lap)
 *  is drawn in the speed lane when given and the scale widens to hold it; one
 *  on another grid is left out rather than stretched to fit. */
export function buildLanes(a: Trace, b: Trace, gap: number[], modelSpeed: number[] | null = null): Lane[] {
  const speedA = kmhOf(a);
  const speedB = kmhOf(b);
  const steerA = deg(a);
  const steerB = deg(b);
  const model = modelSpeed && modelSpeed.length === a.speed.length ? modelSpeed.map((v) => v * 3.6) : null;
  const sp = extent(speedA, speedB, ...(model ? [model] : [])) ?? [0, 1];
  return [
    {
      key: "gap",
      label: "Gap",
      unit: "s",
      a: gap,
      b: null,
      // Never narrower than the band the app calls level, or a lap matched to
      // the thousandth would be drawn as a wild line.
      domain: symmetric([gap], MATCHED_BAND_S * 5),
      weight: 1,
      fmt: (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`,
    },
    {
      key: "speed",
      label: "Speed",
      unit: "km/h",
      a: speedA,
      b: speedB,
      model,
      domain: padded(sp),
      weight: 1.5,
      fmt: (v) => `${Math.round(v)}`,
    },
    { key: "throttle", label: "Throttle", unit: "%", a: pctOf(a.throttle), b: pctOf(b.throttle), domain: [-4, 104], weight: 0.8, fmt: (v) => `${Math.round(v)}` },
    // The pedal under the foot, before the ABS, as the Braking tab draws it.
    { key: "brake", label: "Brake", unit: "%", a: pctOf(pedal(a)), b: pctOf(pedal(b)), domain: [-4, 104], weight: 0.8, fmt: (v) => `${Math.round(v)}` },
    {
      key: "steer",
      label: "Steering",
      unit: "°",
      a: steerA,
      b: steerB,
      domain: symmetric([steerA, steerB], 1),
      weight: 1,
      fmt: (v) => `${Math.round(v)}`,
    },
  ];
}

/** A tick step of 1, 2 or 5 × 10^k that puts about `count` ticks across `span`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !(count > 0)) return 1;
  const raw = span / count;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

/** Tick values from `lo` to `hi` at a nice step. */
export function ticks(lo: number, hi: number, count: number): number[] {
  const step = niceStep(hi - lo, count);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

/** Distance ticks along a lap, labelled so no two read the same: kilometres
 *  to one decimal while the ticks are 100 m or more apart, metres once the
 *  view is zoomed in closer than that (1.4 km and 1.45 km both read "1.4 km"
 *  otherwise). */
export function distanceTicks(loM: number, hiM: number, count: number): { m: number; label: string }[] {
  const step = niceStep(hiM - loM, count);
  return ticks(loM, hiM, count).map((m) => ({
    m,
    label:
      m >= 1000 && step >= 100
        ? `${(m / 1000).toFixed(step >= 1000 ? 0 : 1)} km`
        : `${Math.round(m)} m`,
  }));
}

export interface Band {
  id: number;
  /** Lap fractions; `from` < `to` always. A corner across the line is two bands. */
  from: number;
  to: number;
  /** The band that carries the corner's label (its first, for a split one). */
  labelled: boolean;
}

/** Each corner's stretch, from where it starts to where it ends, as bands to
 *  shade behind the lanes. */
export function cornerBands(corners: Corner[]): Band[] {
  return corners.flatMap((c) =>
    c.start_pct <= c.end_pct
      ? [{ id: c.id, from: c.start_pct, to: c.end_pct, labelled: true }]
      : [
          { id: c.id, from: c.start_pct, to: 1, labelled: true },
          { id: c.id, from: 0, to: c.end_pct, labelled: false },
        ],
  );
}

export type View = [number, number];

/** The narrowest stretch the lanes zoom to, as a lap fraction. */
export const MIN_VIEW = 0.02;

/** The view zoomed by `factor` (< 1 in, > 1 out) about the lap fraction `at`,
 *  kept inside the lap and no narrower than MIN_VIEW. */
export function zoomView([v0, v1]: View, at: number, factor: number): View {
  const width = Math.min(1, Math.max(MIN_VIEW, (v1 - v0) * factor));
  const t = v1 > v0 ? (at - v0) / (v1 - v0) : 0.5;
  let lo = at - t * width;
  lo = Math.min(Math.max(0, lo), 1 - width);
  return [lo, lo + width];
}

/** The view moved sideways by `by` (a lap fraction), kept inside the lap. */
export function panView([v0, v1]: View, by: number): View {
  const width = v1 - v0;
  const lo = Math.min(Math.max(0, v0 + by), 1 - width);
  return [lo, lo + width];
}

/** An SVG path through `values` from sample i0 to i1, broken (a new "M") at
 *  each index in `breaks` and wherever a value is missing, so a join or a gap
 *  in the data is never drawn as something the car did. */
export function linePath(
  values: number[],
  i0: number,
  i1: number,
  x: (i: number) => number,
  y: (v: number) => number,
  breaks: ReadonlySet<number> = new Set(),
): string {
  let d = "";
  let pen = false;
  for (let i = Math.max(0, i0); i <= Math.min(values.length - 1, i1); i++) {
    const v = values[i];
    if (!finite(v)) {
      pen = false;
      continue;
    }
    const cmd = pen && !breaks.has(i) ? "L" : "M";
    d += `${cmd}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  }
  return d;
}
