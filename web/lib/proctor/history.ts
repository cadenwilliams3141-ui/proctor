/* Each corner across the driver's sessions (2026-12-14).
 *
 * One row per session in the same car on the same layout: that session's
 * quickest clean lap, read through the OPEN session's corners, so every
 * session is measured over the same stretch of road and by the rules the
 * report card uses for a corner (card.ts):
 *
 *   time     the lap's clock across the stretch the report card gives the
 *            corner (ledger.cornerWindows): the corner's own start to end and
 *            14 samples either side, stopped halfway to the next corner. The
 *            measured clock where the lap has one, else the one rebuilt from
 *            speed and path (ledger.elapsedCurve).
 *   slowest  the lap's lowest speed in the corner's own turn: within
 *            PAIR_SAMPLES of its apex, the rule the card pairs two laps' apexes
 *            by. A detected corner can hold several turns (Miami's ran 0.55 to
 *            0.78 of the lap), and the lowest speed anywhere in it landed in a
 *            different turn on 4 of 319 lap-corners in the saved sessions. In a
 *            bend lifted through (Corner.kind "lift"), the speed at its apex.
 *   brakes   where the pedal passed 5% on its way past 10% before that
 *            slowest point, read between samples, as metres before the
 *            corner's apex. null when the lap did not brake for the turn: no
 *            braking point is not a braking point at the apex, and braking
 *            the car then sped up from (RESPEED) was for a turn before it.
 *   exit     the speed where the stretch ends.
 *
 * Laps from other sessions line up with this one by lap fraction (checked
 * across sessions in Phase 2a), and metres come from one scale, the open
 * session's (card.ts lapLengthM), so a braking point moves only when the
 * driver's braking did. Nothing here is graded or ranked. */

import { PAIR_SAMPLES, argMin, brakeRun, pedal } from "@/lib/proctor/card";
import { fmtDay, fmtDelta } from "@/lib/proctor/format";
import { apexIndex, cornerBoundaries, cornerWindows, elapsedCurve } from "@/lib/proctor/ledger";
import type { Corner, Trace } from "@/lib/proctor/types";

export interface CornerMark {
  /** Seconds through the corner's window. */
  timeS: number;
  /** m/s. */
  minSpeed: number;
  /** Metres before the corner's apex the braking began (negative: after it).
   *  null when the lap did not brake for the corner, or no metre scale. */
  brakeM: number | null;
  /** m/s where the window ends. */
  exitSpeed: number;
}

/** One session's quickest clean lap, as the history panel lists it. */
export interface HistoryLap {
  session_id: string;
  recorded_at: string | null;
  session_type: string | null;
  lap_number: number;
  lap_time_s: number;
  /** The session open on screen. */
  open: boolean;
  /** Whether the lap carried its own measured clock or one was rebuilt. */
  clock: "measured" | "rebuilt";
  /** Keyed by the open session's corner id. */
  corners: Record<number, CornerMark>;
  /** Every clean lap of the session through each corner, seconds,
   *  ascending, keyed like `corners` (consistency.lapTimesByCorner). Absent
   *  when the session's laps were not read: see CornerHistory.spreadCapped. */
  times?: Record<number, number[]>;
}

export interface CornerHistory {
  /** Oldest first. */
  laps: HistoryLap[];
  /** More sessions match than were read; these are the quickest of them. */
  capped: boolean;
  /** Whether this layout's length is known. Without it no brake point has
   *  metres, and a missing one says nothing about whether the lap braked. */
  metres: boolean;
  /** Some sessions' laps were not read for their spread: reading every lap
   *  stops at SPREAD_LAP_LIMIT, newest sessions first. Absent from an answer
   *  given before spreads were kept. */
  spreadCapped?: boolean;
}

/** Clean laps the history reads, across sessions, for their spread. The
 *  open session always, then the newest first while the laps fit; a session
 *  is read whole or not at all, because part of a session's laps would draw
 *  a spread it never had. */
export const SPREAD_LAP_LIMIT = 200;

/** Which sessions' laps to read for their spread, and whether any were left
 *  out. `counts` is each session's clean laps (queries.cleanLapCounts). */
export function spreadSessions(
  rows: Pick<HistoryLap, "session_id" | "recorded_at" | "open">[],
  counts: Map<string, number>,
  limit = SPREAD_LAP_LIMIT,
): { ids: string[]; capped: boolean } {
  const order = [...rows].sort(
    (a, b) =>
      Number(b.open) - Number(a.open) ||
      (b.recorded_at ?? "").localeCompare(a.recorded_at ?? "") ||
      Number(b.session_id) - Number(a.session_id),
  );
  const ids: string[] = [];
  let used = 0;
  let capped = false;
  for (const r of order) {
    const laps = counts.get(r.session_id) ?? 0;
    if (laps === 0) continue;
    // The open session is first and always read; past the limit, every
    // older session is left out, so what is read is the newest run of them.
    if (used + laps > limit && !r.open) {
      capped = true;
      break;
    }
    ids.push(r.session_id);
    used += laps;
  }
  return { ids, capped };
}

const wrap = (i: number, n: number) => ((i % n) + n) % n;

/** m/s the car may gain between letting off the brakes and the turn's slowest
 *  point, with the braking still counted as for that turn. More, and it sped
 *  up in between: the braking was for a turn before it. On every braked
 *  lap-corner of the saved sessions the gain was 0. */
export const RESPEED = 1.5;

/** Seconds through each corner's window (cornerWindows) by one lap's clock,
 *  in corner order: the `timeS` readCornerMarks reports. A window can open
 *  before the line or close after it, so the clock is unwrapped across it.
 *  Empty for a lap with no recorded time. The spread of a session's laps
 *  (consistency.ts) reads its laps through this, so a lap's time through a
 *  corner is one number wherever it is shown. */
export function windowTimes(corners: Corner[], clock: number[], lapTime: number): number[] {
  const n = clock.length;
  if (n === 0 || corners.length === 0 || !(lapTime > 0)) return [];
  const at = (i: number) => {
    const k = wrap(i, n);
    return i < 0 ? clock[k] - lapTime : i >= n ? clock[k] + lapTime : clock[k];
  };
  return cornerWindows(corners, n).map(({ from, to }) => at(to) - at(from));
}

/** Read every corner of one lap. Empty for a lap with no recorded time: its
 *  clock cannot be pinned, and a time through a corner is not invented. */
export function readCornerMarks(
  corners: Corner[],
  t: Trace,
  metresPerSample: number | null,
): Record<number, CornerMark> {
  const n = t.speed.length;
  if (n === 0 || corners.length === 0 || !(t.lap_time_s > 0)) return {};
  const times = windowTimes(corners, elapsedCurve(t), t.lap_time_s);
  const win = cornerWindows(corners, n);
  const bound = cornerBoundaries(corners, n);
  const last = corners.length - 1;
  const brake = pedal(t);
  const out: Record<number, CornerMark> = {};
  corners.forEach((corner, i) => {
    const { from, to } = win[i];
    const lo = i === 0 ? bound[last] - n : bound[i - 1];
    // The corner's own apex, on the same side of the line as its window.
    const fixed = Math.round(corner.apex_pct * (n - 1));
    const mid = (from + to) / 2;
    const apexAt = fixed + n * Math.round((mid - fixed) / n);
    // This lap's slowest point in that turn, not elsewhere in the window; in
    // a bend lifted through, the apex itself (card.ts readCorners).
    const apex =
      corner.kind === "lift"
        ? apexIndex(corner, from, to, n)
        : argMin(t.speed, Math.max(from, apexAt - PAIR_SAMPLES), Math.min(to, apexAt + PAIR_SAMPLES));
    const run = brakeRun(brake, lo, apex, to);
    let gain = 0;
    if (run) for (let k = run.off; k <= apex; k++) gain = Math.max(gain, t.speed[wrap(k, n)] - t.speed[wrap(run.off, n)]);
    const forThis = run != null && gain <= RESPEED;
    out[corner.id] = {
      timeS: times[i],
      minSpeed: t.speed[wrap(apex, n)],
      brakeM: forThis && metresPerSample != null && metresPerSample > 0 ? (apexAt - run.onAt) * metresPerSample : null,
      exitSpeed: t.speed[wrap(to, n)],
    };
  });
  return out;
}

type RowLap = Pick<HistoryLap, "session_id" | "lap_number" | "open">;

export type HistoryAction =
  | { t: "lapA"; lap: number }
  | { t: "against"; pick: { session: string; lap: number } }
  | { t: "corner"; id: number };

/** What choosing a row does, as the store actions to send in order: every
 *  view then compares against that row's lap. Another session's row puts its
 *  lap in slot A from outside the session (store "against"); this session's
 *  row is its own best lap, so it goes back in slot A as one of the session's
 *  laps. A new lap A drops the selected corner everywhere, since the corner
 *  that costs most moves with it; this choice was made looking at one corner,
 *  so that corner is selected again after. */
export function historyPick(lap: RowLap, cornerId: number | null): HistoryAction[] {
  const pick: HistoryAction = lap.open
    ? { t: "lapA", lap: lap.lap_number }
    : { t: "against", pick: { session: lap.session_id, lap: lap.lap_number } };
  return cornerId == null ? [pick] : [pick, { t: "corner", id: cornerId }];
}

/** Whether a row's lap is the one in slot A: the lap picked from outside the
 *  session when there is one, else the session's own lap A. Lap 5 of this
 *  session, the ideal lap and another driver's lap are no row's. */
export function isLapA(
  lap: RowLap,
  against: { session: string; lap: number } | null,
  lapA: number | null,
): boolean {
  if (against) return !lap.open && against.session === lap.session_id && against.lap === lap.lap_number;
  return lap.open && lapA === lap.lap_number;
}

/** One session's line for one corner. `mark` is null when its lap could not
 *  be read through the corner, and the panel then says so rather than
 *  leaving the session out or drawing it at zero. */
export interface CornerRow {
  lap: HistoryLap;
  mark: CornerMark | null;
}

/** Every session, oldest first, for one corner. */
export function cornerRows(h: CornerHistory, cornerId: number): CornerRow[] {
  return h.laps.map((lap) => ({ lap, mark: lap.corners[cornerId] ?? null }));
}

/** What the panel's one sentence is made of. */
export interface CornerSummary {
  /** Sessions with a time through the corner. */
  timed: number;
  /** The quickest time through it; the oldest such session on a tie. */
  quickest: CornerRow | null;
  /** The open session's row, when its lap was read through the corner. */
  open: CornerRow | null;
  /** The open session's time less the quickest, s, unrounded. null without
   *  both. */
  gapS: number | null;
}

export function summarize(rows: CornerRow[]): CornerSummary {
  const timed = rows.filter((r): r is CornerRow & { mark: CornerMark } => r.mark != null);
  let quickest: (typeof timed)[number] | null = null;
  for (const r of timed) if (!quickest || r.mark.timeS < quickest.mark.timeS) quickest = r;
  const open = timed.find((r) => r.lap.open) ?? null;
  return {
    timed: timed.length,
    quickest,
    open,
    gapS: quickest && open ? open.mark.timeS - quickest.mark.timeS : null,
  };
}

/** The chart's time range: every time drawn, with a tenth of their spread
 *  either side and never less than 0.05 s, so two sessions a hundredth apart
 *  do not fill the height and read as a large change. */
/** A session's lap, as a chart's tooltip names it: "13 Dec · lap 4 · race". */
export function lapDetail(lap: { recorded_at: string | null; lap_number: number; session_type: string | null }): string {
  return `${fmtDay(lap.recorded_at)} · lap ${lap.lap_number}${lap.session_type ? ` · ${lap.session_type.toLowerCase()}` : ""}`;
}

export function timeDomain(times: number[]): [number, number] {
  const ok = times.filter(Number.isFinite);
  if (ok.length === 0) return [0, 1];
  const lo = Math.min(...ok);
  const hi = Math.max(...ok);
  const pad = Math.max((hi - lo) * 0.1, 0.05);
  return [lo - pad, hi + pad];
}

/** The panel's one sentence: the quickest of the driver's sessions through
 *  the corner, and where this session sits against it. It describes; it
 *  never says what to do about it. */
export function historySentence(s: CornerSummary): string {
  const { quickest, open } = s;
  if (!quickest) return "No lap here could be timed through this corner.";
  const t = (r: CornerRow) => `${r.mark!.timeS.toFixed(2)} s`;
  if (open && s.timed === 1) return `Only this session so far: ${t(open)}.`;
  if (quickest.lap.open) return `This session is the quickest of ${s.timed}: ${t(quickest)}.`;
  const day = quickest.lap.recorded_at ? fmtDay(quickest.lap.recorded_at) : null;
  const best = `Quickest of ${s.timed}: ${t(quickest)}${day && day !== "—" ? ` on ${day}` : ""}.`;
  if (!open) return `${best} This session has no clean lap to set beside it.`;
  // The difference of the two times as printed, so the three numbers agree:
  // 17.804 and 17.956 read 17.80 and 17.96, and +0.15 beside them would not.
  const shown = (r: CornerRow) => Number(r.mark!.timeS.toFixed(2));
  return `${best} This session: ${t(open)} (${fmtDelta(shown(open) - shown(quickest), 2)}).`;
}
