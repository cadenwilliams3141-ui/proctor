/* The shapes the analysis surface reads.
 *
 * Everything above the line mirrors what Neon already returns today (see
 * lib/types.ts and app/api/session/[id]/*). Everything below the line is
 * derived by the UI from those, or is a field the parser does not emit yet.
 * FIELD_PROVENANCE in ./provenance.ts records which is which, and the screens
 * render that record rather than asserting a number is measured when it is
 * not. */

// ─────────────────────────────────────────────────────────────────────────────
// Read from the database as-is
// ─────────────────────────────────────────────────────────────────────────────

export interface SessionMeta {
  id: number | string;
  track_name: string | null;
  car_name: string | null;
  session_type: string | null;
  session_num: number;
  track_length_km: number | null;
  /** iRacing freezes tire wear in official sessions. Travels onto every view. */
  wear_masked: boolean;
  recorded_at: string | null;
  filename: string | null;
  lap_count: number;
  valid_laps: number;
  best_lap_s: number | null;
  /* Identity, from the file's own YAML (2026-12-11). Null on sessions ingested
     before it was recorded, until their file is re-ingested, and whenever the
     file does not say. track_id is iRacing's, one per LAYOUT: it, not the
     display name, decides what counts as the same road. */
  track_id?: number | null;
  /** "Full Course", "Grand Prix"… null for a circuit with one layout. */
  track_config?: string | null;
  car_id?: number | null;
  car_path?: string | null;
  /** "own" for the driver's sessions; "reference" for another driver's lap
   *  added to compare against (migration 006). Absent reads as "own". */
  role?: "own" | "reference";
  /** The name the driver typed for whose lap a reference is. Never the name in
   *  the file: the app has no login, so this is readable by anyone. */
  reference_label?: string | null;
}

export interface Lap {
  lap_number: number;
  lap_time_s: number | null;
  is_valid: boolean;
  is_out_lap: boolean;
  incident_delta: number;
  is_anomalous: boolean;
}

/** A lap is usable for comparison only if it is a complete, clean, timed lap.
 *  Unusable laps stay VISIBLE and stay excluded — dimmed, never dropped. */
export function isUsable(l: Lap): boolean {
  return l.is_valid && !l.is_out_lap && !l.is_anomalous && l.lap_time_s != null;
}

/** Distance-resampled channels. Every array is grid_pct.length long. */
export interface Trace {
  lap_number: number;
  lap_time_s: number;
  /** 0..1 along the lap. The grid is distance, not time. */
  grid_pct: number[];
  speed: number[]; // m/s
  throttle: number[]; // 0..1
  brake: number[]; // 0..1
  brake_raw: number[]; // 0..1, pre-ABS line pressure
  steer: number[]; // radians
  gear: number[];
  rpm: number[];
  lat_accel: number[]; // m/s^2
  long_accel: number[]; // m/s^2
  lat_gps: number[];
  lon_gps: number[];
  /** null when the car does not expose the channel. null !== all-zero. */
  abs_active: number[] | null;
  /** The lap's own clock: seconds from sample 0 to each sample, coming round
   *  to sample 0 again at lap_time_s. A driven lap carries the measured one
   *  when it was ingested with it (lap_traces.elapsed_s, migration 008; read
   *  through ledger.measuredClock); the joined ideal lap carries its source
   *  laps' clocks, stretch by stretch (lib/proctor/ideal.ts). Without one,
   *  ledger.elapsedCurve rebuilds it from speed and the GPS path. */
  elapsed_s?: number[];
  /** What was under the middle of the car at each grid point (2026-12-15,
   *  lap_traces.surface, migration 009; parser laps.grid_surface): SURFACE.
   *  Absent for laps ingested before, or files without the sim's surface
   *  channel: absent is not road. */
  surface?: number[];
  /** Where the lap's recorded line cannot be trusted (2026-12-17,
   *  lib/proctor/lineCheck.ts): one LINE_* code per grid point, set when the
   *  read finds anything, absent when the whole line is sound. A spike is
   *  already put back on the line in lat_gps/lon_gps; a point with no fix, or
   *  held where the lap had no samples, is never drawn or measured, and a cut
   *  step is drawn dashed. */
  line_faults?: number[];
  /** Per axle, how far its wheels turned from the car's own speed (wheel /
   *  ground - 1, the wheel of the two further from zero), each grid point the
   *  slice's value furthest from zero (2026-12-18, migration 010; parser
   *  laps.axle_slip). Below zero the wheels turned slower than the car
   *  travelled. null where the car was all but stopped; absent for laps
   *  ingested before. Includes the corner's own geometry: a few percent either
   *  way is the inside and outside wheels, not grip. */
  slip_front?: (number | null)[];
  slip_rear?: (number | null)[];
  /** The axle's ride height, mean of its two corners, the lowest in each
   *  slice, metres. Absent for files without the ride-height channels. */
  ride_front?: (number | null)[];
  ride_rear?: (number | null)[];
}

/** The codes in Trace.surface: the most telling surface the middle of the car
 *  was on in each grid point's slice of the lap. */
export const SURFACE = { none: 0, road: 1, paint: 2, kerb: 3, off: 4 } as const;

export type MetricPayloads = Record<string, Record<string, unknown>>;

// ─────────────────────────────────────────────────────────────────────────────
// Derived by the UI, or awaited from the parser
// ─────────────────────────────────────────────────────────────────────────────

export interface Corner {
  id: number;
  start_pct: number;
  apex_pct: number;
  end_pct: number;
  /** Fitted server-side to the reference lap's recorded GPS path, or taken
   *  from the parser once it emits them.
   *
   *  NULL when the fit did not land on a corner-shaped answer — an apex sitting
   *  on a near-straight section returns a radius in the tens of thousands of
   *  metres, which is not a corner radius and must not be printed as one. There
   *  is no sentinel for it: a radius of 0 would read as a measurement. */
  radius_m: number | null;
  dir: "left" | "right" | null;
  /** Short label for drawings, e.g. "T7" or "T10a". Set server-side by
   *  cornerNames.ts; absent, drawings use `T${id}`. */
  label?: string;
  /** The corner's name for sentences, e.g. "Canada Corner" or "Turn 7".
   *  null when nobody has named it: sentences then use the label. */
  name?: string | null;
  /** Where the name came from: a public track guide (seeded), or the driver. */
  name_source?: "seed" | "driver" | null;
  /** When two or more corners share a name, the name before its a/b letter:
   *  "Esses" for "Esses b". Absent for a corner whose name is its own. */
  name_base?: string | null;
  /** "lift": a bend the reference lap lifted through without a dip in speed
   *  (Road America's Carousel, on half throttle while speed rose). Its apex is
   *  where the line is tightest, and every lap's speed there is read at that
   *  point (card.ts apexIndex), since the slowest point of such a bend is
   *  wherever it began. Absent for a corner found by its dip in speed. */
  kind?: "lift";
}

/** The four sub-sections a corner's delta is split across, in order. */
export const SECTION_LABEL = [
  "on entry",
  "in the run to the apex",
  "from the apex out",
  "on the exit",
] as const;

export interface CornerDelta {
  corner: Corner;
  /** Seconds gained (negative) or lost (positive) in each sub-section. */
  sections: [number, number, number, number];
  /** Sum of `sections`. */
  delta: number;
  /** Index into SECTION_LABEL of the sub-section carrying most of the delta. */
  dominant: number;
  /** Slowest point in this corner on each lap, m/s. */
  minSpeedA: number;
  minSpeedB: number;
  /** Sample-index window on the shared grid, for sparklines and traces. */
  from: number;
  to: number;
}

/** The whole comparison of one lap against the reference. */
export interface CornerLedger {
  lapA: number;
  lapB: number;
  corners: CornerDelta[];
  /** Total lap gap, from the delta trace's final value. */
  lapDelta: number;
  /**
   * lapDelta - Σ corner deltas. The corners genuinely do not sum to the lap;
   * this is what went to the parts that are not corners. It keeps its own
   * block rather than being folded into the corners, because distributing it
   * silently would be fabrication.
   */
  remainder: number;
  /** Largest |delta| across corners, for bar scaling. */
  maxAbs: number;
}

/** Every input the file carried at the moment a wheel let go.
 *
 *  This is the "what was I doing" block, and it is readings only. Nothing here
 *  says what caused the slip or what to do instead — neither is a channel. */
export interface EventInputs {
  speed_kmh: number | null;
  gear: number | null;
  throttle_pct: number | null;
  brake_pedal_pct: number | null;
  brake_applied_pct: number | null;
  steer_deg: number | null;
  lateral_g: number | null;
  longitudinal_g: number | null;
  combined_g?: number;
  turning?: boolean;
  turn_direction?: "left" | "right";
  abs_active?: boolean;
  brake_bias_pct_front?: number;
  /** Which pedal the rate below describes. */
  pedal?: string;
  pedal_change_pct_per_100ms?: number;
  /** Present INSTEAD of the rate when the run-up fell outside the lap. */
  pedal_change_unavailable?: string;
}

export interface TrackEvent {
  kind: "lockup" | "wheelspin";
  pct: number;
  lap_number: number;
  /** Which corners of the car let go. */
  wheels?: string[];
  duration_ms?: number;
  peak_slip_ratio?: number;
  inputs?: EventInputs;
}

/** What a session's slip events had in common. A single lockup is an incident;
 *  twenty at the same speed in the same gear is a pattern worth naming. */
export interface EventPattern {
  measured: boolean;
  reason?: string;
  events?: number;
  median_speed_kmh?: number;
  most_common_gear?: number;
  most_common_gear_share_pct?: number;
  median_pedal_change_pct_per_100ms?: number;
  while_turning_pct?: number;
  median_combined_g?: number;
  with_abs_active_pct?: number;
  most_affected_wheel?: string;
  most_affected_wheel_events?: number;
  wheel_counts?: Record<string, number>;
}

/** One bin of the g-g boundary. See provenance — this is an ESTIMATE. */
export interface EnvelopePoint {
  angle_deg: number;
  g: number;
}

export interface TractionData {
  /** Every sampled (lateral g, longitudinal g) pair this session. */
  scatter: [number, number][];
  /** Binned outer edge of the above. Not a physics limit. */
  envelope: EnvelopePoint[];
  /** Percentage of the session envelope each clean lap reached. */
  laps: Record<number, number>;
}

export interface TireBands {
  /** Left-front only — the sole tire-temp channel the .ibt carries. */
  left_c: number[];
  middle_c: number[];
  right_c: number[];
}

/** Why a thing is not on screen. Three kinds, because they are three different
 *  facts about the world and only one of them is a dead end:
 *
 *   - `permanent`  — the .ibt will never carry it. Nothing fills this in, ever.
 *   - `stale`      — the module exists but this session was ingested before it
 *                    did, so no block was ever written. A re-ingest fills it in.
 *   - `this_run`   — the module ran and honestly reported it could not measure
 *                    (no valid laps, too few upshifts). More driving fills it in.
 *
 *  Collapsing these into one "not available" is the difference between a reader
 *  concluding the app is broken and a reader knowing what to do next. */
export type AbsenceKind = "permanent" | "stale" | "this_run";

/** A module that could not run says why. An empty panel must never be able to
 *  mean "no data" — that is the confusion the honesty rules exist to prevent. */
export interface ModuleAbsence {
  key: string;
  title: string;
  reason: string;
  /** true when the channel does not exist at all, vs. merely not computed.
   *  Kept alongside `kind` because it is the coarse question most callers ask. */
  permanent: boolean;
  kind: AbsenceKind;
  /** A one-line form for places too tight for the full reason — a card tile in
   *  a grid, say. It never replaces `reason`: the full sentence is always
   *  reachable in the summary block, which is what keeps the short form from
   *  quietly becoming the only thing the reader is told. */
  short: string;
}

/** A row on the Sessions list: the session plus its clean-lap times, which
 *  drive the pace sparkline. Each sparkline is on ITS OWN scale — sessions at
 *  different tracks are not comparable and must not be drawn as if they were. */
export interface SessionRow extends SessionMeta {
  pace: number[];
}

export interface IngestRow {
  id: number;
  filename: string;
  status: "queued" | "parsing" | "done" | "failed";
  /** A failure ALWAYS shows this. A failed file with no reason is worse than
   *  no file at all — the user cannot tell whether to retry or to give up. */
  error_detail: string | null;
  uploaded_at: string;
  /** What the file was added as: one of the driver's sessions, or another
   *  driver's lap to compare against (with the name the driver typed). */
  role?: "own" | "reference";
  label?: string | null;
  /** Phase 3 (migration 007): each step from the rig to a readable session.
   *  Server steps from its own clock (queue_s, parse_s); the rig's from its
   *  own (settle_s, compress_s, send_s, ready_s). Absent where not measured,
   *  never zero. */
  timing?: Partial<Record<"queue_s" | "parse_s" | "settle_s" | "compress_s" | "send_s" | "ready_s", number>>;
  bytes_file?: number | null;
  bytes_sent?: number | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Grip, response, stint and track width — the insight modules
// ─────────────────────────────────────────────────────────────────────────────

/** A block that a module could not fill. Present on every optional shape here,
 *  so a panel always has a sentence to print instead of an empty space. */
export interface Unmeasured {
  measured: false;
  reason: string;
}

export type Measured<T> = ({ measured: true } & T) | Unmeasured;

export interface GripBand {
  band: string;
  ticks: number;
  measured: boolean;
  reason?: string;
  peak_mu?: number;
  peak_combined_g?: number;
  median_vertical_load_g?: number;
}

export interface GripState {
  state: string;
  ticks: number;
  measured: boolean;
  reason?: string;
  peak_mu?: number;
  median_mu?: number;
}

export interface GripLap {
  lap: number;
  clean: boolean;
  lap_time_s: number | null;
  peak_mu: number;
  median_mu: number;
  peak_combined_g: number;
  peak_lateral_g: number;
  peak_braking_g: number;
}

export interface GripCorner {
  id: number;
  measured: boolean;
  reason?: string;
  start_pct?: number;
  apex_pct?: number;
  end_pct?: number;
  peak_mu?: number;
  peak_lateral_g?: number;
  radius_m?: number;
  dir?: "left" | "right";
}

/** One bin of the grip-against-load curve. "Load" here is the vertical
 *  accelerometer: weight plus bumps and crests, never downforce (grip.ts).
 *
 *  The curve is the measurement the rest of the grip block summarises. A single
 *  `peak_mu` cannot carry it: mu is a RATIO, so its largest values come from the
 *  ticks with the smallest denominator — the car at its lightest, over a crest.
 *  Binning by load asks the question that has an answer instead: at this much
 *  load, how much force came back. */
export interface GripLoadBin {
  load_g: number;
  ticks: number;
  measured: boolean;
  reason?: string;
  peak_horizontal_g?: number;
  median_horizontal_g?: number;
  peak_mu?: number | null;
}

export interface GripLoadCurve {
  measured: boolean;
  reason?: string;
  bins: GripLoadBin[];
  load_range_g?: [number, number];
  lightest_bin?: { load_g: number; peak_mu: number };
  heaviest_bin?: { load_g: number; peak_mu: number };
  /** Tick-weighted slope of mu against vertical g. Not a reading of the rubber:
   *  vertical g leaves downforce out (lib/proctor/grip.ts), and the bins mix
   *  corners and demands. Not shown. */
  mu_per_g_of_load?: number;
  mu_change_across_load?: number;
  /** The parser's sentence on the curve's two ends, from 2026-12-14. Not
   *  shown: grip.ts describeLoadCurve says it from the bins on screen, which
   *  also covers sessions ingested before (their `load_sensitivity_note` read
   *  load-sensitive rubber off the curve, which these channels cannot show). */
  curve_note?: string;
}

export interface GripData {
  session: {
    peak_mu: number;
    median_mu: number;
    peak_combined_g: number;
    /* Null, never 0, when the car spent too little of the session in that state
       to take a peak from. A zero would read as "never braked hard", which is a
       claim about the driving rather than about the sample. */
    peak_lateral_g: number | null;
    lateral_ticks: number;
    lateral_reason: string | null;
    peak_braking_g: number | null;
    braking_ticks: number;
    braking_reason: string | null;
    peak_traction_g: number | null;
    traction_ticks: number;
    traction_reason: string | null;
    median_vertical_load_g: number;
    peak_vertical_load_g: number;
    ticks: number;
    note: string;
  };
  /** What the guards removed, so a conservative figure says why it is one. */
  ticksExcluded: {
    stationary_excluded: number;
    low_load_excluded: number;
    non_finite_excluded: number;
    kept: number;
    note: string;
  } | null;
  byLoad: GripLoadCurve | null;
  bands: GripBand[];
  states: GripState[];
  laps: GripLap[];
  corners: GripCorner[];
  stint: {
    measured: boolean;
    reason?: string;
    clean_laps?: number;
    first_third_peak_mu?: number;
    last_third_peak_mu?: number;
    change?: number;
    caveat?: string;
    wear_masked?: boolean;
    wear_note?: string;
  };
  finding: string;
  method: string;
  caveat: string;
}

export interface AbsBlock {
  engaged_pct_of_braking: number;
  activation_events: number;
  mean_pressure_cut_pct?: number;
  max_pressure_cut_pct?: number;
  mean_cut_while_engaged_pct?: number;
  cut_note?: string;
  finding?: string;
}

export interface SteerBand {
  band: string;
  ticks: number;
  measured: boolean;
  reason?: string;
  median_lateral_g?: number;
  peak_lateral_g?: number;
}

/** What you asked the car for against what it did. */
export interface InputResponseData {
  brake: Measured<{
    braking_ticks: number;
    pedal_ceiling_pct: number;
    applied_ceiling_pct: number;
    mean_held_back_pct: number;
    max_held_back_pct: number;
    peak_deceleration_g?: number;
    decel_per_pedal_g?: number;
    abs?: AbsBlock;
    ceiling_note: string;
  }>;
  throttle: Measured<{
    on_power_ticks: number;
    mean_throttle_pct: number;
    peak_traction_g?: number;
    slip?: {
      share_of_on_power_pct: number;
      mean_excess_pct_while_slipping: number;
      peak_excess_pct: number;
      threshold_note: string;
      finding?: string;
    };
  }>;
  steering: Measured<{
    bands: SteerBand[];
    peak_steer_deg: number;
    most_lateral_g_band?: string;
    falloff_past_peak_g?: number;
    falloff_note?: string;
    note: string;
  }>;
  wheel: Measured<{
    clipping_pct_of_moving: number;
    median_torque_pct?: number;
    note: string;
    finding?: string;
  }>;
  findings: string[];
  caveat: string;
}

export interface StintLap {
  lap: number;
  clean: boolean;
  out_lap: boolean;
  anomalous: boolean;
  lap_time_s: number | null;
  peak_lateral_g?: number;
  peak_braking_g?: number;
  peak_traction_g?: number;
  decel_per_pedal_g?: number;
  peak_pedal_pct?: number;
  abs_engaged_pct?: number;
  lf_temp_left_c?: number;
  lf_temp_middle_c?: number;
  lf_temp_right_c?: number;
  lf_temp_spread_c?: number;
  fuel_used_l?: number;
  fuel_start_l?: number;
  fuel_end_l?: number;
}

export interface StintSeries {
  measured: boolean;
  label: string;
  reason?: string;
  unit?: string;
  per_lap?: number;
  first_third?: number;
  last_third?: number;
  change?: number;
  laps_used?: number;
}

/** How the run changed from the first lap to the last. Drift only — the module
 *  deliberately names no cause, and neither may the screen. */
export interface StintData {
  laps: StintLap[];
  clean_lap_count: number;
  trends: {
    measured: boolean;
    reason?: string;
    clean_laps?: number;
    series?: Record<string, StintSeries>;
  };
  fuel: {
    measured: boolean;
    reason?: string;
    total_used_l?: number | null;
    mean_per_lap_l?: number;
    max_per_lap_l?: number;
    laps_counted?: number;
    refuelled?: boolean;
    refuel_note?: string;
    note?: string;
  };
  wear?: { measured: false; reason: string; note: string };
  findings: string[];
  caveat: string;
}

/** The band of road the driver actually used, lap over lap. NOT the track's
 *  width — the .ibt carries no kerbs, white lines or surveyed edges. */
export interface TrackWidthData {
  source_lap: number;
  laps_used: number[];
  /** Local metres frame, shared with `map`. */
  origin: { lat: number; lon: number };
  centre_x_m: number[];
  centre_y_m: number[];
  /** Unit normal to the reference line, pointing left of travel. */
  normal_x: number[];
  normal_y: number[];
  /** Signed lateral offsets in metres. Positive is left of travel. */
  left_m: number[];
  right_m: number[];
  median_m: number[];
  p90_m: number[];
  p10_m: number[];
  used_width_m: number[];
  summary: {
    measured: boolean;
    reason?: string;
    median_used_width_m?: number;
    widest_m?: number;
    narrowest_m?: number;
    median_typical_spread_m?: number;
    spread_note?: string;
  };
  caveat: string;
}

/** The racing surface, accumulated across every session ever driven here.
 *
 *  Unlike everything else in the bundle this is a fact about the TRACK, not
 *  about the session — it is read from `track_boundaries`, widened by each
 *  ingest, and shared by every session at the same circuit.
 *
 *  It is a LOWER BOUND on the road, not its edge: `PlayerTrackSurface` follows
 *  the car's reference point, so the asphalt reaches further than the outermost
 *  sample, and road nobody has driven on is not in here at all. */
export interface TrackBoundary {
  track_name: string;
  origin: { lat: number; lon: number };
  centre_x_m: number[];
  centre_y_m: number[];
  normal_x: number[];
  normal_y: number[];
  /** null where no on-track sample has ever landed. NEVER zero — a zero here
   *  would draw as a track that pinches shut on the centreline. */
  left_m: (number | null)[];
  right_m: (number | null)[];
  sessions_contributed: number;
  laps_contributed: number;
  updated_at: string | null;
  /** Bins dropped on the way out of the database because the edge they claimed
   *  leapt outward from the road either side of it — a tow, a GPS dropout, a
   *  layout change under the same name. Reported so the screen can say the road
   *  it is drawing is missing pieces on purpose. */
  discarded_bins: number;
}

/** What THIS session saw of the surface: where it left it, and what it rode. */
export interface TrackEdges {
  measured: boolean;
  reason?: string;
  coverage_pct?: number;
  surface?: {
    measured: boolean;
    reason?: string;
    on_track_pct?: number;
    off_track_pct?: number;
    kerb_pct?: number;
    kerb_note?: string;
    materials_pct?: Record<string, number>;
    excursion_count?: number;
    finding?: string;
    excursions?: { lap: number; start_pct: number; duration_ms: number; surface?: string }[];
  };
  caveat?: string;
}

/** Rig-level readings. Every number here is a measurement, never a target. */
export interface HardwareData {
  brake_ceiling_pct: number | null;
  max_abs_diff: number | null;
  stationary_ticks_excluded: number | null;
  /** Why the brake comparison produced nothing, in the module's own words.
   *  Without it a null ceiling reaches the screen as a bare em dash, which is
   *  the one thing an absence is never allowed to look like. */
  brake_reason?: string;
  abs: {
    engaged_pct_of_braking: number | null;
    activation_events: number | null;
    braking_ticks: number | null;
    finding?: string;
    reason?: string;
  };
  pedal_noise: {
    spike_ticks: number | null;
    max_spike: number | null;
    qualifying_ticks: number | null;
    reason?: string;
  };
  ffb: { clipping_pct: number | null; finding?: string; reason?: string };
  /** Column torque in newton-metres. `ffb` is the same force normalised to
   *  whatever the rig's range is set to, so it cannot be compared between
   *  sessions; this can. Both are kept for that reason. */
  steerTorque: {
    available: boolean;
    median_nm: number | null;
    peak_nm: number | null;
    at_own_max_pct: number | null;
    reason?: string;
  };
  brake_bias: { available: boolean; values?: number[]; changed?: boolean; reason?: string };
  concerns: { area: string; observation: string; watch: string }[];
  concerns_finding: string | null;
  /* Rig and PC health (2026-12-18). Each is null for a session read before
     these were measured, which the screen says, and otherwise either a
     reading (available) or the reason there is none. */
  frame: RigFrame | null;
  glitches: { brake: RigGlitch; throttle: RigGlitch; steering: RigGlitch; lag_note?: string; reason?: string } | null;
  pedalRange: {
    throttle: { source: string; ceiling_pct: number | null; floor_pct: number | null; reaches_full: boolean; returns_to_zero: boolean; note?: string } | null;
    brake: { floor_pct: number | null; returns_to_zero: boolean } | null;
  } | null;
  ffbSetting: RigFfbSetting | null;
  recordGaps: { available: boolean; reason?: string; gaps: number | null; missing_ticks: number | null; longest_gap_ms: number | null; finding?: string } | null;
  network: { available: boolean; reason?: string; median_ms: number | null; p99_ms: number | null; max_ms: number | null; spikes: number | null; spike_threshold_ms: number | null; quality_median_pct: number | null; finding?: string } | null;
  load: { available: boolean; reason?: string; channels: { name: string; channel: string; median_pct: number | null; p95_pct: number | null; in_dips_pct: number | null; elsewhere_pct: number | null }[] } | null;
}

export interface RigFrame {
  available: boolean;
  reason?: string;
  median_fps: number | null;
  low_1pct_fps: number | null;
  min_fps: number | null;
  dip_threshold_fps: number | null;
  dips: number | null;
  dip_seconds: number | null;
  longest_dip_s: number | null;
  repeat_places: { at_pct: number; laps: number; dips: number; low_fps: number }[];
  dips_at_repeat_places: number | null;
  moving_seconds: number | null;
  /** Share of the driving under each common refresh rate, keyed by the rate. */
  share_below_pct: Record<string, number>;
  finding?: string;
  note?: string;
}

export interface RigGlitch {
  checked: boolean;
  reason?: string;
  jumps: number | null;
  largest_pct: number | null;
  largest_deg: number | null;
  where: { lap: number; at_pct: number }[];
}

export interface RigFfbSetting {
  available: boolean;
  reason?: string;
  max_force_nm: number | null;
  source?: string;
  at_full_pct: number | null;
  column_median_nm: number | null;
  column_peak_nm: number | null;
  alternatives: { at_full_pct: number; max_force_nm: number }[];
}

/** One steering-lock band, on whichever axis the panel is reading. */
export interface LockBand {
  band: string;
  ticks: number;
  measured: boolean;
  reason?: string;
  median_torque_nm?: number | null;
  peak_torque_nm?: number | null;
}

/** One corner's reading of what happened between the car and the ground. */
export interface ContactPatchCorner {
  id: number;
  start_pct: number;
  apex_pct: number;
  end_pct: number;
  radius_m?: number | null;
  dir?: "left" | "right" | null;
  measured: boolean;
  reason?: string;
  ticks: number | null;
  laps_pooled?: number | null;
  peak_slip_deg?: number | null;
  median_slip_deg?: number | null;
  peak_torque_nm?: number | null;
  peak_lock_deg?: number | null;
  median_rotation_gap_rad_s?: number | null;
}

/** The physics layer: where the car pointed against where it went, what the
 *  front tyres sent back up the column, and the slope of the road under it.
 *
 *  `perTireLoad` is a WALL, not a measurement — splitting the car's force
 *  between four contact patches needs car geometry this app does not hold. It
 *  travels in the payload so the screen can say so rather than staying quiet. */
export interface ContactPatchData {
  slip: {
    measured: boolean;
    reason?: string;
    ticks?: number | null;
    peak_deg?: number | null;
    median_deg?: number | null;
    highest_single_tick_deg?: number | null;
    note?: string;
  };
  rotation: {
    measured: boolean;
    reason?: string;
    median_abs_difference_rad_s?: number | null;
    peak_abs_difference_rad_s?: number | null;
    rotated_more_than_path_pct?: number | null;
    path_agreement?: number | null;
    note?: string;
  };
  steerTorque: {
    measured: boolean;
    reason?: string;
    bands: LockBand[];
    peak_torque_nm?: number | null;
    median_torque_nm?: number | null;
    most_torque_band?: string | null;
    falloff_past_peak_nm?: number | null;
    falloff_note?: string;
  };
  grade: {
    measured: boolean;
    reason?: string;
    steepest_climb_pct?: number | null;
    steepest_descent_pct?: number | null;
    braking: {
      measured: boolean;
      reason?: string;
      peak_decel_g_uncorrected?: number | null;
      peak_decel_g_grade_corrected?: number | null;
      difference_g?: number | null;
    };
  };
  corners: {
    measured: boolean;
    reason?: string;
    reference_lap?: number | null;
    laps_pooled?: number | null;
    corners: ContactPatchCorner[];
    most_slip?: { id: number; peak_slip_deg: number } | null;
    least_slip?: { id: number; peak_slip_deg: number } | null;
  };
  perTireLoad: { available: false; reason: string; note?: string };
}

export interface SessionBundle {
  session: SessionMeta;
  laps: Lap[];
  traces: Record<number, Trace>;
  metrics: MetricPayloads;
  corners: Corner[];
  traction: TractionData;
  tire: TireBands;
  events: TrackEvent[];
  /** Whether `events` holds every slip, so a lap's count is its count
   *  (server/shape.ts slipCountsComplete). Absent is read as complete. */
  slipsComplete?: boolean;
  /** What the slip events had in common, by kind. */
  eventPatterns: { lockup: EventPattern; wheelspin: EventPattern };
  /** null when the module did not run — the panel prints its absence instead. */
  grip: GripData | null;
  inputResponse: InputResponseData | null;
  stint: StintData | null;
  trackWidth: TrackWidthData | null;
  /** The accumulated racing surface for this circuit. Null until a session
   *  whose .ibt carries PlayerTrackSurface has been ingested here. */
  trackBoundary: TrackBoundary | null;
  /** What this session alone saw of the surface. */
  trackEdges: TrackEdges | null;
  hardware: HardwareData | null;
  contactPatch: ContactPatchData | null;
  /** Sample count on the shared distance grid. */
  gridSize: number;
  /** Circuit centreline in metres, gridSize long. */
  map: { x_m: number[]; y_m: number[] };
  absences: ModuleAbsence[];
}

/** A lap from outside the open session that lap A can be set to: another
 *  driver's reference lap, or the driver's own best from another session on
 *  the same car and layout (docs/coaching/delta-teardown.md, Phase 2). */
export interface AgainstOption {
  /** "ideal" is never served: the joined ideal lap is built in the browser
   *  from this session's own laps (lib/proctor/ideal.ts). */
  kind: "reference" | "own" | "ideal";
  session_id: string;
  lap_number: number;
  lap_time_s: number;
  /** The typed name for a reference; null for the driver's own laps. */
  label: string | null;
  recorded_at: string | null;
  session_type: string | null;
  /** The upload it came from: how "Add someone's lap" finds the lap it added. */
  ingest_file_id: number | null;
}

/** One such lap, loaded: what the views need to put it in slot A. */
export interface AgainstLap extends AgainstOption {
  trace: Trace;
  /** That lap's lockups and wheelspin, as its own session recorded them. */
  events: TrackEvent[];
  /** Whether its session kept every slip (shape.ts slipCountsComplete).
   *  Absent is read as complete. */
  slips_complete?: boolean;
  /** Grip used on that lap, % of ITS driver's own envelope. null: not scored. */
  traction_used: number | null;
  /** Its session's track_map position_resolution, for line.ts. */
  position_metrics: MetricPayloads;
}

