import { NextResponse } from "next/server";

import { cleanName, samePlace } from "@/lib/proctor/cornerNames";
import { nameSessionCorners } from "@/lib/proctor/server/cornerNaming";
import {
  cornerMetrics,
  deleteCornerName,
  insertCornerName,
  layoutNameRows,
  sessionLayout,
  updateCornerName,
} from "@/lib/proctor/server/queries";
import { isSessionId } from "@/lib/proctor/server/ids";
import { guarded } from "@/lib/proctor/server/respond";
import { cornersFrom, mapFrom } from "@/lib/proctor/server/shape";
import type { MetricPayloads } from "@/lib/proctor/types";

/* Name a corner, or clear the driver's name for it.
 *
 * The only route in the web app that writes. The app has no login, so this is
 * as open as the ingest endpoint on Render already is; what it accepts is kept
 * small on purpose: one short name, at one place on one session's layout. The
 * layout comes from the session row, never from the request, so a request can
 * only ever name corners on a track that session was driven on.
 *
 * Body: { session_id, apex_pct, dir, name }. An empty name removes the
 * driver's name there, and the seeded name (if any) shows again. Answers with
 * the session's corners as a reload would name them. */

export const dynamic = "force-dynamic";

/** Names per layout. Far more than any circuit has corners. */
const MAX_PER_LAYOUT = 120;

export async function POST(req: Request) {
  return guarded(async () => {
    const text = await req.text();
    if (text.length > 2000) return bad("request too large");
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return bad("not JSON");
    }

    const sessionId = String(body.session_id ?? "");
    if (!isSessionId(sessionId)) return bad("session_id must be a session number");
    const apex = Number(body.apex_pct);
    if (!Number.isFinite(apex) || apex < 0 || apex >= 1) return bad("apex_pct must be a lap fraction in [0, 1)");
    const dir = body.dir === "left" || body.dir === "right" ? body.dir : null;
    const name = cleanName(body.name);

    const layout = await sessionLayout(sessionId);
    if (!layout) return NextResponse.json({ error: `session ${sessionId} not found` }, { status: 404 });
    if (!layout.track_name && layout.track_id == null) return bad("this session does not say which track it was");
    if (layout.role !== "own") return bad("corners are named from one of your own sessions, not a reference lap");

    let existing;
    try {
      existing = await layoutNameRows(layout);
    } catch (e) {
      return NextResponse.json(
        {
          error:
            "corner names are not stored yet: the database has not been given its corner_names table (migration 005 runs when the ingest service next starts).",
          detail: e instanceof Error ? e.message : String(e),
        },
        { status: 503 },
      );
    }
    const here = existing
      .filter((r) => samePlace(r.apex_pct, apex) && (r.dir == null || dir == null || r.dir === dir))
      .sort((p, q) => Math.abs(p.apex_pct - apex) - Math.abs(q.apex_pct - apex))[0];

    if (!name) {
      if (here) await deleteCornerName(here.id);
    } else if (here) {
      await updateCornerName(here.id, apex, dir, name);
    } else {
      if (existing.length >= MAX_PER_LAYOUT) return bad("this track already has as many corner names as it can hold");
      await insertCornerName(layout, apex, dir, name);
    }

    const metrics = (await cornerMetrics(sessionId)) as MetricPayloads;
    const map = mapFrom(metrics, 0);
    const corners = await nameSessionCorners(sessionId, layout.track_name, cornersFrom(metrics, map), map);
    return NextResponse.json({ corners });
  });
}

function bad(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}
