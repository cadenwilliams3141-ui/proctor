"use client";

/* The Lap screen: the report card beside the map, the five tabs below.
 *
 * This is the 2026-12 redesign's one analysis screen (docs/redesign). It reads
 * top to bottom as a coach would talk: how far off the lap was and where the
 * gap went (card), where on the track (map), then each pillar in turn (tabs).
 * The card is computed here, once per lap pair, and handed down: the card, the
 * map's corner chips and the tabs all read the same corner phases, so no two
 * of them can disagree about a corner. */

import { useEffect, useMemo, useRef } from "react";
import { Info } from "lucide-react";

import LapMap from "@/components/proctor/lap/LapMap";
import PillarTabs from "@/components/proctor/lap/PillarTabs";
import ReportCard from "@/components/proctor/lap/ReportCard";
import { excludedReason } from "@/components/proctor/shell/LapRail";
import NotDrawable from "@/components/proctor/ui/NotDrawable";
import { buildCard, type Pillar } from "@/lib/proctor/card";
import { CH, dim } from "@/lib/proctor/channels";
import { coarsest } from "@/lib/proctor/line";
import { adjacentApex, cornerAt, stepCursor } from "@/lib/proctor/scrub";
import { pickCorner, useProctor } from "@/lib/proctor/store";
import type { Trace } from "@/lib/proctor/types";

export default function LapScreen() {
  const {
    bundle,
    state,
    dispatch,
    traceA,
    traceB,
    traceOwn,
    readiness,
    cleanLaps,
    selectedCornerId,
    whoA,
    whoB,
    againstLap,
    lineResolution,
  } = useProctor();

  const nameA = whoA?.mid ?? "lap A";

  const card = useMemo(() => {
    if (!bundle || !traceA || !traceB || !whoA) return null;
    const clean = cleanLaps.map((n) => bundle.traces[n]).filter((t): t is Trace => t != null);
    return buildCard({
      corners: bundle.corners,
      a: traceA,
      b: traceB,
      clean,
      events: bundle.events,
      trackLengthKm: bundle.session.track_length_km,
      who: whoA,
      // Grades and the ideal lap stay the driver's own, whatever lap A is.
      own: traceOwn ?? undefined,
      eventsA: againstLap ? againstLap.events : undefined,
      positionResolutionM: coarsest(lineResolution),
    });
  }, [bundle, traceA, traceB, traceOwn, cleanLaps, whoA, againstLap, lineResolution]);

  /* Either slot takes any lap with a trace, including ones left out of every
     automatic comparison. A left-out lap in a comparison must never pass for
     a clean one, so it is said above everything else. */
  const flagged = useMemo(() => {
    if (!bundle) return [];
    // Lap A from outside the session is not one of this session's laps.
    return [againstLap ? null : state.lapA, state.lapB].flatMap((number) => {
      const lap = bundle.laps.find((l) => l.lap_number === number);
      const reason = lap ? excludedReason(lap) : null;
      return reason ? [{ number, reason }] : [];
    });
  }, [bundle, state.lapA, state.lapB, againstLap]);

  /* The keyboard moves the shared cursor: arrows by a sample (shift: ten),
     [ and ] to the apex before or after it. Read through a ref so the
     listener is attached once, not once per cursor move. */
  const live = useRef({ cursor: state.cursor, corners: bundle?.corners ?? [], n: traceA?.speed.length ?? 0 });
  live.current = { cursor: state.cursor, corners: bundle?.corners ?? [], n: traceA?.speed.length ?? 0 };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const { cursor, corners, n } = live.current;
      if (n === 0) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const by = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1);
        dispatch({ t: "cursor", cursor: stepCursor(cursor, n, by) });
        e.preventDefault();
      } else if (e.key === "[" || e.key === "]") {
        const c = adjacentApex(corners, cursor, e.key === "]" ? 1 : -1);
        if (c) dispatch(pickCorner(corners, c.id));
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch]);

  if (readiness.state !== "ready" || !bundle || !traceA || !traceB || !card) {
    return <NotDrawable readiness={bundle ? readiness : { state: "loading" }} />;
  }

  const onLine = (pillar: Pillar, cornerId: number | null) => {
    const at = bundle.corners.find((c) => c.id === cornerId)?.apex_pct;
    dispatch({ t: "tab", tab: pillar, corner: cornerId ?? undefined, at });
    document.getElementById("pillars")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const lapBTime = bundle.laps.find((l) => l.lap_number === card.lapB)?.lap_time_s ?? traceB.lap_time_s;

  return (
    <div className="scrollpane" style={{ flex: 1, minHeight: 0 }}>
      <div style={{ maxWidth: 1360, margin: "0 auto", padding: "16px var(--space-6) 28px", display: "flex", flexDirection: "column", gap: 14 }}>
        {flagged.map((f) => (
          <div
            key={f.number}
            style={{
              display: "flex",
              gap: 9,
              alignItems: "center",
              padding: "8px 11px",
              borderRadius: "var(--radius-sm)",
              background: "rgba(224,183,106,.09)",
              boxShadow: "inset 0 0 0 1px rgba(224,183,106,.26)",
              fontSize: 12,
              color: dim(72),
            }}
          >
            <Info size={13} strokeWidth={2} color={CH.warn} style={{ flex: "none" }} />
            <span>
              <strong style={{ fontWeight: 500, color: CH.warn }}>Lap {f.number} is a left-out lap</strong>: {f.reason}.
              It is compared because you picked it, and stays out of your best lap and grades.
            </span>
          </div>
        ))}

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.08fr) minmax(0, 1fr)", gap: 14, alignItems: "start" }}>
          <ReportCard
            card={card}
            lapBTime={lapBTime}
            nameA={nameA}
            cleanCount={cleanLaps.length}
            onLine={onLine}
            activePillar={state.tab}
          />
          <LapMap
            x={bundle.map.x_m}
            y={bundle.map.y_m}
            corners={bundle.corners}
            reads={card.corners}
            traceA={traceA}
            traceB={traceB}
            selected={selectedCornerId}
            onPick={(id) => dispatch(pickCorner(bundle.corners, id))}
            nameA={nameA}
            nameB={whoB?.mid ?? `lap ${card.lapB}`}
            cursor={state.cursor}
            onScrub={(pct) => dispatch({ t: "cursor", cursor: pct })}
            /* Letting go inside a corner opens that corner below, so the
               traces follow where the driver went looking. */
            onScrubEnd={(pct) => {
              const c = cornerAt(bundle.corners, pct, traceA.speed.length);
              if (c && c.id !== selectedCornerId) dispatch({ t: "corner", id: c.id });
            }}
            lapLengthM={card.metresPerSample != null ? card.metresPerSample * traceA.speed.length : null}
          />
        </div>

        <div id="pillars" style={{ scrollMarginTop: 12 }}>
          <PillarTabs card={card} a={traceA} b={traceB} />
        </div>
      </div>
    </div>
  );
}
