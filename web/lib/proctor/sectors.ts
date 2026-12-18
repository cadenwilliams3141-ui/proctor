/* Sector times (2026-12-18). Each lap split where iRacing splits the track
 * (the parser's `sectors` module passes the file's SplitTimeInfo on), every
 * sector read off the lap's own clock (ledger.elapsedCurve), so a lap's
 * sectors add up to its lap time exactly.
 *
 * A session read before Proctor kept the split points has none. It is split
 * into thirds of the lap by distance instead, and says so: a third is not one
 * of the sim's sectors, and its times will not match the sim's.
 *
 * The best of each sector is the best among the session's CLEAN laps, like
 * every other best in the app: an out lap or a flagged lap is shown, never
 * counted. The best sectors added up is a sum of the driver's own times, and
 * is named as that, never as a lap anyone drove. */

import { elapsedCurve } from "./ledger";
import { isUsable, type Lap, type Trace } from "./types";

export interface SectorSplit {
  /** Where each sector starts, fractions of the lap, ascending from 0. */
  starts: number[];
  /** "iracing": the file's own split points. "thirds": none were kept, so
   *  the lap is cut in three by distance. */
  source: "iracing" | "thirds";
}

export const THIRDS: SectorSplit = { starts: [0, 1 / 3, 2 / 3], source: "thirds" };

/** The session's split, from the `sectors` module payload when it has one. */
export function sectorSplit(payload: unknown): SectorSplit {
  const p = payload as { available?: unknown; starts_pct?: unknown } | null | undefined;
  if (!p || p.available !== true || !Array.isArray(p.starts_pct)) return THIRDS;
  const starts: number[] = [];
  for (const v of [...p.starts_pct].map(Number).sort((a, b) => a - b)) {
    if (!Number.isFinite(v) || v < 0 || v >= 1) continue;
    if (starts.length === 0 || v - starts[starts.length - 1] > 1e-4) starts.push(v);
  }
  if (starts.length && starts[0] > 1e-4) starts.unshift(0);
  return starts.length >= 2 ? { starts, source: "iracing" } : THIRDS;
}

/** Seconds from the lap's first grid point to where it crossed `p` of the
 *  lap, read between grid points; straight on past either end. */
export function clockAt(clock: number[], pct: number[], p: number): number {
  const n = Math.min(clock.length, pct.length);
  if (n < 2) return NaN;
  let k = 0;
  if (p <= pct[0]) k = 0;
  else if (p >= pct[n - 1]) k = n - 2;
  else {
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pct[mid] <= p) lo = mid;
      else hi = mid;
    }
    k = lo;
  }
  const span = pct[k + 1] - pct[k];
  const f = span > 0 ? (p - pct[k]) / span : 0;
  return clock[k] + (clock[k + 1] - clock[k]) * f;
}

/** A lap's sector times, seconds, in order. The line is read off the same
 *  clock, so the last sector runs from its start to the line and the sectors
 *  add up to the lap time. null: no lap time, or no usable clock. */
export function lapSectors(trace: Trace, starts: number[]): number[] | null {
  if (!(trace.lap_time_s > 0) || starts.length < 2) return null;
  const clock = elapsedCurve(trace);
  if (clock.length !== trace.grid_pct.length || !clock.every(Number.isFinite)) return null;
  const at = starts.map((p) => clockAt(clock, trace.grid_pct, p));
  // Coming round to the line again takes the lap time.
  const end = at[0] + trace.lap_time_s;
  const out = at.map((t, k) => (k + 1 < at.length ? at[k + 1] : end) - t);
  return out.every((v) => Number.isFinite(v) && v > 0) ? out : null;
}

export interface SectorRow {
  lap: number;
  usable: boolean;
  /** null: no time for this lap (no trace, or not a complete lap). */
  sectors: number[] | null;
  lapTime: number | null;
}

export interface SectorTable {
  split: SectorSplit;
  rows: SectorRow[];
  /** The quickest clean time in each sector, and the lap it was on. */
  best: (number | null)[];
  bestLap: (number | null)[];
  /** The best sectors added up: null unless every sector has a clean best. */
  addedUp: number | null;
  /** Clean laps with sector times. */
  clean: number;
}

export function sectorTable(laps: Lap[], traces: Record<number, Trace | undefined>, split: SectorSplit): SectorTable {
  const k = split.starts.length;
  const rows: SectorRow[] = laps.map((lap) => {
    const t = traces[lap.lap_number];
    // Only a lap run from the line to the line has sectors: an out lap starts
    // in the pits and a partial lap never comes round. A flagged lap does,
    // and shows them, but never counts toward a best.
    const whole = lap.lap_time_s != null && lap.is_valid && !lap.is_out_lap;
    const sectors = t && whole ? lapSectors(t, split.starts) : null;
    return { lap: lap.lap_number, usable: isUsable(lap), sectors, lapTime: lap.lap_time_s ?? null };
  });
  const best: (number | null)[] = new Array(k).fill(null);
  const bestLap: (number | null)[] = new Array(k).fill(null);
  let clean = 0;
  for (const r of rows) {
    if (!r.usable || !r.sectors) continue;
    clean += 1;
    r.sectors.forEach((v, i) => {
      if (best[i] == null || v < (best[i] as number)) {
        best[i] = v;
        bestLap[i] = r.lap;
      }
    });
  }
  const addedUp = best.every((v) => v != null) && clean > 0 ? (best as number[]).reduce((s, v) => s + v, 0) : null;
  return { split, rows, best, bestLap, addedUp, clean };
}

/** A sector time as a timing screen shows it: 24.512, or 1:04.512 past a minute. */
export function fmtSector(s: number): string {
  if (!Number.isFinite(s)) return "—";
  if (s < 60) return s.toFixed(3);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}
