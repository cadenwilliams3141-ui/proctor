-- Phase 3: how long each file takes from the rig to a readable session.
--
-- Measured before anything is made faster (docs/coaching/delta-teardown.md,
-- Phase 3): the slow step has to be known, not guessed.
--
-- Each duration is taken on ONE clock. The service times what it sees:
--   received_at        the upload finished arriving (set on every POST, a
--                      re-send included; uploaded_at keeps the first)
--   parse_started_at   the parse began
--   parsed_at          (001) the parse finished
-- The rig times what only it sees, as durations on its own clock, never as
-- timestamps compared with the server's:
--   rig_timing         {"settle_s", "compress_s", "send_s", "ready_s"}
--                      settle: last write -> the file judged finished (the 5 s
--                              stability wait)
--                      compress: gzip on the rig
--                      send: the POST, start to reply
--                      ready: last write -> the rig saw "done"
-- bytes_file is the .ibt's size; bytes_sent what crossed the network (smaller
-- when the upload was gzip-compressed).
--
-- Idempotent: runs on every boot (render-service/app/db.py).

ALTER TABLE ingest_files ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;
ALTER TABLE ingest_files ADD COLUMN IF NOT EXISTS parse_started_at TIMESTAMPTZ;
ALTER TABLE ingest_files ADD COLUMN IF NOT EXISTS bytes_file BIGINT;
ALTER TABLE ingest_files ADD COLUMN IF NOT EXISTS bytes_sent BIGINT;
ALTER TABLE ingest_files ADD COLUMN IF NOT EXISTS rig_timing JSONB;
