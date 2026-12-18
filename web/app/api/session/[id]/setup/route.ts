import { NextResponse } from "next/server";

import { isSessionId } from "@/lib/proctor/server/ids";
import { sessionSummaries, setupBefore } from "@/lib/proctor/server/queries";
import { guarded } from "@/lib/proctor/server/respond";
import type { SetupResponse } from "@/lib/proctor/setup";

/* The setup this session is compared with (2026-12-18).
 *
 *   GET /api/session/{id}/setup → SetupResponse (lib/proctor/setup.ts)
 *
 * The car setup of the driver's most recent earlier session in the same car,
 * the same layout first. This session's own setup comes with its data
 * (metrics.car_setup); this is the one to set beside it. Reference laps from
 * other drivers have no setup of the driver's to compare, and are refused. */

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
        { error: `Session ${id} is a reference lap, not one of your sessions, so it has no setup history of yours.` },
        { status: 409 },
      );
    }
    const body: SetupResponse = { before: await setupBefore(id) };
    return NextResponse.json(body);
  });
}
