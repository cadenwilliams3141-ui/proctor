-- The lap's own clock at each grid point (2026-12-14).
--
-- elapsed_s[k] is when the car crossed grid point k, in seconds from grid
-- point 0, read between ticks (parser: proctor_parser.laps.grid_clock). The
-- web's lap delta was rebuilding this by integrating speed over each lap's
-- driven path; with the column it reads the measured clock instead.
--
-- NULL for laps ingested before: they keep the rebuilt clock until the file
-- is re-ingested (uploader/reingest.bat). REAL is enough: a float4 at 600 s
-- steps by 61 microseconds.
--
-- Idempotent: runs on every boot (render-service/app/db.py).

ALTER TABLE lap_traces ADD COLUMN IF NOT EXISTS elapsed_s REAL[];
