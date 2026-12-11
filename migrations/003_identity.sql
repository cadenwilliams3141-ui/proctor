-- Proctor schema v3: who, what and where each file is.
--
-- Runs on every boot like 001 and 002, so every statement is idempotent.
--
-- Kept apart from 004 on purpose. The runner sends each file as one query, and
-- Postgres runs a multi-statement query as ONE transaction: if these columns
-- shared a file with 004's table rewrite and the rewrite failed, they would roll
-- back with it and every ingest would then fail on the INSERT that names them.
-- These are cheap and cannot reasonably fail; the rewrite can.
--
-- 1. IDENTITY, from the file's own YAML. The display name cannot tell two
--    layouts of one circuit apart; a reference lap must be the same car on the
--    same layout; and a lap from another driver must say whose it is. NULL when
--    the file does not say (and on every row written before this).
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS track_id       INT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS track_config   TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS track_code     TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS car_id         INT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS car_path       TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS driver_name    TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS driver_user_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_sessions_layout_car ON sessions(user_id, track_id, car_id);

-- 2. TRACK EDGES PER LAYOUT. track_boundaries was keyed by display name, so two
--    layouts sharing a name merged into one row, kept apart only by a 60 m
--    distance check. A boundary is now keyed by iRacing's track id, which is one
--    per layout. Rows from before this (track_id NULL) are left as they were and
--    still serve sessions that carry no track id; a session that does carry one
--    starts, and widens, a row of its own.
ALTER TABLE track_boundaries ADD COLUMN IF NOT EXISTS track_id     INT;
ALTER TABLE track_boundaries ADD COLUMN IF NOT EXISTS track_config TEXT;
ALTER TABLE track_boundaries DROP CONSTRAINT IF EXISTS track_boundaries_user_id_track_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_track_boundaries_layout
    ON track_boundaries(user_id, track_id) WHERE track_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_track_boundaries_legacy_name
    ON track_boundaries(user_id, track_name) WHERE track_id IS NULL;
