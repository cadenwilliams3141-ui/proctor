-- Wheel slip and ride height at each grid point (2026-12-18, the Analysis page).
--
-- slip_front / slip_rear: per axle, wheel speed / ground speed - 1, the wheel
-- of the two furthest from zero (parser: proctor_parser.laps.axle_slip), and
-- per grid point the slice's value furthest from zero, sign kept: below zero
-- the wheels turned slower than the car travelled (a lockup's shape), above it
-- faster (wheelspin's). A NULL element is a point where the car was all but
-- stopped, where a ratio means nothing. Every ingested lap carries them: wheel
-- speeds are core channels.
--
-- ride_front / ride_rear: the axle's ride height (mean of its two corners), the
-- lowest in each slice, metres. NULL for files without LFrideHeight and the
-- like: absent is not zero.
--
-- NULL for laps ingested before. Re-ingesting a file fills them
-- (uploader/reingest.bat).
--
-- Idempotent: runs on every boot (render-service/app/db.py).

ALTER TABLE lap_traces ADD COLUMN IF NOT EXISTS slip_front REAL[];
ALTER TABLE lap_traces ADD COLUMN IF NOT EXISTS slip_rear REAL[];
ALTER TABLE lap_traces ADD COLUMN IF NOT EXISTS ride_front REAL[];
ALTER TABLE lap_traces ADD COLUMN IF NOT EXISTS ride_rear REAL[];
