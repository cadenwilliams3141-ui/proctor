-- Proctor schema v6: reference laps from other drivers.
--
-- Runs on every boot like the others, so every statement is idempotent: an
-- ADD COLUMN IF NOT EXISTS carries its CHECK with it, and both are skipped
-- together once the column is there.
--
-- A reference is a file the driver adds that is NOT their own driving: another
-- driver's lap in the same car on the same layout, kept to compare against
-- (docs/coaching/delta-teardown.md, Phase 2). It is stored exactly like a
-- session, so every view can read it the same way, and is told apart by
-- `role`:
--
--   own        the driver's own session. Everything that ranks, grades, counts
--              progress or lists "your sessions" reads only these.
--   reference  someone else's. Shown only as a lap to compare against, named by
--              the label the driver typed when adding it, never graded.
--
-- The label is what the driver typed ("Alex", "Coach"), not the iRacing name in
-- the file: the app has no login, so whatever is stored here can be read by
-- anyone with the link. The file's own driver name stays in driver_name, which
-- no route selects.
--
-- The role is decided when the file is uploaded, so it lives on ingest_files
-- too: re-processing a file (force) keeps what it was uploaded as.
ALTER TABLE ingest_files ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'own'
    CHECK (role IN ('own', 'reference'));
ALTER TABLE ingest_files ADD COLUMN IF NOT EXISTS label TEXT
    CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 24);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'own'
    CHECK (role IN ('own', 'reference'));
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS reference_label TEXT
    CHECK (reference_label IS NULL OR char_length(reference_label) BETWEEN 1 AND 24);

-- "What can this session be compared against" looks up the same layout and car.
CREATE INDEX IF NOT EXISTS idx_sessions_role_layout_car ON sessions(user_id, role, track_id, car_id);
