import { NextResponse } from "next/server";

import { PROGRESS_LIMIT, progressFrom, type Progress } from "@/lib/proctor/progress";
import { isSessionId } from "@/lib/proctor/server/ids";
import { progressLaps, sessionSummaries } from "@/lib/proctor/server/queries";
import { guarded } from "@/lib/proctor/server/respond";

/* Your progress here (2026-12-18).
 *
 *   GET /api/session/{id}/progress → Progress (lib/proctor/progress.ts)
 *
 * Each of the driver's own sessions in the same car on the same layout, this
 * one included, by its quickest clean lap, with every clean lap's time for
 * the session's spread. Stored lap times only: no trace leaves the server and
 * nothing is measured again. Reference laps from other drivers are left out. */

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSessionId(id)) {
    return NextResponse.json({ error: `not a session id: ${id}` }, { status: 400 });
  }

  return guarded(async () => {
    const [summary] = await sessionSummaries(id);
    if (!summary) {
      return NextResponse.json({ error: `session ${id} not found` }, { status: 404 });
    }
    if (summary.role === "reference") {
      return NextResponse.json(
        { error: `Session ${id} is a reference lap, not one of your sessions, so it has no progress of yours.` },
        { status: 409 },
      );
    }
    const body: Progress = progressFrom(await progressLaps(id), id, PROGRESS_LIMIT);
    return NextResponse.json(body);
  });
}
