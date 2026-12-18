"use client";

/* The Lap screen: an overview of panels the driver arranges (2026-12-12), and
 * a page per pillar (2026-12-18).
 *
 * This is the 2026-12 redesign's one analysis screen (docs/redesign). The
 * overview's parts are the report card (how far off the lap was and where the
 * gap went), the map (where on the track), the whole lap as traces, the lap
 * list and, if wanted, the 3D car, the Corner by corner tabs and the rest of
 * the Panels menu. Each is a panel on a grid
 * (components/proctor/shell/Workspace.tsx), with "Lap review", "Inputs",
 * "Road and line" and "Progress" as the starting layouts.
 *
 * Braking, Steering, Throttle, Line and Grip each have a page of their own
 * (components/proctor/lap/TracePage.tsx): MoTeC-style traces built on that
 * pillar's input, opened from the page bar, the keys 1 to 5, or a line of
 * the report card, which opens its page zoomed on its corner. Analysis
 * (lap/AnalysisPage.tsx, key 6) colours the map by any channel.
 *
 * The card is computed here, once per lap pair, and handed down: the card, the
 * map's corner chips and the pages all read the same corner phases, so no two
 * of them can disagree about a corner. */

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronLeft, ChevronRight, FileDown, Info, X } from "lucide-react";

import Consistency from "@/components/proctor/lap/Consistency";
import ExportSheet from "@/components/proctor/lap/ExportSheet";
import CornerHistory from "@/components/proctor/lap/CornerHistory";
import Progress from "@/components/proctor/lap/Progress";
import SetupSheet from "@/components/proctor/lap/SetupSheet";
import SinceLast from "@/components/proctor/lap/SinceLast";
import LapList, { excludedReason, shortTag } from "@/components/proctor/lap/LapList";
import LapMap from "@/components/proctor/lap/LapMap";
import LapTraces from "@/components/proctor/lap/LapTraces";
import PillarTabs from "@/components/proctor/lap/PillarTabs";
import ReportCard, { GradeChip, PILLAR_LABEL } from "@/components/proctor/lap/ReportCard";
import TracePage from "@/components/proctor/lap/TracePage";
import AnalysisPage from "@/components/proctor/lap/AnalysisPage";
import TrackPanel from "@/components/proctor/lap/TrackPanel";
import Workspace from "@/components/proctor/shell/Workspace";
import NotDrawable from "@/components/proctor/ui/NotDrawable";
import { buildCard, type Grade, type Pillar } from "@/lib/proctor/card";
import type { PickTarget } from "@/lib/proctor/carPicker";
import { CH, dim, tint } from "@/lib/proctor/channels";
import type { View } from "@/lib/proctor/lapTraces";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { cornerFocus, costlyCorners, mapWindow, stepFocus } from "@/lib/proctor/focus";
import { coarsest } from "@/lib/proctor/line";
import { leftOutNotes } from "@/lib/proctor/opening";
import { LAP_PAGES, LAP_TABS, isLapTab, type LapPage } from "@/lib/proctor/screens";
import { cornerAt, stepCursor } from "@/lib/proctor/scrub";
import { focusCorner, useProctor } from "@/lib/proctor/store";
import { readStretch, type Stretch } from "@/lib/proctor/stretch";
import { cornerView } from "@/lib/proctor/traceChannels";
import type { Corner, Trace } from "@/lib/proctor/types";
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
  // A tab button pointed at, lit on the car when the Car panel is open.
  const [hint, setHint] = useState<PickTarget | null>(null);
  /* The pages' zoom, a pair of lap fractions. Kept here so it carries from
     page to page: a corner looked at on Braking is still on screen on
     Throttle. A new session starts on the whole lap. */
  const [view, setView] = useState<View>([0, 1]);
  // Every clean lap at the focused corner, on the pages (2026-12-18). Off
  // until asked for: twenty-odd lines under A and B are a lot to meet unasked.
  const [allLaps, setAllLaps] = useState(false);
  // The printable report and CSV files (ExportSheet), open or not.
  const [exporting, setExporting] = useState(false);
  const sessionKey = bundle?.session.id;
  useEffect(() => setView([0, 1]), [sessionKey]);
  /* Corner focus (2026-12-18): the pages zoom to the focused corner, and back
     out to the whole lap when it is let go. */
  const focused = bundle?.corners.find((c) => c.id === state.focus) ?? null;
  useEffect(() => {
    setView(focused ? cornerView(focused) : [0, 1]);
    // The corner's id is what changes; its geometry is the session's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused?.id, sessionKey]);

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

  /* The keyboard: [ and ] focus the corner before or after (from the whole
     lap, the one before or after the cursor), Esc lets it go. With a corner
     focused the arrows step corner to corner, and shift-arrows move the
     cursor a sample; on the whole lap the arrows move the cursor a sample
     (shift: ten). 0 is the overview, 1 to 5 the pillars' pages, 6 Analysis. Read
     through a ref so the listener is attached once, not once per cursor move. */
  const live = useRef({ cursor: state.cursor, corners: bundle?.corners ?? [], n: traceA?.speed.length ?? 0, stretch: state.stretch, focus: state.focus });
  live.current = { cursor: state.cursor, corners: bundle?.corners ?? [], n: traceA?.speed.length ?? 0, stretch: state.stretch, focus: state.focus };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const { cursor, corners, n, focus } = live.current;
      if (n === 0) return;
      if (e.key === "Escape") {
        // Only when there is something to let go of: Esc belongs to popovers
        // first. A highlighted stretch goes before the focused corner.
        if (live.current.stretch) dispatch({ t: "stretch", stretch: null });
        else if (focus != null) dispatch(focusCorner(corners, null));
        return;
      }
      const dir = e.key === "ArrowLeft" || e.key === "[" ? -1 : 1;
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && focus != null && !e.shiftKey) {
        const c = stepFocus(corners, focus, cursor, dir);
        if (c) dispatch(focusCorner(corners, c.id));
        e.preventDefault();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const by = dir * (e.shiftKey && focus == null ? 10 : 1);
        dispatch({ t: "cursor", cursor: stepCursor(cursor, n, by) });
        e.preventDefault();
      } else if (e.key === "[" || e.key === "]") {
        const c = stepFocus(corners, focus, cursor, dir);
        if (c) dispatch(focusCorner(corners, c.id));
        e.preventDefault();
      } else if (/^[0-9]$/.test(e.key) && Number(e.key) < LAP_PAGES.length) {
        dispatch({ t: "page", page: LAP_PAGES[Number(e.key)] });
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

  /* A card line opens its pillar's page, focused on the corner it is about. */
  const onLine = (pillar: Pillar, cornerId: number | null) => {
    const c = bundle.corners.find((k) => k.id === cornerId);
    dispatch({ t: "page", page: pillar, corner: cornerId ?? undefined, at: c?.apex_pct });
    if (c) {
      dispatch(focusCorner(bundle.corners, c.id));
      setView(cornerView(c));
    }
  };
  const lapBTime = bundle.laps.find((l) => l.lap_number === card.lapB)?.lap_time_s ?? traceB.lap_time_s;
  const nameB = whoB?.mid ?? `lap ${card.lapB}`;
  const lapLengthM = card.metresPerSample != null ? card.metresPerSample * traceA.speed.length : null;
  /* A corner clicked anywhere focuses it; clicking the focused one again goes
     back to the whole lap. */
  const pick = (id: number) => dispatch(focusCorner(bundle.corners, id === state.focus ? null : id));
  const focus = cornerFocus(card, state.focus, {
    corners: bundle.corners,
    events: bundle.events,
    eventsA: againstLap ? againstLap.events : bundle.events,
  });
  const costly = costlyCorners(card.corners);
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
            fit={focused ? mapWindow(focused) : null}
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
            costly={costly}
            focus={focus}
            onCorner={pick}
            onWholeLap={() => dispatch(focusCorner(bundle.corners, null))}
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
            focus={focused}
          />
        );
      case "laps":
        return <LapList />;
      case "car":
        return <CarPicker card={card} hint={hint} fill />;
      case "progress":
        return <Progress />;
      case "history":
        return <CornerHistory />;
      case "consistency":
        return <Consistency metresPerSample={card.metresPerSample} />;
      case "since":
        return <SinceLast />;
      case "setup":
        return <SetupSheet />;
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
            background: tint(CH.warn, 0.09),
            boxShadow: `inset 0 0 0 1px ${tint(CH.warn, 0.26)}`,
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
      <PageBar page={state.page} grade={(p) => card.lines.find((l) => l.pillar === p)?.grade ?? null} onPage={(page) => dispatch({ t: "page", page })}>
        <FocusBar
          onExport={() => setExporting(true)}
          corners={bundle.corners}
          focus={focused}
          cost={(id) => card.corners.find((r) => r.corner.id === id)}
          onFocus={(id) => dispatch(focusCorner(bundle.corners, id))}
          onStep={(dir) => {
            const c = stepFocus(bundle.corners, state.focus, state.cursor, dir);
            if (c) dispatch(focusCorner(bundle.corners, c.id));
          }}
        />
      </PageBar>
      {exporting && (
        <ExportSheet card={card} a={traceA} b={traceB} nameA={nameA} nameB={nameB} onClose={() => setExporting(false)} />
      )}
      {state.page === "overview" ? (
        <Workspace render={panel} />
      ) : state.page === "analysis" ? (
        <AnalysisPage a={traceA} b={traceB} nameA={nameA} nameB={nameB} />
      ) : (
        <TracePage
          key={state.page}
          page={state.page}
          card={card}
          a={traceA}
          b={traceB}
          view={view}
          onView={setView}
          stretchRead={stretchRead}
          joins={joins}
          nameA={nameA}
          nameB={nameB}
          allLaps={allLaps}
          onAllLaps={setAllLaps}
        />
      )}
    </div>
  );
}

const pageLabel = (p: LapPage) => (p === "overview" ? "Overview" : p === "analysis" ? "Analysis" : PILLAR_LABEL[p]);

/** Overview, then a page per pillar, each with its grade, then Analysis (the
 *  MoTeC-style tools). The key that opens it is in its title. */
function PageBar({
  page,
  grade,
  onPage,
  children,
}: {
  page: LapPage;
  grade: (p: Pillar) => Grade | null;
  onPage: (p: LapPage) => void;
  /** Beside the tabs, at the right: the corner focus control. */
  children?: React.ReactNode;
}) {
  return (
    <div className="page-bar-row" style={{ boxShadow: `inset 0 -1px 0 ${dim(8)}` }}>
    <div
      aria-label="Pages"
      role="tablist"
      className="scrollpane-x page-bar"
      style={{ flex: "1 1 auto", minWidth: 0, display: "flex", gap: 2, padding: "4px 10px 0" }}
    >
      {LAP_PAGES.map((p, k) => {
        const on = page === p;
        return (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={on}
            className="pk"
            title={`${pageLabel(p)} (key ${k})`}
            onClick={() => onPage(p)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 7,
              padding: "6px 12px 8px",
              flex: "none",
              border: 0,
              background: "transparent",
              font: "500 13px var(--font-heading)",
              color: on ? "var(--color-text)" : dim(50),
              boxShadow: on ? `inset 0 -2px 0 ${CH.a}` : "none",
            }}
          >
            {isLapTab(p) && p !== "line" && <GradeChip grade={grade(p)} size={18} />}
            {pageLabel(p)}
          </button>
        );
      })}
    </div>
    {children}
    </div>
  );
}

/** Corner focus (2026-12-18): which corner every view is looking at, the
 *  corners before and after it, and the way back to the whole lap. The list
 *  names each corner with what lap B lost (+) or gained (−) there. */
function FocusBar({
  corners,
  focus,
  cost,
  onFocus,
  onStep,
  onExport,
}: {
  /** Opens the printable report (ExportSheet): it sits at the bar's start. */
  onExport: () => void;
  corners: Corner[];
  focus: Corner | null;
  cost: (id: number) => { braking: number; mid: number; exit: number } | undefined;
  onFocus: (id: number | null) => void;
  onStep: (dir: 1 | -1) => void;
}) {
  const inOrder = [...corners].sort((p, q) => p.apex_pct - q.apex_pct);
  const step = { width: 26, height: 26, display: "grid", placeItems: "center", padding: 0, borderRadius: 6 } as const;
  const exportButton = (
    <button
      type="button"
      className="pk focus-step export-open"
      aria-label="Export"
      title="A printable report of this lap pair, and CSV files"
      onClick={onExport}
    >
      <FileDown size={14} />
      <span className="export-open-word">Export</span>
    </button>
  );
  if (corners.length === 0) return <div className="focus-bar">{exportButton}</div>;
  return (
    <div className="focus-bar" role="group" aria-label="Corner focus">
      {exportButton}
      <span className="focus-gap" aria-hidden />
      <button type="button" className="pk focus-step" aria-label="Corner before" title="Corner before ([ or ←)" onClick={() => onStep(-1)} style={step}>
        <ChevronLeft size={15} />
      </button>
      <select
        aria-label="Corner"
        className="focus-select"
        value={focus ? String(focus.id) : ""}
        onChange={(e) => onFocus(e.target.value === "" ? null : Number(e.target.value))}
      >
        <option value="">Whole lap</option>
        {inOrder.map((c) => {
          const r = cost(c.id);
          const v = r ? r.braking + r.mid + r.exit : null;
          return (
            <option key={c.id} value={String(c.id)}>
              {cornerLabel(c)}
              {c.name ? ` ${c.name}` : ""}
              {v != null ? ` · ${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} s` : ""}
            </option>
          );
        })}
      </select>
      <button type="button" className="pk focus-step" aria-label="Corner after" title="Corner after (] or →)" onClick={() => onStep(1)} style={step}>
        <ChevronRight size={15} />
      </button>
      {focus && (
        <button type="button" className="pk focus-step" aria-label="Back to the whole lap" title="Back to the whole lap (Esc)" onClick={() => onFocus(null)} style={step}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}
