/* Which two laps a session opens on.
 *
 * With two or more clean laps: the quickest clean lap (lap A, the reference)
 * against the session's typical clean lap: the middle one when the clean laps
 * are put in time order, the slower of the two middles when there is an even
 * number of them (`typicalLap`). With two clean laps that is the other one.
 *
 * It was the slowest other clean lap until 2026-12-18. That lap is the one
 * most likely to be the start, traffic or a moment, not how the driver
 * usually went: Road Atlanta (session 43) opened on lap 3, 8.4 s off with
 * every pillar graded F, beside 22 other clean laps within 2.4 s of the best.
 * The typical lap is the gap the driver usually had, which is what the card is
 * for. ("Since last session" reads the typical lap for the same reason.)
 *
 * With fewer, the session used to open on nothing. Six of the seventeen stored
 * sessions (2026-12-17) did: a Lap screen that said "no lap to measure
 * against", or "pick a second lap from the rail" with no rail on screen.
 * Road America's five complete laps were all flagged for an off-track, so the
 * driver could not look at any of them. Being flagged keeps a lap out of the
 * best lap, the grades, the ideal and the limits lap; it never meant the lap
 * could not be looked at. So:
 *
 *   - one clean lap: it is lap A, against the quickest other complete lap;
 *   - none: the quickest complete lap against the next quickest.
 *
 * "Complete" is a timed lap that is not an out or in lap and whose trace is
 * stored: a lap that runs the whole distance. Flagged laps seated here are
 * still flagged, and say so above everything else (`leftOutNote`).
 */

import { isUsable, type Lap } from "@/lib/proctor/types";

export type OpeningBasis =
  /** Two or more clean laps: the usual opening. */
  | "clean"
  /** One clean lap, against a complete lap that is not clean. */
  | "one-clean"
  /** No clean lap: the two quickest complete laps. */
  | "no-clean";

export interface Opening {
  a: number | null;
  b: number | null;
  basis: OpeningBasis;
}

/** A lap that runs the whole distance: timed, not an out or in lap. It may
 *  still be flagged; that is what separates it from a clean lap. */
export function isComplete(l: Lap): boolean {
  return l.is_valid && !l.is_out_lap && l.lap_time_s != null;
}

const time = (l: Lap) => l.lap_time_s ?? Infinity;

/** Quickest first; the earlier lap first on a tie, so the order never depends
 *  on how the rows arrived. */
const byTime = (p: Lap, q: Lap) => time(p) - time(q) || p.lap_number - q.lap_number;

/** The session's typical clean lap: the middle of its clean laps in time
 *  order, the slower middle when their number is even. Never the quickest
 *  when there are two or more, so it can sit beside lap A. Null with none. */
export function typicalLap(clean: Lap[]): Lap | null {
  if (clean.length === 0) return null;
  const sorted = [...clean].sort(byTime);
  return sorted[Math.floor(sorted.length / 2)];
}

export function openingLaps(laps: Lap[], hasTrace: (lap: number) => boolean): Opening {
  const clean = laps.filter(isUsable);
  if (clean.length >= 2) {
    const sorted = [...clean].sort(byTime);
    return { a: sorted[0].lap_number, b: typicalLap(sorted)!.lap_number, basis: "clean" };
  }
  // Quickest first; a lap with no stored trace cannot be drawn, so it cannot open.
  const complete = laps
    .filter((l) => isComplete(l) && !isUsable(l) && hasTrace(l.lap_number))
    .sort((p, q) => time(p) - time(q));
  if (clean.length === 1) {
    return { a: clean[0].lap_number, b: complete[0]?.lap_number ?? null, basis: "one-clean" };
  }
  return { a: complete[0]?.lap_number ?? null, b: complete[1]?.lap_number ?? null, basis: "no-clean" };
}

/** A left-out lap in the comparison: which, and why it is left out. */
export interface LeftOut {
  number: number;
  reason: string;
}

/** What is said above everything else about the left-out laps in the
 *  comparison: why each is left out, and why it is here anyway. Two laps
 *  seated for the same reason (no clean lap) share one line. */
export function leftOutNotes(laps: LeftOut[], opening: Opening | null): { lead: string; text: string }[] {
  const seated = (n: number) => opening != null && opening.basis !== "clean" && (opening.a === n || opening.b === n);
  if (laps.length === 2 && opening?.basis === "no-clean" && laps.every((l) => seated(l.number))) {
    const [p, q] = laps;
    return [
      {
        lead: "No clean lap in this session",
        text: `laps ${p.number} and ${q.number} are its two quickest complete laps (lap ${p.number} ${p.reason}; lap ${q.number} ${q.reason}). Neither counts toward your best lap or grades.`,
      },
    ];
  }
  return laps.map((l) => ({
    lead: `Lap ${l.number} is a left-out lap`,
    text: `${l.reason}. ${
      !seated(l.number)
        ? "It is compared because you picked it"
        : opening!.basis === "one-clean"
          ? "This session has one clean lap, so it opens against its quickest other complete lap"
          : "This session has no clean lap, so it opens on its quickest complete lap"
    }, and it stays out of your best lap and grades.`,
  }));
}
