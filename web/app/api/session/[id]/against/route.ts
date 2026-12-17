import { NextResponse } from "next/server";

import { isLapNumber, isSessionId } from "@/lib/proctor/server/ids";
import { guarded } from "@/lib/proctor/server/respond";
import { againstLapRow, againstMetrics, compareOptions, traces } from "@/lib/proctor/server/queries";
import { eventsFrom, slipCountsComplete, tractionFrom } from "@/lib/proctor/server/shape";
import type { AgainstLap, AgainstOption, MetricPayloads } from "@/lib/proctor/types";

/* What lap A can be, from outside the open session (Phase 2).
 *
 *   GET /api/session/{id}/against
 *     → { options }: every reference lap added for this car and layout (each
 *       reference session's fastest clean lap), and the driver's own fastest
 *       clean lap from any OTHER session in the same car on the same layout.
 *
 *   GET /api/session/{id}/against?session={other}&lap={n}
 *     → one such lap with what the views need to draw it: its trace, its
 *       lockups and wheelspin, its grip use, its position resolution.
 *
 * The same-car-same-layout rule is enforced in the query on every read, not
 * trusted from the list: a URL naming any other session's lap is refused, with
 * the reason. Nothing here is graded or ranked — that stays with the driver's
 * own laps of the open session (lib/proctor/card.ts). */

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSessionId(id)) {
    return NextResponse.json({ error: `not a session id: ${id}` }, { status: 400 });
  }
  const q = new URL(req.url).searchParams;
  const other = q.get("session");
  const lapRaw = q.get("lap");

  return guarded(async () => {
    if (other == null && lapRaw == null) {
      const rows = await compareOptions(id);
      // The driver's own: only the quickest from another session. References:
      // every one, since each is a different driver or a different outing.
      const own = rows.filter((r) => r.kind === "own").slice(0, 1);
      const refs = rows.filter((r) => r.kind === "reference");
      const options: AgainstOption[] = [...own, ...refs];
      return NextResponse.json({ options });
    }

    if (!isSessionId(other) || !isLapNumber(lapRaw)) {
      return NextResponse.json({ error: "pass ?session=<id>&lap=<lap number>" }, { status: 400 });
    }
    const row = await againstLapRow(id, other, Number(lapRaw));
    if (!row) {
      return NextResponse.json(
        {
          error: `Lap ${lapRaw} of session ${other} can't be compared with session ${id}: a lap is only put beside yours when it is the same car on the same layout, and this one is not (or does not exist).`,
        },
        { status: 404 },
      );
    }
    const [trace] = await traces(other, [row.lap_number]);
    if (!trace) {
      return NextResponse.json(
        { error: `Lap ${row.lap_number} of that session has no stored trace, so there is nothing to draw.` },
        { status: 404 },
      );
    }
    const metrics = (await againstMetrics(other)) as MetricPayloads;
    const used = tractionFrom(metrics).laps[row.lap_number];
    const pr = (metrics.track_map as Record<string, unknown> | undefined)?.position_resolution;
    const lap: AgainstLap = {
      ...row,
      trace,
      events: eventsFrom(metrics).filter((e) => e.lap_number === row.lap_number),
      slips_complete: slipCountsComplete(metrics),
      traction_used: Number.isFinite(used) ? used : null,
      position_metrics: pr ? { track_map: { position_resolution: pr } } : {},
    };
    return NextResponse.json(lap);
  });
}
