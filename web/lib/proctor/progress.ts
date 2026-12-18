/* Your progress here (2026-12-18).
 *
 * Every one of the driver's own sessions in the same car on the same layout
 * as the open one (the match compareOptions makes), each by its quickest
 * clean lap, beside how widely its clean laps spread. Lap times only, as they
 * were stored when each session was read in: nothing is measured again, and
 * no session is read through another's corners, so a session on another
 * grid still counts here.
 *
 * Reference laps from other drivers are left out: this is the driver against
 * themselves. Nothing is graded or ranked. The sentence says which session was
 * quickest and by how much, in seconds; it does not say why. Fuel, tyres,
 * temperature, rubber and the kind of session differ between sessions. */

import { spreadOf, type Spread } from "@/lib/proctor/consistency";
import { fmtDay, fmtLap, fmtStamp } from "@/lib/proctor/format";
import { historyPick, type HistoryAction } from "@/lib/proctor/history";

/** How many of the driver's sessions here are read at most: the open one and
 *  the newest of the rest. */
export const PROGRESS_LIMIT = 120;

/** One session's clean laps, as the server reads them (server/queries.ts
 *  progressLaps): lap order. */
export interface ProgressRowIn {
  session_id: string;
  recorded_at: string | null;
  session_type: string | null;
  laps: number[];
  times: number[];
}

export interface ProgressSession {
  session_id: string;
  recorded_at: string | null;
  session_type: string | null;
  /** The session open on screen. */
  open: boolean;
  /** The quickest clean lap: the lowest time, the earliest lap on a tie. */
  best: { lap_number: number; lap_time_s: number };
  /** Every clean lap's time, seconds, ascending. */
  times: number[];
}

export interface Progress {
  /** Oldest first. */
  sessions: ProgressSession[];
  /** More sessions match than were read: these are the newest, and the open one. */
  capped: boolean;
}

/** Sessions as the route answers them. `rows` come with the open session
 *  first and then newest first, so the ones past `limit` are the oldest. */
export function progressFrom(rows: ProgressRowIn[], openId: string, limit: number): Progress {
  const sessions: ProgressSession[] = [];
  for (const r of rows.slice(0, limit)) {
    let best: ProgressSession["best"] | null = null;
    const times: number[] = [];
    for (let k = 0; k < r.times.length; k++) {
      const t = r.times[k];
      if (!Number.isFinite(t) || t <= 0) continue;
      times.push(t);
      if (best == null || t < best.lap_time_s || (t === best.lap_time_s && r.laps[k] < best.lap_number)) {
        best = { lap_number: r.laps[k], lap_time_s: t };
      }
    }
    if (!best) continue;
    sessions.push({
      session_id: r.session_id,
      recorded_at: r.recorded_at,
      session_type: r.session_type,
      open: r.session_id === openId,
      best,
      times: times.sort((a, b) => a - b),
    });
  }
  sessions.sort(
    (a, b) => (a.recorded_at ?? "").localeCompare(b.recorded_at ?? "") || Number(a.session_id) - Number(b.session_id),
  );
  return { sessions, capped: rows.length > limit };
}

export interface ProgressSummary {
  count: number;
  /** The open session, when it has a clean lap. */
  open: ProgressSession | null;
  /** The quickest best of all; the oldest on a tie. */
  quickest: ProgressSession | null;
  /** The quickest best of the sessions other than the open one; the oldest on a tie. */
  next: ProgressSession | null;
  /** The session just before the open one, in date order. */
  before: ProgressSession | null;
}

const quickestOf = (ss: ProgressSession[]): ProgressSession | null =>
  ss.reduce<ProgressSession | null>((q, s) => (q == null || s.best.lap_time_s < q.best.lap_time_s ? s : q), null);

export function summarizeProgress(p: Progress): ProgressSummary {
  const k = p.sessions.findIndex((s) => s.open);
  return {
    count: p.sessions.length,
    open: k >= 0 ? p.sessions[k] : null,
    quickest: quickestOf(p.sessions),
    next: quickestOf(p.sessions.filter((s) => !s.open)),
    before: k > 0 ? p.sessions[k - 1] : null,
  };
}

/** Thousandths, as lap times are stored and shown. */
const ms = (s: number) => Math.round(s * 1000);
const secs = (thousandths: number) => `${(Math.abs(thousandths) / 1000).toFixed(3)} s`;

/** One or two short sentences: where this session's quickest lap sits among
 *  the driver's sessions here. Described, never advised. */
export function progressSentence(s: ProgressSummary): string {
  const { open, next, quickest, before } = s;
  if (!quickest) return "No clean lap in this car here has been read yet.";
  if (!open) {
    return `This session has no clean lap. Your quickest here is ${fmtLap(quickest.best.lap_time_s)}, on ${fmtDay(quickest.recorded_at)}.`;
  }
  if (!next) {
    return `No other session of yours in this car here has a clean lap. This one's quickest is ${fmtLap(open.best.lap_time_s)}.`;
  }
  // Two sessions named on one day are told apart by the time they were recorded.
  const twice = before != null && before !== next && fmtDay(before.recorded_at) === fmtDay(next.recorded_at);
  const when = (x: ProgressSession) => (twice ? fmtStamp(x.recorded_at) : fmtDay(x.recorded_at));
  const d = ms(open.best.lap_time_s) - ms(next.best.lap_time_s);
  const first =
    d < 0
      ? `This session's ${fmtLap(open.best.lap_time_s)} is your quickest here, ${secs(d)} under your next quickest (${when(next)}).`
      : d === 0
        ? `This session's ${fmtLap(open.best.lap_time_s)} matches your quickest here (${when(next)}).`
        : `Your quickest here is ${fmtLap(next.best.lap_time_s)}, on ${when(next)}; this session's is ${secs(d)} slower.`;
  // The session before, unless the sentence has just named it.
  if (!before || before === next) return first;
  return `${first} The session before this one (${when(before)}): ${fmtLap(before.best.lap_time_s)}.`;
}

/** Each session's middle half of clean laps, or null under MIN_SPREAD_LAPS. */
export const progressSpreads = (p: Progress): (Spread | null)[] => p.sessions.map((s) => spreadOf(s.times));

/** Setting a session's quickest lap as A, as the corner history does. */
export function progressPick(s: ProgressSession): HistoryAction[] {
  return historyPick({ session_id: s.session_id, lap_number: s.best.lap_number, open: s.open }, null);
}
