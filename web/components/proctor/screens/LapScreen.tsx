"use client";

/* The Lap screen: panels the driver arranges (2026-12-12).
 *
 * This is the 2026-12 redesign's one analysis screen (docs/redesign). Its parts
 * are the report card (how far off the lap was and where the gap went), the map
 * (where on the track), the five tabs (each pillar, one corner at a time), the
 * whole lap as traces, the lap list and, if wanted, the 3D car. They used to be
 * one fixed page that scrolled; now each is a panel on a grid
 * (components/proctor/shell/Workspace.tsx), with "Track first" and "Traces
 * first" as the two starting layouts.
 *
 * The card is computed here, once per lap pair, and handed down: the card, the
 * map's corner chips and the tabs all read the same corner phases, so no two
 * of them can disagree about a corner. */

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Info } from "lucide-react";

import Consistency from "@/components/proctor/lap/Consistency";
import CornerHistory from "@/components/proctor/lap/CornerHistory";
import SinceLast from "@/components/proctor/lap/SinceLast";
import LapList, { excludedReason, shortTag } from "@/components/proctor/lap/LapList";
import LapMap from "@/components/proctor/lap/LapMap";
import LapTraces from "@/components/proctor/lap/LapTraces";
import PillarTabs from "@/components/proctor/lap/PillarTabs";
import ReportCard from "@/components/proctor/lap/ReportCard";
import TrackPanel from "@/components/proctor/lap/TrackPanel";
import Workspace, { useWorkspace } from "@/components/proctor/shell/Workspace";
import NotDrawable from "@/components/proctor/ui/NotDrawable";
import { buildCard, type Pillar } from "@/lib/proctor/card";
import type { PickTarget } from "@/lib/proctor/carPicker";
import { CH, dim } from "@/lib/proctor/channels";
import { coarsest } from "@/lib/proctor/line";
import { leftOutNotes } from "@/lib/proctor/opening";
import { LAP_TABS } from "@/lib/proctor/screens";
import { adjacentApex, cornerAt, stepCursor } from "@/lib/proctor/scrub";
import { pickCorner, useProctor } from "@/lib/proctor/store";
import { readStretch, type Stretch } from "@/lib/proctor/stretch";
import type { Trace } from "@/lib/proctor/types";
import type { PanelId } from "@/lib/proctor/workspace";

/* The car. three.js comes with it, so it loads only on the client, only into
   a bundle of its own, and only when its panel is open. */
const CarPicker = dynamic(() => import("@/components/proctor/lap/CarPicker"), {
  ssr: false,
  loading: () => <div style={{ flex: 1 }} />,
});

/** The lap list's short tags, in words, for a button that stands alone. */
const TAG_WORDS: Record<string, string> = { part: "partial", out: "out lap", flag: "flagged", excl: "left out" };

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
    idealJoined,
    limits,
    limitsMissing,
    opening,
  } = useProctor();
  const { reveal } = useWorkspace();
  // A tab button pointed at, lit on the car when the Car panel is open.
  const [hint, setHint] = useState<PickTarget | null>(null);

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
      slipsComplete: bundle.slipsComplete !== false,
      slipsCompleteA: againstLap ? againstLap.slips_complete !== false : undefined,
    });
  }, [bundle, traceA, traceB, traceOwn, cleanLaps, whoA, againstLap, lineResolution]);

  /* The highlighted stretch, read against lap A the card's way. It follows
     a change of lap: the same stretch, read for the new pair. */
  const joins = againstLap?.kind === "ideal" && idealJoined ? idealJoined.seams : [];
  const stretchRead = useMemo(() => {
    if (!state.stretch || !bundle || !traceA || !traceB || !whoA || !card) return null;
    return readStretch({
      stretch: state.stretch,
      a: traceA,
      b: traceB,
      corners: bundle.corners,
      events: bundle.events,
      eventsA: againstLap ? againstLap.events : undefined,
      metresPerSample: card.metresPerSample,
      who: whoA,
      joins,
      lineWindow: card.lineWindow,
      slipsComplete: card.slipsComplete,
      slipsCompleteA: card.slipsCompleteA,
    });
    // `joins` is derived from againstLap and idealJoined, both listed.
  }, [state.stretch, bundle, traceA, traceB, whoA, card, againstLap, idealJoined]);

  /* Either slot takes any lap with a trace, including ones left out of every
     automatic comparison. A left-out lap in a comparison must never pass for
     a clean one, so it is said above everything else. */
  const flagged = useMemo(() => {
    if (!bundle) return [];
    // Lap A from outside the session is not one of this session's laps.
    return [againstLap ? null : state.lapA, state.lapB].flatMap((number) => {
      const lap = bundle.laps.find((l) => l.lap_number === number);
      const reason = lap ? excludedReason(lap) : null;
      return lap && reason ? [{ number: lap.lap_number, reason }] : [];
    });
  }, [bundle, state.lapA, state.lapB, againstLap]);

  /* The keyboard moves the shared cursor: arrows by a sample (shift: ten),
     [ and ] to the apex before or after it, and 1 to 5 pick a tab (bringing
     the tabs back if they were closed). Read through a ref so the listener is
     attached once, not once per cursor move. */
  const live = useRef({ cursor: state.cursor, corners: bundle?.corners ?? [], n: traceA?.speed.length ?? 0, stretch: state.stretch, reveal });
  live.current = { cursor: state.cursor, corners: bundle?.corners ?? [], n: traceA?.speed.length ?? 0, stretch: state.stretch, reveal };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const { cursor, corners, n } = live.current;
      if (n === 0) return;
      if (e.key === "Escape") {
        // Only when there is something to let go of: Esc belongs to popovers first.
        if (live.current.stretch) dispatch({ t: "stretch", stretch: null });
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const by = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1);
        dispatch({ t: "cursor", cursor: stepCursor(cursor, n, by) });
        e.preventDefault();
      } else if (e.key === "[" || e.key === "]") {
        const c = adjacentApex(corners, cursor, e.key === "]" ? 1 : -1);
        if (c) dispatch(pickCorner(corners, c.id));
        e.preventDefault();
      } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= LAP_TABS.length) {
        dispatch({ t: "tab", tab: LAP_TABS[Number(e.key) - 1] });
        live.current.reveal("tabs");
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch]);

  if (readiness.state !== "ready" || !bundle || !traceA || !traceB || !card) {
    /* One complete lap: the other laps with a stored trace (out laps, partial
       laps) can still be put against it, each named for what it is. */
    const others =
      readiness.state === "no-comparison" && bundle
        ? bundle.laps.filter((l) => l.lap_number !== state.lapA && bundle.traces[l.lap_number] != null)
        : [];
    return (
      <NotDrawable readiness={bundle ? readiness : { state: "loading" }}>
        {others.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: "var(--space-4)" }}>
            <span style={{ fontSize: 12, color: dim(52), marginRight: 2 }}>Compare it with</span>
            {others.map((l) => (
              <button
                key={l.lap_number}
                type="button"
                className="btn btn-secondary"
                title={excludedReason(l) ?? undefined}
                onClick={() => dispatch({ t: "lapB", lap: l.lap_number })}
                style={{ fontSize: 12, padding: "3px 10px" }}
              >
                lap {l.lap_number} · {TAG_WORDS[shortTag(l)] ?? shortTag(l)}
              </button>
            ))}
          </div>
        )}
      </NotDrawable>
    );
  }

  /* A card line opens its tab on its corner. The tabs may be closed or
     behind a panel filling the screen, so they are brought back first. */
  const onLine = (pillar: Pillar, cornerId: number | null) => {
    const at = bundle.corners.find((c) => c.id === cornerId)?.apex_pct;
    dispatch({ t: "tab", tab: pillar, corner: cornerId ?? undefined, at });
    reveal("tabs");
  };
  const lapBTime = bundle.laps.find((l) => l.lap_number === card.lapB)?.lap_time_s ?? traceB.lap_time_s;
  const nameB = whoB?.mid ?? `lap ${card.lapB}`;
  const lapLengthM = card.metresPerSample != null ? card.metresPerSample * traceA.speed.length : null;
  const pick = (id: number) => dispatch(pickCorner(bundle.corners, id));
  const scrub = (pct: number) => dispatch({ t: "cursor", cursor: pct });
  /* Letting go inside a corner opens that corner in the tabs, so they follow
     where the driver went looking. */
  const setStretch = (s: Stretch | null) => dispatch({ t: "stretch", stretch: s });
  const scrubEnd = (pct: number) => {
    const c = cornerAt(bundle.corners, pct, traceA.speed.length);
    if (c && c.id !== selectedCornerId) dispatch({ t: "corner", id: c.id });
  };

  const panel = (id: PanelId): React.ReactNode => {
    switch (id) {
      case "map":
        return (
          <LapMap
            x={bundle.map.x_m}
            y={bundle.map.y_m}
            corners={bundle.corners}
            reads={card.corners}
            traceA={traceA}
            traceB={traceB}
            selected={selectedCornerId}
            onPick={pick}
            nameA={nameA}
            nameB={nameB}
            cursor={state.cursor}
            onScrub={scrub}
            onScrubEnd={scrubEnd}
            lapLengthM={lapLengthM}
            stretch={state.stretch}
          />
        );
      case "road":
        return <TrackPanel />;
      case "card":
        return (
          <ReportCard
            card={card}
            lapBTime={lapBTime}
            nameA={nameA}
            cleanCount={cleanLaps.length}
            onLine={onLine}
            activePillar={state.tab}
            limits={limits}
            limitsMissing={limitsMissing}
          />
        );
      case "tabs":
        return <PillarTabs card={card} a={traceA} b={traceB} onHint={setHint} />;
      case "traces":
        return (
          <LapTraces
            a={traceA}
            b={traceB}
            corners={bundle.corners}
            selected={selectedCornerId}
            onPick={pick}
            cursor={state.cursor}
            onScrub={scrub}
            onScrubEnd={scrubEnd}
            joins={joins}
            metresPerSample={card.metresPerSample}
            nameA={nameA}
            nameB={nameB}
            stretch={state.stretch}
            stretchRead={stretchRead}
            onStretch={setStretch}
            limitsSpeed={limits?.speed ?? null}
          />
        );
      case "laps":
        return <LapList />;
      case "car":
        return <CarPicker card={card} hint={hint} fill />;
      case "history":
        return <CornerHistory />;
      case "consistency":
        return <Consistency metresPerSample={card.metresPerSample} />;
      case "since":
        return <SinceLast />;
    }
  };

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
      {leftOutNotes(flagged, opening).map((note) => (
        <div
          key={note.lead}
          style={{
            flex: "none",
            display: "flex",
            gap: 9,
            alignItems: "center",
            margin: "10px 10px 0",
            padding: "7px 11px",
            borderRadius: "var(--radius-sm)",
            background: "rgba(224,183,106,.09)",
            boxShadow: "inset 0 0 0 1px rgba(224,183,106,.26)",
            fontSize: 12,
            color: dim(72),
          }}
        >
          <Info size={13} strokeWidth={2} color={CH.warn} style={{ flex: "none" }} />
          <span>
            <strong style={{ fontWeight: 500, color: CH.warn }}>{note.lead}</strong>: {note.text}
          </span>
        </div>
      ))}
      <Workspace render={panel} />
    </div>
  );
}
