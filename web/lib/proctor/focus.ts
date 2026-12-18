/* Corner focus (2026-12-18): one corner that every view on the Lap screen
 * looks at. The map frames it, the traces and pages zoom to it, and the report
 * card reads it: how much lap B lost or gained there, and what each lap did,
 * side by side.
 *
 * Everything here is read off the card's own corner reads (card.ts
 * readCorners), so a focused corner and the card's lines can never disagree
 * about it. Nothing is a figure of its own. Like the card, it describes: what
 * each lap did, never what to do. */

import {
  brakingSentence,
  nearestCorner,
  noticeMetres,
  steeringSentence,
  throttleSentence,
  type Card,
  type CornerRead,
} from "./card";
import { MATCHED_BAND_S } from "./channels";
import { cornerLabel, cornerName } from "./cornerNames";
import { adjacentApex } from "./scrub";
import type { Corner, TrackEvent } from "./types";

/** A corner as the chips name it, and what lap B lost there (−: gained). */
export interface CostlyCorner {
  id: number;
  label: string;
  name: string | null;
  /** Seconds, braking + middle + exit: the three phases the card adds up. */
  cost: number;
}

/** The corners where lap B lost time, costliest first, at most `limit`. */
export function costlyCorners(reads: CornerRead[], limit = 6): CostlyCorner[] {
  return reads
    .map((r) => ({
      id: r.corner.id,
      label: cornerLabel(r.corner),
      name: r.corner.name ?? null,
      cost: r.braking + r.mid + r.exit,
    }))
    .filter((c) => c.cost > MATCHED_BAND_S)
    .sort((p, q) => q.cost - p.cost)
    .slice(0, limit);
}

/** The corner after (dir 1) or before (dir −1) the focused one, in track
 *  order and round the lap. From the whole lap, the corner after or before the
 *  cursor, so the first press lands near where the driver was looking. */
export function stepFocus(corners: Corner[], focus: number | null, cursor: number, dir: 1 | -1): Corner | null {
  const at = focus == null ? cursor : (corners.find((c) => c.id === focus)?.apex_pct ?? cursor);
  return adjacentApex(corners, at, dir);
}

/** The stretch of lap the map frames for a focused corner, as lap fractions.
 *  Wider before the corner than after it, so the braking on the way in is on
 *  the map. `to` is below `from` when the stretch crosses the line. */
export function mapWindow(c: Pick<Corner, "start_pct" | "end_pct">): { from: number; to: number } {
  const len = (((c.end_pct - c.start_pct) % 1) + 1) % 1;
  const pad = Math.max(0.025, len * 0.6);
  const wrap = (v: number) => ((v % 1) + 1) % 1;
  return { from: wrap(c.start_pct - pad), to: wrap(c.end_pct + pad * 0.6) };
}

/** One line of the focused corner's table: lap A, lap B, and what lap B did
 *  against lap A in words. A reading neither lap has is left out, not shown
 *  as a zero. */
export interface FocusRow {
  label: string;
  a: string;
  b: string;
  diff: string;
}

export interface CornerFocus {
  corner: Corner;
  /** Seconds lap B lost (+) or gained (−) in each phase, and in all three. */
  braking: number;
  mid: number;
  exit: number;
  total: number;
  /** One sentence about the phase that lost the most, or how close it was. */
  say: string;
  rows: FocusRow[];
}

const kmh = (ms: number) => Math.round(ms * 3.6);
const where = (m: number) => `${Math.round(m).toLocaleString("en-GB")} m`;

/** Metres apart, as lap B against lap A: "5 m earlier", "3 m later". Taken
 *  between the two figures as printed, so the row adds up: 412.4 and 413.6
 *  print as 412 m and 414 m, and read "2 m later", not 1. */
export function sooner(a: number, b: number, early: string, late: string): string {
  const d = Math.round(b) - Math.round(a);
  if (d === 0) return "same place";
  return `${Math.abs(d)} m ${d < 0 ? early : late}`;
}

export function more(a: number, b: number, unit: string, hi: string, lo: string): string {
  const d = Math.round(b) - Math.round(a);
  if (d === 0) return "same";
  return `${Math.abs(d)}${unit} ${d > 0 ? hi : lo}`;
}

/** How many of a lap's slips were nearest this corner. */
function slipsAt(events: TrackEvent[], corners: Corner[], lap: number, id: number): number {
  return events.filter((e) => e.lap_number === lap && nearestCorner(corners, e.pct)?.id === id).length;
}

/** The focused corner, read for the card. Null when the card has no read for
 *  it (a corner id from another session, or none). */
export function cornerFocus(
  card: Card,
  id: number | null,
  slips?: { corners: Corner[]; events: TrackEvent[]; eventsA: TrackEvent[] },
): CornerFocus | null {
  const r = card.corners.find((c) => c.corner.id === id);
  if (!r) return null;
  const { sentence: who, mid: whoMid } = card.who;
  const voice = (say: string) => say.replace(/^Your best lap/, who).replace(/your best lap/g, whoMid);
  const name = cornerName(r.corner);
  const total = r.braking + r.mid + r.exit;

  const noticeM = noticeMetres(card.metresPerSample);
  const phases = [
    { v: r.braking, say: () => brakingSentence([r], noticeM).say },
    { v: r.mid, say: () => steeringSentence([r]).say },
    { v: r.exit, say: () => throttleSentence([r], noticeM).say },
  ];
  const worst = phases.reduce((w, p) => (p.v > w.v ? p : w));
  const say =
    worst.v > MATCHED_BAND_S
      ? voice(worst.say())
      : total < -MATCHED_BAND_S
        ? `This lap gained ${Math.round(-total * 1000)} ms on ${whoMid} through ${name}.`
        : `This lap was level with ${whoMid} through ${name}.`;

  const rows: FocusRow[] = [];
  if (r.brakeAtA != null && r.brakeAtB != null) {
    rows.push({ label: "Brakes at", a: where(r.brakeAtA), b: where(r.brakeAtB), diff: sooner(r.brakeAtA, r.brakeAtB, "earlier", "later") });
  } else if (r.liftAtA != null && r.liftAtB != null) {
    rows.push({ label: "Lifts at", a: where(r.liftAtA), b: where(r.liftAtB), diff: sooner(r.liftAtA, r.liftAtB, "earlier", "later") });
  }
  if (r.leastThrottleA != null && r.leastThrottleB != null) {
    const pctA = Math.round(r.leastThrottleA * 100);
    const pctB = Math.round(r.leastThrottleB * 100);
    rows.push({ label: "Least throttle", a: `${pctA}%`, b: `${pctB}%`, diff: more(pctA, pctB, "%", "more", "less") });
  }
  rows.push({
    label: "Slowest",
    a: `${kmh(r.minSpeedA)} km/h`,
    b: `${kmh(r.minSpeedB)} km/h`,
    diff: more(kmh(r.minSpeedA), kmh(r.minSpeedB), " km/h", "quicker", "slower"),
  });
  rows.push({
    label: "Most lock",
    a: `${Math.round(r.lockA)}°`,
    b: `${Math.round(r.lockB)}°`,
    diff: more(r.lockA, r.lockB, "°", "more", "less"),
  });
  if (r.pickupAtA != null && r.pickupAtB != null) {
    rows.push({ label: "Throttle back on", a: where(r.pickupAtA), b: where(r.pickupAtB), diff: sooner(r.pickupAtA, r.pickupAtB, "sooner", "later") });
  }
  if (r.fullAtA != null && r.fullAtB != null) {
    rows.push({ label: "Flat out", a: where(r.fullAtA), b: where(r.fullAtB), diff: sooner(r.fullAtA, r.fullAtB, "sooner", "later") });
  }
  rows.push({
    label: "Exit speed",
    a: `${kmh(r.exitSpeedA)} km/h`,
    b: `${kmh(r.exitSpeedB)} km/h`,
    diff: more(kmh(r.exitSpeedA), kmh(r.exitSpeedB), " km/h", "quicker", "slower"),
  });
  if (r.apexOffsetM != null) {
    // Positive: this lap was further toward the inside of the corner.
    const off = r.apexOffsetM;
    rows.push({
      label: "Line at the apex",
      a: "",
      b: "",
      diff: Math.abs(off) < 0.05 ? "same line" : `${Math.abs(off).toFixed(1)} m ${off > 0 ? "nearer the inside" : "wider"}`,
    });
  }
  // Slips only when both laps' counts are whole: a lower bound is not a count.
  if (slips && card.slipsComplete && card.slipsCompleteA) {
    const a = slipsAt(slips.eventsA, slips.corners, card.lapA, r.corner.id);
    const b = slipsAt(slips.events, slips.corners, card.lapB, r.corner.id);
    rows.push({ label: "Slips here", a: String(a), b: String(b), diff: b === a ? "same" : `${Math.abs(b - a)} ${b > a ? "more" : "fewer"}` });
  }

  return { corner: r.corner, braking: r.braking, mid: r.mid, exit: r.exit, total, say, rows };
}
