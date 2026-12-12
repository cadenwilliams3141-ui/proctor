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

import { sql } from "@/lib/db";
import type { SessionMeta, Trace } from "@/lib/proctor/types";

export interface SessionSummaryRow extends SessionMeta {
  /** Clean-lap times in lap order. Empty when nothing qualified. */
  pace: number[] | null;
}

/** Session summaries, newest first. Pass a session id for just that one.
 *
 *  driver_name and driver_user_id are stored on `sessions` but deliberately NOT
 *  selected: the app has no login, so anything returned here is readable by
 *  anyone with the URL, and nothing on screen needs who drove. A reference lap
 *  from another driver will need a name; add it then, knowingly. */
export async function sessionSummaries(id: string | null): Promise<SessionSummaryRow[]> {
  const rows = await sql`
    SELECT s.id, s.track_name, s.car_name, s.session_type, s.session_num,
           s.track_length_km, s.wear_masked, s.recorded_at, f.filename,
           s.track_id, s.track_config, s.car_id, s.car_path,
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
    WHERE (${id}::bigint IS NULL OR s.id = ${id}::bigint)
    GROUP BY s.id, f.filename
    ORDER BY s.recorded_at DESC NULLS LAST, s.id DESC
  `;
  return rows as unknown as SessionSummaryRow[];
}

/** The newest session's id, or null when nothing has been ingested yet. */
export async function latestSessionId(): Promise<string | null> {
  const rows = await sql`
    SELECT id FROM sessions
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
  return {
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
}

/** Distance-resampled traces for a session. Pass lap numbers to narrow it. */
export async function traces(sessionId: string, lapNumbers?: number[]): Promise<Trace[]> {
  const laps = lapNumbers ?? null;
  const rows = await sql`
    SELECT l.lap_number, l.lap_time_s,
           t.grid_pct, t.speed, t.throttle, t.brake, t.brake_raw, t.steer,
           t.gear, t.rpm, t.lat_accel, t.long_accel, t.lat_gps, t.lon_gps,
           t.abs_active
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

/** The session's layout key, for writing a name. */
export async function sessionLayout(
  sessionId: string,
): Promise<{ user_id: string; track_id: number | null; track_name: string | null } | null> {
  const rows = await sql`
    SELECT user_id, track_id, track_name FROM sessions WHERE id = ${sessionId}::bigint
  `;
  const r = (rows as unknown as { user_id: string; track_id: number | null; track_name: string | null }[])[0];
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
