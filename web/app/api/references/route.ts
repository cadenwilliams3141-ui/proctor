import { NextResponse } from "next/server";

import { guarded } from "@/lib/proctor/server/respond";
import { referenceSummaries } from "@/lib/proctor/server/queries";
import type { SessionRow } from "@/lib/proctor/types";

/* Reference laps the driver has added: other drivers' laps, kept only to
 * compare against. Listed apart from the driver's own sessions, never mixed
 * into them. Named by the label the driver typed, never by the name in the
 * file. Empty on a database that has not run migration 006. */

export const dynamic = "force-dynamic";

export async function GET() {
  return guarded(async () => {
    const rows = await referenceSummaries();
    const refs: SessionRow[] = rows.map((r) => ({ ...r, pace: [] }));
    return NextResponse.json(refs);
  });
}
