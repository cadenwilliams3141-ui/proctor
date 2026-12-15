-- What was under the middle of the car at each grid point (2026-12-15).
--
-- surface[k] is one code per grid point (parser: proctor_parser.laps.grid_surface):
-- 0 no reading (pits, not in the world), 1 road, 2 paint, 3 kerb, 4 off the
-- track. Each is the most telling surface any tick in that grid point's slice
-- of the lap was on, so a slice that crossed the white line says so. The web
-- pins the track's edge where the middle of a clean lap's car was on the
-- paint, draws the kerbs it rode, and marks where a lap left the track.
--
-- NULL for laps ingested before, and for files without PlayerTrackSurface:
-- absent is not road. Re-ingesting a file fills it (uploader/reingest.bat).
--
-- Idempotent: runs on every boot (render-service/app/db.py).

ALTER TABLE lap_traces ADD COLUMN IF NOT EXISTS surface SMALLINT[];
