/* "Since last session" (2026-12-16): did the corners that cost most last time
 * change?
 *
 * The question the driver asked was "did it help?": after reading the card,
 * did the corners it pointed at get better? The card is read for one pair of
 * laps the driver picks, so what it said is not kept. What is kept is what it
 * reads: every clean lap's time through every corner, for every session in
 * the same car on the same layout (the corner history, history.ts), measured
 * through the OPEN session's corners so each session covers the same road.
 *
 * So, per corner and per session:
 *   typical   the median clean lap's time through the corner;
 *   quickest  the quickest any clean lap of the session went through it;
 *   lost      typical − quickest: what a typical lap gave away there to the
 *             driver's own best through that corner that day. It is what
 *             the card and the consistency panel point at.
 *
 * The previous session is the one recorded just before the open one. Its
 * corners that lost most are listed, and for each, what the open session did
 * there: the typical lap's change, the quickest's, and what a typical lap
 * loses there now. The other corners' change is said beside them, so a
 * driver can see whether the time came where they looked or everywhere.
 *
 * Observations, never causes: practice, setup, track and weather move these
 * as much as anything the card said, and the panel says so. Nothing here is
 * graded. */

import type { CornerHistory, HistoryLap } from "@/lib/proctor/history";
import type { Corner } from "@/lib/proctor/types";

/** Corners listed from last session. */
export const SINCE_CORNERS = 3;
/** Clean laps a session needs through a corner for a typical lap: a median
 *  of one or two laps is just those laps. */
export const MIN_SINCE_LAPS = 3;
/** A corner whose typical lap lost less than this last time is not listed:
 *  it cost nothing worth following. Seconds. */
export const SINCE_FLOOR_S = 0.02;

export interface SinceCorner {
  cornerId: number;
  /** Last session: typical − quickest through the corner, seconds. */
  lostThen: number;
  /** This session: the same. */
  lostNow: number;
  /** Typical now − typical then: negative is quicker now. */
  typicalChange: number;
  /** Quickest now − quickest then. */
  quickestChange: number;
}

export interface SinceLast {
  previous: HistoryLap;
  open: HistoryLap;
  /** Best clean lap now − then, seconds. */
  bestChange: number;
  /** Last session's corners that lost most, most first. */
  corners: SinceCorner[];
  /** Sum of the listed corners' typical change. */
  listedChange: number;
  /** Sum of every other corner's typical change, and how many there were. */
  otherChange: number;
  otherCount: number;
}

export type SinceResult = { ok: SinceLast } | { missing: string };

function median(sorted: number[]): number {
  const n = sorted.length;
  const h = (n - 1) / 2;
  return (sorted[Math.floor(h)] + sorted[Math.ceil(h)]) / 2;
}

interface Read {
  typical: number;
  quickest: number;
}

function read(lap: HistoryLap, cornerId: number): Read | null {
  const t = lap.times?.[cornerId]?.filter(Number.isFinite).sort((a, b) => a - b);
  if (!t || t.length < MIN_SINCE_LAPS) return null;
  return { typical: median(t), quickest: t[0] };
}

const cleanCount = (lap: HistoryLap) => Math.max(0, ...Object.values(lap.times ?? {}).map((t) => t.length));

/** What changed since the session before the open one. */
export function sinceLast(h: CornerHistory, corners: Corner[]): SinceResult {
  const at = h.laps.findIndex((l) => l.open);
  if (at < 0) return { missing: "The open session is not among your sessions here." };
  if (at === 0) {
    return {
      missing: h.capped
        ? "No earlier session of yours here was read: only your quickest sessions are."
        : "This is your first session in this car here, so there is no last session to compare with.",
    };
  }
  const open = h.laps[at];
  const previous = h.laps[at - 1];
  if (!previous.times) {
    return { missing: "Your last session's laps were not read: too many laps between it and this one." };
  }
  if (!open.times) return { missing: "This session's laps were not read." };
  for (const [lap, which] of [
    [previous, "Your last session"],
    [open, "This session"],
  ] as const) {
    if (cleanCount(lap) < MIN_SINCE_LAPS) {
      return { missing: `${which} has ${cleanCount(lap)} clean laps; a typical lap needs ${MIN_SINCE_LAPS}.` };
    }
  }

  const all: SinceCorner[] = [];
  for (const c of corners) {
    const then = read(previous, c.id);
    const now = read(open, c.id);
    if (!then || !now) continue;
    all.push({
      cornerId: c.id,
      lostThen: then.typical - then.quickest,
      lostNow: now.typical - now.quickest,
      typicalChange: now.typical - then.typical,
      quickestChange: now.quickest - then.quickest,
    });
  }
  const listed = all
    .filter((c) => c.lostThen >= SINCE_FLOOR_S)
    .sort((a, b) => b.lostThen - a.lostThen)
    .slice(0, SINCE_CORNERS);
  if (listed.length === 0) {
    return {
      missing:
        all.length === 0
          ? "No corner was read in both sessions."
          : "Last session, no corner cost a typical lap much against your quickest there.",
    };
  }
  const ids = new Set(listed.map((c) => c.cornerId));
  const others = all.filter((c) => !ids.has(c.cornerId));
  return {
    ok: {
      previous,
      open,
      bestChange: open.lap_time_s - previous.lap_time_s,
      corners: listed,
      listedChange: listed.reduce((s, c) => s + c.typicalChange, 0),
      otherChange: others.reduce((s, c) => s + c.typicalChange, 0),
      otherCount: others.length,
    },
  };
}
