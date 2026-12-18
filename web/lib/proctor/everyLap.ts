/* Every lap at a corner (2026-12-18). With a corner focused, a page can lay
 * every clean lap of the session over each other, coloured by how long each
 * took through that corner, and read them side by side: the quickest third
 * against the slowest third, all of them, and the range.
 *
 * Each lap is read the card's way (card.ts readCorners), measured against the
 * same lap A, so "brakes on" here is the card's brake point and the order of
 * the laps is the card's time through the corner. Only the order of the laps
 * and differences between them are used: no figure here is one of its own.
 * Like the card, it describes what the quicker laps did, never what to do. */

import { noticeMetres, readCorners } from "./card";
import { CH, INK } from "./channels";
import { cornerBoundaries } from "./ledger";
import type { Corner, Trace } from "./types";

/** One lap through the focused corner. */
export interface LapAtCorner {
  lap: number;
  /** Seconds this lap took through the corner against lap A (braking, middle
   *  and exit). Only its order and the differences between laps are shown. */
  cost: number;
  /** Metres from the line. null: that reading is not there on this lap. */
  brakeAt: number | null;
  liftAt: number | null;
  pickupAt: number | null;
  fullAt: number | null;
  /** m/s */
  minSpeed: number;
  exitSpeed: number;
  /** This lap's slowest point in the corner, a sample on the lap. */
  apexAt: number;
}

/** Every lap through corner `cornerId`, quickest first. */
export function lapsAtCorner(
  cornerId: number,
  corners: Corner[],
  ref: Trace,
  laps: Trace[],
  metresPerSample: number | null,
): LapAtCorner[] {
  const k = corners.findIndex((c) => c.id === cornerId);
  if (k < 0) return [];
  return laps
    .filter((t) => t.speed.length === ref.speed.length)
    .map((t) => {
      const r = readCorners(corners, ref, t, metresPerSample).reads[k];
      return {
        lap: t.lap_number,
        cost: r.braking + r.mid + r.exit,
        brakeAt: r.brakeAtB,
        liftAt: r.liftAtB,
        pickupAt: r.pickupAtB,
        fullAt: r.fullAtB,
        minSpeed: r.minSpeedB,
        exitSpeed: r.exitSpeedB,
        apexAt: r.apexAtB,
      };
    })
    .sort((p, q) => p.cost - q.cost || p.lap - q.lap);
}

/** Where corner `cornerId`'s share of the lap begins (the boundary after the
 *  corner before it), a sample on the lap. Every lap's time-gap line is
 *  rebased there, so the lines start together and spread through the corner
 *  by what each lap lost or gained in it. -1: no such corner. */
export function cornerStart(cornerId: number, corners: Corner[], n: number): number {
  const k = corners.findIndex((c) => c.id === cornerId);
  if (k < 0 || n <= 0) return -1;
  const bound = cornerBoundaries(corners, n);
  const at = k === 0 ? bound[corners.length - 1] : bound[k - 1];
  return ((Math.round(at) % n) + n) % n;
}

/** `gap` (lap A against one lap) moved to pass through `onto`'s value at
 *  sample `at`: the shape is the lap's own, only its height is shared. */
export function rebaseAt(gap: number[], onto: number[], at: number): number[] {
  if (at < 0 || at >= gap.length || !Number.isFinite(gap[at]) || !Number.isFinite(onto[at])) return gap;
  const off = onto[at] - gap[at];
  return gap.map((v) => v + off);
}

/** Thirds need at least this many laps: two in each. */
export const MIN_FOR_THIRDS = 6;
/** A reading sets the quicker third apart only when the two thirds' middles
 *  are at least this far apart (and NOTICE_METRES for a distance)… */
export const SEPARATE_KMH = 2;
/** …and wider apart than this share of the middle half of all the laps. */
export const SEPARATE_SPREAD = 0.6;

type Key = "brakeAt" | "liftAt" | "minSpeed" | "pickupAt" | "fullAt" | "exitSpeed";

interface Reading {
  key: Key;
  label: string;
  speed: boolean;
  /** +1: a larger value is "later" / "more". The sentence words follow it. */
  say: (d: number) => string;
}

const READINGS: Reading[] = [
  { key: "brakeAt", label: "Brakes on", speed: false, say: (d) => `braked ${m(d)} ${d > 0 ? "later" : "earlier"}` },
  { key: "liftAt", label: "Lifts at", speed: false, say: (d) => `lifted ${m(d)} ${d > 0 ? "later" : "earlier"}` },
  { key: "minSpeed", label: "Slowest point", speed: true, say: (d) => `kept ${kmh(d)} ${d > 0 ? "more" : "less"} at the slowest point` },
  { key: "pickupAt", label: "Throttle back on", speed: false, say: (d) => `were back on the throttle ${m(d)} ${d < 0 ? "sooner" : "later"}` },
  { key: "fullAt", label: "Flat out", speed: false, say: (d) => `were flat out ${m(d)} ${d < 0 ? "sooner" : "later"}` },
  { key: "exitSpeed", label: "Exit speed", speed: true, say: (d) => `left ${kmh(d)} ${d > 0 ? "quicker" : "slower"}` },
];

const m = (v: number) => `${Math.round(Math.abs(v)).toLocaleString("en-US")} m`;
const kmh = (ms: number) => `${Math.round(Math.abs(ms) * 3.6)} km/h`;
/** Metres from the line. The first corner's braking can begin before the
 *  line: those are kept unwrapped so differences hold, and said so. */
const at = (v: number) => (v < 0 ? `${m(v)} before the line` : m(v));
const fmt = (r: Reading, v: number) => (r.speed ? `${Math.round(v * 3.6)} km/h` : at(v));
const fmtRange = (r: Reading, lo: number, hi: number) =>
  r.speed
    ? `${Math.round(lo * 3.6)}–${Math.round(hi * 3.6)} km/h`
    : lo < 0
      ? `${at(lo)} to ${at(hi)}`
      : `${Math.round(lo).toLocaleString("en-US")}–${m(hi)}`;
const sec = (v: number) => `+${v.toFixed(2)} s`;

function median(xs: number[]): number {
  const v = [...xs].sort((p, q) => p - q);
  const h = v.length >> 1;
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
}

/** The middle half's width: the spread "set apart" is measured against. */
function middleHalf(xs: number[]): number {
  const v = [...xs].sort((p, q) => p - q);
  const at = (q: number) => {
    const i = q * (v.length - 1);
    const lo = Math.floor(i);
    return v[lo] + (v[Math.min(v.length - 1, lo + 1)] - v[lo]) * (i - lo);
  };
  return at(0.75) - at(0.25);
}

const values = (laps: LapAtCorner[], key: Key) => laps.map((l) => l[key]).filter((v): v is number => v != null);

export interface EveryLapRow {
  label: string;
  /** The middle of the quickest and the slowest third; null with too few laps. */
  quick: string | null;
  slow: string | null;
  all: string;
  range: string;
}

export interface EveryLap {
  corner: Corner;
  /** Quickest through the corner first. */
  laps: LapAtCorner[];
  /** Laps in each third; 0 when there are too few for thirds. */
  third: number;
  rows: EveryLapRow[];
  /** One sentence: what set the quicker third apart, or that nothing did. */
  say: string;
}

export function everyLap(corner: Corner, laps: LapAtCorner[], metresPerSample: number | null): EveryLap {
  const n = laps.length;
  const third = n >= MIN_FOR_THIRDS ? Math.floor(n / 3) : 0;
  const quick = laps.slice(0, third);
  const slow = third ? laps.slice(n - third) : [];
  const rows: EveryLapRow[] = [];
  const apart: { r: Reading; d: number; size: number }[] = [];
  const floorM = noticeMetres(metresPerSample);

  // Time through the corner against the quickest lap there: how much the
  // order spans. Only differences between laps, never a time of its own.
  if (n >= 2) {
    const t = laps.map((l) => l.cost - laps[0].cost);
    rows.push({
      label: "Time, vs quickest",
      quick: third ? sec(median(t.slice(0, third))) : null,
      slow: third ? sec(median(t.slice(n - third))) : null,
      all: sec(median(t)),
      range: `0.00–${t[n - 1].toFixed(2)} s`,
    });
  }

  for (const r of READINGS) {
    const all = values(laps, r.key);
    // A reading fewer than two laps have is not a reading of the session.
    if (all.length < 2) continue;
    const q = values(quick, r.key);
    const s = values(slow, r.key);
    rows.push({
      label: r.label,
      quick: q.length ? fmt(r, median(q)) : null,
      slow: s.length ? fmt(r, median(s)) : null,
      all: fmt(r, median(all)),
      range: fmtRange(r, Math.min(...all), Math.max(...all)),
    });
    if (q.length < 2 || s.length < 2) continue;
    const d = median(q) - median(s);
    const floor = r.speed ? SEPARATE_KMH / 3.6 : floorM;
    if (Math.abs(d) < floor) continue;
    const spread = middleHalf(all);
    const size = Math.abs(d) / Math.max(spread, floor);
    if (size >= SEPARATE_SPREAD) apart.push({ r, d, size });
  }

  return { corner, laps, third, rows, say: sentence(laps, quick, slow, third, apart, floorM) };
}

function sentence(
  laps: LapAtCorner[],
  quick: LapAtCorner[],
  slow: LapAtCorner[],
  third: number,
  apart: { r: Reading; d: number; size: number }[],
  floorM: number,
): string {
  if (!third) {
    return `Thirds need ${MIN_FOR_THIRDS} clean laps through this corner; this session has ${laps.length}.`;
  }
  const who = `Your quickest ${third} laps through here`;
  if (apart.length === 0) {
    return `No one reading sets ${who.slice(0, 1).toLowerCase()}${who.slice(1)} apart from your slowest ${third}: each differs by only a few metres or km/h, or by less than the laps vary among themselves.`;
  }
  const top = [...apart].sort((p, q) => q.size - p.size).slice(0, 2);
  let say = `${who} ${top.map((t) => t.r.say(t.d)).join(", and ")} than your slowest ${third}.`;
  // Said when braking is not what set them apart: the commonest question.
  if (!top.some((t) => t.r.key === "brakeAt")) {
    const q = values(quick, "brakeAt");
    const s = values(slow, "brakeAt");
    if (q.length >= 2 && s.length >= 2 && Math.abs(median(q) - median(s)) < floorM) say += " Both braked in the same place.";
  }
  return say;
}

/** A lap's colour by its place in the order: quickest green, the middle
 *  gray, slowest red (the map's gained and lost). */
export function rankColor(rank: number, n: number): string {
  if (n <= 1) return INK.neutral500;
  const u = (rank / (n - 1)) * 2 - 1;
  return u < 0 ? mix(INK.neutral500, CH.gain, -u) : mix(INK.neutral500, CH.loss, u);
}

function mix(from: string, to: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [p(from), p(to)];
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}
