/* Metric payloads → the shapes the analysis surface reads.
 *
 * The Python modules write honest, module-shaped JSON into session_metrics:
 * corner_sections carries corner windows, traction_circle carries a g-g cloud
 * with NULLs for bins it could not fill, tire_temps carries a 100-bin curve,
 * lockup_wheelspin carries event lists. The UI reads one SessionBundle. This
 * module is the join between the two, and it runs on the server so the desktop
 * and the phone get the same numbers from the same code.
 *
 * Two rules it exists to keep:
 *   - It never invents a value a module did not produce. A module that reported
 *     `insufficient_data` becomes a ModuleAbsence carrying its own `reason`;
 *     the corresponding array comes back EMPTY, and format.ts renders empty as
 *     "—". An empty panel must never be able to mean "no data".
 *   - Where it does derive something (corner radius, the envelope boundary),
 *     provenance.ts carries the sentence that says so, and that sentence is
 *     rendered under the panel.
 */

import type {
  ContactPatchCorner,
  ContactPatchData,
  Corner,
  EnvelopePoint,
  EventInputs,
  EventPattern,
  GripData,
  HardwareData,
  RigFfbSetting,
  RigFrame,
  RigGlitch,
  InputResponseData,
  LockBand,
  MetricPayloads,
  ModuleAbsence,
  StintData,
  TireBands,
  TrackBoundary,
  TrackEdges,
  TrackEvent,
  TrackWidthData,
  TractionData,
} from "@/lib/proctor/types";

type Payload = Record<string, unknown>;

// ─────────────────────────────────────────────────────────────────────────────
// Small helpers
// ─────────────────────────────────────────────────────────────────────────────

function block(metrics: MetricPayloads, key: string): Payload | null {
  const p = metrics[key];
  return p && typeof p === "object" ? (p as Payload) : null;
}

/** A module block is usable only if it ran and produced results. */
function ran(p: Payload | null): p is Payload {
  return p != null && p.insufficient_data !== true && p.error == null;
}

function nums(v: unknown): number[] {
  return Array.isArray(v) ? v.map((x) => Number(x)).filter((x) => Number.isFinite(x)) : [];
}

/** Rounded to `dp`, with non-finite values passed through as 0-length gaps
 *  removed by the caller rather than silently becoming zero. */
export function round(values: number[], dp: number): number[] {
  const f = 10 ** dp;
  return values.map((v) => (Number.isFinite(v) ? Math.round(v * f) / f : v));
}

/** Linear resample of a lap-periodic series onto `n` evenly spaced bins.
 *
 *  The lap is a closed loop, so the gap between the last source sample and the
 *  first is interpolated across the start/finish line rather than clamped —
 *  clamping would flat-spot the map and the tire curve at the line. */
function resampleCircular(srcPct: number[], srcVals: number[], n: number): number[] {
  const m = Math.min(srcPct.length, srcVals.length);
  if (m === 0 || n <= 0) return [];
  if (m === 1) return new Array<number>(n).fill(srcVals[0]);

  const out = new Array<number>(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    while (j < m - 1 && srcPct[j + 1] <= t) j++;
    const p0 = srcPct[j];
    // Past the last sample, wrap to the first one a full lap ahead.
    const wrapped = t < srcPct[0] || j === m - 1;
    const p1 = wrapped ? srcPct[0] + 1 : srcPct[j + 1];
    const v0 = wrapped ? srcVals[m - 1] : srcVals[j];
    const v1 = wrapped ? srcVals[0] : srcVals[j + 1];
    const base = t < srcPct[0] ? t + 1 : t;
    const span = (wrapped ? p1 - srcPct[m - 1] : p1 - p0) || 1;
    const from = wrapped ? srcPct[m - 1] : p0;
    const f = Math.min(1, Math.max(0, (base - from) / span));
    out[i] = v0 + (v1 - v0) * f;
  }
  return out;
}

const wrapIdx = (i: number, n: number) => ((i % n) + n) % n;

// ─────────────────────────────────────────────────────────────────────────────
// Corners
// ─────────────────────────────────────────────────────────────────────────────

/** Signed curvature at `i` from three points on the centreline, `h` apart.
 *  Positive is a left-hand turn (counter-clockwise in the x-east/y-north
 *  projection the parser writes). Returns null where the three points are
 *  collinear or coincident. */
function curvatureAt(
  x: number[],
  y: number[],
  i: number,
  h: number,
): number | null {
  const n = x.length;
  const a = wrapIdx(i - h, n);
  const b = wrapIdx(i, n);
  const c = wrapIdx(i + h, n);

  const abx = x[b] - x[a];
  const aby = y[b] - y[a];
  const bcx = x[c] - x[b];
  const bcy = y[c] - y[b];
  const cax = x[a] - x[c];
  const cay = y[a] - y[c];

  const lab = Math.hypot(abx, aby);
  const lbc = Math.hypot(bcx, bcy);
  const lca = Math.hypot(cax, cay);
  if (lab < 1e-6 || lbc < 1e-6 || lca < 1e-6) return null;

  // Twice the signed area of the triangle; its sign is the turn direction.
  const cross2 = abx * bcy - aby * bcx;
  const kappa = (2 * cross2) / (lab * lbc * lca);
  return Number.isFinite(kappa) ? kappa : null;
}

function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Mean distance between consecutive centreline samples, in metres. */
function meanSpacing(x: number[], y: number[], n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    sum += Math.hypot(x[j] - x[i], y[j] - y[i]);
  }
  return sum / n;
}

/** Chord lengths the radius is fitted over, in metres.
 *
 *  Fixed in METRES rather than as a fraction of the corner, and deliberately
 *  short. A corner window from the parser starts at the braking point and ends
 *  where speed has recovered on the exit, so it is far longer than the curved
 *  part — measuring across the whole of it fits a circle through two straights
 *  and the bend between them, which is not the corner's radius. These stay
 *  inside the bend at any radius a circuit actually has. */
const FIT_CHORDS_M = [12, 20, 30, 45];

/** Beyond this the fit has not found a corner.
 *
 *  detect_corners works from speed, so an apex is the slowest point of a dip —
 *  which on a long sweeping section can sit on a piece of road that is very
 *  nearly straight. The circle through three points there has a radius in the
 *  tens of thousands of metres. That is not a corner radius, and printing it as
 *  one would be worse than saying nothing: the caller gets null and the screen
 *  says the geometry was not fitted. */
const MAX_PLAUSIBLE_RADIUS_M = 1500;

/** Radius and turn direction for one corner, fitted to the recorded GPS path.
 *
 *  Three points at several spacings, the median of their signed curvatures. A
 *  single triple is at the mercy of GPS jitter — one noisy metre across a short
 *  chord swings the fitted radius by hundreds of metres — so the spread of
 *  chord lengths and the median are what make the number stable. */
function fitCornerGeometry(
  x: number[],
  y: number[],
  apexIdx: number,
  spacing: number,
): { radius_m: number; dir: "left" | "right" } | null {
  const n = Math.min(x.length, y.length);
  if (n < 8 || !(spacing > 0)) return null;

  const maxH = Math.max(2, Math.floor(n / 8));
  const offsets = [
    ...new Set(
      FIT_CHORDS_M.map((m) => Math.min(maxH, Math.max(2, Math.round(m / spacing)))),
    ),
  ];

  const kappas = offsets
    .map((h) => curvatureAt(x, y, apexIdx, h))
    .filter((k): k is number => k != null);
  if (kappas.length === 0) return null;

  const k = median(kappas);
  if (!Number.isFinite(k) || k === 0) return null;

  const radius_m = Math.round(1 / Math.abs(k));
  if (radius_m > MAX_PLAUSIBLE_RADIUS_M) return null;

  return { radius_m, dir: k > 0 ? "left" : "right" };
}

/** Corner windows from corner_sections, with radius and direction.
 *
 *  If the parser has started emitting `radius_m`/`dir` itself, those win — this
 *  fit is the stand-in until it does, and it is labelled as derived geometry in
 *  provenance.ts either way. */
export function cornersFrom(
  metrics: MetricPayloads,
  map: { x_m: number[]; y_m: number[] },
): Corner[] {
  const cs = block(metrics, "corner_sections");
  if (!ran(cs) || !Array.isArray(cs.corners)) return [];

  const n = Math.min(map.x_m.length, map.y_m.length);
  const spacing = n > 0 ? meanSpacing(map.x_m, map.y_m, n) : 0;

  return (cs.corners as Payload[]).flatMap((c, i): Corner[] => {
    const start_pct = Number(c.start_pct);
    const apex_pct = Number(c.apex_pct);
    const end_pct = Number(c.end_pct);
    if (![start_pct, apex_pct, end_pct].every(Number.isFinite)) return [];

    const id = Number.isFinite(Number(c.id)) ? Number(c.id) : i + 1;

    // Parser-emitted geometry wins over the fit below.
    const emitted =
      Number.isFinite(Number(c.radius_m)) && (c.dir === "left" || c.dir === "right")
        ? { radius_m: Math.round(Number(c.radius_m)), dir: c.dir as "left" | "right" }
        : null;

    /* The apex is the slowest point of the corner, which is where the line is
       tightest — so it is the right place to measure the radius.

       FLOOR, not round. The parser's grid holds bin CENTRES, grid_pct[i] =
       (i + 0.5) / 1000, so rounding lands one sample past the apex every time
       and the fitted radius comes out a couple of metres off what the parser
       itself reports for the same corner. Flooring inverts both that grid and a
       plain i/n grid correctly. */
    const geom =
      emitted ??
      (n > 0
        ? fitCornerGeometry(map.x_m, map.y_m, wrapIdx(Math.floor(apex_pct * n), n), spacing)
        : null);

    return [
      {
        id,
        start_pct,
        apex_pct,
        end_pct,
        // Null, not a sentinel: a corner whose geometry did not fit says so.
        radius_m: geom?.radius_m ?? null,
        dir: geom?.dir ?? null,
        // A bend lifted through, its apex the tightest point (types.ts).
        ...(c.kind === "lift" ? { kind: "lift" as const } : {}),
      },
    ];
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Traction
// ─────────────────────────────────────────────────────────────────────────────

/** The g-g boundary, closed and smoothed.
 *
 *  traction_circle bins at 10° and writes NULL for a bin with too few ticks to
 *  speak for — the honest raw answer. Drawn as-is that cuts a notch in the
 *  polygon which reads as a real hole in the driver's envelope, so the boundary
 *  is closed here, on the server:
 *
 *    1. a ±10° rolling maximum over the populated bins, then
 *    2. circular interpolation across whatever gaps are still open.
 *
 *  This is a decision the handoff left open (§3.4) and it is taken on the UI
 *  side of the line on purpose: the parser's NULL is the truthful measurement
 *  and is left alone in the database, while the smoothing is a drawing concern
 *  that belongs with the drawing. The label under every g-g plot says the
 *  boundary is an estimate — see provenance.ts → traction.envelope. */
function smoothEnvelope(raw: (number | null)[]): EnvelopePoint[] {
  const bins = raw.length;
  if (bins === 0) return [];

  const rolled: (number | null)[] = raw.map((_, b) => {
    const window = [raw[wrapIdx(b - 1, bins)], raw[b], raw[wrapIdx(b + 1, bins)]].filter(
      (v): v is number => v != null && Number.isFinite(v),
    );
    return window.length ? Math.max(...window) : null;
  });

  const populated = rolled
    .map((v, b) => (v != null ? b : -1))
    .filter((b) => b >= 0);
  if (populated.length === 0) return [];

  const width = 360 / bins;
  return rolled.map((v, b) => {
    let g = v;
    if (g == null) {
      // Still open: interpolate circularly between the nearest populated bins.
      let before = populated[populated.length - 1] - bins;
      let after = populated[0] + bins;
      for (const p of populated) {
        if (p < b && p > before) before = p;
        if (p > b && p < after) after = p;
      }
      const span = after - before;
      const f = span === 0 ? 0 : (b - before) / span;
      const v0 = rolled[wrapIdx(before, bins)] as number;
      const v1 = rolled[wrapIdx(after, bins)] as number;
      g = v0 + (v1 - v0) * f;
    }
    return { angle_deg: b * width + width / 2, g: Math.round(g * 1000) / 1000 };
  });
}

export function tractionFrom(metrics: MetricPayloads): TractionData {
  const tc = block(metrics, "traction_circle");
  if (!ran(tc)) return { scatter: [], envelope: [], laps: {} };

  const scatter: [number, number][] = Array.isArray(tc.scatter)
    ? (tc.scatter as unknown[]).flatMap((p) => {
        const pair = Array.isArray(p) ? p : [];
        const lat = Number(pair[0]);
        const lon = Number(pair[1]);
        return Number.isFinite(lat) && Number.isFinite(lon)
          ? ([[lat, lon]] as [number, number][])
          : [];
      })
    : [];

  const rawBins: (number | null)[] = Array.isArray(tc.envelope)
    ? (tc.envelope as Payload[]).map((e) => {
        const g = Number(e?.g);
        return Number.isFinite(g) ? g : null;
      })
    : [];

  /* Per-lap utilisation, straight from the module — a percentage of the
     driver's own envelope. Laps the module could not score are OMITTED rather
     than recorded as 0%: the bars scale 0-100, so a zero would draw as "used
     none of your grip" when the truth is "not measurable on this lap". */
  const laps: Record<number, number> = {};
  const lapBlock = tc.laps;
  if (lapBlock && typeof lapBlock === "object") {
    for (const [lapNo, v] of Object.entries(lapBlock as Record<string, Payload>)) {
      // The module writes NULL for a lap it could not score. Number(null) is 0,
      // so this has to reject null BEFORE the coercion — a bar at 0% would read
      // as "used none of your grip" when the truth is "not measurable here".
      const raw = v?.utilization_pct;
      if (raw == null) continue;
      const pct = Number(raw);
      const n = Number(lapNo);
      if (Number.isFinite(pct) && Number.isFinite(n)) laps[n] = pct;
    }
  }

  return { scatter, envelope: smoothEnvelope(rawBins), laps };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tire, events, map
// ─────────────────────────────────────────────────────────────────────────────

/** Left-front surface temps on the shared distance grid.
 *
 *  tire_temps writes a 100-bin curve; the ribbon and the corner cards index it
 *  by grid sample, so it is resampled here. No curve means empty arrays, which
 *  format.ts renders as "—" — never as a temperature of zero. */
export function tireFrom(metrics: MetricPayloads, gridSize: number): TireBands {
  const tt = block(metrics, "tire_temps");
  const curve = ran(tt) ? (tt.curve as Payload | undefined) : undefined;
  if (!curve || gridSize <= 0) return { left_c: [], middle_c: [], right_c: [] };

  const pct = nums(curve.grid_pct);
  const at = (key: string) => {
    const v = nums(curve[key]);
    return v.length ? round(resampleCircular(pct, v, gridSize), 1) : [];
  };
  return { left_c: at("left_c"), middle_c: at("middle_c"), right_c: at("right_c") };
}

/** Lockups and wheelspin, positioned on the lap, with the inputs that were on
 *  the car when each one began. The context block travels with the event so the
 *  screen can say what was happening rather than only where.
 *
 *  The detailed lists are capped at the 50 most severe per kind. Since
 *  2026-12-14 the module also keeps every slip's lap and position (`per_lap`),
 *  and the list is built from that: every slip is here, and the ones the capped
 *  lists hold carry their detail. Counting a lap's slips off the capped lists
 *  alone took Road Atlanta's 204 wheelspin events as 50. */
export function eventsFrom(metrics: MetricPayloads): TrackEvent[] {
  const lw = block(metrics, "lockup_wheelspin");
  if (!ran(lw)) return [];

  const take = (key: string, kind: TrackEvent["kind"]): TrackEvent[] =>
    Array.isArray(lw[key])
      ? (lw[key] as Payload[]).flatMap((e) => {
          const pct = Number(e?.start_pct);
          const lap = Number(e?.lap);
          if (!Number.isFinite(pct) || !Number.isFinite(lap)) return [];
          const event: TrackEvent = { kind, pct, lap_number: lap };
          if (Array.isArray(e.wheels)) event.wheels = e.wheels.map(String);
          if (Number.isFinite(Number(e.duration_ms))) {
            event.duration_ms = Number(e.duration_ms);
          }
          if (Number.isFinite(Number(e.peak_slip_ratio))) {
            event.peak_slip_ratio = Number(e.peak_slip_ratio);
          }
          // Passed through as the module wrote it: every field is nullable
          // there precisely so an absent channel stays absent here.
          if (e.inputs && typeof e.inputs === "object") {
            event.inputs = e.inputs as TrackEvent["inputs"];
          }
          return [event];
        })
      : [];

  const rich = [...take("lockups", "lockup"), ...take("wheelspin", "wheelspin")];
  if (!Array.isArray(lw.per_lap)) return rich;

  // Every slip from the per-lap marks; the detail from the capped lists, by
  // lap, kind and position (the module writes all three the same way). Since
  // 2026-12-18 each mark also has a row of readings beside it, so a slip
  // outside the capped lists still says what the car was doing.
  const key = (lap: number, kind: string, pct: number) => `${lap}|${kind}|${pct}`;
  const detail = new Map(rich.map((e) => [key(e.lap_number, e.kind, e.pct), e]));
  const fields = Array.isArray(lw.readings_fields) ? (lw.readings_fields as unknown[]).map(String) : null;
  const out: TrackEvent[] = [];
  for (const row of lw.per_lap as Payload[]) {
    const lap = Number(row?.lap);
    if (!Number.isFinite(lap)) continue;
    for (const [field, kind, readings] of [
      ["lockups", "lockup", "lockup_readings"],
      ["wheelspin", "wheelspin", "wheelspin_readings"],
    ] as const) {
      const marks = Array.isArray(row[field]) ? (row[field] as unknown[]) : [];
      const rows = Array.isArray(row[readings]) ? (row[readings] as unknown[]) : [];
      marks.forEach((m, i) => {
        const pct = Number(m);
        if (!Number.isFinite(pct)) return;
        const rich = detail.get(key(lap, kind, pct));
        if (rich) {
          out.push(rich);
          return;
        }
        const event: TrackEvent = { kind, pct, lap_number: lap };
        const inputs = fields ? inputsFromRow(fields, rows[i]) : null;
        if (inputs) event.inputs = inputs;
        out.push(event);
      });
    }
  }
  return out;
}

/** A slip's row of readings, named by the module's `readings_fields`. Null
 *  where the row is not there; a reading the file lacked stays null. */
function inputsFromRow(fields: string[], row: unknown): EventInputs | null {
  if (!Array.isArray(row) || row.length !== fields.length) return null;
  const at = (name: string): number | null => {
    const i = fields.indexOf(name);
    const v = i < 0 ? null : row[i];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const gear = at("gear");
  return {
    speed_kmh: at("speed_kmh"),
    gear: gear == null ? null : Math.round(gear),
    throttle_pct: at("throttle_pct"),
    brake_pedal_pct: at("brake_pedal_pct"),
    brake_applied_pct: at("brake_applied_pct"),
    steer_deg: at("steer_deg"),
    lateral_g: at("lateral_g"),
    longitudinal_g: at("longitudinal_g"),
  };
}

/** Whether eventsFrom holds every slip of the session, so a lap's count is its
 *  count. False for a session ingested before per-lap marks were kept whose
 *  capped lists overflowed, and for one where the module did not run. */
export function slipCountsComplete(metrics: MetricPayloads): boolean {
  const lw = block(metrics, "lockup_wheelspin");
  if (!ran(lw)) return false;
  return Array.isArray(lw.per_lap) || lw.events_truncated !== true;
}

/** What the slip events had in common. Reads `common_ground` if the session was
 *  ingested since the module gained it; older sessions get an honest absence
 *  rather than a summary computed from a truncated event list. */
export function eventPatternsFrom(
  metrics: MetricPayloads,
): { lockup: EventPattern; wheelspin: EventPattern } {
  const lw = block(metrics, "lockup_wheelspin");
  const missing = (kind: string): EventPattern => ({
    measured: false,
    reason: !ran(lw)
      ? "the lockup and wheelspin module did not run on this session"
      : `this session was ingested before ${kind} events carried the inputs that were on the car — re-ingest it to compute them`,
  });

  const pick = (key: string, kind: string): EventPattern => {
    const cg = ran(lw) ? (lw.common_ground as Payload | undefined) : undefined;
    const p = cg?.[key];
    if (!p || typeof p !== "object") return missing(kind);
    return p as EventPattern;
  };

  return {
    lockup: pick("lockups", "lockup"),
    wheelspin: pick("wheelspin", "wheelspin"),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Grip, response, stint, width, rig
//
// These four read close to the module payloads on purpose. The Python side
// already carries the honesty fields — `measured: false` with its own reason,
// `insufficient_data` with the module's own words — and re-deriving any of that
// here would put two sources of truth on screen. So each accessor checks the
// module ran, then hands the block through with the shape the screen expects.
// A module that did not run returns null, and `absencesFrom` below carries the
// reason to the panel that would have shown it.
// ─────────────────────────────────────────────────────────────────────────────

export function gripFrom(metrics: MetricPayloads): GripData | null {
  const g = block(metrics, "grip");
  if (!ran(g) || !g.session || typeof g.session !== "object") return null;

  const bySpeed = (g.by_speed ?? {}) as Payload;
  const states = (g.by_input_state ?? {}) as Payload;
  const corners = (g.corners ?? {}) as Payload;

  const byLoad = (g.by_load ?? null) as Payload | null;

  return {
    session: g.session as GripData["session"],
    ticksExcluded:
      g.ticks_excluded && typeof g.ticks_excluded === "object"
        ? (g.ticks_excluded as GripData["ticksExcluded"])
        : null,
    // The curve is passed through only when the module said it measured one;
    // an unmeasured block keeps its own reason for the panel to render.
    byLoad: byLoad ? (byLoad as unknown as GripData["byLoad"]) : null,
    bands: Array.isArray(bySpeed.bands) ? (bySpeed.bands as GripData["bands"]) : [],
    // The module keys states by name and adds a `note`; only the blocks are rows.
    states: ["braking", "cornering", "on_power", "combined"]
      .map((k) => states[k])
      .filter((s): s is GripData["states"][number] => s != null && typeof s === "object"),
    laps: Array.isArray(g.laps) ? (g.laps as GripData["laps"]) : [],
    corners: Array.isArray(corners.corners) ? (corners.corners as GripData["corners"]) : [],
    stint: (g.stint as GripData["stint"]) ?? { measured: false, reason: "not computed" },
    finding: String(g.finding ?? ""),
    method: String(g.method ?? ""),
    caveat: String(g.caveat ?? ""),
  };
}

export function inputResponseFrom(metrics: MetricPayloads): InputResponseData | null {
  const ir = block(metrics, "input_response");
  if (!ran(ir)) return null;

  const unmeasured = (what: string) =>
    ({ measured: false as const, reason: `the ${what} block is not in this session's payload` });

  const take = <K extends keyof InputResponseData>(key: K, label: string) => {
    const v = ir[key as string];
    return v && typeof v === "object" ? (v as InputResponseData[K]) : (unmeasured(label) as InputResponseData[K]);
  };

  return {
    brake: take("brake", "brake"),
    throttle: take("throttle", "throttle"),
    steering: take("steering", "steering"),
    wheel: take("wheel", "force-feedback"),
    findings: Array.isArray(ir.findings) ? ir.findings.map(String) : [],
    caveat: String(ir.caveat ?? ""),
  };
}

export function stintFrom(metrics: MetricPayloads): StintData | null {
  const s = block(metrics, "stint");
  if (!ran(s) || !Array.isArray(s.laps)) return null;

  return {
    laps: s.laps as StintData["laps"],
    clean_lap_count: Number(s.clean_lap_count ?? 0),
    trends: (s.trends as StintData["trends"]) ?? { measured: false, reason: "not computed" },
    fuel: (s.fuel as StintData["fuel"]) ?? { measured: false, reason: "not computed" },
    wear: s.wear as StintData["wear"],
    findings: Array.isArray(s.findings) ? s.findings.map(String) : [],
    caveat: String(s.caveat ?? ""),
  };
}

export function trackWidthFrom(metrics: MetricPayloads): TrackWidthData | null {
  const tw = block(metrics, "track_width");
  if (!ran(tw)) return null;

  const arr = (key: string) => nums(tw[key]);
  const centre_x_m = arr("centre_x_m");
  // Without the centreline there is nothing to hang the band on, and a band
  // drawn against a missing line would sit somewhere arbitrary on the map.
  if (centre_x_m.length === 0) return null;

  return {
    source_lap: Number(tw.source_lap ?? 0),
    laps_used: nums(tw.laps_used),
    origin: (tw.origin as TrackWidthData["origin"]) ?? { lat: 0, lon: 0 },
    centre_x_m,
    centre_y_m: arr("centre_y_m"),
    normal_x: arr("normal_x"),
    normal_y: arr("normal_y"),
    left_m: arr("left_m"),
    right_m: arr("right_m"),
    median_m: arr("median_m"),
    p90_m: arr("p90_m"),
    p10_m: arr("p10_m"),
    used_width_m: arr("used_width_m"),
    summary: (tw.summary as TrackWidthData["summary"]) ?? {
      measured: false,
      reason: "the module produced no summary",
    },
    caveat: String(tw.caveat ?? ""),
  };
}

/** The physics block: slip angle, rotation, column torque, road grade.
 *
 *  Every sub-block keeps its own `measured` flag and its own `reason`, because
 *  they fail independently — a session can have a perfectly good slip angle and
 *  no usable grade (an unknown track length), and collapsing that into one
 *  "unavailable" would report two different facts as one.
 *
 *  `perTireLoad` is carried through deliberately even though it is always
 *  unavailable. It is a wall the screen has to be able to state; dropping it
 *  here would leave the screen silent about it, which is the one thing the
 *  missing-is-not-zero rule forbids. */
export function contactPatchFrom(metrics: MetricPayloads): ContactPatchData | null {
  const cp = block(metrics, "contact_patch");
  if (!ran(cp)) return null;

  const num = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const str = (v: unknown): string | undefined => (v == null ? undefined : String(v));
  const sub = (source: Payload, key: string): Payload => {
    const v = source[key];
    return v && typeof v === "object" ? (v as Payload) : {};
  };

  const slip = sub(cp, "slip");
  const rotation = sub(cp, "rotation");
  const torque = sub(cp, "steer_torque");
  const grade = sub(cp, "grade");
  const braking = sub(grade, "braking");
  const corners = sub(cp, "corners");
  const wall = sub(cp, "per_tire_load");

  const bands: LockBand[] = Array.isArray(torque.bands)
    ? (torque.bands as Payload[]).map((b) => ({
        band: String(b.band ?? ""),
        ticks: Number(b.ticks ?? 0),
        measured: b.measured === true,
        reason: str(b.reason),
        median_torque_nm: num(b.median_torque_nm),
        peak_torque_nm: num(b.peak_torque_nm),
      }))
    : [];

  const cornerRows: ContactPatchCorner[] = Array.isArray(corners.corners)
    ? (corners.corners as Payload[]).map((c) => ({
        id: Number(c.id),
        start_pct: Number(c.start_pct),
        apex_pct: Number(c.apex_pct),
        end_pct: Number(c.end_pct),
        radius_m: num(c.radius_m),
        dir: c.dir === "left" || c.dir === "right" ? c.dir : null,
        measured: c.measured === true,
        reason: str(c.reason),
        ticks: num(c.ticks),
        laps_pooled: num(c.laps_pooled),
        peak_slip_deg: num(c.peak_slip_deg),
        median_slip_deg: num(c.median_slip_deg),
        peak_torque_nm: num(c.peak_torque_nm),
        peak_lock_deg: num(c.peak_lock_deg),
        median_rotation_gap_rad_s: num(c.median_rotation_gap_rad_s),
      }))
    : [];

  const extreme = (key: string): { id: number; peak_slip_deg: number } | null => {
    const v = sub(corners, key);
    const id = num(v.id);
    const peak = num(v.peak_slip_deg);
    return id == null || peak == null ? null : { id, peak_slip_deg: peak };
  };

  return {
    slip: {
      measured: slip.measured === true,
      reason: str(slip.reason),
      ticks: num(slip.ticks),
      peak_deg: num(slip.peak_deg),
      median_deg: num(slip.median_deg),
      highest_single_tick_deg: num(slip.highest_single_tick_deg),
      note: str(slip.note),
    },
    rotation: {
      measured: rotation.measured === true,
      reason: str(rotation.reason),
      median_abs_difference_rad_s: num(rotation.median_abs_difference_rad_s),
      peak_abs_difference_rad_s: num(rotation.peak_abs_difference_rad_s),
      rotated_more_than_path_pct: num(rotation.rotated_more_than_path_pct),
      path_agreement: num(rotation.path_agreement),
      note: str(rotation.note),
    },
    steerTorque: {
      measured: torque.measured === true,
      reason: str(torque.reason),
      bands,
      peak_torque_nm: num(torque.peak_torque_nm),
      median_torque_nm: num(torque.median_torque_nm),
      most_torque_band: str(torque.most_torque_band) ?? null,
      falloff_past_peak_nm: num(torque.falloff_past_peak_nm),
      falloff_note: str(torque.falloff_note),
    },
    grade: {
      measured: grade.measured === true,
      reason: str(grade.reason),
      steepest_climb_pct: num(grade.steepest_climb_pct),
      steepest_descent_pct: num(grade.steepest_descent_pct),
      braking: {
        measured: braking.measured === true,
        reason: str(braking.reason),
        peak_decel_g_uncorrected: num(braking.peak_decel_g_uncorrected),
        peak_decel_g_grade_corrected: num(braking.peak_decel_g_grade_corrected),
        difference_g: num(braking.difference_g),
      },
    },
    corners: {
      measured: corners.measured === true,
      reason: str(corners.reason),
      reference_lap: num(corners.reference_lap),
      laps_pooled: num(corners.laps_pooled),
      corners: cornerRows,
      most_slip: extreme("most_slip"),
      least_slip: extreme("least_slip"),
    },
    perTireLoad: {
      available: false,
      reason: String(
        wall.reason ??
          "splitting the car's force between four tyres needs car geometry this app does not hold",
      ),
      note: str(wall.note),
    },
  };
}


/** The rig block, flattened to what the Rig screen renders.
 *
 *  Every field is nullable, and null reaches the screen as an em dash. The
 *  screen used to carry these numbers as literals in its own source; it does
 *  not any more, because a hardcoded 93.4 survives a session change. */
export function hardwareFrom(metrics: MetricPayloads): HardwareData | null {
  const h = block(metrics, "hardware");
  if (!ran(h)) return null;

  const num = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const sub = (key: string): Payload => {
    const v = h[key];
    return v && typeof v === "object" ? (v as Payload) : {};
  };

  const bvr = sub("brake_vs_raw");
  const abs = sub("abs");
  const noise = sub("pedal_noise_floor");
  const ffb = sub("ffb");
  const torque = sub("steer_torque");
  const bias = sub("brake_bias");
  const aoc = sub("areas_of_concern");

  return {
    brake_ceiling_pct: num(bvr.brake_ceiling_pct),
    max_abs_diff: num(bvr.max_abs_diff),
    stationary_ticks_excluded: num(bvr.stationary_ticks_excluded),
    brake_reason: bvr.reason == null ? undefined : String(bvr.reason),
    abs: {
      engaged_pct_of_braking: num(abs.engaged_pct_of_braking),
      activation_events: num(abs.activation_events),
      braking_ticks: num(abs.braking_ticks),
      finding: abs.finding == null ? undefined : String(abs.finding),
      reason: abs.reason == null ? undefined : String(abs.reason),
    },
    pedal_noise: {
      spike_ticks: num(noise.spike_ticks),
      max_spike: num(noise.max_spike),
      qualifying_ticks: num(noise.qualifying_ticks),
      reason: noise.reason == null ? undefined : String(noise.reason),
    },
    ffb: {
      clipping_pct: num(ffb.clipping_pct),
      finding: ffb.finding == null ? undefined : String(ffb.finding),
      reason: ffb.reason == null ? undefined : String(ffb.reason),
    },
    steerTorque: {
      available: torque.available === true,
      median_nm: num(torque.median_nm),
      peak_nm: num(torque.peak_nm),
      at_own_max_pct: num(torque.at_own_max_pct),
      reason: torque.reason == null ? undefined : String(torque.reason),
    },
    brake_bias: {
      available: bias.available === true,
      values: Array.isArray(bias.values) ? nums(bias.values) : undefined,
      changed: bias.changed_during_session === true,
      reason: bias.reason == null ? undefined : String(bias.reason),
    },
    concerns: Array.isArray(aoc.concerns)
      ? (aoc.concerns as Payload[]).map((c) => ({
          area: String(c.area ?? ""),
          observation: String(c.observation ?? ""),
          watch: String(c.watch ?? ""),
        }))
      : [],
    concerns_finding: aoc.finding == null ? null : String(aoc.finding),
    ...rigHealthFrom(h),
  };
}

/** The rig and PC health blocks (2026-12-18). A block the payload lacks is a
 *  session read before it was measured, and stays null; one that is present
 *  but could not read anything keeps its reason. */
function rigHealthFrom(h: Payload): Pick<
  HardwareData, "frame" | "glitches" | "pedalRange" | "ffbSetting" | "recordGaps" | "network" | "load"
> {
  const num = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const str = (v: unknown): string | undefined => (v == null ? undefined : String(v));
  const obj = (v: unknown): Payload | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Payload) : null);
  const list = (v: unknown): Payload[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Payload[]) : []);

  const fr = obj(h.frame_rate);
  const frame: RigFrame | null = fr && {
    available: fr.available === true,
    reason: str(fr.reason),
    median_fps: num(fr.median_fps),
    low_1pct_fps: num(fr.low_1pct_fps),
    min_fps: num(fr.min_fps),
    dip_threshold_fps: num(fr.dip_threshold_fps),
    dips: num(fr.dips),
    dip_seconds: num(fr.dip_seconds),
    longest_dip_s: num(fr.longest_dip_s),
    repeat_places: list(fr.repeat_places).map((p) => ({
      at_pct: Number(p.at_pct), laps: Number(p.laps), dips: Number(p.dips), low_fps: Number(p.low_fps),
    })),
    dips_at_repeat_places: num(fr.dips_at_repeat_places),
    moving_seconds: num(fr.moving_seconds),
    share_below_pct: Object.fromEntries(
      Object.entries(obj(fr.share_below_pct) ?? {})
        .map(([k, v]) => [k, num(v)] as const)
        .filter((e): e is readonly [string, number] => e[1] != null),
    ),
    finding: str(fr.finding),
    note: str(fr.note),
  };

  const glitch = (v: unknown): RigGlitch => {
    const g = obj(v) ?? {};
    return {
      checked: g.checked === true,
      reason: str(g.reason),
      jumps: num(g.jumps),
      largest_pct: num(g.largest_pct),
      largest_deg: num(g.largest_deg),
      where: list(g.where).map((w) => ({ lap: Number(w.lap), at_pct: Number(w.at_pct) })),
    };
  };
  const ig = obj(h.input_glitches);
  const glitches = ig && {
    brake: glitch(ig.brake), throttle: glitch(ig.throttle), steering: glitch(ig.steering), lag_note: str(ig.lag_note),
    reason: str(ig.reason),
  };

  const pr = obj(h.pedal_range);
  const thr = pr && obj(pr.throttle);
  const brk = pr && obj(pr.brake);
  const pedalRange = pr && {
    throttle: thr && {
      source: String(thr.source ?? ""),
      ceiling_pct: num(thr.ceiling_pct),
      floor_pct: num(thr.floor_pct),
      reaches_full: thr.reaches_full === true,
      returns_to_zero: thr.returns_to_zero === true,
      note: str(thr.note),
    },
    brake: brk && { floor_pct: num(brk.floor_pct), returns_to_zero: brk.returns_to_zero === true },
  };

  const fs = obj(h.ffb_setting);
  const ffbSetting: RigFfbSetting | null = fs && {
    available: fs.available === true,
    reason: str(fs.reason),
    max_force_nm: num(fs.max_force_nm),
    source: str(fs.source),
    at_full_pct: num(fs.at_full_pct),
    column_median_nm: num(fs.column_median_nm),
    column_peak_nm: num(fs.column_peak_nm),
    alternatives: list(fs.alternatives)
      .map((a) => ({ at_full_pct: Number(a.at_full_pct), max_force_nm: Number(a.max_force_nm) }))
      .filter((a) => Number.isFinite(a.at_full_pct) && Number.isFinite(a.max_force_nm)),
  };

  const rg = obj(h.record_gaps);
  const recordGaps = rg && {
    available: rg.available === true,
    reason: str(rg.reason),
    gaps: num(rg.gaps),
    missing_ticks: num(rg.missing_ticks),
    longest_gap_ms: num(rg.longest_gap_ms),
    finding: str(rg.finding),
  };

  const nw = obj(h.network);
  const network = nw && {
    available: nw.available === true,
    reason: str(nw.reason),
    median_ms: num(nw.median_ms),
    p99_ms: num(nw.p99_ms),
    max_ms: num(nw.max_ms),
    spikes: num(nw.spikes),
    spike_threshold_ms: num(nw.spike_threshold_ms),
    quality_median_pct: num(nw.quality_median_pct),
    finding: str(nw.finding),
  };

  const ld = obj(h.system_load);
  const load = ld && {
    available: ld.available === true,
    reason: str(ld.reason),
    channels: Object.entries(obj(ld.channels) ?? {}).map(([name, c]) => {
      const b = obj(c) ?? {};
      return {
        name,
        channel: String(b.channel ?? name),
        median_pct: num(b.median_pct),
        p95_pct: num(b.p95_pct),
        in_dips_pct: num(b.in_dips_pct),
        elsewhere_pct: num(b.elsewhere_pct),
      };
    }),
  };

  return { frame, glitches, pedalRange, ffbSetting, recordGaps, network, load };
}

/** The circuit centreline on the shared grid.
 *
 *  track_map projects the reference lap's own GPS to local metres. It is
 *  already on the parser's grid, so this normally passes straight through;
 *  the resample is there for the case where the two grids ever diverge. */
export function mapFrom(
  metrics: MetricPayloads,
  gridSize: number,
): { x_m: number[]; y_m: number[] } {
  const tm = block(metrics, "track_map");
  if (!ran(tm)) return { x_m: [], y_m: [] };

  const x = nums(tm.x_m);
  const y = nums(tm.y_m);
  if (x.length === 0 || y.length === 0) return { x_m: [], y_m: [] };
  if (gridSize <= 0 || x.length === gridSize) return { x_m: x, y_m: y };

  const pct = nums(tm.grid_pct);
  const src = pct.length === x.length ? pct : x.map((_, i) => i / x.length);
  return {
    x_m: round(resampleCircular(src, x, gridSize), 2),
    y_m: round(resampleCircular(src, y, gridSize), 2),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Absences
// ─────────────────────────────────────────────────────────────────────────────

/** What this session cannot say, and why.
 *
 *  Three of these are permanent walls in the file format itself. The rest are
 *  read back off the modules: a module that reported `insufficient_data`
 *  contributes its OWN `reason` verbatim, so the screen shows the parser's
 *  words rather than a guess at what went wrong. */
export function absencesFrom(
  metrics: MetricPayloads,
  session: { wear_masked: boolean },
): ModuleAbsence[] {
  const out: ModuleAbsence[] = [
    {
      key: "brake_temp",
      title: "Brake temperature",
      reason:
        "The .ibt carries no brake-temperature channel — only line pressure. Nothing is estimated in its place.",
      permanent: true,
      kind: "permanent",
      short: "No brake-temperature channel in the file.",
    },
    {
      key: "racecraft",
      title: "Racecraft and positioning",
      reason:
        "Other-car channels (CarIdx) are not written to disk .ibt files, so nothing can be said about traffic, position or intent.",
      permanent: true,
      kind: "permanent",
      short: "Disk .ibt files carry no other-car channels.",
    },
  ];

  // The other three tire corners: the module states this itself, so use its
  // reason rather than asserting the shape of the v1 channel contract here.
  const tt = block(metrics, "tire_temps");
  const other = tt?.other_corners as Payload | undefined;
  if (other?.available === false) {
    out.push({
      key: "tire_other_corners",
      title: "Tire temperature, other three corners",
      reason: `Left-front is the only tire-temperature channel in the file (${String(
        other.reason ?? "other corners not carried",
      )}). The other three corners are absent, not zero.`,
      permanent: true,
      kind: "permanent",
      short: "Only the left front is in the file.",
    });
  }

  if (session.wear_masked) {
    out.push({
      key: "tire_wear",
      title: "Tire wear over the session",
      reason:
        "This session reports wear_masked — iRacing froze wear, so no wear trend is claimed from it.",
      permanent: false,
      kind: "this_run",
      short: "iRacing froze tire wear for this session.",
    });
  }

  /* tire_temps ran but carries no across-lap curve.
     The temperature strip reads that curve, so without it the strip is empty —
     and an empty strip that says nothing is indistinguishable from a car with
     no tire-temp channel at all. It is not the same thing, so it says so. This
     is what a session ingested before the module gained its curve looks like. */
  if (ran(tt) && tt.curve == null) {
    out.push({
      key: "tire_temp_curve",
      title: "Tire temperature across the lap",
      reason:
        "This session's tire-temperature block carries per-lap averages but no across-lap curve, so there is nothing to draw against track position. The left-front channel is in the file — re-ingest the session to compute the curve from it.",
      permanent: false,
      kind: "stale",
      short: "Stored before the across-lap curve existed; a re-ingest computes it.",
    });
  }

  /* Modules that could not run on THIS session. Not permanent: the channel
     exists, this file just did not carry enough of it. The module's own reason
     is what gets rendered. */
  const TITLES: Record<string, string> = {
    corner_sections: "Per-corner section deltas",
    corner_context: "Corner context",
    delta_time: "Delta time",
    input_overlay: "Input overlay",
    track_map: "Track map",
    traction_circle: "Traction circle",
    tire_temps: "Tire temperature",
    lockup_wheelspin: "Lockups and wheelspin",
    shift_analysis: "Shift analysis",
    hardware: "Rig and hardware",
    balance: "Balance",
    report_card: "Session report",
    grip: "Grip between the tires and the road",
    track_edges: "The racing surface",
    input_response: "Your inputs against the car's response",
    stint: "How the run changed",
    track_width: "The road you used",
    contact_patch: "Between the car and the ground",
  };

  for (const [key, title] of Object.entries(TITLES)) {
    const p = block(metrics, key);
    if (p == null) {
      /* No block at all. The module did not decline to measure — it never ran,
         because it did not exist when this file was ingested. That is a fact
         about the INGEST, not about the driving, and it is the one kind of
         absence with a specific remedy, so it says the remedy rather than
         describing the hole. */
      out.push({
        key,
        title,
        reason:
          "This session was ingested before this measurement existed, so no block was ever written for it. Nothing about the file is missing — re-ingesting it from the rig computes this from the same bytes.",
        permanent: false,
        kind: "stale",
        short: "Ingested before this measurement existed; a re-ingest fills it in.",
      });
      continue;
    }
    if (p.insufficient_data === true) {
      out.push({
        key,
        title,
        reason: String(p.reason ?? "the module reported insufficient data and gave no reason"),
        permanent: false,
        kind: "this_run",
        short: String(p.reason ?? "The module reported insufficient data."),
      });
    } else if (p.error != null) {
      out.push({
        key,
        title,
        reason: `The module failed on this session: ${String(p.error)}. Nothing was fabricated in its place.`,
        permanent: false,
        kind: "this_run",
        short: "The module failed on this session.",
      });
    }
  }

  return out;
}


/* ── Edges that leap off the road ──────────────────────────────────────────
 *
 * The stored boundary only ever WIDENS (render-service/app/track_boundary.py):
 * `max` on the left, `min` on the right, forever. That is the right rule for a
 * measurement that grows with use, but it means a single bad sample is
 * permanent. A tow dragging the car across the infield, a GPS dropout, two
 * layouts sharing a track name — any of them lands one bin's edge tens of
 * metres off the circuit, and nothing later can pull it back in.
 *
 * On screen that bin becomes a wedge fanning out of the track, and it does more
 * damage than its own area: the racing-line view picks its width exaggeration
 * from the MEDIAN width and then fits the frame to the OUTERMOST geometry, so
 * one spike is first multiplied and then shrinks the real circuit to make room
 * for itself.
 *
 * The test below is deliberately ONE-SIDED. This measurement is a lower bound
 * on the road: a bin where only a middle-of-road sample ever landed reads
 * narrow, and that is the module doing exactly what it claims, not an error.
 * Only OUTWARD leaps are discarded — an edge insisting the road reaches far
 * past everything on either side of it.
 *
 * A discarded bin becomes null, which is already drawn as a gap in the survey,
 * and the count travels with the boundary so the screen can say the road has
 * holes in it on purpose rather than quietly showing a tidier track than was
 * measured. */

/** Half-window for the local comparison, as a share of the lap. A real change
 *  in the road runs over many bins; a glitch is a handful. */
const EDGE_WINDOW_PCT = 0.025;
/** Nothing on a real road moves an edge this far from its neighbours over a few
 *  metres of track. Roughly half a road width. */
const EDGE_FLOOR_M = 6;
/** …unless the neighbourhood itself is that ragged, in which case the spread
 *  sets the bar instead of the floor. */
const EDGE_MAD_K = 6;
/** Below this many measured neighbours there is no neighbourhood to argue with,
 *  so nothing is thrown away. */
const EDGE_MIN_NEIGHBOURS = 8;

/** Drop bins whose edge reaches implausibly further out than the road around
 *  them. Returns the cleaned series and how much was dropped. */
export function plausibleEdge(
  offsets: (number | null)[],
  side: "left" | "right",
): { cleaned: (number | null)[]; discarded: number } {
  const n = offsets.length;
  const half = Math.max(4, Math.round(n * EDGE_WINDOW_PCT));
  const cleaned = offsets.slice();
  let discarded = 0;

  for (let i = 0; i < n; i++) {
    const v = offsets[i];
    if (v == null) continue;

    // The neighbourhood, excluding the bin under test so a spike cannot vote
    // for its own plausibility. A lap is a loop, so the window wraps.
    const near: number[] = [];
    for (let d = -half; d <= half; d++) {
      if (d === 0) continue;
      const w = offsets[(((i + d) % n) + n) % n];
      if (w != null) near.push(w);
    }
    if (near.length < EDGE_MIN_NEIGHBOURS) continue;

    const mid = median(near);
    const mad = median(near.map((w) => Math.abs(w - mid)));
    const tolerance = Math.max(EDGE_FLOOR_M, EDGE_MAD_K * mad);

    // Left offsets run positive, right offsets negative; "outward" is away from
    // the centreline on whichever side this is.
    const outward = side === "left" ? v - mid : mid - v;
    if (outward > tolerance) {
      cleaned[i] = null;
      discarded++;
    }
  }

  return { cleaned, discarded };
}

/** The accumulated boundary, shaped for the screen.
 *
 *  Nullable elements are preserved element by element rather than run through
 *  `nums()`, which drops non-finite values and would silently shorten the array
 *  — misaligning every bin after the first gap. */
export function trackBoundaryFrom(
  row: {
    track_name: string;
    origin_lat: number;
    origin_lon: number;
    centre_x_m: number[];
    centre_y_m: number[];
    normal_x: number[];
    normal_y: number[];
    left_m: (number | null)[];
    right_m: (number | null)[];
    sessions_contributed: number;
    laps_contributed: number;
    updated_at: string | null;
  } | null,
): TrackBoundary | null {
  if (!row || !Array.isArray(row.centre_x_m) || row.centre_x_m.length === 0) return null;

  const sparse = (v: unknown): (number | null)[] =>
    Array.isArray(v)
      ? v.map((x) => {
          const n = Number(x);
          return x == null || !Number.isFinite(n) ? null : n;
        })
      : [];

  const left = plausibleEdge(sparse(row.left_m), "left");
  const right = plausibleEdge(sparse(row.right_m), "right");

  return {
    track_name: String(row.track_name),
    origin: { lat: Number(row.origin_lat), lon: Number(row.origin_lon) },
    centre_x_m: nums(row.centre_x_m),
    centre_y_m: nums(row.centre_y_m),
    normal_x: nums(row.normal_x),
    normal_y: nums(row.normal_y),
    left_m: left.cleaned,
    right_m: right.cleaned,
    sessions_contributed: Number(row.sessions_contributed ?? 0),
    laps_contributed: Number(row.laps_contributed ?? 0),
    updated_at: row.updated_at == null ? null : String(row.updated_at),
    discarded_bins: left.discarded + right.discarded,
  };
}

/** What THIS session saw of the surface — kerb time and off-track excursions.
 *
 *  Separate from the boundary on purpose: the boundary is the track and grows
 *  forever, this is one outing and does not. */
export function trackEdgesFrom(metrics: MetricPayloads): TrackEdges | null {
  const te = block(metrics, "track_edges");
  if (te == null) return null;
  // Checked field by field rather than through `ran()`: that helper is a type
  // guard, so its negation narrows to `never` and the module's own reason —
  // the whole point of an unmeasured block — becomes unreachable.
  if (te.insufficient_data === true || te.error != null) {
    return {
      measured: false,
      reason: String(
        te.reason ?? te.error ?? "the module did not run on this session",
      ),
    };
  }
  return {
    measured: true,
    coverage_pct: Number(te.coverage_pct ?? 0),
    surface: (te.surface as TrackEdges["surface"]) ?? undefined,
    caveat: String(te.caveat ?? ""),
  };
}
