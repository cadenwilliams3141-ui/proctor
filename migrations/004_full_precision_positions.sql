-- Proctor schema v4: lap positions at full precision.
--
-- Runs on every boot like the others, so it is idempotent: guarded on the
-- current column type.
--
-- In a file of its own because it REWRITES lap_traces (see 003's note). If it
-- fails, the service still boots and ingests: a double written to a REAL
-- column is merely rounded, exactly as before.
--
-- POSITIONS. lap_traces.lat_gps / lon_gps were REAL (float4). Near 34 degrees
--    a float4 latitude can only step by 0.42 m, and a longitude past +/-64
--    degrees by 0.70 m east-west at Long Beach and Road Atlanta, so every stored
--    line was rounded to about half a metre. Widened to DOUBLE PRECISION.
--    Guarded on the current type: ALTER ... TYPE rewrites the table, and that
--    must happen once, not on every boot. Rows written before this keep their
--    rounding until the file is re-ingested (uploader/reingest.bat).
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'lap_traces' AND column_name = 'lat_gps' AND udt_name = '_float4'
    ) THEN
        ALTER TABLE lap_traces
            ALTER COLUMN lat_gps TYPE DOUBLE PRECISION[] USING lat_gps::double precision[],
            ALTER COLUMN lon_gps TYPE DOUBLE PRECISION[] USING lon_gps::double precision[];
    END IF;
END $$;

