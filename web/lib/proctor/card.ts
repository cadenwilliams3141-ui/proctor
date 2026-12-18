/* The report card: one lap against the driver's own best, read the way a coach
 * would hand it back — but every sentence still describes a lap the driver
 * actually drove. "Your best lap braked 6 m later into T1" is a reading of two
 * recorded laps. There is no "brake later" anywhere in this file, and there
 * must never be one (docs/redesign/round-2-answers.md).
 *
 * The one judgement on the card is the letter grade, and it is narrow on
 * purpose: a grade is this lap's RANK among the session's own clean laps for
 * one phase of the corners. Nothing outside the session, no model, no other
 * driver. Fewer than MIN_GRADED_LAPS clean laps and there are no grades at all.
 *
 * Everything here is pure, over the shared distance grid, and works from the
 * traces already in the session bundle. */

import { MATCHED_BAND_S } from "@/lib/proctor/channels";
import { cornerName } from "@/lib/proctor/cornerNames";
import { smoothRing } from "@/lib/proctor/geometry";
import { apexIndex, cornerBoundaries, cornerWindows, deltaCurve, elapsedCurve, recordedGap } from "@/lib/proctor/ledger";
import { sidewaysSeries, smoothingWindow } from "@/lib/proctor/line";
import type { LapWho } from "@/lib/proctor/against";
import type { Corner, Trace, TrackEvent } from "@/lib/proctor/types";

// ─────────────────────────────────────────────────────────────────────────────
// Thresholds. Each is a reading threshold on a 0..1 pedal, not a judgement.
// ─────────────────────────────────────────────────────────────────────────────

/** The pedal counts as pressed from here. Below it is a foot resting. */
const BRAKE_ON = 0.1;
/** A braking run continues while the pedal stays above this. */
const BRAKE_HOLD = 0.05;
/** Back on the throttle. */
const PICKUP = 0.2;
/** Flat out, held for FULL_HOLD samples so a blip does not count. */
const FULL = 0.97;
const FULL_HOLD = 3;
/** A distance between two laps' points is printed only from here, or from one
 *  grid step when that is longer (noticeMetres). Points are read between
 *  samples (crossing), but a pedal that goes from off to on inside one sample
 *  can have crossed anywhere in it, so two laps' points are one step apart at
 *  worst before either moved. The stretch read uses the same rule. */
export const NOTICE_METRES = 5;
const MIN_LOCK_DEG = 5;
const MIN_KMH = 1;
/** Least-throttle difference through a lift worth a sentence, percentage points. */
const MIN_THROTTLE_PCT = 10;
/** Never under this through a corner: flat. A lift is the brake run's 10% the other way. */
const FLAT = 1 - BRAKE_ON;
/** A line gap at an apex under this is "matched". Quoted by the stretch read. */
export const MIN_OFFSET_M = 0.3;

/** Two laps' braking points are for the same turn only when they start
 *  within this many samples (90–150 m on most circuits); the stretch read
 *  pairs runs the same way. A detected corner can hold several turns (Miami's
 *  "T3" ran from 0.55 to 0.78 of the lap), and pairing each lap's own slowest
 *  turn put two braking points 597 m apart. */
export const PAIR_SAMPLES = 30;

/** The method's own cut-offs, for the (i) to quote rather than restate, and
 *  for the stretch read (stretch.ts) to measure the same way the card does. */
export const CARD_THRESHOLDS = {
  brakeOn: BRAKE_ON,
  brakeHold: BRAKE_HOLD,
  pickup: PICKUP,
  full: FULL,
  fullHold: FULL_HOLD,
} as const;

/** The smallest distance between two laps' points worth printing, metres. */
export function noticeMetres(metresPerSample: number | null): number {
  return metresPerSample == null || !(metresPerSample > 0) ? NOTICE_METRES : Math.max(NOTICE_METRES, metresPerSample);
}

export const MIN_GRADED_LAPS = 5;
export const GRADES = ["A", "B", "C", "D", "F"] as const;
export type Grade = (typeof GRADES)[number];

/** The lap's phases. "straights" is whatever is not inside a corner window;
 *  it is shown, never folded into the corners (see ledger.ts on remainders). */
export interface PhaseSplit {
  braking: number;
  mid: number;
  exit: number;
  straights: number;
}

/** One corner of one lap pair. Indices are on the shared grid and may be
 *  unwrapped (negative, or past n) for the corner that crosses the line. */
export interface CornerRead {
  corner: Corner;
  /** Seconds lap B lost (+) or gained (−) against lap A in each phase. */
  braking: number;
  mid: number;
  exit: number;
  /** Where each lap started braking, metres from the lap start. null: no braking. */
  brakeAtA: number | null;
  brakeAtB: number | null;
  /** For a corner neither lap braked for: where each lap let the throttle up
   *  on its way into the turn, metres (null: no lift there), and the least
   *  throttle it used anywhere in the corner (0–1). All four are null when
   *  either lap braked, because then brakeAt is the reading. */
  liftAtA: number | null;
  liftAtB: number | null;
  leastThrottleA: number | null;
  leastThrottleB: number | null;
  /** Throttle back on and fully open after the slowest point, metres. */
  pickupAtA: number | null;
  pickupAtB: number | null;
  fullAtA: number | null;
  fullAtB: number | null;
  /** m/s */
  minSpeedA: number;
  minSpeedB: number;
  exitSpeedA: number;
  exitSpeedB: number;
  /** Most steering lock used in the corner, degrees. */
  lockA: number;
  lockB: number;
  /** Lap B's sideways distance from lap A at apexAt, metres.
   *  Positive is toward the inside of the corner. null: no usable GPS, or a
   *  corner without a direction. */
  apexOffsetM: number | null;
  /** Lap A's slowest point in the corner (the corner's own apex, for a bend
   *  lifted through), where apexOffsetM is read: a sample on the shared grid,
   *  wrapped onto the lap. */
  apexAt: number;
  /** Lap B's own slowest point in the same turn, a sample wrapped onto the
   *  lap (the same as apexAt for a bend lifted through). */
  apexAtB: number;
}

export type Pillar = "braking" | "steering" | "throttle" | "line" | "grip";

export interface PillarLine {
  pillar: Pillar;
  /** One short sentence. null when the lap pair cannot say anything here —
   *  `missing` then says why, because missing is not zero. */
  say: string | null;
  missing?: string;
  /** The corner the sentence is about, for the map to point at. */
  cornerId: number | null;
  /** The mark: seconds for the timed phases, a count or distance otherwise. */
  mark: { value: string; sub?: string; tone: "loss" | "gain" | "plain" };
  grade: Grade | null;
}

export interface Card {
  /** Lap A's number IN ITS OWN SESSION, which since Phase 2 may not be this
   *  one: never look it up in this session's laps. Name it with `nameA`. */
  lapA: number;
  lapB: number;
  /** Lap A as keys and chips name it: "lap 6", "Alex", "your best, 16 Jul". */
  nameA: string;
  /** Lap A's lockups and wheelspin, from its own session's events. */
  slipsA: { total: number; spin: number; lock: number };
  /** Whether this session's, and lap A's session's, events hold every slip
   *  (server/shape.ts slipCountsComplete). An incomplete count is not shown
   *  as a count. */
  slipsComplete: boolean;
  slipsCompleteA: boolean;
  lapDelta: number;
  split: PhaseSplit;
  corners: CornerRead[];
  lines: PillarLine[];
  /** Corners matched or beaten, worst-first order irrelevant: track order. */
  wellIds: number[];
  /** Why there are no grades, when there are none. */
  gradesMissing: string | null;
  ideal: IdealLap | null;
  idealMissing: string | null;
  metresPerSample: number | null;
  /** Samples the sideways gap was averaged over (line.ts smoothingWindow). The
   *  Line tab's chart uses the same, so its apex values are the card's. */
  lineWindow: number;
  /** How the sentences name lap A: at the start of one ("Your best lap",
   *  "Lap 7", "Alex's lap") and inside one ("your best lap", "lap 7"). The
   *  focused corner's sentences (focus.ts) speak in the same voice. */
  who: { sentence: string; mid: string };
}

export interface IdealLap {
  /** Seconds. */
  time: number;
  /** How much quicker than the best clean lap. Never negative. */
  underBest: number;
  /** Which lap supplied each corner's stretch, in track order. */
  sources: { cornerId: number; lap: number }[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Small readers
// ─────────────────────────────────────────────────────────────────────────────

const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** The lap's driven length from its own GPS. null when the GPS is not usable,
 *  and then a distance is never printed — a metre figure made from a guess at
 *  the lap length would describe nothing. */
export function lapLengthM(t: Trace, fallbackKm: number | null = null): number | null {
  const n = Math.min(t.lat_gps.length, t.lon_gps.length);
  if (n > 10) {
    const lat0 = t.lat_gps[0];
    const sx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    let len = 0;
    for (let i = 1; i < n; i++) {
      const dx = (t.lon_gps[i] - t.lon_gps[i - 1]) * sx;
      const dy = (t.lat_gps[i] - t.lat_gps[i - 1]) * 111320;
      const d = Math.hypot(dx, dy);
      if (Number.isFinite(d)) len += d;
    }
    if (len > 500 && len < 40000) return len;
  }
  return fallbackKm && fallbackKm > 0 ? fallbackKm * 1000 : null;
}

/** The pedal the driver pressed. brake_raw is the sensor under the foot; the
 *  applied channel is what is left after the ABS. A car whose raw channel is
 *  empty falls back to applied rather than reading as never braking. */
export function pedal(t: Trace): number[] {
  return t.brake_raw.some((v) => v > 0) ? t.brake_raw : t.brake;
}

/** The smallest value of `v` over [from, to] (unwrapped indices). */
function least(v: number[], from: number, to: number): number {
  const n = v.length;
  let lo = Infinity;
  for (let i = from; i <= to; i++) lo = Math.min(lo, v[wrap(i, n)]);
  return lo;
}

export function argMin(v: number[], from: number, to: number): number {
  const n = v.length;
  let best = from;
  for (let i = from; i <= to; i++) if (v[wrap(i, n)] < v[wrap(best, n)]) best = i;
  return best;
}

/** Where `v` rose through `level` on its way to sample i (v[i] >= level), as a
 *  fractional sample: straight-line between i - 1 and i. Sample i itself when
 *  the one before is not below the level, or is outside [lo, i]. */
export function crossing(v: number[], i: number, level: number, lo = -Infinity): number {
  const n = v.length;
  if (i - 1 < lo) return i;
  const p = v[wrap(i - 1, n)];
  const q = v[wrap(i, n)];
  if (!(p < level) || !(q > p)) return i;
  return i - 1 + (level - p) / (q - p);
}

/** The braking run that ends nearest the slowest point: scan back from the
 *  apex for the last pressed sample, then back to where that run began. A dab
 *  of brake earlier on the straight is a different run and is not it.
 *  `on`/`off` are whole samples, for cutting phases; `onAt` is where the pedal
 *  rose through the hold level, between samples, for distances. */
export function brakeRun(b: number[], lo: number, apex: number, hi: number): { on: number; off: number; onAt: number } | null {
  const n = b.length;
  let last = -Infinity;
  for (let i = apex; i >= lo; i--) {
    if (b[wrap(i, n)] >= BRAKE_ON) {
      last = i;
      break;
    }
  }
  if (!Number.isFinite(last)) return null;
  let on = last;
  while (on - 1 >= lo && b[wrap(on - 1, n)] >= BRAKE_HOLD) on--;
  let off = last;
  while (off + 1 <= hi && b[wrap(off + 1, n)] >= BRAKE_HOLD) off++;
  return { on, off, onAt: crossing(b, on, BRAKE_HOLD, lo) };
}

/** The lift a lap slowed for a corner with: the run around its DEEPEST let-up
 *  in [lo, apex], not the run nearest the apex as for a brake. A lap that
 *  lifted right off, went back to full and then eased once more before the
 *  turn slowed with the first lift; the second is a correction. `lift` is
 *  1 − throttle, so the brake run's levels read as throttle under 90% and 95%. */
export function liftRun(lift: number[], lo: number, apex: number, hi: number): { on: number; off: number; onAt: number } | null {
  const n = lift.length;
  let deep = -1;
  for (let i = lo; i <= apex; i++) if (deep < lo || lift[wrap(i, n)] > lift[wrap(deep, n)]) deep = i;
  if (deep < lo || !(lift[wrap(deep, n)] >= BRAKE_ON)) return null;
  let on = deep;
  while (on - 1 >= lo && lift[wrap(on - 1, n)] >= BRAKE_HOLD) on--;
  let off = deep;
  while (off + 1 <= hi && lift[wrap(off + 1, n)] >= BRAKE_HOLD) off++;
  return { on, off, onAt: crossing(lift, on, BRAKE_HOLD, lo) };
}

/** The first sample from `from` where `v` is at least `level` for `hold`
 *  samples running, and where it rose through the level, between samples. */
function firstCrossing(v: number[], from: number, to: number, level: number, hold = 1): { i: number; at: number } | null {
  const i = firstAtLeast(v, from, to, level, hold);
  return i == null ? null : { i, at: crossing(v, i, level, from) };
}

function firstAtLeast(v: number[], from: number, to: number, level: number, hold = 1): number | null {
  const n = v.length;
  for (let i = from; i <= to; i++) {
    let ok = true;
    for (let k = 0; k < hold; k++) {
      if (i + k > to || v[wrap(i + k, n)] < level) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return null;
}

/** The most the wheel was turned INTO the corner, degrees. Positive steer is
 *  to the left (iRacing's SteeringWheelAngle; checked against the corners'
 *  measured directions on Road Atlanta). Turned the other way is a catch, a
 *  correction or the other half of an S, not lock for this corner, so it is
 *  left out. A corner without a direction reads either way. */
export function lockInto(v: number[], from: number, to: number, dir: Corner["dir"]): number {
  const n = v.length;
  const sign = dir === "left" ? 1 : dir === "right" ? -1 : 0;
  let m = 0;
  for (let i = from; i <= to; i++) {
    const x = v[wrap(i, n)];
    if (!Number.isFinite(x)) continue;
    m = Math.max(m, sign === 0 ? Math.abs(x) : sign * x);
  }
  return (m * 180) / Math.PI;
}

// ─────────────────────────────────────────────────────────────────────────────
// Corners and phases
// ─────────────────────────────────────────────────────────────────────────────

/** Read every corner of lap B against lap A, and split B's gap by phase.
 *
 *  Both laps are measured over the same stretch of road, cut at:
 *    braking zone  from where the FIRST of the two laps started braking, to
 *                  where lap A came off the brake (lap B's, if A never braked);
 *    mid-corner    from there to lap A back on the throttle;
 *    exit          from there to the end of the corner window.
 *  The braking zone starts at a brake point, never at the window's edge: a
 *  corner window can open hundreds of metres before anyone brakes (Road
 *  Atlanta's first corner opened 0.08 into the lap and the brakes came on at
 *  0.19), and a slower run down that approach is not braking. It is left to
 *  the straights. A corner neither lap braked for is slowed for with the
 *  throttle, so its lift stands in: from where the first lap came off full
 *  throttle to where lap A was back on it (lap B's, if A stayed flat). A corner
 *  both laps took flat has no braking zone. */
export function readCorners(
  corners: Corner[],
  a: Trace,
  b: Trace,
  metresPerSample: number | null,
  /** Samples to average the sideways gap over; see line.ts smoothingWindow. */
  lineWindow = 1,
): { reads: CornerRead[]; split: PhaseSplit; lapDelta: number } {
  const n = Math.min(a.speed.length, b.speed.length);
  const delta = deltaCurve(a, b);
  const lapDelta = recordedGap(a, b);
  const readAt = (i: number) => {
    const k = wrap(i, n);
    return i < 0 ? delta[k] - lapDelta : i >= n ? delta[k] + lapDelta : delta[k];
  };
  if (corners.length === 0) {
    return { reads: [], split: { braking: 0, mid: 0, exit: 0, straights: lapDelta }, lapDelta };
  }
  const win = cornerWindows(corners, n);
  const bound = cornerBoundaries(corners, n);
  const last = corners.length - 1;
  const pa = pedal(a);
  const pb = pedal(b);
  // How far the throttle was let up: a brake run on this finds a lift.
  const la = a.throttle.map((v) => 1 - v);
  const lb = b.throttle.map((v) => 1 - v);
  // Unwrapped on purpose: only differences between two laps are ever printed,
  // and a difference taken across the start/finish line must not jump a lap.
  const m = (i: number | null) => (i == null || metresPerSample == null ? null : i * metresPerSample);
  // The same series the Line tab's distance chart draws (line.ts), so the
  // card's apex figure and the chart at that apex are one number.
  const sideways = smoothRing(sidewaysSeries(a, b), lineWindow);

  const reads = corners.map((corner, i): CornerRead => {
    const { from, to } = win[i];
    const lo = i === 0 ? bound[last] - n : bound[i - 1];
    const hi = bound[i];
    // A bend lifted through is read at its own apex, both laps at the same
    // point: speed can rise all the way round it, so its slowest point is
    // wherever the window began.
    const lift = corner.kind === "lift";
    const apexA = lift ? apexIndex(corner, from, to, n) : argMin(a.speed, from, to);
    // Lap B's slowest point in the same turn as lap A's, not elsewhere in a
    // window that holds several.
    const apexB = lift ? apexA : argMin(b.speed, Math.max(from, apexA - PAIR_SAMPLES), Math.min(to, apexA + PAIR_SAMPLES));
    const runA = brakeRun(pa, lo, apexA, to);
    const foundB = brakeRun(pb, lo, apexB, to);
    // Braking points far apart are for different turns: not compared.
    const runB = runA && foundB && Math.abs(runA.on - foundB.on) > PAIR_SAMPLES ? null : foundB;
    // Neither lap braked: the lift is how each slowed for it, read like a
    // brake run on how far the throttle was let up (liftRun).
    // Searched back from the corner's own apex as well as each lap's slowest
    // point: a lap that stayed flat has no slowest point to speak of.
    const lifted = runA == null && runB == null && foundB == null;
    const turn = lifted ? apexIndex(corner, from, to, n) : 0;
    const liftA = lifted ? liftRun(la, lo, Math.max(apexA, turn), to) : null;
    const foundLiftB = lifted ? liftRun(lb, lo, Math.max(apexB, turn), to) : null;
    const liftB = liftA && foundLiftB && Math.abs(liftA.on - foundLiftB.on) > PAIR_SAMPLES ? null : foundLiftB;
    const slowA = runA ?? liftA;
    const slowB = runA || runB || foundB ? runB : liftB;
    const pickA = firstCrossing(a.throttle, apexA, hi, PICKUP);
    const pickB = firstCrossing(b.throttle, apexB, hi, PICKUP);
    const fullA = firstCrossing(a.throttle, apexA, hi, FULL, FULL_HOLD);
    const fullB = firstCrossing(b.throttle, apexB, hi, FULL, FULL_HOLD);

    // Cuts, kept in order and inside the corner's own share.
    const firstOn = slowA && slowB ? Math.min(slowA.on, slowB.on) : (slowA ?? slowB)?.on;
    const c0 = firstOn == null ? Math.max(lo, from) : Math.max(lo, firstOn);
    const c1 = Math.min(to, Math.max(c0, (slowA ?? slowB)?.off ?? c0));
    const c2 = Math.min(to, Math.max(c1, pickA?.i ?? apexA));
    const dir = corner.dir;
    const side = sideways[wrap(apexA, sideways.length)] ?? null;

    return {
      corner,
      braking: readAt(c1) - readAt(c0),
      mid: readAt(c2) - readAt(c1),
      exit: readAt(to) - readAt(c2),
      brakeAtA: m(runA?.onAt ?? null),
      brakeAtB: m(runB?.onAt ?? null),
      liftAtA: lifted ? m(liftA?.onAt ?? null) : null,
      liftAtB: lifted ? m(liftB?.onAt ?? null) : null,
      leastThrottleA: lifted ? least(a.throttle, Math.min(c0, Math.max(lo, from)), to) : null,
      leastThrottleB: lifted ? least(b.throttle, Math.min(c0, Math.max(lo, from)), to) : null,
      pickupAtA: m(pickA?.at ?? null),
      pickupAtB: m(pickB?.at ?? null),
      fullAtA: m(fullA?.at ?? null),
      fullAtB: m(fullB?.at ?? null),
      minSpeedA: a.speed[wrap(apexA, n)],
      minSpeedB: b.speed[wrap(apexB, n)],
      exitSpeedA: a.speed[wrap(to, n)],
      exitSpeedB: b.speed[wrap(to, n)],
      lockA: lockInto(a.steer, from, to, dir),
      lockB: lockInto(b.steer, from, to, dir),
      apexOffsetM: side == null || dir == null ? null : dir === "left" ? side : -side,
      apexAt: wrap(apexA, n),
      apexAtB: wrap(apexB, n),
    };
  });

  const braking = reads.reduce((s, r) => s + r.braking, 0);
  const mid = reads.reduce((s, r) => s + r.mid, 0);
  const exit = reads.reduce((s, r) => s + r.exit, 0);
  return {
    reads,
    split: { braking, mid, exit, straights: lapDelta - braking - mid - exit },
    lapDelta,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sentences. Every one is about what lap A (your best) did. Short on purpose.
// ─────────────────────────────────────────────────────────────────────────────

/** A corner as a sentence names it: the circuit's name for it where known. */
const T = (c: Corner) => cornerName(c);
const ms = (s: number) => `${Math.round(Math.abs(s) * 1000)} ms`;
const metres = (v: number) => `${Math.round(Math.abs(v))} m`;
const kmhDiff = (a: number, b: number) => Math.round(Math.abs(a - b) * 3.6);

function worst(reads: CornerRead[], key: "braking" | "mid" | "exit"): CornerRead | null {
  const r = reads.reduce<CornerRead | null>((w, c) => (w == null || c[key] > w[key] ? c : w), null);
  return r && r[key] > MATCHED_BAND_S ? r : null;
}

/** Lap B's time across every corner in one phase: under −MATCHED_BAND_S it
 *  gained, and "close to" would describe a lap that was clearly quicker. */
const gained = (reads: CornerRead[], key: "braking" | "mid" | "exit") =>
  reads.reduce((s, r) => s + r[key], 0) < -MATCHED_BAND_S;

export function brakingSentence(reads: CornerRead[], noticeM = NOTICE_METRES): { say: string; cornerId: number | null } {
  const r = worst(reads, "braking");
  if (!r) {
    return {
      say: gained(reads, "braking") ? "No braking zone lost time to your best lap." : "Every braking zone was close to your best lap.",
      cornerId: null,
    };
  }
  const t = T(r.corner);
  if (r.leastThrottleA != null && r.leastThrottleB != null) {
    // Flat means no lift anywhere in the corner, not just none near its apex.
    if (r.leastThrottleA >= FLAT && r.liftAtB != null) return { say: `Your best lap stayed flat through ${t}.`, cornerId: r.corner.id };
    if (r.liftAtA != null && r.liftAtB != null && r.liftAtA - r.liftAtB >= noticeM) {
      return { say: `Your best lap lifted ${metres(r.liftAtA - r.liftAtB)} later into ${t}.`, cornerId: r.corner.id };
    }
    const more = Math.round((r.leastThrottleA - r.leastThrottleB) * 100);
    if (more >= MIN_THROTTLE_PCT) return { say: `Your best lap kept ${more}% more throttle through ${t}.`, cornerId: r.corner.id };
  }
  if (r.brakeAtA != null && r.brakeAtB != null) {
    const d = r.brakeAtA - r.brakeAtB; // + : the best lap braked further on
    if (d >= noticeM) return { say: `Your best lap braked ${metres(d)} later into ${t}.`, cornerId: r.corner.id };
    if (-d >= noticeM && kmhDiff(r.minSpeedA, r.minSpeedB) >= MIN_KMH && r.minSpeedA > r.minSpeedB) {
      return {
        say: `Your best lap braked ${metres(d)} earlier into ${t} and was ${kmhDiff(r.minSpeedA, r.minSpeedB)} km/h quicker at the apex.`,
        cornerId: r.corner.id,
      };
    }
  }
  if (r.minSpeedA > r.minSpeedB && kmhDiff(r.minSpeedA, r.minSpeedB) >= MIN_KMH) {
    return { say: `Your best lap was ${kmhDiff(r.minSpeedA, r.minSpeedB)} km/h quicker at the apex of ${t}.`, cornerId: r.corner.id };
  }
  return { say: `Your best lap was ${ms(r.braking)} quicker into ${t}.`, cornerId: r.corner.id };
}

export function steeringSentence(reads: CornerRead[]): { say: string; cornerId: number | null } {
  const r = worst(reads, "mid");
  if (!r) {
    return {
      say: gained(reads, "mid") ? "No corner lost time to your best lap mid-corner." : "Mid-corner, every corner was close to your best lap.",
      cornerId: null,
    };
  }
  const t = T(r.corner);
  const lock = Math.round(r.lockB - r.lockA);
  if (lock >= MIN_LOCK_DEG) return { say: `Your best lap used ${lock}° less lock through ${t}.`, cornerId: r.corner.id };
  if (r.minSpeedA > r.minSpeedB && kmhDiff(r.minSpeedA, r.minSpeedB) >= MIN_KMH) {
    return { say: `Your best lap carried ${kmhDiff(r.minSpeedA, r.minSpeedB)} km/h more through ${t}.`, cornerId: r.corner.id };
  }
  return { say: `Your best lap was ${ms(r.mid)} quicker through the middle of ${t}.`, cornerId: r.corner.id };
}

export function throttleSentence(reads: CornerRead[], noticeM = NOTICE_METRES): { say: string; cornerId: number | null } {
  const r = worst(reads, "exit");
  if (!r) {
    return {
      say: gained(reads, "exit") ? "No exit lost time to your best lap." : "Every exit was close to your best lap.",
      cornerId: null,
    };
  }
  const t = T(r.corner);
  if (r.fullAtA != null && r.fullAtB != null && r.fullAtB - r.fullAtA >= noticeM) {
    return { say: `Your best lap was flat out ${metres(r.fullAtB - r.fullAtA)} sooner leaving ${t}.`, cornerId: r.corner.id };
  }
  if (r.pickupAtA != null && r.pickupAtB != null && r.pickupAtB - r.pickupAtA >= noticeM) {
    return { say: `Your best lap was back on the throttle ${metres(r.pickupAtB - r.pickupAtA)} sooner out of ${t}.`, cornerId: r.corner.id };
  }
  if (r.exitSpeedA > r.exitSpeedB && kmhDiff(r.exitSpeedA, r.exitSpeedB) >= MIN_KMH) {
    return { say: `Your best lap left ${t} ${kmhDiff(r.exitSpeedA, r.exitSpeedB)} km/h quicker.`, cornerId: r.corner.id };
  }
  return { say: `Your best lap was ${ms(r.exit)} quicker out of ${t}.`, cornerId: r.corner.id };
}

export function lineSentence(reads: CornerRead[]): { say: string | null; cornerId: number | null; missing?: string } {
  const measured = reads.filter((r) => r.apexOffsetM != null);
  if (measured.length === 0) {
    return { say: null, cornerId: null, missing: "The GPS on these laps can’t place the car across the road." };
  }
  const r = measured.reduce((w, c) => (Math.abs(c.apexOffsetM!) > Math.abs(w.apexOffsetM!) ? c : w));
  const off = r.apexOffsetM!;
  if (Math.abs(off) < MIN_OFFSET_M) {
    return { say: `Your line matched your best lap at every apex, within ${MIN_OFFSET_M} m.`, cornerId: null };
  }
  const d = Math.abs(off).toFixed(1);
  // off > 0: THIS lap was further inside, so the best lap was wider.
  return off > 0
    ? { say: `Your best lap ran ${d} m wider at the ${T(r.corner)} apex.`, cornerId: r.corner.id }
    : { say: `Your best lap ran ${d} m nearer the inside at ${T(r.corner)}.`, cornerId: r.corner.id };
}

export function slipsOn(events: TrackEvent[], lap: number) {
  const on = events.filter((e) => e.lap_number === lap);
  return {
    total: on.length,
    spin: on.filter((e) => e.kind === "wheelspin").length,
    lock: on.filter((e) => e.kind === "lockup").length,
  };
}

export function nearestCorner(corners: Corner[], pct: number): Corner | null {
  let best: Corner | null = null;
  let gap = Infinity;
  for (const c of corners) {
    const lo = c.start_pct;
    const hi = c.end_pct;
    const d = pct >= lo && pct <= hi ? 0 : Math.min(Math.abs(pct - lo), Math.abs(pct - hi));
    if (d < gap) {
      gap = d;
      best = c;
    }
  }
  return best;
}

/** Where lap B's slips gathered: the corner with the most, said when it
 *  holds two or more. */
function slipsGathered(events: TrackEvent[], corners: Corner[], lapB: number): { at: string; cornerId: number | null } {
  const counts = new Map<number, number>();
  for (const e of events.filter((x) => x.lap_number === lapB)) {
    const c = nearestCorner(corners, e.pct);
    if (c) counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
  }
  let where: number | null = null;
  for (const [id, k] of counts) if (where == null || k > (counts.get(where) ?? 0)) where = id;
  const whereCorner = where != null ? corners.find((c) => c.id === where) ?? null : null;
  const at = whereCorner && (counts.get(whereCorner.id) ?? 0) >= 2 ? `, mostly at ${T(whereCorner)}` : "";
  return { at, cornerId: where };
}

/** Lap B's slips alone, when lap A's session did not keep every slip and its
 *  count would be a guess. */
export function gripSentenceThisLap(events: TrackEvent[], corners: Corner[], lapB: number): { say: string; cornerId: number | null } {
  const b = slipsOn(events, lapB);
  const { at, cornerId } = slipsGathered(events, corners, lapB);
  const n = b.total === 0 ? "no slips" : b.total === 1 ? "1 slip" : `${b.total} slips`;
  return { say: `This lap had ${n}${at}; the count for your best lap is incomplete.`, cornerId };
}

/** `eventsA` are lap A's own session's events: since Phase 2 lap A can come
 *  from another session, where lap numbers mean something else entirely. */
export function gripSentence(
  eventsA: TrackEvent[],
  events: TrackEvent[],
  corners: Corner[],
  lapA: number,
  lapB: number,
): { say: string; cornerId: number | null } {
  const a = slipsOn(eventsA, lapA);
  const b = slipsOn(events, lapB);
  if (a.total === 0 && b.total === 0) return { say: "No lockups or wheelspin on this lap or on your best lap.", cornerId: null };
  const plural = (k: number) => (k === 0 ? "no slips" : k === 1 ? "1 slip" : `${k} slips`);
  const { at, cornerId } = slipsGathered(events, corners, lapB);
  return { say: `Your best lap had ${plural(a.total)}; this lap had ${b.total}${at}.`, cornerId };
}

// ─────────────────────────────────────────────────────────────────────────────
// Grades: rank among the session's own clean laps. Nothing else.
// ─────────────────────────────────────────────────────────────────────────────

/** Where `value` ranks among `others` (lower is better), as a letter.
 *
 *  The laps are put in order, this one placed after every lap strictly better
 *  (so a tie goes the driver's way), and the order is cut into five equal
 *  bands: quickest fifth A, slowest fifth F. Each lap is placed by the middle
 *  of its own slot, (rank + ½) / laps, so the letters spread evenly. Placing
 *  it by rank / (laps − 1) put three of eleven laps in F and two in C, and
 *  made the fifth of six laps an F. */
export function gradeOf(value: number, others: number[]): Grade {
  if (others.length === 0) return "A";
  const better = others.filter((v) => v < value - 1e-9).length;
  const laps = others.length + 1;
  return GRADES[Math.min(GRADES.length - 1, Math.floor(((better + 0.5) * GRADES.length) / laps))];
}

// ─────────────────────────────────────────────────────────────────────────────
// The ideal lap: the quickest time through each corner's share of the lap,
// across clean laps, added up. Every stretch of it was driven by you.
// ─────────────────────────────────────────────────────────────────────────────

/** Two laps may hand over to each other only where their speeds at the join
 *  are this close, km/h. Measured 2026-12-15 (docs/coaching/pro-ideal-lap.md):
 *  unmatched joins stepped up to 16 km/h, a lap no car could drive; held to
 *  5 km/h the ideal lap was 0–0.07 s slower on eight sessions. */
export const JOIN_KMH = 5;

/** The joined ideal lap's time and sources. Each corner's share of the lap
 *  (halfway between corners to halfway between corners) comes whole from one
 *  clean lap; where consecutive shares come from different laps, the two laps'
 *  speeds at the join must be within `joinKmh`. Of every choice that keeps to
 *  that, the quickest in total, found by dynamic programming round the lap.
 *  Taking every share from one lap always qualifies, so the result is never
 *  slower than the best lap. */
export function idealLap(
  corners: Corner[],
  clean: Trace[],
  bestTime: number,
  joinKmh: number = JOIN_KMH,
): IdealLap | null {
  if (clean.length < 2 || corners.length === 0) return null;
  const n = Math.min(...clean.map((t) => t.speed.length));
  const bound = cornerBoundaries(corners, n);
  const last = corners.length - 1;
  const L = clean.length;
  const C = corners.length;
  const curves = clean.map((t) => ({ lap: t.lap_number, e: elapsedCurve(t), total: t.lap_time_s, v: t.speed }));
  const shares = corners.map((_, i) => [i === 0 ? bound[last] - n : bound[i - 1], bound[i]] as const);
  // seg[i][j]: lap j's time over corner i's share, on its own clock.
  const seg = shares.map(([lo, hi]) =>
    curves.map(({ e, total }) => {
      const at = (k: number) => (k < 0 ? e[wrap(k, n)] - total : k >= n ? e[wrap(k, n)] + total : e[k]);
      return at(hi) - at(lo);
    }),
  );
  const tol = joinKmh / 3.6;
  // Lap p may hand over to lap j at sample u when their speeds there agree.
  const joins = (p: number, j: number, u: number) =>
    p === j || Math.abs(curves[p].v[wrap(u, n)] - curves[j].v[wrap(u, n)]) <= tol;

  let best = Infinity;
  let bestPath: number[] = [];
  for (let j0 = 0; j0 < L; j0++) {
    // cost[j]: quickest time through shares 0..i ending on lap j; from[i][j]: its lap at i-1.
    let cost = curves.map((_, j) => (j === j0 ? seg[0][j0] : Infinity));
    const from: number[][] = [new Array(L).fill(-1)];
    for (let i = 1; i < C; i++) {
      const u = shares[i][0];
      const next = new Array<number>(L).fill(Infinity);
      const back = new Array<number>(L).fill(-1);
      for (let j = 0; j < L; j++) {
        for (let p = 0; p < L; p++) {
          if (cost[p] === Infinity || !joins(p, j, u)) continue;
          const c = cost[p] + seg[i][j];
          if (c < next[j]) {
            next[j] = c;
            back[j] = p;
          }
        }
      }
      cost = next;
      from.push(back);
    }
    // Round the lap: the last share hands back to the first one's lap.
    for (let p = 0; p < L; p++) {
      if (cost[p] === Infinity || !joins(p, j0, shares[0][0]) || !(cost[p] < best)) continue;
      best = cost[p];
      const path = [p];
      for (let i = C - 1; i > 0; i--) path.unshift(from[i][path[0]]);
      bestPath = path;
    }
  }
  const sources = corners.map((c, i) => ({ cornerId: c.id, lap: curves[bestPath[i]].lap }));
  return { time: best, underBest: Math.max(0, bestTime - best), sources };
}

// ─────────────────────────────────────────────────────────────────────────────
// The whole card
// ─────────────────────────────────────────────────────────────────────────────

export function buildCard(input: {
  corners: Corner[];
  /** Lap A: the driver's best clean lap. */
  a: Trace;
  /** Lap B: the lap being read. */
  b: Trace;
  /** Every clean lap's trace, A included. Grades and the ideal lap rank these. */
  clean: Trace[];
  events: TrackEvent[];
  trackLengthKm?: number | null;
  /** Who lap A is, as the sentences name it. Lap A is the best lap unless the
   *  driver picked another, and then "Your best lap braked later" would be
   *  untrue about the lap it describes: it reads "Lap 7 braked later". A bare
   *  string is the sentence form; a LapWho (against.ts) carries every form. */
  who?: string | LapWho;
  /** The driver's own best clean lap of THIS session. Grades and the ideal lap
   *  are measured against it whatever lap A is: a reference lap from another
   *  driver must never move the driver's own grades (CLAUDE.md). Omitted, lap A
   *  is the driver's own and serves. */
  own?: Trace;
  /** Lap A's slip events when it comes from another session. Omitted, lap A's
   *  slips are read from `events`. */
  eventsA?: TrackEvent[];
  /** The session's position grid in metres (line.ts positionResolution). Sets
   *  how much the sideways gap is averaged; omitted, it is not averaged. */
  positionResolutionM?: number | null;
  /** Whether `events` holds every slip of this session; and `eventsA`, of lap
   *  A's. Sessions ingested before 2026-12-14 whose capped slip lists
   *  overflowed do not. Omitted: complete. */
  slipsComplete?: boolean;
  slipsCompleteA?: boolean;
}): Card {
  const { corners, a, b, clean, events } = input;
  const whoIn = input.who ?? "Your best lap";
  const who = typeof whoIn === "string" ? whoIn : whoIn.sentence;
  const whoMid =
    typeof whoIn !== "string" ? whoIn.mid : who === "Your best lap" ? "your best lap" : who.replace(/^Lap/, "lap");
  const whoLine =
    typeof whoIn !== "string" ? whoIn.line : who === "Your best lap" ? "your best line" : `${whoMid}'s line`;
  const voice = <T extends { say: string | null }>(x: T): T =>
    x.say == null ? x : { ...x, say: x.say.replace(/^Your best lap/, who).replace(/your best lap/g, whoMid) };
  /* The grading baseline is always the driver's own lap. With lap A one of
     theirs it is lap A; with lap A from elsewhere it is `own`. */
  const base = input.own ?? a;
  const mps = (() => {
    const len = lapLengthM(base, input.trackLengthKm ?? null);
    return len == null ? null : len / base.speed.length;
  })();
  const lineWindow = smoothingWindow(input.positionResolutionM ?? null);
  const { reads, split, lapDelta } = readCorners(corners, a, b, mps, lineWindow);

  /* Ranks need every clean lap's phases against the same baseline. A rank does
     not depend on which lap that is (each phase's time minus the baseline's),
     but the baseline must be the driver's own so that nothing from outside the
     session ever enters the pool. */
  const enough = clean.length >= MIN_GRADED_LAPS;
  const splitBase = base === a ? split : readCorners(corners, base, b, mps).split;
  const pool = enough
    ? clean
        .filter((t) => t.lap_number !== b.lap_number)
        .map((t) => (t.lap_number === base.lap_number ? { braking: 0, mid: 0, exit: 0, lap: t.lap_number } : { ...readCorners(corners, base, t, mps).split, lap: t.lap_number }))
    : [];
  const slipsComplete = input.slipsComplete !== false;
  const slipsCompleteA = input.eventsA ? input.slipsCompleteA !== false : slipsComplete;
  const slipPool = enough
    ? clean.filter((t) => t.lap_number !== b.lap_number).map((t) => slipsOn(events, t.lap_number).total)
    : [];
  const grade = (k: "braking" | "mid" | "exit") => (enough ? gradeOf(splitBase[k], pool.map((p) => p[k])) : null);
  const mark = (v: number): PillarLine["mark"] => ({
    value: `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} s`,
    tone: v > MATCHED_BAND_S ? "loss" : v < -MATCHED_BAND_S ? "gain" : "plain",
  });

  const noticeM = noticeMetres(mps);
  const br = voice(brakingSentence(reads, noticeM));
  const st = voice(steeringSentence(reads));
  const th = voice(throttleSentence(reads, noticeM));
  const ln = voice(lineSentence(reads));
  const eventsA = input.eventsA ?? events;
  const gp = voice<{ say: string | null; cornerId: number | null; missing?: string }>(
    slipsComplete
      ? slipsCompleteA
        ? gripSentence(eventsA, events, corners, a.lap_number, b.lap_number)
        : gripSentenceThisLap(events, corners, b.lap_number)
      : { say: null, cornerId: null, missing: "Slip counts here are incomplete: this session was ingested before every slip was kept. Re-ingesting it from the rig counts them all." },
  );
  const slipsA = slipsOn(eventsA, a.lap_number);
  const slipsB = slipsOn(events, b.lap_number);
  const lineMeasured = reads.filter((r) => r.apexOffsetM != null);
  const biggestOffset = lineMeasured.length
    ? Math.max(...lineMeasured.map((r) => Math.abs(r.apexOffsetM!)))
    : null;

  const lines: PillarLine[] = [
    { pillar: "braking", say: br.say, cornerId: br.cornerId, mark: mark(split.braking), grade: grade("braking") },
    { pillar: "steering", say: st.say, cornerId: st.cornerId, mark: mark(split.mid), grade: grade("mid") },
    { pillar: "throttle", say: th.say, cornerId: th.cornerId, mark: mark(split.exit), grade: grade("exit") },
    {
      pillar: "line",
      say: ln.say,
      missing: ln.missing,
      cornerId: ln.cornerId,
      mark:
        biggestOffset == null
          ? { value: "—", tone: "plain" }
          : { value: `${biggestOffset.toFixed(1)} m`, sub: `widest gap to ${whoLine}`, tone: "plain" },
      // Line has no time of its own: the middle of the corner is graded under
      // Steering. A grade here would be one invented for the sake of a column.
      grade: null,
    },
    {
      pillar: "grip",
      say: gp.say,
      missing: gp.missing,
      cornerId: gp.cornerId,
      mark: slipsComplete
        ? {
            value: slipsB.total === 1 ? "1 slip" : `${slipsB.total} slips`,
            sub: `${slipsB.spin} wheelspin, ${slipsB.lock} lockup${slipsB.lock === 1 ? "" : "s"}`,
            tone: "plain",
          }
        : { value: "—", sub: "counts incomplete", tone: "plain" },
      // A rank among counts that are only lower bounds ranks nothing.
      grade: enough && slipsComplete ? gradeOf(slipsB.total, slipPool) : null,
    },
  ];

  // The ideal lap is the driver's own, under their own best: never under a
  // reference lap's time.
  const ideal = idealLap(corners, clean, base.lap_time_s);
  return {
    lapA: a.lap_number,
    lapB: b.lap_number,
    nameA: typeof whoIn === "string" ? whoMid : whoIn.short,
    slipsA,
    slipsComplete,
    slipsCompleteA,
    lapDelta,
    split,
    corners: reads,
    lines,
    wellIds: reads.filter((r) => r.braking + r.mid + r.exit <= MATCHED_BAND_S).map((r) => r.corner.id),
    gradesMissing: enough
      ? null
      : `Grades rank this lap among your clean laps, and need ${MIN_GRADED_LAPS}. This session has ${clean.length}.`,
    ideal,
    idealMissing: ideal ? null : "The ideal lap needs at least two clean laps.",
    metresPerSample: mps,
    lineWindow,
    who: { sentence: who, mid: whoMid },
  };
}
