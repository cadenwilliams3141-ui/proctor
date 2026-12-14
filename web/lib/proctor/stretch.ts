/* A stretch of the lap the driver highlighted, read the way the report card
 * reads a corner (2026-12-12).
 *
 * The driver drags across the Whole lap panel and gets back what lap A did
 * differently over exactly that stretch: the time it took, and the few
 * differences in how it was driven that stand out most. Every figure is a
 * reading of the two recorded laps, measured with the card's own thresholds
 * (card.ts CARD_THRESHOLDS), and every note describes lap A: "braked 24 m
 * later", never "brake later". When nothing stands out, it says so, and says
 * how small "nothing" is.
 *
 * WHAT COUNTS AS STANDING OUT. A difference is shown only past NOTICE: 5 m (or
 * one grid step, whichever is longer: card.ts noticeMetres, the card's own
 * rule), 2 km/h, 5° of lock, one gear, one slip, 0.3 m of line at an apex,
 * 0.1 g of cornering. Braking and throttle points are read between samples,
 * where the pedal rose through its level (card.ts crossing), as the card
 * reads them. Lock is the wheel turned into the corner (card.ts lockInto)
 * when the corners the stretch holds all turn the same way; either way when
 * they do not. The notes are ranked by
 * how many times past that line each one is, the top three are shown, and they
 * are put back in road order so they read along the stretch. The ranking only
 * chooses what to show first; it is not a claim about which one cost the time.
 *
 * THE LINE AND CORNERING (2026-12-14). Both are read where they mean
 * something, and both laps at the same place:
 *   - The line at each apex the stretch holds: the card's own reading
 *     (card.ts readCorners apexOffsetM, at lap A's slowest point), so a
 *     one-corner stretch says the card's number. Its line is the card's 0.3 m.
 *     Across a whole corner window two clean laps differ by 1–4 m, mostly
 *     wandering on the approach; at the apex the median is 0.5–1 m, so 0.3 m is
 *     passed about as often as 2 km/h is by speeds.
 *   - Cornering is lateral g, the car's measured sideways force, averaged over
 *     G_SPAN_M before its peak is read (one sample is a kerb strike, not a
 *     corner), and compared corner window by corner window: one lap's peak in
 *     the Esses is not set against the other's at Turn 6. On Road Atlanta's 24
 *     clean laps that peak spreads 0.06–0.10 g at each corner, so 0.1 g is about
 *     one spread. A lap without the channel, or with only zeros over the
 *     stretch, gets no cornering note: missing is not zero.
 *
 * Pure, over the shared distance grid, so it is tested. A stretch never wraps
 * across the line: it is dragged out on a chart that runs line to line. */

import {
  CARD_THRESHOLDS,
  MIN_OFFSET_M,
  NOTICE_METRES,
  PAIR_SAMPLES,
  crossing,
  lockInto,
  noticeMetres,
  pedal,
  readCorners,
  slipsOn,
} from "@/lib/proctor/card";
import { MATCHED_BAND_S } from "@/lib/proctor/channels";
import { cornerLabel, cornerName } from "@/lib/proctor/cornerNames";
import { cornerBoundaries, cornerWindows, deltaCurve, elapsedCurve } from "@/lib/proctor/ledger";
import type { LapWho } from "@/lib/proctor/against";
import type { Corner, Trace, TrackEvent } from "@/lib/proctor/types";

/** Lap fractions, from < to. */
export interface Stretch {
  from: number;
  to: number;
}

/** The shortest stretch worth reading, in samples. */
export const MIN_STRETCH_SAMPLES = 4;

/** How big a difference has to be to be shown. Quoted by the (i). */
export const NOTICE = { metres: NOTICE_METRES, kmh: 2, lockDeg: 5, lineM: MIN_OFFSET_M, g: 0.1 } as const;

/** Road the cornering force is averaged over before its peak is read. */
export const G_SPAN_M = 20;

const STANDARD_G = 9.80665;


export interface StretchNote {
  key: "brake" | "brakes" | "min" | "entry" | "exit" | "top" | "pickup" | "full" | "lock" | "gear" | "slips" | "line" | "g";
  /** A fragment about lap A, to follow the head sentence: "braked 24 m later". */
  say: string;
  /** How many times past its NOTICE line. Ranks; never shown. */
  score: number;
  /** Sample where it happens, for road order. */
  at: number;
}

export interface StretchRead {
  /** Inclusive sample indices on the shared grid. */
  i0: number;
  i1: number;
  /** "T5", "T5 to T7", "Into T5", "Out of T4". */
  title: string;
  lengthM: number | null;
  /** Seconds lap B lost (+) or gained (−) against lap A over the stretch. */
  change: number;
  timeA: number;
  timeB: number;
  /** One sentence naming lap A: "Your best lap was 0.42 s quicker here." */
  head: string;
  /** The notes to show, at most three, in road order. */
  top: StretchNote[];
  /** The rest, by score. */
  more: StretchNote[];
  /** Said when no note passes its line, so an empty list is never a blank. */
  quiet: string | null;
  /** Joins of the joined ideal lap inside the stretch. */
  joins: number;
  /** Distances cannot be given: the lap's length is unknown. */
  noDistance: boolean;
  /** The line was compared at an apex inside the stretch. */
  lineChecked: boolean;
  /** Cornering was compared in a corner inside the stretch. */
  gChecked: boolean;
  /** Why the line or cornering was not compared, when it was for a reason
   *  worth saying; for the (i). */
  unchecked: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Small readers
// ─────────────────────────────────────────────────────────────────────────────

const clampI = (i: number, n: number) => Math.min(n - 1, Math.max(0, i));

/** A stretch's sample indices, on the grid the charts draw (index / (n − 1)). */
export function stretchIndices(s: Stretch, n: number): { i0: number; i1: number } {
  const a = clampI(Math.round(Math.min(s.from, s.to) * (n - 1)), n);
  const b = clampI(Math.round(Math.max(s.from, s.to) * (n - 1)), n);
  return { i0: a, i1: b };
}

/** A dragged span as a stretch, or null when it is too short to read. */
export function toStretch(p: number, q: number, n: number): Stretch | null {
  const from = Math.max(0, Math.min(p, q));
  const to = Math.min(1, Math.max(p, q));
  const { i0, i1 } = stretchIndices({ from, to }, n);
  return i1 - i0 + 1 >= MIN_STRETCH_SAMPLES ? { from, to } : null;
}

/** Braking runs touching [i0, i1]: maximal spans above the hold level that
 *  press past the on level somewhere, as the card's brakeRun reads them. The
 *  start may sit before i0, so a stretch that begins mid-braking still pairs
 *  the two laps' braking points instead of seeing one lap's and not the other.
 *  `onAt` is where the pedal rose through the hold level, between samples. */
export function brakeRuns(p: number[], i0: number, i1: number): { on: number; off: number; onAt: number }[] {
  const n = p.length;
  const { brakeOn, brakeHold } = CARD_THRESHOLDS;
  let i = i0;
  while (i > 0 && p[i - 1] >= brakeHold && p[i] >= brakeHold) i--;
  const runs: { on: number; off: number; onAt: number }[] = [];
  while (i <= i1) {
    if (p[i] < brakeHold) {
      i++;
      continue;
    }
    const on = i;
    let pressed = false;
    while (i < n && p[i] >= brakeHold) {
      if (p[i] >= brakeOn) pressed = true;
      i++;
    }
    if (pressed) runs.push({ on, off: i - 1, onAt: crossing(p, on, brakeHold, 0) });
  }
  return runs;
}

function argMin(v: number[], i0: number, i1: number): number {
  let k = i0;
  for (let i = i0; i <= i1; i++) if (v[i] < v[k]) k = i;
  return k;
}

function argMax(v: number[], i0: number, i1: number): number {
  let k = i0;
  for (let i = i0; i <= i1; i++) if (v[i] > v[k]) k = i;
  return k;
}

function firstAtLeast(v: number[], from: number, to: number, level: number, hold = 1): number | null {
  for (let i = from; i + hold - 1 <= to; i++) {
    let ok = true;
    for (let k = 0; k < hold; k++) {
      if (v[i + k] < level) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return null;
}

/** The most lock over [i0, i1] and where, read as card.ts lockInto reads it:
 *  into `dir` when it is known, either way when it is null. */
function peakLockDeg(steer: number[], i0: number, i1: number, dir: Corner["dir"]): { deg: number; at: number } {
  const sign = dir === "left" ? 1 : dir === "right" ? -1 : 0;
  const into = (x: number) => (sign === 0 ? Math.abs(x) : sign * x);
  let at = i0;
  for (let i = i0; i <= i1; i++) if (into(steer[i]) > into(steer[at])) at = i;
  return { deg: lockInto(steer, at, at, dir), at };
}

/** A gear counts once it is held this many samples. */
const GEAR_HOLD = 3;

/** Lowest gear the car was IN: held for GEAR_HOLD samples, neutral (0) and
 *  reverse left out. A shift passes through other values on its way (3→0→4,
 *  CLAUDE.md; Road Atlanta's lap 22 reads 4→1→5 for one sample on an upshift),
 *  and a single sample of 1st there is not a gear the car was in. null when
 *  no gear was held. */
export function lowestGear(gear: number[], i0: number, i1: number): { gear: number; at: number } | null {
  let best: { gear: number; at: number } | null = null;
  let i = i0;
  while (i <= i1) {
    const g = gear[i];
    let j = i;
    while (j + 1 <= i1 && gear[j + 1] === g) j++;
    if (Number.isFinite(g) && g > 0 && j - i + 1 >= GEAR_HOLD && (best == null || g < best.gear)) best = { gear: g, at: i };
    i = j + 1;
  }
  return best;
}

/** Samples to average lateral g over: G_SPAN_M of road, odd so it stays
 *  centred. Five when the lap's length is unknown. */
export function gWindow(metresPerSample: number | null): number {
  if (metresPerSample == null || !(metresPerSample > 0)) return 5;
  const w = Math.max(1, Math.round(G_SPAN_M / metresPerSample));
  return w % 2 === 0 ? w + 1 : w;
}

/** The highest cornering force over [i0, i1], in g: lateral acceleration
 *  averaged over `window` samples (centred, round the lap), then read as a
 *  size. null when the lap has no lateral-g channel, or only zeros over the
 *  stretch: missing is not zero. */
export function corneringPeak(t: Trace, i0: number, i1: number, window: number): { g: number; at: number } | null {
  const v = t.lat_accel;
  const n = v.length;
  if (n === 0 || i1 >= n) return null;
  let any = false;
  for (let i = i0; i <= i1; i++) if (v[i] !== 0 && Number.isFinite(v[i])) any = true;
  if (!any) return null;
  const h = Math.floor(window / 2);
  let best: { g: number; at: number } | null = null;
  for (let i = i0; i <= i1; i++) {
    let sum = 0;
    let seen = 0;
    for (let k = -h; k <= h; k++) {
      const x = v[(((i + k) % n) + n) % n];
      if (Number.isFinite(x)) {
        sum += x;
        seen++;
      }
    }
    if (seen === 0) continue;
    const g = Math.abs(sum / seen) / STANDARD_G;
    if (best == null || g > best.g) best = { g, at: i };
  }
  return best;
}

const ordinal = (g: number) => {
  const k = Math.round(g);
  const tail = k % 100 >= 11 && k % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][k % 10] ?? "th");
  return `${k}${tail}`;
};

/** "42 ms" under a tenth, "0.42 s" from there. */
export function fmtGap(s: number): string {
  const v = Math.abs(s);
  return v < 0.1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
}

const times = (k: number) => (k === 1 ? "once" : k === 2 ? "twice" : `${k} times`);
const slipWord = (k: number) => (k === 0 ? "no slips" : k === 1 ? "1 slip" : `${k} slips`);

// ─────────────────────────────────────────────────────────────────────────────
// Where the stretch is, and how its time splits between corners
// ─────────────────────────────────────────────────────────────────────────────

/** Each corner's share of the lap (ledger.cornerBoundaries) clipped to the
 *  stretch, with lap B's time change inside it. */
export function cornerShares(
  corners: Corner[],
  gap: number[],
  i0: number,
  i1: number,
): { corner: Corner; from: number; to: number; change: number }[] {
  const n = gap.length;
  if (corners.length === 0) return [];
  const bound = cornerBoundaries(corners, n);
  const last = corners.length - 1;
  const out: { corner: Corner; from: number; to: number; change: number }[] = [];
  corners.forEach((corner, i) => {
    const lo = i === 0 ? bound[last] - n : bound[i - 1];
    const hi = bound[i];
    let change = 0;
    let from = Infinity;
    let to = -Infinity;
    for (const k of [-n, 0, n]) {
      const a = Math.max(i0, lo + k);
      const b = Math.min(i1, hi + k);
      if (b > a) {
        change += gap[b] - gap[a];
        from = Math.min(from, a);
        to = Math.max(to, b);
      }
    }
    if (to > from) out.push({ corner, from, to, change });
  });
  return out;
}

/** What to call the stretch: the corners whose apex it covers, or the corner
 *  it leads into or out of. */
export function stretchTitle(corners: Corner[], i0: number, i1: number, n: number): string {
  const at = (c: Corner) => Math.round(c.apex_pct * (n - 1));
  const inside = corners.filter((c) => at(c) >= i0 && at(c) <= i1);
  if (inside.length === 1) return cornerLabel(inside[0]);
  if (inside.length > 1) return `${cornerLabel(inside[0])} to ${cornerLabel(inside[inside.length - 1])}`;
  if (corners.length === 0) return "Stretch";
  const mid = Math.round((i0 + i1) / 2);
  const c = shareOf(corners, mid, n);
  return mid < at(c) ? `Into ${cornerLabel(c)}` : `Out of ${cornerLabel(c)}`;
}

/** The corner whose share of the lap holds sample i. */
function shareOf(corners: Corner[], i: number, n: number): Corner {
  const bound = cornerBoundaries(corners, n);
  const last = corners.length - 1;
  for (let k = 0; k < corners.length; k++) {
    const lo = k === 0 ? bound[last] - n : bound[k - 1];
    for (const off of [-n, 0, n]) if (i >= lo + off && i < bound[k] + off) return corners[k];
  }
  return corners[0];
}

/** The corner a braking point leads into: the first apex at or after it,
 *  round past the line to the first corner. */
function cornerAhead(corners: Corner[], i: number, n: number): Corner | null {
  if (corners.length === 0) return null;
  const sorted = [...corners].sort((x, y) => x.apex_pct - y.apex_pct);
  return sorted.find((c) => Math.round(c.apex_pct * (n - 1)) >= i) ?? sorted[0];
}

// ─────────────────────────────────────────────────────────────────────────────
// The read
// ─────────────────────────────────────────────────────────────────────────────

export function readStretch(input: {
  stretch: Stretch;
  a: Trace;
  b: Trace;
  corners: Corner[];
  /** Lap B's session's slip events. */
  events: TrackEvent[];
  /** Lap A's own slip events when it comes from elsewhere (card.ts). */
  eventsA?: TrackEvent[];
  metresPerSample: number | null;
  /** Lap A, as sentences name it. */
  who: LapWho | string;
  /** Joins of the joined ideal lap, as lap fractions. */
  joins?: number[];
  /** Samples to average the line gap over: the card's own (card.lineWindow),
   *  so the figure at an apex is the card's and the Line tab's. */
  lineWindow?: number;
  /** Whether each lap's session kept every slip (card.ts). Omitted: yes. */
  slipsComplete?: boolean;
  slipsCompleteA?: boolean;
}): StretchRead {
  const { a, b, corners, events, metresPerSample: mps } = input;
  const n = Math.min(a.speed.length, b.speed.length);
  const { i0, i1 } = stretchIndices(input.stretch, n);
  const who = typeof input.who === "string" ? input.who : input.who.sentence;

  const gap = deltaCurve(a, b);
  const ea = elapsedCurve(a);
  const eb = elapsedCurve(b);
  const change = gap[i1] - gap[i0];
  const metres = (samples: number) => (mps == null ? null : Math.abs(samples) * mps);
  const noticeM = mps == null ? Infinity : noticeMetres(mps);
  const lengthM = mps == null ? null : (i1 - i0) * mps;
  const multi = cornerShares(corners, gap, i0, i1).length > 1;
  // Which corner a braking point was for, said only when the stretch has more
  // than one corner to choose from.
  const into = (at: number) => {
    const c = multi ? cornerAhead(corners, at, n) : null;
    return c ? ` into ${cornerName(c)}` : "";
  };

  // ── The head: how the time went ──────────────────────────────────────────
  let head: string;
  if (Math.abs(change) <= MATCHED_BAND_S) {
    // Still names lap A: the notes after it are about lap A.
    head = `${who} matched this lap’s time here.`;
  } else {
    head = `${who} was ${fmtGap(change)} ${change > 0 ? "quicker" : "slower"} here`;
    const shares = cornerShares(corners, gap, i0, i1).filter((s) => Math.abs(s.change) > MATCHED_BAND_S);
    if (shares.length > 1) {
      const same = shares.filter((s) => Math.sign(s.change) === Math.sign(change));
      const other = shares.filter((s) => Math.sign(s.change) !== Math.sign(change));
      const big = same.reduce((w, s) => (Math.abs(s.change) > Math.abs(w.change) ? s : w), same[0]);
      if (other.length === 0 && big) {
        head += `, ${fmtGap(big.change)} of it at ${cornerName(big.corner)}`;
      } else if (big && other.length) {
        const ob = other.reduce((w, s) => (Math.abs(s.change) > Math.abs(w.change) ? s : w));
        const word = (v: number) => (v > 0 ? "quicker" : "slower");
        head += `: ${word(big.change)} at ${cornerName(big.corner)}, ${word(ob.change)} at ${cornerName(ob.corner)}`;
      }
    }
    head += ".";
  }

  // ── The notes ────────────────────────────────────────────────────────────
  const notes: StretchNote[] = [];
  const kmh = (v: number) => Math.round(Math.abs(v) * 3.6);
  const speedNote = (key: StretchNote["key"], va: number, vb: number, at: number, where: string) => {
    const d = (va - vb) * 3.6;
    if (Math.abs(d) < NOTICE.kmh) return;
    notes.push({ key, say: `${kmh(va - vb)} km/h ${d > 0 ? "quicker" : "slower"} ${where}`, score: Math.abs(d) / NOTICE.kmh, at });
  };

  // Braking: pair the two laps' braking runs by where they start.
  const pa = pedal(a);
  const pb = pedal(b);
  const ra = brakeRuns(pa, i0, i1);
  const rb = brakeRuns(pb, i0, i1);
  if (ra.length !== rb.length) {
    notes.push({
      key: "brakes",
      say: ra.length === 0 ? "didn’t brake here; this lap did" : rb.length === 0 ? "braked here; this lap didn’t" : `braked ${times(ra.length)}; this lap ${times(rb.length)}`,
      score: 2,
      at: Math.min(ra[0]?.on ?? i1, rb[0]?.on ?? i1),
    });
  }
  const used = new Set<number>();
  let brake: { d: number; at: number } | null = null;
  for (const r of ra) {
    let best = -1;
    for (let k = 0; k < rb.length; k++) {
      if (used.has(k)) continue;
      if (Math.abs(rb[k].on - r.on) <= PAIR_SAMPLES && (best < 0 || Math.abs(rb[k].on - r.on) < Math.abs(rb[best].on - r.on))) best = k;
    }
    if (best < 0) continue;
    used.add(best);
    const d = r.onAt - rb[best].onAt; // + : lap A braked further on
    if (brake == null || Math.abs(d) > Math.abs(brake.d)) brake = { d, at: Math.min(r.on, rb[best].on) };
  }
  if (brake && mps != null) {
    const m = metres(brake.d)!;
    if (m >= noticeM) {
      notes.push({
        key: "brake",
        say: `braked ${Math.round(m)} m ${brake.d > 0 ? "later" : "earlier"}${into(Math.max(i0, brake.at))}`,
        score: m / noticeM,
        at: Math.max(i0, brake.at),
      });
    }
  }

  // Speeds. The slowest and quickest points only where they are inside the
  // stretch: one sitting on an end is the end's speed, not a slowest point.
  const minA = argMin(a.speed, i0, i1);
  const minB = argMin(b.speed, i0, i1);
  const interior = (k: number) => k > i0 + 1 && k < i1 - 1;
  const hasMin = interior(minA) && interior(minB);
  if (hasMin) speedNote("min", a.speed[minA], b.speed[minB], minA, "at the slowest point");
  speedNote("entry", a.speed[i0], b.speed[i0], i0, "coming in");
  speedNote("exit", a.speed[i1], b.speed[i1], i1, "going out");
  const topA = argMax(a.speed, i0, i1);
  const topB = argMax(b.speed, i0, i1);
  if (interior(topA) && interior(topB)) speedNote("top", a.speed[topA], b.speed[topB], topA, "at the top");

  // Throttle after the slowest point.
  if (hasMin && mps != null) {
    const { pickup, full, fullHold } = CARD_THRESHOLDS;
    const fa = firstAtLeast(a.throttle, minA, i1, full, fullHold);
    const fb = firstAtLeast(b.throttle, minB, i1, full, fullHold);
    if (fa != null && fb != null) {
      const m = metres(crossing(b.throttle, fb, full, minB) - crossing(a.throttle, fa, full, minA))!;
      if (m >= noticeM) notes.push({ key: "full", say: `flat out ${Math.round(m)} m ${fa < fb ? "sooner" : "later"}`, score: m / noticeM, at: Math.min(fa, fb) });
    } else if (fa != null && fb == null) {
      notes.push({ key: "full", say: "went flat out; this lap didn’t", score: 2, at: fa });
    } else if (fa == null && fb != null) {
      notes.push({ key: "full", say: "never went flat out; this lap did", score: 2, at: fb });
    }
    const pa2 = firstAtLeast(a.throttle, minA, i1, pickup);
    const pb2 = firstAtLeast(b.throttle, minB, i1, pickup);
    if (pa2 != null && pb2 != null) {
      const m = metres(crossing(b.throttle, pb2, pickup, minB) - crossing(a.throttle, pa2, pickup, minA))!;
      if (m >= noticeM) notes.push({ key: "pickup", say: `back on the throttle ${Math.round(m)} m ${pa2 < pb2 ? "sooner" : "later"}`, score: m / noticeM, at: Math.min(pa2, pb2) });
    }
  }

  // The corners whose fitted apex the stretch holds, the ones its title names
  // (read again below for the line and cornering).
  const within = (i: number) => i >= i0 && i <= i1;
  const held = corners.length
    ? readCorners(corners, a, b, mps, input.lineWindow ?? 1).reads.filter((r) => within(Math.round(r.corner.apex_pct * (n - 1))))
    : [];

  // Steering: into the corners when they all turn the same way.
  const dirs = new Set(held.map((r) => r.corner.dir));
  const lockDir = dirs.size === 1 ? held[0].corner.dir : null;
  const la = peakLockDeg(a.steer, i0, i1, lockDir);
  const lb = peakLockDeg(b.steer, i0, i1, lockDir);
  const dl = la.deg - lb.deg;
  if (Math.abs(dl) >= NOTICE.lockDeg) {
    notes.push({ key: "lock", say: `${Math.round(Math.abs(dl))}° ${dl < 0 ? "less" : "more"} lock`, score: Math.abs(dl) / NOTICE.lockDeg, at: la.at });
  }

  // Gear.
  const ga = lowestGear(a.gear, i0, i1);
  const gb = lowestGear(b.gear, i0, i1);
  if (ga && gb && Math.round(ga.gear) !== Math.round(gb.gear)) {
    notes.push({ key: "gear", say: `down to ${ordinal(ga.gear)}; this lap ${ordinal(gb.gear)}`, score: 1.5 * Math.abs(ga.gear - gb.gear), at: ga.at });
  }

  // Slips inside the stretch, when both sessions kept every one.
  const from = i0 / (n - 1);
  const to = i1 / (n - 1);
  const inside = (e: TrackEvent) => e.pct >= from && e.pct <= to;
  const slipsWhole = input.slipsComplete !== false && (input.eventsA ? input.slipsCompleteA !== false : true);
  const sa = slipsOn((input.eventsA ?? events).filter(inside), a.lap_number).total;
  const sb = slipsOn(events.filter(inside), b.lap_number).total;
  if (slipsWhole && sa !== sb) {
    const first = [...(input.eventsA ?? events), ...events]
      .filter((e) => inside(e) && (e.lap_number === a.lap_number || e.lap_number === b.lap_number))
      .reduce((m, e) => Math.min(m, e.pct), to);
    notes.push({ key: "slips", say: `${slipWord(sa)}; this lap ${slipWord(sb).replace("no slips", "none")}`, score: 1.5 * Math.abs(sa - sb), at: Math.round(first * (n - 1)) });
  }

  // The line, at each apex inside the stretch: the card's own reading. Its
  // apexOffsetM is lap B nearer the inside (+), so + is lap A wider.
  // Both this and cornering read only the corners whose fitted apex the
  // stretch holds, the ones its title names: a sliver of the next corner's
  // turn-in at one end is not that corner. The line is read where the card
  // reads it, lap A's slowest point, so that point must be inside too.
  const unchecked: string[] = [];
  if (!slipsWhole) unchecked.push("Slip counts are incomplete for a session ingested before every slip was kept, so slips aren’t compared.");
  const apexes = held.filter((r) => within(r.apexAt));
  const measuredApexes = apexes.filter((r) => r.apexOffsetM != null);
  if (corners.length && held.length === 0) {
    unchecked.push("No apex lies inside the stretch, so lines and cornering aren’t compared.");
  } else if (apexes.length && measuredApexes.length === 0) {
    unchecked.push("The line can’t be measured at this apex on these laps.");
  }
  const wide = measuredApexes.reduce<(typeof measuredApexes)[number] | null>(
    (w, r) => (w == null || Math.abs(r.apexOffsetM!) > Math.abs(w.apexOffsetM!) ? r : w),
    null,
  );
  if (wide && Math.abs(wide.apexOffsetM!) >= NOTICE.lineM) {
    const m = wide.apexOffsetM!;
    notes.push({
      key: "line",
      say: `ran ${Math.abs(m).toFixed(1)} m ${m > 0 ? "wider" : "nearer the inside"} at the ${multi ? `${cornerName(wide.corner)} ` : ""}apex`,
      score: Math.abs(m) / NOTICE.lineM,
      at: wide.apexAt,
    });
  }

  // Cornering, in the window of each corner whose apex the stretch holds,
  // both laps in the same one; the whole stretch when the lap has no corners.
  // A peak must be inside the stretch, not on an end, as with the slowest point.
  const gw = gWindow(mps);
  const spans: { c: Corner | null; from: number; to: number }[] = [];
  if (corners.length === 0) spans.push({ c: null, from: i0, to: i1 });
  else {
    const win = cornerWindows(corners, n);
    for (const r of held) {
      const w = win[corners.indexOf(r.corner)];
      for (const off of [-n, 0, n]) {
        const from = Math.max(i0, w.from + off);
        const to = Math.min(i1, w.to + off);
        if (to - from >= 2) spans.push({ c: r.corner, from, to });
      }
    }
  }
  let cornering: { d: number; c: Corner | null; at: number } | null = null;
  let gRecorded = false;
  for (const sp of spans) {
    const pa2 = corneringPeak(a, sp.from, sp.to, gw);
    const pb2 = corneringPeak(b, sp.from, sp.to, gw);
    if (!pa2 || !pb2) continue;
    gRecorded = true;
    if (!interior(pa2.at) || !interior(pb2.at)) continue;
    const d = pa2.g - pb2.g;
    if (cornering == null || Math.abs(d) > Math.abs(cornering.d)) cornering = { d, c: sp.c, at: pa2.at };
  }
  if (spans.length && !gRecorded) unchecked.push("Lateral g isn’t recorded on one of these laps here, so cornering isn’t compared.");
  if (cornering && Math.abs(cornering.d) >= NOTICE.g) {
    const d = cornering.d;
    notes.push({
      key: "g",
      say: `${Math.abs(d).toFixed(2)} g ${d > 0 ? "more" : "less"} cornering${multi && cornering.c ? ` in ${cornerName(cornering.c)}` : ""}`,
      score: Math.abs(d) / NOTICE.g,
      at: cornering.at,
    });
  }

  // Rank, show three, in road order.
  const ranked = [...notes].sort((x, y) => y.score - x.score);
  const top = ranked.slice(0, 3).sort((x, y) => x.at - y.at);
  const more = ranked.slice(3);
  // The quiet line names only what could be measured here.
  const lineChecked = wide != null;
  const gChecked = cornering != null;
  const checked = [
    mps == null ? null : `${Math.round(noticeM)} m`,
    `${NOTICE.kmh} km/h`,
    `${NOTICE.lockDeg}° of lock`,
    lineChecked ? `${NOTICE.lineM} m of line` : null,
    gChecked ? `${NOTICE.g} g` : null,
  ].filter((x): x is string => x != null);
  const quiet =
    notes.length === 0
      ? `Nothing else differed by more than ${checked.slice(0, -1).join(", ")} or ${checked[checked.length - 1]}.`
      : null;

  const joins = (input.joins ?? []).filter((p) => p >= from && p <= to).length;
  return {
    i0,
    i1,
    title: stretchTitle(corners, i0, i1, n),
    lengthM,
    change,
    timeA: ea[i1] - ea[i0],
    timeB: eb[i1] - eb[i0],
    head,
    top,
    more,
    quiet,
    joins,
    noDistance: mps == null,
    lineChecked,
    gChecked,
    unchecked,
  };
}
