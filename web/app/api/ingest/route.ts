import { NextResponse } from "next/server";

import { sql } from "@/lib/db";
import { guarded } from "@/lib/proctor/server/respond";
import type { IngestRow } from "@/lib/proctor/types";

/* The ingest queue: everything not yet a readable session, plus the most recent
 * few that are — so the panel shows the watcher working, not only when it
 * breaks.
 *
 * A FAILED ROW ALWAYS CARRIES A REASON. A failure with no detail is worse than
 * no row at all: the driver cannot tell whether to retry the file, re-record
 * it, or leave it alone. Where the ingest service recorded nothing, the row
 * says exactly that rather than showing an empty cell that reads as "no
 * problem". */

export const dynamic = "force-dynamic";

const RECENT_DONE = 5;

/* Phase 3 timing (migration 007) is read through to_jsonb in the query below,
   so this route works before the migration has run: the server's queue and
   parse from its own timestamps, and whatever the rig reported. */

/** Schema statuses are pending|parsing|done|failed; the UI's vocabulary calls
 *  the first one "queued". Anything unrecognised is surfaced as-is rather than
 *  being coerced into a status the file is not in. */
function status(raw: string): IngestRow["status"] {
  if (raw === "pending") return "queued";
  return raw as IngestRow["status"];
}

const num = (v: unknown): number | null => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The steps measured for one file. A step not measured is left out, never 0. */
function rowTiming(r: Record<string, unknown>): IngestRow["timing"] {
  const out: NonNullable<IngestRow["timing"]> = {};
  const q = num(r.queue_s);
  const p = num(r.parse_s);
  if (q != null && q >= 0) out.queue_s = q;
  if (p != null && p >= 0) out.parse_s = p;
  const rig = r.rig_timing && typeof r.rig_timing === "object" ? (r.rig_timing as Record<string, unknown>) : {};
  for (const k of ["settle_s", "compress_s", "send_s", "ready_s"] as const) {
    const v = num(rig[k]);
    if (v != null && v >= 0) out[k] = v;
  }
  return out;
}

export async function GET() {
  return guarded(async () => {
    const rows = await sql`
      (
        SELECT id, filename, status, error_detail, uploaded_at,
               coalesce(to_jsonb(f)->>'role', 'own') AS role, to_jsonb(f)->>'label' AS label,
               extract(epoch FROM (to_jsonb(f)->>'parse_started_at')::timestamptz - (to_jsonb(f)->>'received_at')::timestamptz) AS queue_s,
               extract(epoch FROM f.parsed_at - (to_jsonb(f)->>'parse_started_at')::timestamptz) AS parse_s,
               to_jsonb(f)->'rig_timing' AS rig_timing,
               (to_jsonb(f)->>'bytes_file')::bigint AS bytes_file,
               (to_jsonb(f)->>'bytes_sent')::bigint AS bytes_sent
        FROM ingest_files f WHERE status <> 'done'
        ORDER BY uploaded_at DESC
        LIMIT 25
      )
      UNION ALL
      (
        SELECT id, filename, status, error_detail, uploaded_at,
               coalesce(to_jsonb(f)->>'role', 'own') AS role, to_jsonb(f)->>'label' AS label,
               extract(epoch FROM (to_jsonb(f)->>'parse_started_at')::timestamptz - (to_jsonb(f)->>'received_at')::timestamptz) AS queue_s,
               extract(epoch FROM f.parsed_at - (to_jsonb(f)->>'parse_started_at')::timestamptz) AS parse_s,
               to_jsonb(f)->'rig_timing' AS rig_timing,
               (to_jsonb(f)->>'bytes_file')::bigint AS bytes_file,
               (to_jsonb(f)->>'bytes_sent')::bigint AS bytes_sent
        FROM ingest_files f WHERE status = 'done'
        ORDER BY uploaded_at DESC
        LIMIT ${RECENT_DONE}
      )
    `;

    const files: IngestRow[] = (rows as unknown as IngestRow[])
      .map((f) => ({
        id: Number(f.id),
        filename: f.filename,
        status: status(String(f.status)),
        error_detail:
          String(f.status) === "failed" && !f.error_detail
            ? "This file failed, but the ingest service recorded no reason for it. The file is on the server; the parser's error was lost."
            : f.error_detail,
        uploaded_at: f.uploaded_at,
        role: f.role === "reference" ? ("reference" as const) : ("own" as const),
        label: f.label ?? null,
        timing: rowTiming(f as unknown as Record<string, unknown>),
        bytes_file: num((f as unknown as Record<string, unknown>).bytes_file),
        bytes_sent: num((f as unknown as Record<string, unknown>).bytes_sent),
      }))
      // Newest first across both halves of the union. Sorted on the parsed
      // timestamp: the driver treats "pending" as "the file I just drove", and
      // a done row from last week must not land above it.
      .sort((a, b) => +new Date(b.uploaded_at) - +new Date(a.uploaded_at));

    return NextResponse.json(files);
  });
}
