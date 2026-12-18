/* The reads. One SELECT per shape the app asks for, in one place.
 *
 * `sessions` and `/api/session/[id]` want the same session summary, so it is
 * written once and filtered by an optional id rather than duplicated and left
 * to drift.
 *
 * What counts as a "clean" lap is defined here, once, in SQL, and it is the
 * same predicate as `isUsable()` in lib/proctor/types.ts: valid, not an out
 * lap, not flagged anomalous, and actually timed. `valid_laps`, `best_lap_s`
 * and the pace sparkline all use it, so the sessions table cannot say "9 of 11"
 * beside a sparkline with a different number of points in it.
 */

import { sql, unsafe } from "@/lib/db";
import { measuredClock } from "@/lib/proctor/ledger";
import { checkedTrace } from "@/lib/proctor/lineCheck";
import { PROGRESS_LIMIT } from "@/lib/proctor/progress";
import type { SetupBefore } from "@/lib/proctor/setup";
import { SURFACE, type SessionMeta, type Trace } from "@/lib/proctor/types";

export interface SessionSummaryRow extends SessionMeta {
  /** Clean-lap times in lap order. Empty when nothing qualified. */
  pace: number[] | null;
}

/* role and reference_label (migration 006) are read through to_jsonb(s), not
   as columns: on a database where 006 has not run yet the key is simply absent
   and every session reads as the driver's own, instead of every query failing
   for the minute between a web deploy and the ingest service's next boot. */

/** Session summaries, newest first. With no id, only the driver's OWN
 *  sessions: a reference lap is someone else's driving and is never listed,
 *  counted or opened as one of theirs. Pass an id for just that one, whatever
 *  its role (the data route refuses to open a reference).
 *
 *  driver_name and driver_user_id are stored on `sessions` but deliberately NOT
 *  selected: the app has no login, so anything returned here is readable by
 *  anyone with the URL, and nothing on screen needs who drove. A reference lap
 *  is named by the label the driver typed (`reference_label`) instead. */
export async function sessionSummaries(id: string | null): Promise<SessionSummaryRow[]> {
  const rows = await sql`
    SELECT s.id, s.track_name, s.car_name, s.session_type, s.session_num,
           s.track_length_km, s.wear_masked, s.recorded_at, f.filename,
           s.track_id, s.track_config, s.car_id, s.car_path,
           coalesce(to_jsonb(s)->>'role', 'own') AS role,
           to_jsonb(s)->>'reference_label' AS reference_label,
           count(l.id)::int AS lap_count,
           count(l.id) FILTER (
             WHERE l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
               AND l.lap_time_s IS NOT NULL
           )::int AS valid_laps,
           min(l.lap_time_s) FILTER (
             WHERE l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
           ) AS best_lap_s,
           array_remove(
             array_agg(
               CASE
                 WHEN l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
                   THEN l.lap_time_s
               END
               ORDER BY l.lap_number
             ),
             NULL
           ) AS pace
    FROM sessions s
    LEFT JOIN ingest_files f ON f.id = s.ingest_file_id
    LEFT JOIN laps l ON l.session_id = s.id
    WHERE (${id}::bigint IS NULL AND coalesce(to_jsonb(s)->>'role', 'own') = 'own')
       OR s.id = ${id}::bigint
    GROUP BY s.id, f.filename
    ORDER BY s.recorded_at DESC NULLS LAST, s.id DESC
  `;
  return rows as unknown as SessionSummaryRow[];
}

/** The newest of the driver's own sessions, or null when there is none. A
 *  reference added a minute ago is not "the session they just drove". */
export async function latestSessionId(): Promise<string | null> {
  const rows = await sql`
    SELECT id FROM sessions s
    WHERE coalesce(to_jsonb(s)->>'role', 'own') = 'own'
    ORDER BY recorded_at DESC NULLS LAST, id DESC
    LIMIT 1
  `;
  const id = (rows as unknown as { id: number | string }[])[0]?.id;
  return id == null ? null : String(id);
}

/* Rounding is not cosmetic. Most lap_traces columns are REAL (float4); widened
   to a double on the way out, 0.3 serialises as 0.30000001192092896 and the JSON
   for one session triples in size for digits that are an artefact of the storage
   type, not a measurement. Each channel is cut to the precision it was recorded
   at — no more, and no less.

   lat_gps / lon_gps are the exception: DOUBLE PRECISION since migration 004,
   because a float4 position steps in half-metres. Seven decimals of a degree is
   about 1 cm, finer than any line the screens draw. */
const TRACE_DP: Record<string, number> = {
  grid_pct: 5,
  speed: 3,
  throttle: 4,
  brake: 4,
  brake_raw: 4,
  steer: 4,
  gear: 0,
  rpm: 0,
  lat_accel: 3,
  long_accel: 3,
  lat_gps: 7,
  lon_gps: 7,
  abs_active: 3,
};

function channel(v: unknown, dp: number): number[] {
  if (!Array.isArray(v)) return [];
  const f = 10 ** dp;
  const out = new Array<number>(v.length);
  for (let i = 0; i < v.length; i++) {
    const n = Number(v[i]);
    out[i] = Number.isFinite(n) ? Math.round(n * f) / f : 0;
  }
  return out;
}

type TraceRow = Record<string, unknown> & {
  lap_number: number;
  lap_time_s: number | null;
};

function toTrace(r: TraceRow): Trace {
  const ch = (k: string) => channel(r[k], TRACE_DP[k] ?? 4);
  const trace: Trace = {
    lap_number: Number(r.lap_number),
    // A lap with no recorded time cannot anchor an elapsed-time curve; 0 makes
    // the ledger's scaling a no-op rather than producing a fabricated gap.
    lap_time_s: r.lap_time_s == null ? 0 : Number(r.lap_time_s),
    grid_pct: ch("grid_pct"),
    speed: ch("speed"),
    throttle: ch("throttle"),
    brake: ch("brake"),
    brake_raw: ch("brake_raw"),
    steer: ch("steer"),
    gear: ch("gear"),
    rpm: ch("rpm"),
    lat_accel: ch("lat_accel"),
    long_accel: ch("long_accel"),
    lat_gps: ch("lat_gps"),
    lon_gps: ch("lon_gps"),
    // null !== all-zero: a car without an ABS channel reports no channel, and
    // the ribbon leaves that lane out rather than drawing a flat line at zero.
    abs_active: r.abs_active == null ? null : ch("abs_active"),
  };
  // The lap's own clock, when it was ingested with one (migration 008).
  const clock = measuredClock(r.elapsed_s, trace.speed.length, trace.lap_time_s);
  if (clock) trace.elapsed_s = clock;
  // What was under the car, when it was ingested with that (migration 009).
  const surface = surfaceCodes(r.surface, trace.speed.length);
  if (surface) trace.surface = surface;
  // Wheel slip and ride height (migration 010), where the lap carries them.
  for (const k of ["slip_front", "slip_rear", "ride_front", "ride_rear"] as const) {
    const v = gapped(r[k], trace.speed.length, k.startsWith("ride") ? 5 : 4);
    if (v) trace[k] = v;
  }
  // Where the recorded line jumped (lib/proctor/lineCheck.ts): every reader
  // of a lap's positions comes through here, so none sees a spike or a
  // no-fix point as where the car was.
  return checkedTrace(trace, TRACE_DP.lat_gps);
}

/** A grid channel whose points may be missing: a missing point stays null
 *  (wheel slip where the car was all but stopped), never 0, which channel()
 *  would make it. null for the whole channel unless there is one value or
 *  null per grid point. */
export function gapped(values: unknown, n: number, dp: number): (number | null)[] | null {
  if (!Array.isArray(values) || values.length !== n || n === 0) return null;
  const f = 10 ** dp;
  return values.map((v) => {
    if (v == null) return null;
    const x = Number(v);
    return Number.isFinite(x) ? Math.round(x * f) / f : null;
  });
}

/** A lap's surface codes, or null unless every one is a known code and there
 *  is one per grid point: a half-read column is not evidence of anything. */
export function surfaceCodes(values: unknown, n: number): number[] | null {
  if (!Array.isArray(values) || values.length !== n || n === 0) return null;
  const top = Math.max(...Object.values(SURFACE));
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const raw = values[i];
    // Number(null) and Number("") are 0, a real code: a hole is not "none".
    if (raw == null || raw === "") return null;
    const v = Number(raw);
    if (!Number.isInteger(v) || v < 0 || v > top) return null;
    out[i] = v;
  }
  return out;
}

/* lap_traces.elapsed_s arrives with migration 008, lap_traces.surface with
   009 and the wheel-slip and ride-height columns with 010, which the Render
   service applies when it boots, and Vercel can be
   serving this code before then. Asking for a column that is not there fails
   the whole read, so each is asked for only once it is known to exist; until
   then a lap reads without it (the ledger rebuilds the clock from speed and
   path, ledger.elapsedCurve, and the map draws no kerbs). A yes is kept for
   the life of the instance; a no is asked again after a minute. */
const OPTIONAL_TRACE_COLUMNS = ["elapsed_s", "surface", "slip_front", "slip_rear", "ride_front", "ride_rear"] as const;
let traceColumnsSeen: { have: Set<string>; at: number } | null = null;

async function optionalTraceColumns(): Promise<string[]> {
  const known = traceColumnsSeen;
  const complete = known && OPTIONAL_TRACE_COLUMNS.every((c) => known.have.has(c));
  if (known && (complete || Date.now() - known.at < 60_000)) {
    return OPTIONAL_TRACE_COLUMNS.filter((c) => known.have.has(c));
  }
  const rows = await sql`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'lap_traces' AND column_name = ANY(${[...OPTIONAL_TRACE_COLUMNS]}::text[])
  `;
  const have = new Set((rows as unknown as { column_name: string }[]).map((r) => r.column_name));
  traceColumnsSeen = { have, at: Date.now() };
  return OPTIONAL_TRACE_COLUMNS.filter((c) => have.has(c));
}

async function hasClockColumn(): Promise<boolean> {
  return (await optionalTraceColumns()).includes("elapsed_s");
}

/** Distance-resampled traces for a session. Pass lap numbers to narrow it. */
export async function traces(sessionId: string, lapNumbers?: number[]): Promise<Trace[]> {
  const laps = lapNumbers ?? null;
  // The optional columns that exist, by name from the list above: never from
  // the request.
  const more = (await optionalTraceColumns()).map((c) => `, t.${c}`).join("");
  const rows = await sql`
    SELECT l.lap_number, l.lap_time_s,
           t.grid_pct, t.speed, t.throttle, t.brake, t.brake_raw, t.steer,
           t.gear, t.rpm, t.lat_accel, t.long_accel, t.lat_gps, t.lon_gps,
           t.abs_active${unsafe(more)}
    FROM lap_traces t
    JOIN laps l ON l.id = t.lap_id
    WHERE l.session_id = ${sessionId}::bigint
      AND (${laps}::int[] IS NULL OR l.lap_number = ANY(${laps}::int[]))
    ORDER BY l.lap_number
  `;
  return (rows as unknown as TraceRow[]).map(toTrace);
}

/* The accumulated racing surface for one track.
 *
 * The only read in this file that is not scoped to a session. A boundary
 * belongs to the circuit, is widened by every ingest there, and is shared by
 * every session on the same layout — so it is keyed by track id (by name only for
 * sessions from before layouts were recorded), and a session at a track nobody
 * has driven with the surface channel simply gets null.
 *
 * Elements of left_m / right_m are NULLABLE and must stay that way: a null is a
 * bin no on-track sample has ever landed in. Coercing it to 0 would draw the
 * track pinching shut onto the centreline, which is the one thing this data
 * must never be able to say by accident. */
export async function trackBoundary(
  trackName: string | null,
  trackId: number | null = null,
): Promise<TrackBoundaryRow | null> {
  if (!trackName && trackId == null) return null;
  /* By LAYOUT when the session knows its own (iRacing's track id is one per
     layout). By display name only for a session that does not, and then only
     among rows written before layouts were recorded: one name can cover several
     layouts, and their edges must never be drawn on each other's road. */
  const rows =
    trackId != null
      ? await sql`
          SELECT track_name, origin_lat, origin_lon,
                 centre_x_m, centre_y_m, normal_x, normal_y, left_m, right_m,
                 sessions_contributed, laps_contributed, updated_at
          FROM track_boundaries
          WHERE track_id = ${trackId}::int
          LIMIT 1
        `
      : await sql`
          SELECT track_name, origin_lat, origin_lon,
                 centre_x_m, centre_y_m, normal_x, normal_y, left_m, right_m,
                 sessions_contributed, laps_contributed, updated_at
          FROM track_boundaries
          WHERE track_name = ${trackName} AND track_id IS NULL
          LIMIT 1
        `;
  return (rows as unknown as TrackBoundaryRow[])[0] ?? null;
}

export interface TrackBoundaryRow {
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
}

// ─────────────────────────────────────────────────────────────────────────────
// Corner names (migration 005). The driver's own names for corners on a
// layout; seeds and the matching onto a session's corners live in
// lib/proctor/cornerNames.ts.
// ─────────────────────────────────────────────────────────────────────────────

export interface SavedNameRow {
  id: number;
  track_id: number | null;
  apex_pct: number;
  dir: "left" | "right" | null;
  name: string;
}

/** Names saved for this session's layout: by track id when the session has
 *  one, plus any saved under its display name before layouts were recorded,
 *  which a name saved for the layout itself overrides (see the route).
 *
 *  Never throws: a name is a nicety, and a session must still open on a
 *  database where migration 005 has not run yet. The reason is returned. */
export async function savedCornerNames(
  sessionId: string,
): Promise<{ rows: SavedNameRow[]; error: string | null }> {
  try {
    const rows = await sql`
      SELECT cn.id, cn.track_id, cn.apex_pct, cn.dir, cn.name
      FROM sessions s
      JOIN corner_names cn
        ON cn.user_id = s.user_id
       AND ((s.track_id IS NOT NULL AND cn.track_id = s.track_id)
         OR (cn.track_id IS NULL AND cn.track_name = s.track_name))
      WHERE s.id = ${sessionId}::bigint
      ORDER BY cn.updated_at DESC
    `;
    return {
      rows: (rows as unknown as SavedNameRow[]).map((r) => ({
        ...r,
        id: Number(r.id),
        track_id: r.track_id == null ? null : Number(r.track_id),
        apex_pct: Number(r.apex_pct),
      })),
      error: null,
    };
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : String(e) };
  }
}

/** The session's layout key, for writing a name, and whether it is the
 *  driver's own (a reference cannot name the driver's corners). */
export async function sessionLayout(
  sessionId: string,
): Promise<{ user_id: string; track_id: number | null; track_name: string | null; role: string } | null> {
  const rows = await sql`
    SELECT user_id, track_id, track_name, coalesce(to_jsonb(s)->>'role', 'own') AS role
    FROM sessions s WHERE id = ${sessionId}::bigint
  `;
  const r = (
    rows as unknown as { user_id: string; track_id: number | null; track_name: string | null; role: string }[]
  )[0];
  if (!r) return null;
  return { ...r, track_id: r.track_id == null ? null : Number(r.track_id) };
}

/** Rows already saved for exactly this layout key (not the legacy fallback):
 *  the ones a new name may replace. */
export async function layoutNameRows(layout: {
  user_id: string;
  track_id: number | null;
  track_name: string | null;
}): Promise<SavedNameRow[]> {
  const rows =
    layout.track_id != null
      ? await sql`
          SELECT id, track_id, apex_pct, dir, name FROM corner_names
          WHERE user_id = ${layout.user_id} AND track_id = ${layout.track_id}::int
        `
      : await sql`
          SELECT id, track_id, apex_pct, dir, name FROM corner_names
          WHERE user_id = ${layout.user_id} AND track_name = ${layout.track_name} AND track_id IS NULL
        `;
  return (rows as unknown as SavedNameRow[]).map((r) => ({ ...r, id: Number(r.id), apex_pct: Number(r.apex_pct) }));
}

export async function updateCornerName(id: number, apexPct: number, dir: string | null, name: string) {
  await sql`
    UPDATE corner_names SET apex_pct = ${apexPct}, dir = ${dir}, name = ${name}, updated_at = now()
    WHERE id = ${id}::bigint
  `;
}

export async function deleteCornerName(id: number) {
  await sql`DELETE FROM corner_names WHERE id = ${id}::bigint`;
}

export async function insertCornerName(
  layout: { user_id: string; track_id: number | null; track_name: string | null },
  apexPct: number,
  dir: string | null,
  name: string,
) {
  await sql`
    INSERT INTO corner_names (user_id, track_id, track_name, apex_pct, dir, name)
    VALUES (${layout.user_id}, ${layout.track_id}, ${layout.track_name ?? ""}, ${apexPct}, ${dir}, ${name})
  `;
}

/** Corner rows and the map for one session, enough to name its corners again
 *  after a rename without sending the whole bundle back. */
export async function cornerMetrics(sessionId: string): Promise<Record<string, unknown>> {
  const rows = await sql`
    SELECT metric_key, payload FROM session_metrics
    WHERE session_id = ${sessionId}::bigint AND metric_key IN ('corner_sections', 'track_map')
  `;
  return Object.fromEntries(
    (rows as unknown as { metric_key: string; payload: unknown }[]).map((m) => [m.metric_key, m.payload]),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Laps to compare against (Phase 2): other drivers' reference laps, and the
// driver's own best from other sessions — only ever in the SAME CAR on the
// SAME LAYOUT as the open session. The match is the ingest service's
// (render-service/app/reference.py), repeated here on every read so a lap that
// does not match can never be put beside one that it does not:
//   layout: iRacing's track id where both sessions have one; else the display
//           name AND the lap length within 1%.
//   car:    iRacing's car id where both have one; else the car's display name.
// ─────────────────────────────────────────────────────────────────────────────

export interface AgainstRow {
  session_id: string;
  kind: "own" | "reference";
  label: string | null;
  recorded_at: string | null;
  session_type: string | null;
  lap_number: number;
  lap_time_s: number;
  ingest_file_id: number | null;
}

function againstRow(r: Record<string, unknown>): AgainstRow {
  return {
    session_id: String(r.session_id),
    kind: r.kind === "reference" ? "reference" : "own",
    label: r.label == null ? null : String(r.label),
    recorded_at: r.recorded_at == null ? null : r.recorded_at instanceof Date ? r.recorded_at.toISOString() : String(r.recorded_at),
    session_type: r.session_type == null ? null : String(r.session_type),
    lap_number: Number(r.lap_number),
    lap_time_s: Number(r.lap_time_s),
    ingest_file_id: r.ingest_file_id == null ? null : Number(r.ingest_file_id),
  };
}

/** How many matching sessions compareOptions reads at most. */
export const COMPARE_LIMIT = 60;

/** Each matching session's fastest clean lap that has a stored trace,
 *  quickest first. Empty when the open session is itself a reference. */
export async function compareOptions(sessionId: string): Promise<AgainstRow[]> {
  const rows = await sql`
    WITH me AS (
      SELECT id, user_id, track_id, track_name, track_length_km, car_id, car_name
      FROM sessions m
      WHERE m.id = ${sessionId}::bigint AND coalesce(to_jsonb(m)->>'role', 'own') = 'own'
    )
    SELECT s.id AS session_id,
           coalesce(to_jsonb(s)->>'role', 'own') AS kind,
           to_jsonb(s)->>'reference_label' AS label,
           s.recorded_at, s.session_type, s.ingest_file_id,
           b.lap_number, b.lap_time_s
    FROM me
    JOIN sessions s ON s.user_id = me.user_id AND s.id <> me.id
    JOIN LATERAL (
      SELECT l.lap_number, l.lap_time_s
      FROM laps l
      WHERE l.session_id = s.id
        AND l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
        AND l.lap_time_s IS NOT NULL
        AND EXISTS (SELECT 1 FROM lap_traces t WHERE t.lap_id = l.id)
      ORDER BY l.lap_time_s, l.lap_number
      LIMIT 1
    ) b ON true
    WHERE (
        (me.track_id IS NOT NULL AND s.track_id = me.track_id)
        OR ((me.track_id IS NULL OR s.track_id IS NULL)
            AND s.track_name = me.track_name
            AND me.track_length_km IS NOT NULL AND s.track_length_km IS NOT NULL
            AND abs(s.track_length_km - me.track_length_km) <= 0.01 * me.track_length_km)
      )
      AND (
        (me.car_id IS NOT NULL AND s.car_id = me.car_id)
        OR ((me.car_id IS NULL OR s.car_id IS NULL) AND s.car_name = me.car_name)
      )
    ORDER BY b.lap_time_s, s.id
    LIMIT ${COMPARE_LIMIT}
  `;
  return (rows as unknown as Record<string, unknown>[]).map(againstRow);
}

/** One lap of another session, if that session matches the open one (same
 *  car, same layout, and the open one is the driver's own). null otherwise:
 *  the route then says why rather than drawing two laps that cannot be
 *  compared. */
export async function againstLapRow(
  sessionId: string,
  otherId: string,
  lapNumber: number,
): Promise<AgainstRow | null> {
  const rows = await sql`
    WITH me AS (
      SELECT id, user_id, track_id, track_name, track_length_km, car_id, car_name
      FROM sessions m
      WHERE m.id = ${sessionId}::bigint AND coalesce(to_jsonb(m)->>'role', 'own') = 'own'
    )
    SELECT s.id AS session_id,
           coalesce(to_jsonb(s)->>'role', 'own') AS kind,
           to_jsonb(s)->>'reference_label' AS label,
           s.recorded_at, s.session_type, s.ingest_file_id,
           l.lap_number, l.lap_time_s
    FROM me
    JOIN sessions s ON s.user_id = me.user_id AND s.id <> me.id AND s.id = ${otherId}::bigint
    JOIN laps l ON l.session_id = s.id AND l.lap_number = ${lapNumber}::int AND l.lap_time_s IS NOT NULL
    WHERE (
        (me.track_id IS NOT NULL AND s.track_id = me.track_id)
        OR ((me.track_id IS NULL OR s.track_id IS NULL)
            AND s.track_name = me.track_name
            AND me.track_length_km IS NOT NULL AND s.track_length_km IS NOT NULL
            AND abs(s.track_length_km - me.track_length_km) <= 0.01 * me.track_length_km)
      )
      AND (
        (me.car_id IS NOT NULL AND s.car_id = me.car_id)
        OR ((me.car_id IS NULL OR s.car_id IS NULL) AND s.car_name = me.car_name)
      )
  `;
  const r = (rows as unknown as Record<string, unknown>[])[0];
  return r ? againstRow(r) : null;
}

/** The metric blocks a lap from another session brings with it. */
export async function againstMetrics(sessionId: string): Promise<Record<string, unknown>> {
  const rows = await sql`
    SELECT metric_key, payload FROM session_metrics
    WHERE session_id = ${sessionId}::bigint
      AND metric_key IN ('lockup_wheelspin', 'traction_circle', 'track_map')
  `;
  return Object.fromEntries(
    (rows as unknown as { metric_key: string; payload: unknown }[]).map((m) => [m.metric_key, m.payload]),
  );
}

/** Reference laps the driver has added, newest first, for the Sessions screen. */
export async function referenceSummaries(): Promise<SessionSummaryRow[]> {
  const rows = await sql`
    SELECT s.id, s.track_name, s.car_name, s.session_type, s.session_num,
           s.track_length_km, s.wear_masked, s.recorded_at, f.filename,
           s.track_id, s.track_config, s.car_id, s.car_path,
           'reference' AS role,
           to_jsonb(s)->>'reference_label' AS reference_label,
           count(l.id)::int AS lap_count,
           count(l.id) FILTER (
             WHERE l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
               AND l.lap_time_s IS NOT NULL
           )::int AS valid_laps,
           min(l.lap_time_s) FILTER (
             WHERE l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
           ) AS best_lap_s,
           NULL::real[] AS pace
    FROM sessions s
    LEFT JOIN ingest_files f ON f.id = s.ingest_file_id
    LEFT JOIN laps l ON l.session_id = s.id
    WHERE to_jsonb(s)->>'role' = 'reference'
    GROUP BY s.id, f.filename
    ORDER BY s.id DESC
    LIMIT 100
  `;
  return rows as unknown as SessionSummaryRow[];
}


/** One session's own quickest clean lap that has a stored trace, as an
 *  AgainstRow. null when it has none. */
export async function bestCleanLap(sessionId: string): Promise<AgainstRow | null> {
  const rows = await sql`
    SELECT s.id AS session_id, 'own' AS kind, NULL AS label,
           s.recorded_at, s.session_type, s.ingest_file_id,
           l.lap_number, l.lap_time_s
    FROM sessions s
    JOIN laps l ON l.session_id = s.id
    WHERE s.id = ${sessionId}::bigint
      AND l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
      AND l.lap_time_s IS NOT NULL
      AND EXISTS (SELECT 1 FROM lap_traces t WHERE t.lap_id = l.id)
    ORDER BY l.lap_time_s, l.lap_number
    LIMIT 1
  `;
  return rows.length > 0 ? againstRow(rows[0] as Record<string, unknown>) : null;
}

/** Every clean lap with a stored trace of each of the driver's own sessions in
 *  the same car on the same layout as this one, this one included: the match
 *  compareOptions makes. Lap times only, lap order within a session. This
 *  session first, then the rest newest first: PROGRESS_LIMIT + 1 rows at most,
 *  so the caller can tell more matched. Empty when this session is a reference
 *  lap. (lib/proctor/progress.ts) */
export async function progressLaps(sessionId: string): Promise<ProgressRow[]> {
  const rows = await sql`
    WITH me AS (
      SELECT id, user_id, track_id, track_name, track_length_km, car_id, car_name
      FROM sessions m
      WHERE m.id = ${sessionId}::bigint AND coalesce(to_jsonb(m)->>'role', 'own') = 'own'
    )
    SELECT s.id AS session_id, s.recorded_at, s.session_type,
           array_agg(l.lap_number ORDER BY l.lap_number) AS laps,
           array_agg(l.lap_time_s ORDER BY l.lap_number) AS times
    FROM me
    JOIN sessions s ON s.user_id = me.user_id AND coalesce(to_jsonb(s)->>'role', 'own') = 'own'
    JOIN laps l ON l.session_id = s.id
    WHERE l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
      AND l.lap_time_s IS NOT NULL
      AND EXISTS (SELECT 1 FROM lap_traces t WHERE t.lap_id = l.id)
      AND (
        s.id = me.id
        OR (
          (
            (me.track_id IS NOT NULL AND s.track_id = me.track_id)
            OR ((me.track_id IS NULL OR s.track_id IS NULL)
                AND s.track_name = me.track_name
                AND me.track_length_km IS NOT NULL AND s.track_length_km IS NOT NULL
                AND abs(s.track_length_km - me.track_length_km) <= 0.01 * me.track_length_km)
          )
          AND (
            (me.car_id IS NOT NULL AND s.car_id = me.car_id)
            OR ((me.car_id IS NULL OR s.car_id IS NULL) AND s.car_name = me.car_name)
          )
        )
      )
    GROUP BY s.id, s.recorded_at, s.session_type
    ORDER BY (s.id = ${sessionId}::bigint) DESC, s.recorded_at DESC NULLS LAST, s.id DESC
    LIMIT ${PROGRESS_LIMIT + 1}
  `;
  return (rows as Record<string, unknown>[]).map((r) => ({
    session_id: String(r.session_id),
    recorded_at:
      r.recorded_at == null ? null : r.recorded_at instanceof Date ? r.recorded_at.toISOString() : String(r.recorded_at),
    session_type: (r.session_type as string | null) ?? null,
    laps: (r.laps as unknown[]).map(Number),
    times: (r.times as unknown[]).map(Number),
  }));
}

export interface ProgressRow {
  session_id: string;
  recorded_at: string | null;
  session_type: string | null;
  laps: number[];
  times: number[];
}

/** The channels the corner history reads (lib/proctor/history.ts), for one
 *  lap of each of several sessions, in one round trip. Keyed by
 *  historyKey(session, lap). The channels it does not read come back empty. */
export async function historyTraces(
  pairs: { session_id: string; lap_number: number }[],
): Promise<Map<string, Trace>> {
  if (pairs.length === 0) return new Map();
  const ids = pairs.map((p) => p.session_id);
  const laps = pairs.map((p) => p.lap_number);
  const rows = (await hasClockColumn())
    ? await sql`
        SELECT l.session_id, l.lap_number, l.lap_time_s,
               t.speed, t.brake, t.brake_raw, t.lat_gps, t.lon_gps, t.elapsed_s
        FROM unnest(${ids}::bigint[], ${laps}::int[]) AS want(session_id, lap_number)
        JOIN laps l ON l.session_id = want.session_id AND l.lap_number = want.lap_number
        JOIN lap_traces t ON t.lap_id = l.id
      `
    : await sql`
        SELECT l.session_id, l.lap_number, l.lap_time_s,
               t.speed, t.brake, t.brake_raw, t.lat_gps, t.lon_gps
        FROM unnest(${ids}::bigint[], ${laps}::int[]) AS want(session_id, lap_number)
        JOIN laps l ON l.session_id = want.session_id AND l.lap_number = want.lap_number
        JOIN lap_traces t ON t.lap_id = l.id
      `;
  const out = new Map<string, Trace>();
  for (const r of rows as unknown as (TraceRow & { session_id: unknown })[]) {
    out.set(historyKey(String(r.session_id), Number(r.lap_number)), toTrace(r));
  }
  return out;
}

export const historyKey = (sessionId: string, lap: number) => `${sessionId}:${lap}`;

/** How many clean laps with a stored trace each session has: what reading
 *  every lap for the history's spread would cost (SPREAD_LAP_LIMIT). */
export async function cleanLapCounts(sessionIds: string[]): Promise<Map<string, number>> {
  if (sessionIds.length === 0) return new Map();
  const rows = await sql`
    SELECT l.session_id, count(*)::int AS laps
    FROM laps l
    WHERE l.session_id = ANY(${sessionIds}::bigint[])
      AND l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
      AND l.lap_time_s IS NOT NULL
      AND EXISTS (SELECT 1 FROM lap_traces t WHERE t.lap_id = l.id)
    GROUP BY l.session_id
  `;
  return new Map((rows as { session_id: unknown; laps: unknown }[]).map((r) => [String(r.session_id), Number(r.laps)]));
}

/** Every clean lap of these sessions, with only what its clock is read from:
 *  the stored clock where the lap has one (with its speed, which the clock is
 *  checked against), the speed and path where it was read in before clocks
 *  were kept. Lap order within a session. */
export async function cleanLapClocks(sessionIds: string[]): Promise<{ session_id: string; trace: Trace }[]> {
  if (sessionIds.length === 0) return [];
  const rows = (await hasClockColumn())
    ? await sql`
        SELECT l.session_id, l.lap_number, l.lap_time_s, t.speed, t.elapsed_s,
               CASE WHEN t.elapsed_s IS NULL THEN t.lat_gps END AS lat_gps,
               CASE WHEN t.elapsed_s IS NULL THEN t.lon_gps END AS lon_gps
        FROM laps l
        JOIN lap_traces t ON t.lap_id = l.id
        WHERE l.session_id = ANY(${sessionIds}::bigint[])
          AND l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
          AND l.lap_time_s IS NOT NULL
        ORDER BY l.session_id, l.lap_number
      `
    : await sql`
        SELECT l.session_id, l.lap_number, l.lap_time_s, t.speed, t.lat_gps, t.lon_gps
        FROM laps l
        JOIN lap_traces t ON t.lap_id = l.id
        WHERE l.session_id = ANY(${sessionIds}::bigint[])
          AND l.is_valid AND NOT l.is_out_lap AND NOT l.is_anomalous
          AND l.lap_time_s IS NOT NULL
        ORDER BY l.session_id, l.lap_number
      `;
  return (rows as unknown as (TraceRow & { session_id: unknown })[]).map((r) => ({
    session_id: String(r.session_id),
    trace: toTrace(r),
  }));
}

/** The setup of the driver's most recent earlier session in the same car
 *  (2026-12-18): on the same layout when there is one, otherwise anywhere,
 *  and said which. Only sessions whose file carried a setup. Earlier means
 *  recorded before this one; where either has no recording time, a lower
 *  id. null when there is none, or this session is a reference lap.
 *  (lib/proctor/setup.ts) */
export async function setupBefore(sessionId: string): Promise<SetupBefore | null> {
  const rows = await sql`
    WITH me AS (
      SELECT id, user_id, track_id, track_name, track_length_km, car_id, car_name, recorded_at
      FROM sessions m
      WHERE m.id = ${sessionId}::bigint AND coalesce(to_jsonb(m)->>'role', 'own') = 'own'
    )
    SELECT s.id AS session_id, s.track_name, s.track_config, s.recorded_at, s.session_type,
           (
             (me.track_id IS NOT NULL AND s.track_id = me.track_id)
             OR ((me.track_id IS NULL OR s.track_id IS NULL)
                 AND s.track_name = me.track_name
                 AND me.track_length_km IS NOT NULL AND s.track_length_km IS NOT NULL
                 AND abs(s.track_length_km - me.track_length_km) <= 0.01 * me.track_length_km)
           ) AS same_layout,
           sm.payload
    FROM me
    JOIN sessions s ON s.user_id = me.user_id AND coalesce(to_jsonb(s)->>'role', 'own') = 'own'
    JOIN session_metrics sm ON sm.session_id = s.id AND sm.metric_key = 'car_setup'
    WHERE s.id <> me.id
      AND (sm.payload->>'available') = 'true'
      AND (
        (me.car_id IS NOT NULL AND s.car_id = me.car_id)
        OR ((me.car_id IS NULL OR s.car_id IS NULL) AND s.car_name = me.car_name)
      )
      AND (
        (me.recorded_at IS NOT NULL AND s.recorded_at IS NOT NULL AND s.recorded_at < me.recorded_at)
        OR ((me.recorded_at IS NULL OR s.recorded_at IS NULL) AND s.id < me.id)
      )
    ORDER BY same_layout DESC, s.recorded_at DESC NULLS LAST, s.id DESC
    LIMIT 1
  `;
  const r = (rows as Record<string, unknown>[])[0];
  if (!r) return null;
  return {
    session_id: String(r.session_id),
    track_name: (r.track_name as string | null) ?? null,
    track_config: (r.track_config as string | null) ?? null,
    recorded_at:
      r.recorded_at == null ? null : r.recorded_at instanceof Date ? r.recorded_at.toISOString() : String(r.recorded_at),
    session_type: (r.session_type as string | null) ?? null,
    same_layout: r.same_layout === true,
    payload: typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload,
  };
}
