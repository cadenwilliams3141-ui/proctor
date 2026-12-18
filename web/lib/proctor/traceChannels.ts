/* The channels a driving page draws (2026-12-18).
 *
 * Braking, Steering, Throttle, Line and Grip each have a page of their own,
 * styled on MoTeC's: traces stacked against distance, laps A and B laid over
 * each other, one cursor shared by every trace, the time gap across the top
 * and a table under the traces reading every channel at the cursor
 * (components/proctor/lap/TracePage.tsx). Each page opens on its own input and
 * speed; the driver adds more from this list.
 *
 * Every channel here is one the laps already carry (Trace). Nothing is
 * derived beyond a change of unit, a sum of two measured forces (total g) and
 * the line's sideways distance, which is the same curve the report card reads
 * (line.ts sidewaysSeries, averaged at card.lineWindow). A channel a lap does
 * not record is said to be missing, with why, and is never drawn as zero:
 * an ABS channel a car does not report is not an ABS that never fired. */

import { pedal } from "@/lib/proctor/card";
import { smoothRing } from "@/lib/proctor/geometry";
import { MIN_VIEW, extent, padded, symmetric, type View } from "@/lib/proctor/lapTraces";
import { sidewaysSeries } from "@/lib/proctor/line";
import type { LapTab } from "@/lib/proctor/screens";
import { SURFACE, type Corner, type Trace } from "@/lib/proctor/types";

/** Standard gravity: the sim's accelerations are m/s², drawn here in g. */
export const G = 9.80665;

export const CHANNEL_KEYS = [
  "speed",
  "throttle",
  "pedal",
  "brake",
  "abs",
  "steer",
  "gear",
  "rpm",
  "lat_g",
  "long_g",
  "total_g",
  "line",
  "surface",
] as const;
export type ChannelKey = (typeof CHANNEL_KEYS)[number];

/** How a channel is drawn:
 *  - line:   both laps' values, one line each;
 *  - step:   the same, held flat between samples (the gear);
 *  - flag:   on or off, a strip per lap (the ABS);
 *  - code:   one of a few surfaces, a coloured strip per lap;
 *  - offset: one curve, lap B against lap A (the time gap, the line). */
export type ChannelKind = "line" | "step" | "flag" | "code" | "offset";

export interface ChannelInfo {
  label: string;
  unit: string;
  group: "Driver" | "Engine" | "Forces" | "Track";
  /** One line for the channels menu. */
  blurb: string;
}

export const CHANNELS: Record<ChannelKey, ChannelInfo> = {
  speed: { label: "Speed", unit: "km/h", group: "Driver", blurb: "how fast the car was going" },
  throttle: { label: "Throttle", unit: "%", group: "Driver", blurb: "the throttle pedal's travel" },
  pedal: { label: "Brake pedal", unit: "%", group: "Driver", blurb: "the pedal under your foot, before the ABS" },
  brake: { label: "Brake applied", unit: "%", group: "Driver", blurb: "the pressure that reached the brakes, after the ABS" },
  abs: { label: "ABS", unit: "", group: "Driver", blurb: "where the ABS was working" },
  steer: { label: "Steering", unit: "°", group: "Driver", blurb: "the steering wheel's angle; above zero is left" },
  gear: { label: "Gear", unit: "", group: "Engine", blurb: "the gear the car was in" },
  rpm: { label: "RPM", unit: "rpm", group: "Engine", blurb: "the engine's revs" },
  lat_g: { label: "Lateral g", unit: "g", group: "Forces", blurb: "cornering force, as the car measured it" },
  long_g: { label: "Long g", unit: "g", group: "Forces", blurb: "accelerating (above zero) and braking (below)" },
  total_g: { label: "Total g", unit: "g", group: "Forces", blurb: "cornering and braking or accelerating force together" },
  line: { label: "Line", unit: "m", group: "Track", blurb: "how far lap B ran from lap A's line, sideways" },
  surface: { label: "Surface", unit: "", group: "Track", blurb: "road, white line, kerb or off the track" },
};

/** Height kept clear at the top of a line lane for its name (LaneLabel sits
 *  11 px down): the plot starts below it, so a trace at its top value, a
 *  throttle held at 100% say, runs under the name rather than through it
 *  (2026-12-18, found on a real session's Throttle page). A short lane gives
 *  up at most a quarter of its height. */
export const LANE_LABEL_PX = 15;

/** A lane's value-to-height mapping, with the label strip kept clear. */
export function laneY(lo: number, hi: number, y: number, h: number): (v: number) => number {
  const band = Math.min(LANE_LABEL_PX, h * 0.25);
  const span = hi - lo || 1;
  return (v: number) => y + h - ((v - lo) / span) * (h - band);
}

/** The unit to print after a label, or "" when the label already ends in it:
 *  "Total g" with unit g reads "Total g", not "Total g g" (2026-12-18). */
export const unitAfter = (label: string, unit: string): string =>
  unit && !label.endsWith(` ${unit}`) ? unit : "";

/** Each page's own input: the one it opens on and always keeps. */
export const PAGE_MAIN: Record<LapTab, ChannelKey> = {
  braking: "pedal",
  steering: "steer",
  throttle: "throttle",
  line: "line",
  grip: "total_g",
};

export interface Series {
  key: ChannelKey | "gap";
  label: string;
  unit: string;
  kind: ChannelKind;
  /** Lap A's values (for an offset, the one curve), NaN where not measured;
   *  null when this lap does not record the channel at all. */
  a: number[] | null;
  /** Lap B's values; null for an offset, or when lap B does not record it. */
  b: number[] | null;
  domain: [number, number];
  /** For an offset: the least half-height of its scale. Zoomed in, an offset
   *  is scaled to what is on screen (domainIn), never tighter than this. */
  floor?: number;
  /** Relative height among the line lanes. Flags and codes are drawn at a
   *  fixed height (FIXED_LANE_PX). */
  weight: number;
  /** A value as the axis and the table print it. */
  fmt: (v: number) => string;
  /** A flag's or code's value in words. */
  word?: (v: number) => string;
  /** Every clean lap at a focused corner (everyLap.ts), drawn under A and B
   *  in its own colour: each lap's own values, like `a`. */
  others?: { lap: number; values: number[]; color: string }[];
  /** Marks on those laps: where each braked, and its slowest point. */
  marks?: { i: number; v: number; color: string; shape: "dot" | "square" }[];
}

export type Built = { ok: true; series: Series } | { ok: false; key: ChannelKey; reason: string };

const kmh = (xs: number[]) => xs.map((v) => v * 3.6);
const pct = (xs: number[]) => xs.map((v) => v * 100);
const deg = (xs: number[]) => xs.map((r) => (r * 180) / Math.PI);
const inG = (xs: number[]) => xs.map((v) => v / G);
const nanFor = (v: number | null) => (v == null ? NaN : v);
const allZero = (xs: number[]) => xs.every((v) => !Number.isFinite(v) || v === 0);
const round = (v: number) => `${Math.round(v)}`;
const PEDAL_DOMAIN: [number, number] = [-4, 104];

/** The gear as a driver reads it: N for neutral, R for reverse. */
export const fmtGear = (v: number) => {
  const k = Math.round(v);
  return k === 0 ? "N" : k < 0 ? "R" : `${k}`;
};

const SURFACE_WORD: Record<number, string> = {
  [SURFACE.none]: "no reading",
  [SURFACE.road]: "road",
  [SURFACE.paint]: "white line",
  [SURFACE.kerb]: "kerb",
  [SURFACE.off]: "off track",
};

function line(key: ChannelKey, a: number[], b: number[], domain: [number, number], fmt: (v: number) => string, weight = 1): Built {
  const c = CHANNELS[key];
  return { ok: true, series: { key, label: c.label, unit: c.unit, kind: "line", a, b, domain, weight, fmt } };
}

/** What a page draws for `key` on laps A and B, or why it cannot.
 *  `lineWindow` is the report card's averaging for the line (card.lineWindow),
 *  so the Line trace and the card's apex figures are one curve. */
export function buildChannel(key: ChannelKey, a: Trace, b: Trace, lineWindow = 1): Built {
  switch (key) {
    case "speed": {
      const sa = kmh(a.speed);
      const sb = kmh(b.speed);
      return line(key, sa, sb, padded(extent(sa, sb) ?? [0, 1]), round, 1.4);
    }
    case "throttle":
      return line(key, pct(a.throttle), pct(b.throttle), PEDAL_DOMAIN, round, 0.9);
    case "pedal":
      return line(key, pct(pedal(a)), pct(pedal(b)), PEDAL_DOMAIN, round, 0.9);
    case "brake": {
      // With no separate pre-ABS pressure in the file, the pedal IS the brake
      // channel (card.ts pedal), and a second lane would draw it twice.
      if (!a.brake_raw.some((v) => v > 0) && !b.brake_raw.some((v) => v > 0))
        return { ok: false, key, reason: "this file records one brake channel, drawn as Brake pedal" };
      return line(key, pct(a.brake), pct(b.brake), PEDAL_DOMAIN, round, 0.9);
    }
    case "abs": {
      if (a.abs_active == null && b.abs_active == null) return { ok: false, key, reason: "this car does not report its ABS" };
      const c = CHANNELS.abs;
      return {
        ok: true,
        series: {
          key,
          label: c.label,
          unit: c.unit,
          kind: "flag",
          a: a.abs_active,
          b: b.abs_active,
          domain: [0, 1],
          weight: 0,
          fmt: (v) => (v > 0 ? "on" : "off"),
          word: (v) => (v > 0 ? "on" : "off"),
        },
      };
    }
    case "steer": {
      const sa = deg(a.steer);
      const sb = deg(b.steer);
      return line(key, sa, sb, symmetric([sa, sb], 1), round);
    }
    case "gear": {
      const e = extent(a.gear, b.gear) ?? [0, 1];
      const built = line(key, a.gear, b.gear, [e[0] - 0.6, e[1] + 0.6], fmtGear, 0.7);
      if (built.ok) built.series.kind = "step";
      return built;
    }
    case "rpm": {
      if (allZero(a.rpm) && allZero(b.rpm)) return { ok: false, key, reason: "the engine's revs read zero all lap in this file" };
      return line(key, a.rpm, b.rpm, padded(extent(a.rpm, b.rpm) ?? [0, 1]), (v) => Math.round(v).toLocaleString("en-US"));
    }
    case "lat_g": {
      const ga = inG(a.lat_accel);
      const gb = inG(b.lat_accel);
      return line(key, ga, gb, symmetric([ga, gb], 0.5), (v) => v.toFixed(2));
    }
    case "long_g": {
      const ga = inG(a.long_accel);
      const gb = inG(b.long_accel);
      return line(key, ga, gb, symmetric([ga, gb], 0.5), (v) => v.toFixed(2));
    }
    case "total_g": {
      const ta = a.lat_accel.map((v, i) => Math.hypot(v, a.long_accel[i]) / G);
      const tb = b.lat_accel.map((v, i) => Math.hypot(v, b.long_accel[i]) / G);
      const hi = Math.max(0.5, extent(ta, tb)?.[1] ?? 0);
      return line(key, ta, tb, [-hi * 0.04, hi * 1.08], (v) => v.toFixed(2), 1.2);
    }
    case "line": {
      const side = smoothRing(sidewaysSeries(a, b), lineWindow).map(nanFor);
      if (!side.some(Number.isFinite)) return { ok: false, key, reason: "the two laps' positions could not be put side by side" };
      const c = CHANNELS.line;
      return {
        ok: true,
        series: {
          key,
          label: c.label,
          unit: c.unit,
          kind: "offset",
          a: side,
          b: null,
          domain: symmetric([side], 1),
          floor: 1,
          weight: 1.1,
          fmt: (v) => v.toFixed(1),
          word: (v) => `${Math.abs(v).toFixed(1)} m ${v > 0 ? "left" : v < 0 ? "right" : ""}`.trim(),
        },
      };
    }
    case "surface": {
      if (!a.surface && !b.surface)
        return { ok: false, key, reason: "not stored for these laps: re-ingest the session to add it" };
      const c = CHANNELS.surface;
      return {
        ok: true,
        series: {
          key,
          label: c.label,
          unit: c.unit,
          kind: "code",
          a: a.surface ?? null,
          b: b.surface ?? null,
          domain: [0, 4],
          weight: 0,
          fmt: (v) => SURFACE_WORD[v] ?? "no reading",
          word: (v) => SURFACE_WORD[v] ?? "no reading",
        },
      };
    }
  }
}

/** The time gap across the top of every page: ledger.deltaCurve, seconds lap
 *  B was behind (+) or ahead (−) of lap A, the curve the map and card read. */
export function gapSeries(gap: number[], floor: number): Series {
  return {
    key: "gap",
    label: "Time gap",
    unit: "s",
    kind: "offset",
    a: gap,
    b: null,
    domain: symmetric([gap], floor),
    floor,
    weight: 0.9,
    fmt: (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`,
    word: (v) => (Math.abs(v) < 0.0005 ? "level" : `${Math.abs(v).toFixed(3)} s ${v > 0 ? "behind" : "ahead"}`),
  };
}

/** The scale `s` is drawn on while samples i0..i1 are on screen. An offset
 *  is fitted to them: the time gap adds up round the lap, so one spin puts
 *  ten seconds on the whole lap's scale and every other corner's tenths
 *  draw flat. Everything else keeps its whole-lap scale, so a trace reads
 *  the same zoomed in as out. */
export function domainIn(s: Series, i0: number, i1: number): [number, number] {
  if (s.kind !== "offset" || s.floor == null || !s.a) return s.domain;
  const lo = Math.max(0, i0);
  const hi = Math.min(s.a.length - 1, i1);
  if (lo === 0 && hi === s.a.length - 1 && !s.others?.length) return s.domain;
  return symmetric([s.a.slice(lo, hi + 1), ...(s.others ?? []).map((o) => o.values.slice(lo, hi + 1))], s.floor);
}

/** A line's whole-lap scale widened to take every other lap drawn on it, so
 *  a quicker lap's speed is not drawn off the top of its lane. */
export function widenFor(domain: [number, number], others: number[][]): [number, number] {
  let [lo, hi] = domain;
  for (const v of others) {
    for (const x of v) {
      if (!Number.isFinite(x)) continue;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  return lo === domain[0] && hi === domain[1] ? domain : [lo, hi];
}

// ─── The table under the traces ─────────────────────────────────────────────

export interface Reading {
  /** Lap A's value at the cursor, "—" where it was not measured, "" for an
   *  offset (which has one value, in `diff`). */
  a: string;
  b: string;
  /** Lap B against lap A: B − A for a line, the offset itself for an offset
   *  ("1.2 m left", "0.123 s behind"), null for a flag or a code, which are
   *  not quantities. */
  diff: string | null;
}

const at = (xs: number[] | null, i: number) => (xs && i >= 0 && i < xs.length ? xs[i] : NaN);
/** A difference with its sign, and none on one that prints as nothing: 0.2
 *  printed to whole numbers is "0", never "+0". */
const signed = (v: number, fmt: (v: number) => string) => {
  const m = fmt(Math.abs(v));
  return Math.abs(v) < 1e-9 || m === fmt(0) ? fmt(0) : `${v > 0 ? "+" : "−"}${m}`;
};

/** A printed reading back as the number it shows, NaN for anything that is
 *  not a plain number ("—", a word). */
export const shownNumber = (t: string): number =>
  /^[+−-]?\d+(\.\d+)?$/.test(t) ? Number(t.replace("−", "-")) : NaN;

/** One row of the table: the channel at sample `i`. */
export function readAt(s: Series, i: number): Reading {
  const va = at(s.a, i);
  const vb = at(s.b, i);
  if (s.kind === "offset") return { a: "", b: "", diff: Number.isFinite(va) ? s.word!(va) : "—" };
  if (s.kind === "flag" || s.kind === "code") {
    const show = (xs: number[] | null, v: number) => (xs == null ? "not recorded" : Number.isFinite(v) ? s.word!(v) : "—");
    return { a: show(s.a, va), b: show(s.b, vb), diff: null };
  }
  const show = (v: number) => (Number.isFinite(v) ? s.fmt(v) : "—");
  const both = Number.isFinite(va) && Number.isFinite(vb);
  const a = show(va);
  const b = show(vb);
  // B − A of the numbers on the row, so the row adds up: 128 and 128 read 0,
  // not −1 off 127.6 and 128.4 rounded apart (seen 2026-12-18 on the live
  // Throttle page, with "29, 30, +0" beside it). Read past the shown precision
  // the difference argued with the two numbers it sat next to.
  const sa = shownNumber(a);
  const sb = shownNumber(b);
  const d = Number.isFinite(sa) && Number.isFinite(sb) ? sb - sa : vb - va;
  return {
    a,
    b,
    // A difference in gears is a count of gears, not a gear: "+1", never "+1"
    // printed as a gear name.
    diff: both ? signed(d, s.kind === "step" ? (v) => `${Math.round(v)}` : s.fmt) : "—",
  };
}

// ─── Which channels a page shows ────────────────────────────────────────────

/** Where each page's chosen channels are kept between visits. */
export const PAGE_CHANNELS_KEY = "proctor-page-channels-v1";

/** A page's own input and speed (the speed alone for a page whose input it is). */
export function defaultChannels(page: LapTab): ChannelKey[] {
  const main = PAGE_MAIN[page];
  return main === "speed" ? [main] : [main, "speed"];
}

/** A stored list, checked: unknown names and repeats dropped, the page's own
 *  input first and always there. Anything unreadable is the default. */
export function readChannels(raw: unknown, page: LapTab): ChannelKey[] {
  if (!Array.isArray(raw)) return defaultChannels(page);
  const main = PAGE_MAIN[page];
  const out: ChannelKey[] = [main];
  for (const k of raw)
    if (typeof k === "string" && (CHANNEL_KEYS as readonly string[]).includes(k) && !out.includes(k as ChannelKey))
      out.push(k as ChannelKey);
  return out;
}

/** The list with `key` added (at the bottom) or taken away. The page's own
 *  input stays: the page is about it. */
export function toggleChannel(list: ChannelKey[], key: ChannelKey, page: LapTab): ChannelKey[] {
  if (key === PAGE_MAIN[page]) return list;
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

// ─── Lanes ──────────────────────────────────────────────────────────────────

/** Height of a flag or code lane: its name over one strip per lap. */
export const FIXED_LANE_PX = 34;
/** The least height a line lane is drawn at, per unit of weight; below it the
 *  page grows and scrolls rather than squash a trace flat. */
export const MIN_LANE_PX = 56;

const fixed = (k: ChannelKind) => k === "flag" || k === "code";

/** The least height the lanes need, gaps included. */
export function minLanesHeight(series: Pick<Series, "kind" | "weight">[], gap: number): number {
  return series.reduce((s, l) => s + (fixed(l.kind) ? FIXED_LANE_PX : Math.max(1, l.weight) * MIN_LANE_PX), 0) + gap * Math.max(0, series.length - 1);
}

/** Each lane's top and height between `top` and `bottom`: flags and codes at
 *  their fixed height, the room left shared among the rest by weight. */
export function laneRects(series: Pick<Series, "kind" | "weight">[], top: number, bottom: number, gap: number): { y: number; h: number }[] {
  const fixedPx = series.filter((l) => fixed(l.kind)).length * FIXED_LANE_PX;
  const total = series.reduce((s, l) => s + (fixed(l.kind) ? 0 : l.weight), 0);
  const room = Math.max(0, bottom - top - gap * Math.max(0, series.length - 1) - fixedPx);
  let y = top;
  return series.map((l) => {
    const h = fixed(l.kind) ? FIXED_LANE_PX : Math.max(8, total > 0 ? (room * l.weight) / total : 0);
    const r = { y, h };
    y += h + gap;
    return r;
  });
}

/** Runs of one value along a flag or code channel, from sample `from` to
 *  `to` inclusive, for drawing as blocks. Missing samples end a run and start
 *  none: a gap in the data is left blank, not filled with the value beside it. */
export function runs(values: number[], i0: number, i1: number): { from: number; to: number; v: number }[] {
  const out: { from: number; to: number; v: number }[] = [];
  const lo = Math.max(0, i0);
  const hi = Math.min(values.length - 1, i1);
  for (let i = lo; i <= hi; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    const last = out[out.length - 1];
    if (last && last.v === v && last.to === i - 1) last.to = i;
    else out.push({ from: i, to: i, v });
  }
  return out;
}

/** A step path: flat from each sample to the next, rising or falling at the
 *  boundary between them. Broken at missing samples, like linePath. */
export function stepPath(
  values: number[],
  i0: number,
  i1: number,
  x: (i: number) => number,
  y: (v: number) => number,
): string {
  let d = "";
  let pen = false;
  let prev = NaN;
  const lo = Math.max(0, i0);
  const hi = Math.min(values.length - 1, i1);
  for (let i = lo; i <= hi; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      pen = false;
      continue;
    }
    if (!pen) {
      d += `M${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    } else if (v !== prev) {
      const mid = ((x(i - 1) + x(i)) / 2).toFixed(1);
      d += `H${mid}V${y(v).toFixed(1)}`;
    }
    prev = v;
    if (i === hi || !Number.isFinite(values[i + 1])) d += `H${x(i).toFixed(1)}`;
  }
  return d;
}

// ─── Zoom ───────────────────────────────────────────────────────────────────

/** The view from `lo` to `hi`, at least MIN_VIEW wide (widened about its
 *  middle) and inside the lap: what a drag across the traces zooms to. */
export function viewAround(lo: number, hi: number): View {
  const a = Math.max(0, Math.min(lo, hi));
  const b = Math.min(1, Math.max(lo, hi));
  if (b - a >= MIN_VIEW) return [a, b];
  const w = Math.min(1, MIN_VIEW);
  const from = Math.min(Math.max(0, (a + b) / 2 - w / 2), 1 - w);
  return [from, from + w];
}

/** A corner with a third of its length either side, so its way in and out
 *  are on screen. A corner across the line is shown on the side of the line
 *  that holds more of it: the view does not wrap. */
export function cornerView(c: Pick<Corner, "start_pct" | "end_pct">): View {
  let from = c.start_pct;
  let to = c.end_pct;
  if (to < from) [from, to] = 1 - from >= to ? [from, 1] : [0, to];
  const pad = Math.max(0.01, (to - from) * 0.35);
  return viewAround(from - pad, to + pad);
}
