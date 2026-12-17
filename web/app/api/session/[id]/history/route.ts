import { NextResponse } from "next/server";

import { lapLengthM } from "@/lib/proctor/card";
import { lapTimesByCorner } from "@/lib/proctor/consistency";
import { readCornerMarks, spreadSessions, type CornerHistory, type HistoryLap } from "@/lib/proctor/history";
import { isSessionId } from "@/lib/proctor/server/ids";
import { guarded } from "@/lib/proctor/server/respond";
import {
  COMPARE_LIMIT,
  bestCleanLap,
  cleanLapClocks,
  cleanLapCounts,
  compareOptions,
  cornerMetrics,
  historyKey,
  historyTraces,
  sessionSummaries,
} from "@/lib/proctor/server/queries";
import { cornersFrom, mapFrom } from "@/lib/proctor/server/shape";
import type { MetricPayloads } from "@/lib/proctor/types";

/* Each corner across the driver's sessions (2026-12-14).
 *
 *   GET /api/session/{id}/history → CornerHistory (lib/proctor/history.ts)
 *
 * Every one of the driver's own sessions in the same car on the same layout
 * (the match compareOptions enforces on every read), each by its quickest
 * clean lap, read through THIS session's corners and metre scale, so every
 * row is the same stretch of road measured the same way. Reference laps from
 * other drivers are left out: this is the driver against themselves. Only the
 * numbers travel; no trace leaves the server.
 *
 * Each session also carries every clean lap's time through each corner, for
 * how widely its laps spread (consistency.ts): the open session's and then the
 * newest, up to SPREAD_LAP_LIMIT laps in all (history.spreadSessions). */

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
        { error: `Session ${id} is a reference lap, not one of your sessions, so it has no history of yours.` },
        { status: 409 },
      );
    }

    const [mine, others, metrics] = await Promise.all([bestCleanLap(id), compareOptions(id), cornerMetrics(id)]);
    const rows = [...(mine ? [mine] : []), ...others.filter((r) => r.kind === "own")];
    const traces = await historyTraces(rows);

    // This session's grid, corners and metre scale; its quickest clean lap
    // sets the scale, as it does on the report card.
    const base = (mine && traces.get(historyKey(mine.session_id, mine.lap_number))) ?? traces.values().next().value;
    const n = base?.speed.length ?? 0;
    const corners = cornersFrom(metrics as MetricPayloads, mapFrom(metrics as MetricPayloads, n));
    const len = base ? lapLengthM(base, summary.track_length_km ?? null) : null;
    const mps = len == null || n === 0 ? null : len / n;

    const laps: HistoryLap[] = rows.flatMap((r) => {
      const t = traces.get(historyKey(r.session_id, r.lap_number));
      // A lap on another grid cannot be read through these corners.
      if (!t || t.speed.length !== n) return [];
      return [
        {
          session_id: r.session_id,
          recorded_at: r.recorded_at,
          session_type: r.session_type,
          lap_number: r.lap_number,
          lap_time_s: r.lap_time_s,
          open: r.session_id === id,
          clock: t.elapsed_s ? "measured" : "rebuilt",
          corners: readCornerMarks(corners, t, mps),
        },
      ];
    });
    laps.sort(
      (a, b) =>
        (a.recorded_at ?? "").localeCompare(b.recorded_at ?? "") || Number(a.session_id) - Number(b.session_id),
    );
    // Every clean lap of the sessions that fit, through the same corners.
    const counts = await cleanLapCounts(laps.map((l) => l.session_id));
    const pick = spreadSessions(laps, counts);
    const clocks = await cleanLapClocks(pick.ids);
    for (const lap of laps) {
      if (!pick.ids.includes(lap.session_id)) continue;
      // A lap on another grid, or one whose clock can be read neither from a
      // stored clock nor from its path, is left out rather than read worse.
      const mine = clocks
        .filter((c) => c.session_id === lap.session_id)
        .map((c) => c.trace)
        .filter((t) => t.speed.length === n && (t.elapsed_s != null || t.lat_gps.length === n));
      lap.times = lapTimesByCorner(corners, mine);
    }

    const body: CornerHistory = {
      laps,
      capped: others.length >= COMPARE_LIMIT,
      metres: mps != null,
      spreadCapped: pick.capped,
    };
    return NextResponse.json(body);
  });
}
