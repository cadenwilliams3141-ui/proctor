/* What lap A is, and what every view calls it. Pure, so it is tested.
 *
 * Lap A used to be one of the open session's laps, named "your best lap" or
 * "lap 7". Since Phase 2 it can also be a lap from outside the session
 * (docs/coaching/delta-teardown.md):
 *
 *   - the driver's own best from ANOTHER session in the same car on the same
 *     layout ("your best lap on 16 Jul");
 *   - another driver's reference lap, named by the label the driver typed when
 *     adding it ("Alex's lap") — never by the iRacing name in the file;
 *   - the driver's ideal lap of this session, joined from their own quickest
 *     corners (lib/proctor/ideal.ts): "your ideal lap", never "your best".
 *
 * Every sentence, key and chip takes its name from here, so no view can call
 * Alex's lap "your best lap". Grades never look at lap A at all (card.ts ranks
 * the driver's own clean laps against their own best). */

import type { AgainstOption, Trace } from "@/lib/proctor/types";

export interface LapWho {
  kind: "best" | "lap" | "reference" | "own-elsewhere" | "ideal";
  /** For keys and chips: "lap 6", "Alex", "your best, 16 Jul". */
  short: string;
  /** Starting a sentence: "Your best lap", "Lap 6", "Alex's lap". */
  sentence: string;
  /** Inside a sentence: "your best lap", "lap 6", "Alex's lap". */
  mid: string;
  /** Whose line it is: "your best line", "lap 6's line", "Alex's line". */
  line: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "16 Jul" from a recorded_at. The time is the rig's wall clock stored as
 *  UTC (render-service/app/ingest.py), so it is read back in UTC: shifting it
 *  into the browser's zone could move it to the wrong day. */
export function dayLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function possessive(name: string): string {
  return `${name}'s`;
}

/** One of the open session's own laps. */
export function whoForLap(lap: number, bestLap: number | null): LapWho {
  if (lap === bestLap) {
    return { kind: "best", short: `lap ${lap}`, sentence: "Your best lap", mid: "your best lap", line: "your best line" };
  }
  return { kind: "lap", short: `lap ${lap}`, sentence: `Lap ${lap}`, mid: `lap ${lap}`, line: `lap ${lap}'s line` };
}

/** A lap from outside the session. */
export function whoForAgainst(o: Pick<AgainstOption, "kind" | "label" | "recorded_at">): LapWho {
  if (o.kind === "ideal") {
    return {
      kind: "ideal",
      short: "ideal lap",
      sentence: "Your ideal lap",
      mid: "your ideal lap",
      line: "your ideal lap's line",
    };
  }
  if (o.kind === "reference") {
    const name = o.label?.trim() || "Reference";
    return {
      kind: "reference",
      short: name,
      sentence: `${possessive(name)} lap`,
      mid: `${possessive(name)} lap`,
      line: `${possessive(name)} line`,
    };
  }
  const day = dayLabel(o.recorded_at);
  const on = day ? ` on ${day}` : " from another session";
  return {
    kind: "own-elsewhere",
    short: day ? `your best, ${day}` : "your best elsewhere",
    sentence: `Your best lap${on}`,
    mid: `your best lap${on}`,
    line: `your best line${on}`,
  };
}

/** Stable key for an option, for state and React keys. */
export const optionKey = (o: Pick<AgainstOption, "session_id" | "lap_number">) => `${o.session_id}:${o.lap_number}`;

/** The lap in slot A when the picker's list does not hold it, else null. The
 *  list offers only the quickest of the driver's other sessions; the corner
 *  history can put any of them in slot A, and the list must not hide what is
 *  drawn. The ideal lap has a row of its own; until the list arrives nothing
 *  is returned, so no lap shows twice. */
export function pickedOffList(lap: AgainstOption | null, options: AgainstOption[] | null): AgainstOption | null {
  if (!lap || lap.kind === "ideal" || !options) return null;
  return options.some((o) => optionKey(o) === optionKey(lap)) ? null : lap;
}

/** Why a lap from elsewhere cannot share this session's grid, or null when it
 *  can. Every per-sample comparison indexes both laps by the same sample, so a
 *  lap on a different grid would be compared at the wrong places. */
export function gridProblem(trace: Trace, gridSize: number): string | null {
  const n = trace.speed.length;
  if (n === gridSize && trace.lat_gps.length === n) return null;
  return `That lap was stored on a ${n}-sample grid and this session on ${gridSize}, so the two cannot be compared sample by sample. Re-ingesting both files puts them on the same grid.`;
}

/** The lap "Add someone's lap" should put in slot A once its file is parsed:
 *  the quickest of the laps that upload produced. null when it produced none
 *  that can be compared (no clean lap with a stored trace). */
export function pickAfterUpload(options: AgainstOption[], ingestId: number): AgainstOption | null {
  let best: AgainstOption | null = null;
  for (const o of options) {
    if (o.ingest_file_id !== ingestId) continue;
    if (!best || o.lap_time_s < best.lap_time_s) best = o;
  }
  return best;
}

/** Why a typed name cannot label a reference, or null when it can. The server
 *  cleans it the same way (render-service/app/reference.py clean_label) and
 *  refuses an empty one; this only says so before 100 MB are sent. */
export const LABEL_MAX = 24;
export function labelProblem(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return "Type whose lap it is first, e.g. Alex.";
  if (name.length > LABEL_MAX) return `Keep the name to ${LABEL_MAX} characters.`;
  return null;
}

/** "Race, 16 Jul": where an option came from, from what the file recorded. */
export function optionWhere(o: Pick<AgainstOption, "session_type" | "recorded_at">): string {
  return [o.session_type, dayLabel(o.recorded_at)].filter(Boolean).join(", ");
}
