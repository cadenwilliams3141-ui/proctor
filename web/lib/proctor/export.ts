/* Export to send (2026-12-18): the lap pair's numbers, corner by corner, as a
 * table a coach or teammate can open anywhere (CSV), and the same table in
 * the printed report (components/proctor/lap/ExportSheet.tsx).
 *
 * Every figure is the report card's own reading (card.ts readCorners), so
 * the export says what the screen says. Nothing new is computed here: this
 * file only arranges and formats. Distances are metres from the start/finish
 * line, unwrapped like the card's (a brake point before the line in the first
 * corner is negative); times are seconds lap B lost (+) or gained (−) against
 * lap A. A reading a lap does not have is empty, never zero. */

import type { Card, CornerRead } from "./card";
import { cornerName } from "./cornerNames";
import type { SectorTable } from "./sectors";

export interface CornerExport {
  corner: string;
  /** Seconds lap B lost (+) or gained (−) through the corner, and by phase. */
  total: number;
  braking: number;
  mid: number;
  exit: number;
  brakeA: number | null;
  brakeB: number | null;
  liftA: number | null;
  liftB: number | null;
  /** km/h */
  slowA: number;
  slowB: number;
  pickupA: number | null;
  pickupB: number | null;
  fullA: number | null;
  fullB: number | null;
  /** km/h */
  exitA: number;
  exitB: number;
  /** degrees */
  lockA: number;
  lockB: number;
  /** Metres lap B ran inside (+) or outside (−) lap A at A's slowest point. */
  apexOffset: number | null;
}

const kmh = (ms: number) => ms * 3.6;

export function cornerExport(card: Card): CornerExport[] {
  return card.corners.map((r: CornerRead) => ({
    corner: cornerName(r.corner),
    total: r.braking + r.mid + r.exit,
    braking: r.braking,
    mid: r.mid,
    exit: r.exit,
    brakeA: r.brakeAtA,
    brakeB: r.brakeAtB,
    liftA: r.liftAtA,
    liftB: r.liftAtB,
    slowA: kmh(r.minSpeedA),
    slowB: kmh(r.minSpeedB),
    pickupA: r.pickupAtA,
    pickupB: r.pickupAtB,
    fullA: r.fullAtA,
    fullB: r.fullAtB,
    exitA: kmh(r.exitSpeedA),
    exitB: kmh(r.exitSpeedB),
    lockA: r.lockA,
    lockB: r.lockB,
    apexOffset: r.apexOffsetM,
  }));
}

/** The CSV's columns: header text and how each row fills it. */
const COLUMNS: [string, (r: CornerExport) => number | string | null][] = [
  ["Corner", (r) => r.corner],
  ["Time B vs A (s)", (r) => fixed(r.total, 3)],
  ["Braking B vs A (s)", (r) => fixed(r.braking, 3)],
  ["Middle B vs A (s)", (r) => fixed(r.mid, 3)],
  ["Exit B vs A (s)", (r) => fixed(r.exit, 3)],
  ["Brakes on A (m)", (r) => whole(r.brakeA)],
  ["Brakes on B (m)", (r) => whole(r.brakeB)],
  ["Lifts at A (m)", (r) => whole(r.liftA)],
  ["Lifts at B (m)", (r) => whole(r.liftB)],
  ["Slowest A (km/h)", (r) => fixed(r.slowA, 1)],
  ["Slowest B (km/h)", (r) => fixed(r.slowB, 1)],
  ["Throttle on A (m)", (r) => whole(r.pickupA)],
  ["Throttle on B (m)", (r) => whole(r.pickupB)],
  ["Flat out A (m)", (r) => whole(r.fullA)],
  ["Flat out B (m)", (r) => whole(r.fullB)],
  ["Exit A (km/h)", (r) => fixed(r.exitA, 1)],
  ["Exit B (km/h)", (r) => fixed(r.exitB, 1)],
  ["Most lock A (deg)", (r) => fixed(r.lockA, 1)],
  ["Most lock B (deg)", (r) => fixed(r.lockB, 1)],
  ["B inside A at apex (m)", (r) => fixed(r.apexOffset, 2)],
];

function fixed(v: number | null, dp: number): string | null {
  return v == null || !Number.isFinite(v) ? null : v.toFixed(dp);
}
function whole(v: number | null): string | null {
  return v == null || !Number.isFinite(v) ? null : String(Math.round(v));
}

/** One CSV field: quoted when it holds a comma, quote or line break, and a
 *  leading = + - @ kept from being read as a formula by a spreadsheet. */
export function csvField(v: number | string | null): string {
  if (v == null) return "";
  let s = String(v);
  if (/^[=+@]/.test(s) || (/^-/.test(s) && !/^-\d/.test(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (number | string | null)[][]): string {
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/** The corners as CSV, one row per corner in track order. */
export function cornersCsv(rows: CornerExport[]): string {
  return toCsv([COLUMNS.map(([h]) => h), ...rows.map((r) => COLUMNS.map(([, get]) => get(r)))]);
}

/** Each lap's sectors as CSV; clean laps marked, bests from clean laps only. */
export function sectorsCsv(t: SectorTable): string {
  const name = (k: number) => (t.split.source === "thirds" ? `Third ${k + 1} (s)` : `S${k + 1} (s)`);
  const head = ["Lap", "Clean", ...t.split.starts.map((_, k) => name(k)), "Lap time (s)"];
  const body = t.rows.map((r) => [
    r.lap,
    r.usable ? "yes" : "no",
    ...t.split.starts.map((_, k) => fixed(r.sectors?.[k] ?? null, 3)),
    fixed(r.lapTime, 3),
  ]);
  const best = ["Best clean", "", ...t.best.map((v) => fixed(v, 3)), fixed(t.addedUp, 3)];
  return toCsv([head, ...body, best]);
}

/** A file name that says what is in it: track, date, and the two laps. */
export function exportFileName(parts: {
  track: string | null;
  recordedAt: string | null;
  lapA: string;
  lapB: number;
  what: string;
  ext: string;
}): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
  const date = parts.recordedAt && /^\d{4}-\d{2}-\d{2}/.test(parts.recordedAt) ? parts.recordedAt.slice(0, 10) : null;
  return [
    "proctor",
    parts.track ? slug(parts.track) : null,
    date,
    `${slug(parts.lapA)}-vs-lap-${parts.lapB}`,
    parts.what,
  ]
    .filter(Boolean)
    .join("_")
    .concat(".", parts.ext);
}
