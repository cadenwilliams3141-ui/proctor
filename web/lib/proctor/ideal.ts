/* The ideal lap as one lap: something every view can compare against.
 *
 * The report card has always named the ideal lap: the quickest version of
 * each corner's share of the lap across this session's clean laps, added up
 * (card.ts idealLap). This joins those shares into a single trace, so the
 * delta, the map, the line, the traces and the card can all read it as lap A.
 *
 * WHAT IT IS. Every sample of it is one the driver drove: corner by corner it
 * copies the lap that was quickest there, channel for channel, and changes
 * nothing. The joins sit where the ledger already divides the lap, halfway
 * between corners, and are listed in `seams`, so a view can mark them. Two
 * laps hand over only where their speeds were within card.JOIN_KMH of each
 * other (2026-12-16; before, joins stepped up to 16 km/h). The small step
 * left at a join is a join, not something the car did.
 *
 * WHAT IT IS NOT. A lap anyone drove in one go, or a prediction of one. It is
 * never graded (grades rank real laps, card.ts), and the driver's progress
 * never counts it.
 *
 * ITS CLOCK. Every driven lap's clock is rebuilt from its speed and the path
 * it drove, and scaled to its recorded time (ledger.elapsedCurve); that scale
 * differs a little from lap to lap. One scale across a joined lap put a
 * corner's share up to 68 ms away from the lap it came from (Miami, measured,
 * when the clock still ignored the path). So the joined lap carries its own
 * clock (`elapsed_s`): stretch by stretch, the clock of the lap that supplied
 * it. Its corner times are its source laps' corner times exactly, and they add
 * up to the card's ideal time. */

import { idealLap, type IdealLap } from "@/lib/proctor/card";
import { cornerBoundaries, elapsedCurve } from "@/lib/proctor/ledger";
import { LINE_OK } from "@/lib/proctor/lineCheck";
import type { AgainstLap, Corner, MetricPayloads, Trace, TrackEvent } from "@/lib/proctor/types";

/** The pick that means "the ideal lap" in the store's `against`. No session
 *  has this id and no lap has this number, so it can never name a real lap. */
export const IDEAL_SESSION = "ideal";
export const IDEAL_LAP = -1;

export interface JoinedLap {
  trace: Trace;
  /** The source laps' slips, kept only inside the stretch each lap supplied. */
  events: TrackEvent[];
  /** Where one lap hands over to another, as fractions of the lap, in order. */
  seams: number[];
  /** The laps it was joined from, in the order they first appear. */
  laps: number[];
  ideal: IdealLap;
}

const CHANNELS = [
  "speed",
  "throttle",
  "brake",
  "brake_raw",
  "steer",
  "gear",
  "rpm",
  "lat_accel",
  "long_accel",
  "lat_gps",
  "lon_gps",
] as const;

/** Which lap supplies each sample: corner i's share is samples
 *  boundary[i-1] .. boundary[i]-1 (the first corner's starts at
 *  boundary[last] - n and wraps), exactly as card.idealLap timed them. */
export function sampleOwners(corners: Corner[], sources: IdealLap["sources"], n: number): number[] {
  const bound = cornerBoundaries(corners, n);
  const last = corners.length - 1;
  const owner = new Array<number>(n).fill(sources[0]?.lap ?? IDEAL_LAP);
  corners.forEach((_, i) => {
    const lo = i === 0 ? bound[last] - n : bound[i - 1];
    const hi = bound[i];
    const lap = sources[i].lap;
    for (let k = lo; k < hi; k++) owner[((k % n) + n) % n] = lap;
  });
  return owner;
}

/** The joined lap's clock: seconds from the line at the start of each sample,
 *  each stretch timed by the lap that supplied it. */
export function joinedClock(
  corners: Corner[],
  sources: IdealLap["sources"],
  byLap: Map<number, Trace>,
  n: number,
): number[] {
  const bound = cornerBoundaries(corners, n);
  const last = corners.length - 1;
  const curves = new Map([...byLap].map(([lap, t]) => [lap, { e: elapsedCurve(t), total: t.lap_time_s }]));
  // A lap's clock at an unwrapped index, read across the line either way, as
  // card.idealLap reads it.
  const at = (lap: number, u: number) => {
    const { e, total } = curves.get(lap)!;
    return u < 0 ? e[u + n] - total : u >= n ? e[u - n] + total : e[u];
  };
  const fromStart = new Array<number>(n).fill(0);
  let c = 0;
  corners.forEach((_, i) => {
    const lo = i === 0 ? bound[last] - n : bound[i - 1];
    const lap = sources[i].lap;
    for (let u = lo; u < bound[i]; u++) {
      fromStart[((u % n) + n) % n] = c;
      c += at(lap, u + 1) - at(lap, u);
    }
  });
  // Measured from where the first corner's share starts; the lap starts at
  // the line, the start of sample 0.
  const zero = fromStart[0];
  return fromStart.map((t) => (t - zero < 0 ? t - zero + c : t - zero));
}

/** The ideal lap joined into one trace. null with fewer than two clean laps,
 *  no corners, or laps on different grids (never resampled to fit). */
export function joinIdealLap(
  corners: Corner[],
  clean: Trace[],
  events: TrackEvent[],
  bestTime: number,
): JoinedLap | null {
  if (clean.length < 2 || corners.length === 0) return null;
  const n = clean[0].speed.length;
  if (clean.some((t) => t.speed.length !== n || t.lat_gps.length !== n)) return null;
  const ideal = idealLap(corners, clean, bestTime);
  if (!ideal) return null;

  const byLap = new Map(clean.map((t) => [t.lap_number, t]));
  const owner = sampleOwners(corners, ideal.sources, n);
  const src = owner.map((lap) => byLap.get(lap)!);

  const pick = (ch: (typeof CHANNELS)[number]) => src.map((t, k) => t[ch][k]);
  const absAll = clean.every((t) => t.abs_active != null);
  const trace: Trace = {
    lap_number: IDEAL_LAP,
    lap_time_s: ideal.time,
    grid_pct: clean[0].grid_pct.slice(),
    speed: pick("speed"),
    throttle: pick("throttle"),
    brake: pick("brake"),
    brake_raw: pick("brake_raw"),
    steer: pick("steer"),
    gear: pick("gear"),
    rpm: pick("rpm"),
    lat_accel: pick("lat_accel"),
    long_accel: pick("long_accel"),
    lat_gps: pick("lat_gps"),
    lon_gps: pick("lon_gps"),
    // Missing on any source lap is missing on the joined one, never zero.
    abs_active: absAll ? src.map((t, k) => t.abs_active![k]) : null,
    elapsed_s: joinedClock(corners, ideal.sources, byLap, n),
  };
  // Each stretch keeps its own lap's line marks (lineCheck): a spike put back
  // on the line is no more measured on the joined lap than on its own.
  if (clean.some((t) => t.line_faults?.length === n)) {
    trace.line_faults = src.map((t, k) => (t.line_faults?.length === n ? t.line_faults[k] : LINE_OK));
  }

  const at = (pct: number) => Math.min(n - 1, Math.max(0, Math.round(pct * (n - 1))));
  const joinedEvents = events
    .filter((e) => owner[at(e.pct)] === e.lap_number)
    .map((e) => ({ ...e, lap_number: IDEAL_LAP }));

  const seams: number[] = [];
  for (let k = 0; k < n; k++) {
    if (owner[k] !== owner[(k - 1 + n) % n]) seams.push(k / (n - 1));
  }
  const laps: number[] = [];
  for (const s of ideal.sources) if (!laps.includes(s.lap)) laps.push(s.lap);

  return { trace, events: joinedEvents, seams, laps, ideal };
}

/** The joined lap in the shape every view reads lap A from. Its slips are
 *  this session's, so they are as complete as this session's are. */
export function idealAgainstLap(j: JoinedLap, metrics: MetricPayloads, slipsComplete = true): AgainstLap {
  return {
    kind: "ideal",
    session_id: IDEAL_SESSION,
    lap_number: IDEAL_LAP,
    lap_time_s: j.trace.lap_time_s,
    label: null,
    recorded_at: null,
    session_type: null,
    ingest_file_id: null,
    trace: j.trace,
    events: j.events,
    slips_complete: slipsComplete,
    // Grip used is scored per driven lap; a joined lap has no single figure.
    traction_used: null,
    // Same session, same grid: its position resolution is this session's.
    position_metrics: metrics,
  };
}

/** "laps 3, 4 and 8" */
export function lapsWords(laps: number[]): string {
  const sorted = [...laps].sort((a, b) => a - b);
  if (sorted.length === 1) return `lap ${sorted[0]}`;
  return `laps ${sorted.slice(0, -1).join(", ")} and ${sorted[sorted.length - 1]}`;
}
