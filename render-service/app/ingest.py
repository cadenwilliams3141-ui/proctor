"""Ingest pipeline: file bytes → parse (the hub) → normalized rows in Neon.

Runs as a FastAPI background task after /ingest returns 202. Any failure
lands in ingest_files.status='failed' with error_detail — a file is never
left silently unprocessed.
"""

from __future__ import annotations

import logging
import re
import time
from datetime import datetime, timezone

from psycopg.types.json import Jsonb

from proctor_parser import parse_ibt
from proctor_parser.analysis import compute_all
from proctor_parser.session import ParsedSession

from app.activity import ACTIVITY
from app.db import connect
from app.reference import ReferenceRefused, matching_own_session, refusal
from app.track_boundary import merge_session

# iRacing filenames end in 'YYYY-MM-DD HH-MM-SS'. This is rig wall-clock
# time; the .ibt itself carries no reliable absolute timestamp.
FILENAME_TS = re.compile(r"(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2})-(\d{2})")

log = logging.getLogger("proctor.ingest")

# lap_traces columns written per lap: 001_init.sql's, then elapsed_s (008),
# surface (009), and wheel slip and ride height (010). A column a lap's grid
# lacks is written NULL: only abs_active, elapsed_s, surface and the 010
# columns may be, and the others are NOT NULL, so a gap there still fails the
# write.
TRACE_COLUMNS = (
    "grid_pct", "speed", "throttle", "brake", "brake_raw", "steer", "gear",
    "rpm", "lat_accel", "long_accel", "lat_gps", "lon_gps", "abs_active",
    "elapsed_s", "surface", "slip_front", "slip_rear", "ride_front", "ride_rear",
)
# SMALLINT[] columns: COPY will not read "3.0" as a smallint.
INTEGER_COLUMNS = frozenset({"surface"})


def recorded_at_from_filename(name: str) -> datetime | None:
    m = FILENAME_TS.search(name)
    if not m:
        return None
    date, hh, mm, ss = m.groups()
    return datetime.fromisoformat(f"{date}T{hh}:{mm}:{ss}").replace(tzinfo=timezone.utc)


def _write_session(
    conn,
    ingest_id: int,
    user_id: str,
    ps: ParsedSession,
    role: str = "own",
    label: str | None = None,
) -> int:
    meta = ps.meta
    session_id = conn.execute(
        """
        INSERT INTO sessions (user_id, ingest_file_id, track_name, car_name,
            session_type, session_num, track_length_km, car_redline_rpm,
            wear_masked, tick_rate, recorded_at,
            track_id, track_config, track_code, car_id, car_path,
            driver_name, driver_user_id, role, reference_label)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id
        """,
        (user_id, ingest_id, meta.track_name, meta.car_name, meta.session_type,
         meta.session_num, meta.track_length_km, meta.car_redline_rpm,
         meta.wear_masked, meta.tick_rate, meta.recorded_at,
         meta.track_id, meta.track_config, meta.track_code, meta.car_id,
         meta.car_path, meta.driver_name, meta.driver_user_id,
         role, label if role == "reference" else None),
    ).fetchone()[0]

    lap_ids = []
    for lap in ps.laps:
        lap_id = conn.execute(
            """
            INSERT INTO laps (session_id, lap_number, lap_time_s, is_valid,
                is_out_lap, incident_delta, is_anomalous)
            VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id
            """,
            (session_id, lap.lap_number, lap.lap_time_s, lap.is_valid,
             lap.is_out_lap, lap.incident_delta, lap.is_anomalous),
        ).fetchone()[0]
        lap_ids.append(lap_id)

    # Laps are timed from line to line where the line is found at both ends,
    # and by the lap counter's ticks otherwise (proctor_parser.laps). A valid
    # lap timed by ticks is worth knowing about: say which.
    valid = [lap for lap in ps.laps if lap.is_valid]
    by_ticks = [lap.lap_number for lap in valid if not lap.timed_at_line]
    log.info(
        "session %s: %d of %d valid laps timed at the line%s",
        session_id, len(valid) - len(by_ticks), len(valid),
        f"; by ticks: {by_ticks}" if by_ticks else "",
    )

    # Traces go in via COPY, never row-by-row INSERT.
    cols = ", ".join(TRACE_COLUMNS)
    with conn.cursor() as cur:
        with cur.copy(f"COPY lap_traces (lap_id, {cols}) FROM STDIN") as copy:
            for lap_id, lap in zip(lap_ids, ps.laps):
                row = [lap_id]
                for col in TRACE_COLUMNS:
                    values = lap.grid.get(col)
                    cast = int if col in INTEGER_COLUMNS else float
                    # A missing point (NaN: wheel slip where the car was all
                    # but stopped) is a NULL element, never a number.
                    row.append(None if values is None else [None if v != v else cast(v) for v in values])
                copy.write_row(row)

    metrics = compute_all(ps)
    for key, payload in metrics.items():
        conn.execute(
            """
            INSERT INTO session_metrics (session_id, metric_key, payload)
            VALUES (%s,%s,%s)
            ON CONFLICT (session_id, metric_key) DO UPDATE SET payload = EXCLUDED.payload
            """,
            (session_id, key, Jsonb(payload)),
        )

    # A reference is someone else's driving, kept to compare against and for
    # nothing else: it never widens the driver's own picture of the track.
    if role == "reference":
        return session_id

    # The one thing this session learned that outlives it: everything else here
    # describes one outing, but the racing surface belongs to the track, so it
    # is merged into a per-track boundary that every future session at the same
    # circuit reads and widens.
    #
    # In a SAVEPOINT of its own. The laps and traces above are why the file was
    # uploaded; the boundary is a bonus. If merging it fails the session must
    # still land, and in Postgres a failed statement poisons the rest of the
    # transaction unless it is rolled back to a savepoint.
    try:
        with conn.transaction():
            merge_session(conn, user_id, ingest_id, meta.track_name,
                          meta.track_length_km, metrics.get("track_edges"),
                          track_id=meta.track_id, track_config=meta.track_config)
    except Exception as exc:  # noqa: BLE001 — never sink the telemetry write
        log.error("track boundary not updated for %s: %s", meta.track_name, exc)
    return session_id


def process_file(
    ingest_id: int,
    filename: str,
    data: bytes,
    user_id: str,
    role: str = "own",
    label: str | None = None,
) -> None:
    conn = connect()
    try:
        conn.execute(
            "UPDATE ingest_files SET status='parsing', parse_started_at=now() WHERE id=%s", (ingest_id,)
        )
        ACTIVITY.parsing(ingest_id)
        started = time.monotonic()
        sessions = parse_ibt(data, recorded_at=recorded_at_from_filename(filename))
        if role == "reference":
            # Only the sessions in the file that match one of the driver's own,
            # same car and same layout. None matching refuses the file.
            kept = [ps for ps in sessions if matching_own_session(conn, user_id, ps.meta, ingest_id) is not None]
            if not kept:
                raise ReferenceRefused(refusal([ps.meta for ps in sessions]))
            sessions = kept
        # One transaction per file: a failure leaves zero partial telemetry,
        # and re-processing never duplicates sessions.
        with conn.transaction():
            conn.execute(
                "DELETE FROM sessions WHERE ingest_file_id=%s", (ingest_id,)
            )
            session_ids = [_write_session(conn, ingest_id, user_id, ps, role, label) for ps in sessions]
        conn.execute(
            "UPDATE ingest_files SET status='done', parsed_at=now(), error_detail=NULL WHERE id=%s",
            (ingest_id,),
        )
        ACTIVITY.finished(ingest_id, "done", session_ids)
        log.info(
            "ingest %s done in %.1f s: %d session(s) %s, role=%s, %d bytes",
            ingest_id, time.monotonic() - started, len(session_ids), session_ids, role, len(data),
        )
    except Exception as exc:  # noqa: BLE001 — status must always land somewhere
        # A refusal is written for the driver and lands as it is; anything else
        # keeps its exception type, which is what a bug report needs.
        detail = (str(exc) if isinstance(exc, ReferenceRefused) else f"{type(exc).__name__}: {exc}")[:2000]
        if isinstance(exc, ReferenceRefused):
            # A refused reference keeps nothing: drop what an earlier run of
            # the same file stored AS A REFERENCE. Never the driver's own
            # sessions — the upload route refuses to re-role a file that has
            # them, and this is the second lock on that door.
            try:
                conn.execute(
                    "DELETE FROM sessions WHERE ingest_file_id=%s AND role='reference'",
                    (ingest_id,),
                )
            except Exception:
                pass
        try:
            conn.execute(
                "UPDATE ingest_files SET status='failed', error_detail=%s WHERE id=%s",
                (detail, ingest_id),
            )
        except Exception:
            pass
        ACTIVITY.finished(ingest_id, "failed", [])
    finally:
        conn.close()
