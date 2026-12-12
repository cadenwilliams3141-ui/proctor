-- Proctor schema v5: the driver's own names for corners.
--
-- Runs on every boot like the others, so every statement is idempotent.
--
-- A name belongs to a place on a LAYOUT, not to a session: the parser numbers
-- the corners it detects afresh for every session, so a name is stored against
-- where the corner's apex sits (a lap fraction from the start/finish line) and
-- which way it turns, and is matched back onto each session's own detected
-- corners (web/lib/proctor/cornerNames.ts). Seeded names from public track
-- guides live in the web app (cornerSeeds.ts), not here: this table holds only
-- what the driver typed, which always wins over a seed.
--
-- Keyed by iRacing's track id where the session has one, which is one per
-- layout; by display name for sessions ingested before layouts were recorded,
-- the same split track_boundaries uses (003).
CREATE TABLE IF NOT EXISTS corner_names (
    id          BIGSERIAL PRIMARY KEY,
    user_id     TEXT NOT NULL DEFAULT 'caden',
    track_id    INT,
    track_name  TEXT NOT NULL,
    apex_pct    DOUBLE PRECISION NOT NULL CHECK (apex_pct >= 0 AND apex_pct < 1),
    dir         TEXT CHECK (dir IN ('left', 'right')),
    name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_corner_names_layout ON corner_names(user_id, track_id) WHERE track_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_corner_names_legacy ON corner_names(user_id, track_name) WHERE track_id IS NULL;
