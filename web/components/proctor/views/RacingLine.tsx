"use client";

/* View 4 — "Racing line". The track, and where on it the car went.
 *
 * ┌ TWO DIFFERENT CLAIMS, AND THE VIEW KEEPS THEM APART ────────────────────┐
 * │ THE SURFACE (trackBoundary) is the road. It comes from the sim's own    │
 * │ PlayerTrackSurface flag — at every tick iRacing says whether the car is │
 * │ on the racing surface, so the furthest out that flag stayed true is a   │
 * │ measurement of where the track reached. It accumulates across every     │
 * │ session ever driven at the circuit, so it is a per-TRACK asset that     │
 * │ gets better with use rather than a per-session snapshot.                │
 * │                                                                         │
 * │ It is a FLOOR, not the edge: the flag follows the car's reference       │
 * │ point, so real asphalt continues past the outermost sample, and road    │
 * │ nobody has driven on is drawn as a GAP rather than guessed at. Driving  │
 * │ one slow lap down each side fills it in — the calibration lap other     │
 * │ analysers require, here an accelerator rather than a prerequisite.      │
 * │                                                                         │
 * │ THE BAND (trackWidth) is where the driver put the car this session. A   │
 * │ corner where the band pinches shut is a corner driven the same way      │
 * │ every lap, NOT a narrow piece of road. When both exist the band is      │
 * │ drawn inside the surface, because "what I used" reads against "what     │
 * │ was there". When only the band exists, it is drawn alone and the copy   │
 * │ says which of the two it is.                                            │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * A whole circuit at panel size puts a 12 m road inside about a pixel, so it is
 * drawn twice: once round the full lap with widths exaggerated (by a factor
 * printed on screen) for the shape of it, and once zoomed into the selected
 * corner at TRUE scale, where the metres are legible and where the line is
 * worth arguing about anyway. */

import { useCallback, useEffect, useMemo, useState } from "react";

import Caveat, { Eyebrow } from "@/components/proctor/ui/Caveat";
import Explain from "@/components/proctor/ui/Explain";
import Panel from "@/components/proctor/ui/Panel";
import NotDrawable from "@/components/proctor/ui/NotDrawable";
import { CH, INK, dim, inkA, tint, textInk } from "@/lib/proctor/channels";
import { explainRoad } from "@/lib/proctor/explain";
import { fixed, fmtCornerGeometry } from "@/lib/proctor/format";
import { brokenPath, cutLinks, projectAll, smoothRing, wrapIndex } from "@/lib/proctor/geometry";
import { lapLengthM } from "@/lib/proctor/card";
import { cornerLabel, cornerName } from "@/lib/proctor/cornerNames";
import { coarsest, FINE_ENOUGH_M, insideGap, smoothingWindow, surfaceSurvey, type PositionResolution } from "@/lib/proctor/line";
import { PEDAL_COLOR, PEDAL_LABEL, pedalRuns, pedalShares, pedalStates, PEDAL_ON, type PedalState } from "@/lib/proctor/pedals";
import { noteFor } from "@/lib/proctor/provenance";
import { pctAt, sampleAt, unwrapInto } from "@/lib/proctor/scrub";
import { pickCorner, useProctor } from "@/lib/proctor/store";
import { lapPath } from "@/lib/proctor/trackView";
import type { Corner, Trace, TrackBoundary, TrackWidthData } from "@/lib/proctor/types";
import { usePathScrub } from "@/lib/proctor/useScrub";
import LineGap from "@/components/proctor/views/LineGap";

export default function RacingLine({
  layout = "tab",
}: {
  /** "tab": the whole view, as the Corner by corner panel shows it. "side":
   *  the circuit over the corner at true scale, for the Line page, whose
   *  traces beside it carry the sideways gap (2026-12-18). */
  layout?: "tab" | "side";
} = {}) {
  const {
    bundle,
    state,
    dispatch,
    traceA,
    traceB,
    selectedCornerId,
    ledger,
    readiness,
    whoA,
    whoB,
    lineResolution,
    againstLap,
    idealJoined,
  } = useProctor();
  const [exaggeration, setExaggeration] = useState(1);
  const onExaggeration = useCallback((n: number) => setExaggeration(n), []);
  /* Colour the lines by lap (A and B in their own colours) or by which pedal
     one lap was on. Kept here, so the full circuit and the corner agree. */
  const [colourBy, setColourBy] = useState<"lap" | "pedals">("lap");
  const [pedalLap, setPedalLap] = useState<"A" | "B">("A");

  /* The position grid the two laps sit on (the coarser of the two, since lap
     A can come from another session), and the sideways gap read at the same
     averaging the report card used (line.ts). */
  const resolution = lineResolution;
  const resM = coarsest(resolution);
  const lineWindow = smoothingWindow(resM);
  const gap = useMemo(
    () => (traceA && traceB && bundle ? insideGap(traceA, traceB, bundle.corners, lineWindow) : null),
    [traceA, traceB, bundle, lineWindow],
  );
  const pedals = useMemo(() => {
    if (colourBy !== "pedals") return null;
    const t = pedalLap === "A" ? traceA : traceB;
    const name = pedalLap === "A" ? whoA?.short ?? "lap A" : `lap ${t?.lap_number}`;
    return t ? { which: pedalLap, name, states: pedalStates(t) } : null;
  }, [colourBy, pedalLap, traceA, traceB, whoA]);

  if (readiness.state === "loading" || readiness.state === "error" || !bundle) {
    return <NotDrawable readiness={bundle ? readiness : { state: "loading" }} />;
  }

  const tw = bundle.trackWidth;
  /* Two different things can be drawn here, and which one you get changes what
     the picture MEANS:

       trackBoundary  the racing surface itself, from the sim's own on-track
                      flag, accumulated across every session ever driven here.
                      This is the road.
       trackWidth     the band between your own lines this session. This is
                      where you put the car, which is not the same claim.

     The surface wins when it exists, because it answers the question the band
     could only approximate. The band is still drawn inside it. */
  const tb = bundle.trackBoundary;
  /* Whether the widened circuit draws the surface: only once the survey has
     found more road than the band the driver used (line.surfaceSurvey). The
     corner view, at true scale, always draws what was found. */
  const survey = surfaceSurvey(tb, tw);
  const circuitTb = survey?.draw ? tb : null;
  const geoBins = tb?.centre_x_m.length ?? tw?.centre_x_m.length ?? 1000;
  const selected = ledger?.corners.find((c) => c.corner.id === selectedCornerId)?.corner ?? bundle.corners[0] ?? null;
  const nameA = whoA?.mid ?? "lap A";
  const nameB = whoB?.mid ?? `lap ${state.lapB}`;
  const lenM = traceA ? lapLengthM(traceA, bundle.session.track_length_km) : null;
  const onCursor = (pct: number) => dispatch({ t: "cursor", cursor: pct });

  /* The two lines' sideways gap needs only the laps' own positions, so it is
     drawn whether or not the road around them has been measured. */
  const gapPanel = gap ? (
        <div style={{ flex: "none", padding: "0 var(--space-6) var(--space-6)" }}>
          <Panel
            title="How far apart the two lines were"
            sub={`${nameB} against ${nameA}, sideways, at the same distance round the lap`}
            padding="var(--space-3)"
            foot={
              <Caveat>
                {`${cap(nameA)} is the straight line at zero; ${nameB} is the curve. Above zero ${nameB} was nearer the inside of the corner it was in, or the next one on a straight; below, it was wider. The report card's apex figures are read off this same curve. `}
                {lineWindow > 1
                  ? `Averaged over ${lineWindow} samples${lenM ? ` (about ${Math.round((lenM / gap.length) * lineWindow)} m of track)` : ""}: ${gridWords(resolution, whoA?.kind === "reference" || whoA?.kind === "own-elsewhere")}. `
                  : resolution
                    ? `${gridWords(resolution, whoA?.kind === "reference" || whoA?.kind === "own-elsewhere")}, so nothing is averaged. `
                    : ""}
                {resolution?.why === "stored" ? "Re-ingesting the session keeps the file's own precision. " : ""}
                Press and drag along it to move the marker on the map.
              </Caveat>
            }
          >
            <LineGap
              gap={gap}
              corners={bundle.corners}
              selectedId={selected?.id ?? null}
              cursor={state.cursor}
              onCursor={onCursor}
              lineA={whoA?.line ?? "lap A's line"}
              lineB={whoB?.line ?? `${nameB}'s line`}
              nameB={nameB}
              joins={againstLap?.kind === "ideal" && idealJoined ? idealJoined.seams : undefined}
            />
          </Panel>
        </div>
  ) : null;

  if (!tb && !tw) {
    /* Nothing to draw is a finding, not an empty panel. The absences carry the
       modules' own reasons, which is the only honest thing to print here. */
    const surfaceWhy = bundle.trackEdges?.reason
      ?? bundle.absences.find((a) => a.key === "track_edges")?.reason;
    const bandWhy = bundle.absences.find((a) => a.key === "track_width")?.reason;
    return (
      <div style={{ display: "flex", flexDirection: "column", width: "100%" }}>
      <div style={{ padding: layout === "side" ? "var(--space-4)" : "var(--space-8) var(--space-6)", maxWidth: 660 }}>
        <div style={{ font: "500 15px var(--font-heading)", marginBottom: 8 }}>
          Neither the track surface nor your own line could be measured here.
        </div>
        <p style={{ fontSize: 12.5, color: dim(62), lineHeight: 1.65, margin: "0 0 10px" }}>
          <strong style={{ fontWeight: 500, color: dim(78) }}>The surface: </strong>
          {surfaceWhy ??
            "this session was ingested before the module that reads the sim's on-track flag existed. Re-ingest it and the road appears — nothing about the file needs to change."}
        </p>
        <p style={{ fontSize: 12.5, color: dim(62), lineHeight: 1.65, margin: 0 }}>
          <strong style={{ fontWeight: 500, color: dim(78) }}>Your line: </strong>
          {bandWhy ??
            "this session was ingested before the module that measures it existed."}
        </p>
      </div>
      {layout === "tab" && gapPanel}
      </div>
    );
  }


  /* How much road the survey has actually found, median over the lap. Worth
     printing: the surface is a lower bound, so a driver who takes the same line
     every lap measures a road barely wider than their car, and the map draws it
     as a thin ribbon that reads as broken rather than as unmeasured. */
  const surfaceWidth = tb
    ? medianOf(
        tb.left_m.map((l, i) => (l == null || tb.right_m[i] == null ? null : l - tb.right_m[i]!)),
      )
    : 0;

  const circuit = (
    <FullCircuit
      tb={circuitTb}
      tw={tw}
      corners={bundle.corners}
      traceA={traceA}
      traceB={traceB}
      selectedId={selected?.id ?? null}
      onPick={(id) => dispatch(pickCorner(bundle.corners, id))}
      cursor={state.cursor}
      onCursor={onCursor}
      onExaggeration={onExaggeration}
      resM={resM}
      pedals={pedals}
    />
  );
  const corner = selected ? (
    <CornerZoom tb={tb} tw={tw} corner={selected} traceA={traceA} traceB={traceB} cursor={state.cursor} pedals={pedals} />
  ) : (
    <div style={{ fontSize: 12, color: dim(50), padding: "var(--space-4) 0" }}>
      No corners were detected in this session, so there is nothing to zoom into.
    </div>
  );

  if (layout === "side") {
    /* The Line page: the circuit over the corner, each filling half the
       height it is given. The traces beside them carry the sideways gap and
       the explanation lives behind the page's (i). */
    return (
      <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
        <div style={{ flex: "none", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px" }}>
          <ColourBy
            colourBy={colourBy}
            setColourBy={setColourBy}
            pedalLap={pedalLap}
            setPedalLap={setPedalLap}
            nameA={whoA?.short ?? "lap A"}
            lapB={state.lapB}
          />
          <span style={{ flex: 1 }} />
          {pedals ? <PedalKey /> : <WidthKey surface={tb != null} a={whoA?.short ?? "lap A"} b={whoB?.short ?? "lap B"} />}
        </div>
        <Panel
          title={circuitTb ? "The track" : "The road you used"}
          sub={exaggeration > 1 ? `widths ×${exaggeration}` : undefined}
          padding="var(--space-3)"
          style={{ flex: 1, minHeight: 240 }}
        >
          <div style={{ flex: 1, minHeight: 0 }}>{circuit}</div>
        </Panel>
        <Panel
          title={selected ? `${cap(cornerName(selected))}, to scale` : "No corner selected"}
          sub={selected ? fmtCornerGeometry(selected.radius_m, selected.dir) : undefined}
          padding="var(--space-3)"
          style={{ flex: 1, minHeight: 240 }}
        >
          <div style={{ flex: 1, minHeight: 0 }}>{corner}</div>
        </Panel>
      </div>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "var(--space-4) var(--space-6) var(--space-3)", flex: "none" }}>
        <Explain items={explainRoad(tb, tw, bundle.trackEdges)} />
      </div>

      <div
        style={{
          flex: "none",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "6px 12px",
          padding: "0 var(--space-6) var(--space-3)",
        }}
      >
        <span style={{ fontSize: 11.5, color: dim(50) }}>Colour by</span>
        <ColourBy
          colourBy={colourBy}
          setColourBy={setColourBy}
          pedalLap={pedalLap}
          setPedalLap={setPedalLap}
          nameA={whoA?.short ?? "lap A"}
          lapB={state.lapB}
        />
        <span style={{ flex: 1 }} />
        {pedals ? <PedalKey /> : <WidthKey surface={tb != null} a={whoA?.short ?? "lap A"} b={whoB?.short ?? "lap B"} />}
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "grid",
          // minmax(0, …): a column may be narrower than its content's widest
          // line, or the two maps push the tab wider than its panel (950 px in
          // 906 on a 1440 screen, 2026-12-17).
          gridTemplateColumns: "minmax(0, 1.25fr) minmax(0, 1fr)",
          gap: "var(--space-3)",
          padding: "0 var(--space-6) var(--space-6)",
        }}
      >
        <Panel
          title={circuitTb ? "The track" : "The road you used"}
          sub={
            circuitTb
              ? `${circuitTb.laps_contributed} laps here · ${fixed(surfaceWidth, 1)} m of road found so far`
              : `${tw!.laps_used.length} clean laps stacked on each other`
          }
          padding="var(--space-3)"
          style={{ minHeight: 0 }}
          right={
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {exaggeration > 1 && (
                <span
                  className="tag tag-outline"
                  style={{ fontSize: 10, padding: "2px 8px", whiteSpace: "nowrap" }}
                  title={`A road a few metres wide is thinner than a hairline on a circuit this long, so widths are drawn ${exaggeration} times life size. The corner view is at true scale.`}
                >
                  width ×{exaggeration}
                </span>
              )}

            </div>
          }
          foot={
            <Caveat>
              {exaggeration > 1
                ? `Widths on this map are drawn ${exaggeration}× life size — at true scale a road a few metres wide is thinner than a hairline on a circuit this long. The corner view to the right is at true scale. `
                : ""}
              {exaggeration > 1 && offsetWindow(exaggeration, resM) > 1
                ? `Offsets are averaged over ${offsetWindow(exaggeration, resM)} of the lap's ${geoBins} bins before being magnified: ${gridWords(resolution, whoA?.kind === "reference" || whoA?.kind === "own-elsewhere")}, and magnifying that alongside the road would draw the rounding as sawtooth. `
                : ""}
              {pedals
                ? `${cap(pedals.which === "A" ? nameA : nameB)} is coloured by pedal: brake or throttle counts once it is past ${Math.round(PEDAL_ON * 100)}% of its travel, and "both" is the two at once. The brake is the pedal under the driver's foot, before the ABS. `
                : ""}
              {tb && !circuitTb && survey
                ? `The road found here so far (${fixed(survey.foundM, 1)} m) is barely wider than the band your laps used${survey.usedM != null ? ` (${fixed(survey.usedM, 1)} m)` : ""}, so this map leaves it off: widened to be seen, the few places you went once (the grid, a wide moment) drew as wedges that looked like the road. The corner view draws it at true scale. `
                : ""}
              {circuitTb && surfaceWidth > 0 && surfaceWidth < 8
                ? `Only ${fixed(surfaceWidth, 1)} m of road has been measured here on average, which is why much of the map is a thin ribbon. The surface is the furthest out the sim still called you on track, so where you took the same line every lap there is nothing wider to find — that is a fact about the driving, not about the circuit. One slow lap down each edge fills it in. `
                : ""}
              {circuitTb && circuitTb.discarded_bins > 0
                ? `${circuitTb.discarded_bins} of ${circuitTb.centre_x_m.length} bins are drawn as gaps rather than as road: the stored edge there reached clear of the track either side of it, which is a tow or a dropout being recorded rather than a piece of circuit. `
                : ""}
              {noteFor(circuitTb ? "track.surface" : "track.width")}
            </Caveat>
          }
        >
          <div style={{ flex: 1, minHeight: 0 }}>{circuit}</div>
        </Panel>

        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)", minHeight: 0 }}>
          <Panel
            title={selected ? `${cap(cornerName(selected))}, to scale` : "No corner selected"}
            sub={selected ? fmtCornerGeometry(selected.radius_m, selected.dir) : undefined}
            padding="var(--space-3)"
            style={{ flex: 1, minHeight: 0 }}
            foot={
              <Caveat>
                Metres here are real metres. {tb
                  ? `The road is where the sim still called the car on track; ${nameA} and ${nameB} are drawn through it.`
                  : `${whoA?.sentence ?? "Lap A"} and ${nameB} are picked out — the spread between them is how far apart the two lines ran through this corner.`}
              </Caveat>
            }
          >
            <div style={{ flex: 1, minHeight: 0 }}>{corner}</div>
          </Panel>

          <Panel
            title={tb ? "Track width, round the lap" : "Width used, round the lap"}
            sub={
              tb
                ? "metres of measured surface · gaps are road nobody has driven"
                : "metres between your widest and tightest line"
            }
            padding="var(--space-3)"
            style={{ flex: "none" }}
          >
            <WidthProfile
              tb={tb}
              tw={tw}
              corners={bundle.corners}
              selectedId={selected?.id ?? null}
            />
          </Panel>
        </div>
      </div>

      {gapPanel}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** The position grid in words, for a caveat. Every figure comes from the
 *  session's own coordinates or the parser's reading of the file. */
function gridWords(r: PositionResolution | null, outside = false): string {
  if (!r) return "the position grid for these laps is not known";
  const ns = r.northSouthM;
  const ew = r.eastWestM;
  if (Math.max(ns, ew) <= FINE_ENOUGH_M) {
    return "these files record position to well under a centimetre";
  }
  const size = `${fixed(ns, 2)} m north–south by ${fixed(ew, 2)} m east–west`;
  if (r.why === "stored") {
    // With lap A from another session, either session may be the old one.
    const which = outside ? "at least one of these two sessions was" : "this session was";
    return `${which} stored before positions were kept at full precision, which lands every position on a grid ${size}`;
  }
  if (r.why === "file") return `the .ibt records position on a grid ${size}`;
  return `positions are assumed to sit on a single-precision grid, ${size} here`;
}


function PedalKey() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 10, color: dim(42) }}>
      {(Object.keys(PEDAL_COLOR) as PedalState[]).map((k) => (
        <Key key={k} color={PEDAL_COLOR[k]} label={PEDAL_LABEL[k]} />
      ))}
    </div>
  );
}

function ColourBy({
  colourBy,
  setColourBy,
  pedalLap,
  setPedalLap,
  nameA,
  lapB,
}: {
  colourBy: "lap" | "pedals";
  setColourBy: (v: "lap" | "pedals") => void;
  pedalLap: "A" | "B";
  setPedalLap: (v: "A" | "B") => void;
  nameA: string;
  lapB: number | null;
}) {
  const seg = (on: boolean): React.CSSProperties => ({
    border: 0,
    padding: "3px 9px",
    whiteSpace: "nowrap",
    borderRadius: 6,
    font: "500 10.5px var(--font-heading)",
    color: on ? INK.bg : dim(62),
    background: on ? INK.text : "transparent",
  });
  return (
    <div role="group" aria-label="Colour the lines by" style={{ display: "flex", gap: 2, padding: 2, borderRadius: 8, background: dim(6) }}>
      <button type="button" className="pk" aria-pressed={colourBy === "lap"} style={seg(colourBy === "lap")} onClick={() => setColourBy("lap")}>
        Laps
      </button>
      <button
        type="button"
        className="pk"
        aria-pressed={colourBy === "pedals" && pedalLap === "A"}
        style={seg(colourBy === "pedals" && pedalLap === "A")}
        onClick={() => {
          setColourBy("pedals");
          setPedalLap("A");
        }}
      >
        Pedals, {nameA}
      </button>
      <button
        type="button"
        className="pk"
        aria-pressed={colourBy === "pedals" && pedalLap === "B"}
        style={seg(colourBy === "pedals" && pedalLap === "B")}
        onClick={() => {
          setColourBy("pedals");
          setPedalLap("B");
        }}
      >
        Pedals, lap {lapB}
      </button>
    </div>
  );
}

function WidthKey({ surface = false, a, b }: { surface?: boolean; a: string; b: string }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 10, color: dim(42) }}>
      <Key color={surface ? inkA(0.14) : tint(INK.accent, 0.2)}
           label={surface ? "track" : "every line"} />
      {surface && <Key color={tint(INK.accent, 0.26)} label="where you drove" />}
      <Key color={CH.a} label={a} />
      <Key color={CH.b} label={b} />
    </div>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 5, whiteSpace: "nowrap" }}>
      <span style={{ width: 10, height: 4, borderRadius: 2, background: color }} />
      {label}
    </span>
  );
}

/** Edge coordinates for the MEASURED surface. NaN marks an unmeasured bin.
 *
 *  The boundary's arrays are deliberately sparse — a null is a stretch of road
 *  nothing has driven through yet — and that has to survive all the way to the
 *  path, because filling it in would draw a road narrowing to nothing on the
 *  centreline. */
function boundaryEdge(
  tb: TrackBoundary,
  key: "left_m" | "right_m",
  exaggerate = 1,
  window = 1,
) {
  const n = tb.centre_x_m.length;
  const x = new Array<number>(n);
  const y = new Array<number>(n);
  const off = smoothRing(tb[key], window);
  for (let i = 0; i < n; i++) {
    const d = off[i];
    if (d == null) {
      x[i] = NaN;
      y[i] = NaN;
      continue;
    }
    x[i] = tb.centre_x_m[i] + tb.normal_x[i] * d * exaggerate;
    y[i] = tb.centre_y_m[i] + tb.normal_y[i] * d * exaggerate;
  }
  return { x, y };
}

/** A filled ribbon that BREAKS at gaps instead of bridging them.
 *
 *  One `<path>` with several subpaths: each run of consecutive measured bins
 *  becomes its own closed shape, so an unmeasured stretch reads as a hole in
 *  the survey rather than as a piece of track that pinches shut. */
function surfaceRibbon(
  p: { X: (v: number) => number; Y: (v: number) => number },
  outer: { x: number[]; y: number[] },
  inner: { x: number[]; y: number[] },
  from = 0,
  to = -1,
): string {
  const n = outer.x.length;
  const end = to < 0 ? n - 1 : to;
  const parts: string[] = [];
  let run: number[] = [];

  const flush = () => {
    if (run.length >= 2) {
      const fwd = run.map((k) => `${p.X(outer.x[k]).toFixed(1)} ${p.Y(outer.y[k]).toFixed(1)}`);
      const back = [...run]
        .reverse()
        .map((k) => `${p.X(inner.x[k]).toFixed(1)} ${p.Y(inner.y[k]).toFixed(1)}`);
      parts.push(`M ${fwd.join(" L ")} L ${back.join(" L ")} Z`);
    }
    run = [];
  };

  for (let i = from; i <= end; i++) {
    const k = wrapIndex(i, n);
    if (Number.isFinite(outer.x[k]) && Number.isFinite(inner.x[k])) run.push(k);
    else flush();
  }
  flush();
  return parts.join(" ");
}

/** Median of a sparse series, ignoring the gaps. */
function medianOf(values: (number | null)[]): number {
  const seen = values.filter((v): v is number => v != null && Number.isFinite(v));
  if (seen.length === 0) return 0;
  const sorted = [...seen].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** The centreline of whichever source is driving the view. */
function centreOf(tb: TrackBoundary | null, tw: TrackWidthData | null) {
  return tb
    ? { x: tb.centre_x_m, y: tb.centre_y_m, origin: tb.origin, n: tb.centre_x_m.length }
    : { x: tw!.centre_x_m, y: tw!.centre_y_m, origin: tw!.origin, n: tw!.centre_x_m.length };
}

/** A lap's own line, measured against whichever centreline is in play.
 *
 *  Rebuilt from its offset rather than drawn at its raw position: under
 *  exaggeration the road moves outward, and a line left at its true position
 *  would drift outside the road it was driven on. */
function drivenAgainst(
  trace: Trace | null,
  centre: { x: number[]; y: number[]; origin: { lat: number; lon: number } },
  exaggerate = 1,
  window = 1,
) {
  if (!trace || trace.lat_gps.length === 0) return null;
  // NaN where the lap has no position, and its cut steps (lineCheck), so the
  // line breaks there rather than running straight across.
  const raw = lapPath(trace, centre.origin);
  if (exaggerate === 1) return raw;

  const n = Math.min(raw.x.length, centre.x.length);
  const nx = new Array<number>(n);
  const ny = new Array<number>(n);
  const off: (number | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    /* Normal to the centreline here, over the same chord the parser uses for
       its own (track_edges._TANGENT_HALF_CHORD), so the two agree about which
       way sideways points. Measured against real geometry this is the small
       term — widening the chord alone barely moves the sawtooth. What the eye
       is seeing comes from the offset below. */
    const a = (i - 6 + n) % n;
    const b = (i + 6) % n;
    const tx = centre.x[b] - centre.x[a];
    const ty = centre.y[b] - centre.y[a];
    const len = Math.hypot(tx, ty) || 1;
    nx[i] = -ty / len;
    ny[i] = tx / len;
    off[i] = Number.isFinite(raw.x[i]) ? (raw.x[i] - centre.x[i]) * nx[i] + (raw.y[i] - centre.y[i]) * ny[i] : null;
  }

  // Averaged before it is magnified, never after: see smoothRing.
  const settled = smoothRing(off, window);
  const x = new Array<number>(n);
  const y = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const d = settled[i];
    x[i] = d == null ? NaN : centre.x[i] + nx[i] * d * exaggerate;
    y[i] = d == null ? NaN : centre.y[i] + ny[i] * d * exaggerate;
  }
  return { x, y, cut: raw.cut };
}

/** Edge coordinates in metres: centre + normal * offset, both from the module.
 *
 *  `exaggerate` widens everything away from the centreline by a constant
 *  factor. At full-circuit scale a 3-metre band on a 4-kilometre lap is well
 *  under a pixel, so drawn honestly it is a hairline and the view says nothing.
 *  The multiplier makes it legible; the number is printed on screen beside it,
 *  and the corner view alongside is always at true scale so there is somewhere
 *  to read real metres. */
function edges(
  tw: TrackWidthData,
  key: "left_m" | "right_m" | "p90_m" | "p10_m",
  exaggerate = 1,
  window = 1,
) {
  const n = tw.centre_x_m.length;
  const x = new Array<number>(n);
  const y = new Array<number>(n);
  const off = smoothRing(tw[key], window);
  for (let i = 0; i < n; i++) {
    const d = (off[i] ?? 0) * exaggerate;
    x[i] = tw.centre_x_m[i] + tw.normal_x[i] * d;
    y[i] = tw.centre_y_m[i] + tw.normal_y[i] * d;
  }
  return { x, y };
}

function ribbonPath(
  p: { X: (v: number) => number; Y: (v: number) => number },
  outer: { x: number[]; y: number[] },
  inner: { x: number[]; y: number[] },
  from = 0,
  to = -1,
  step = 2,
): string {
  const n = outer.x.length;
  const end = to < 0 ? n - 1 : to;
  const fwd: string[] = [];
  const back: string[] = [];
  for (let i = from; i <= end; i += step) {
    const k = wrapIndex(i, n);
    fwd.push(`${p.X(outer.x[k]).toFixed(1)} ${p.Y(outer.y[k]).toFixed(1)}`);
  }
  for (let i = end; i >= from; i -= step) {
    const k = wrapIndex(i, n);
    back.push(`${p.X(inner.x[k]).toFixed(1)} ${p.Y(inner.y[k]).toFixed(1)}`);
  }
  if (fwd.length === 0) return "";
  return `M ${fwd.join(" L ")} L ${back.join(" L ")} Z`;
}

/** A line in pieces: a sample with no position, or a step the file does not
 *  have, leaves a gap (geometry.brokenPath). */
const linePath = brokenPath;

// ─────────────────────────────────────────────────────────────────────────────

const W = 620;
const H = 560;

/** How wide the median band should end up on screen, in viewBox units. */
const TARGET_BAND_PX = 9;
/** Past this the picture stops being a circuit and becomes a decoration. */
const MAX_EXAGGERATION = 40;

/** How many bins to average an offset over, given how much widths are magnified
 *  and how coarse this session's position grid is (line.ts positionResolution).
 *
 *  A session stored at single precision lands every position on a grid around
 *  0.4 m by 0.7 m at the latitude of most US circuits. An offset is a difference
 *  of two of those, and arrives with roughly 0.65 m of bin-to-bin noise on such
 *  a grid. At true scale that is a fraction of a pixel. At x8 it is about 5 m of
 *  sawtooth on every line and every road edge — rounding, drawn as if it were
 *  driving. A file read at full precision has no such grid, and nothing is
 *  averaged.
 *
 *  A centred mean over w bins cuts white noise by sqrt(w), so the window tracks
 *  the square root of the exaggeration, scaled by the grid against the 0.65 m it
 *  was first tuned on: enough to put the noise back under a viewBox unit, and
 *  far too short to touch anything the driver did, which happens over hundreds
 *  of metres rather than bin to bin. At true scale the window is 1. */
const offsetWindow = (exaggerate: number, resolutionM: number | null) => {
  if (exaggerate <= 1 || (resolutionM != null && resolutionM <= FINE_ENOUGH_M)) return 1;
  const r = resolutionM ?? 0.65;
  return Math.max(1, Math.min(11, 2 * Math.round(Math.sqrt((exaggerate * r) / 0.65)) - 1));
};

function FullCircuit({
  tb,
  tw,
  corners,
  traceA,
  traceB,
  selectedId,
  onPick,
  cursor,
  onCursor,
  onExaggeration,
  resM,
  pedals,
}: {
  tb: TrackBoundary | null;
  tw: TrackWidthData | null;
  corners: Corner[];
  traceA: Trace | null;
  traceB: Trace | null;
  selectedId: number | null;
  onPick: (id: number) => void;
  cursor: number;
  onCursor: (pct: number) => void;
  onExaggeration: (n: number) => void;
  resM: number | null;
  pedals: { which: "A" | "B"; name: string; states: PedalState[] } | null;
}) {
  const geo = useMemo(() => {
    const centre = centreOf(tb, tw);
    /* Choose the multiplier from the circuit itself: whatever makes the road
       about TARGET_BAND_PX wide once projected. A fixed factor would be
       invisible on a long circuit and absurd on a short one.

       It takes two passes, because the answer depends on itself: the multiplier
       has to know how many viewBox units a metre gets, and that comes from a
       projection fitted to the geometry the multiplier produces. So the circuit
       is fitted once at TRUE scale to settle the scale, and the drawn geometry
       is built and fitted afterwards. Measuring the span off the centreline
       alone instead — the earlier shortcut — ignored the band and the driven
       lines hanging off it, and so drew the road thinner than it asked for. */
    const atTrueScale = [
      { x: centre.x, y: centre.y },
      tb ? boundaryEdge(tb, "left_m") : null,
      tb ? boundaryEdge(tb, "right_m") : null,
      tw ? edges(tw, "left_m") : null,
      tw ? edges(tw, "right_m") : null,
      drivenAgainst(traceA, centre),
      drivenAgainst(traceB, centre),
    ].filter(Boolean) as { x: number[]; y: number[] }[];
    const pxPerMetre = (() => {
      const fit = projectAll(atTrueScale, W, H, 26);
      return Math.abs(fit.X(1) - fit.X(0)) || 1;
    })();

    const typicalWidth = tb
      ? medianOf(tb.left_m.map((l, i) => (l == null || tb.right_m[i] == null ? null : l - tb.right_m[i]!)))
      : tw?.summary.median_used_width_m ?? 0;
    const exaggerate =
      typicalWidth > 0
        ? Math.min(MAX_EXAGGERATION, Math.max(1, Math.round(TARGET_BAND_PX / (typicalWidth * pxPerMetre))))
        : 1;

    // Magnifying the road must not also magnify the position rounding.
    const window = offsetWindow(exaggerate, resM);

    // The measured road, when there is one.
    const surfL = tb ? boundaryEdge(tb, "left_m", exaggerate, window) : null;
    const surfR = tb ? boundaryEdge(tb, "right_m", exaggerate, window) : null;
    // The band between the driver's own lines, when that was computed. Drawn on
    // top of the road, because "where I went" reads against "what was there".
    const bandL = tw ? edges(tw, "left_m", exaggerate, window) : null;
    const bandR = tw ? edges(tw, "right_m", exaggerate, window) : null;

    const a = drivenAgainst(traceA, centre, exaggerate, window);
    const b = drivenAgainst(traceB, centre, exaggerate, window);

    // Fitted to the OUTERMOST geometry, so nothing hanging off the centreline
    // is clipped at the frame.
    const p = projectAll(
      [surfL, surfR, bandL, bandR, a, b].filter(Boolean) as { x: number[]; y: number[] }[],
      W, H, 26,
    );
    return {
      p,
      exaggerate,
      surface: surfL && surfR ? surfaceRibbon(p, surfL, surfR) : null,
      band: bandL && bandR ? ribbonPath(p, bandL, bandR) : null,
      centre: linePath(p, { x: centre.x, y: centre.y }),
      cx: centre.x,
      cy: centre.y,
      a: a ? linePath(p, a) : null,
      b: b ? linePath(p, b) : null,
      cutA: a ? cutLinks(p, a) : "",
      cutB: b ? cutLinks(p, b) : "",
      aLine: a,
      bLine: b,
      n: centre.n,
    };
  }, [tb, tw, traceA, traceB, resM]);

  /* One lap's line in pieces, one per stretch on the same pedal. */
  const pedalPaths = useMemo(() => {
    if (!pedals) return null;
    const line = pedals.which === "A" ? geo.aLine : geo.bLine;
    if (!line) return null;
    const m = Math.min(line.x.length, pedals.states.length);
    return pedalRuns(pedals.states.slice(0, m)).map((r) => ({
      state: r.state,
      d: linePath(geo.p, line, r.from, r.to, 1),
    }));
  }, [pedals, geo]);

  /* The centreline in viewBox units, for pressing and dragging along it. */
  const projected = useMemo(() => {
    const xs = new Float64Array(geo.n);
    const ys = new Float64Array(geo.n);
    for (let i = 0; i < geo.n; i++) {
      xs[i] = geo.p.X(geo.cx[i]);
      ys[i] = geo.p.Y(geo.cy[i]);
    }
    return { xs, ys };
  }, [geo]);
  const scrub = usePathScrub({
    xs: projected.xs,
    ys: projected.ys,
    onIndex: (i) => onCursor(pctAt(i, geo.n)),
  });

  const ci = sampleAt(cursor, geo.n);
  const dotOn = (line: { x: number[]; y: number[] } | null) => {
    if (!line || line.x.length === 0) return null;
    const k = sampleAt(cursor, line.x.length);
    if (!Number.isFinite(line.x[k]) || !Number.isFinite(line.y[k])) return null;
    return { cx: geo.p.X(line.x[k]), cy: geo.p.Y(line.y[k]) };
  };
  const dotA = dotOn(geo.aLine);
  const dotB = dotOn(geo.bLine);

  // Reported upward so the panel header can print it — it is a drawing choice
  // and the reader has to be told, not left to work it out.
  useEffect(() => onExaggeration(geo.exaggerate), [geo.exaggerate, onExaggeration]);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ width: "100%", height: "100%", display: "block", cursor: "crosshair", touchAction: "pinch-zoom", userSelect: "none" }}
      aria-hidden
      {...scrub}
    >
      {/* The road itself, where the sim still called the car on track. Drawn
          first and darkest, so everything else reads as being ON it. */}
      {geo.surface && (
        <path d={geo.surface} fill={inkA(0.11)} stroke={inkA(0.26)} strokeWidth={0.7} />
      )}
      {/* The band between the driver's own lines. On its own when there is no
          measured surface; an overlay showing what was used when there is. */}
      {geo.band && (
        <path
          d={geo.band}
          fill={geo.surface ? tint(INK.accent, 0.22) : tint(INK.accent, 0.18)}
          stroke={geo.surface ? "none" : inkA(0.1)}
          strokeWidth={0.6}
        />
      )}
      <path d={geo.centre} fill="none" stroke={inkA(0.16)} strokeWidth={0.8} strokeDasharray="3 4" />

      {pedalPaths ? (
        <>
          {/* The other lap stays, faint, so the coloured one reads against it. */}
          {(pedals?.which === "A" ? geo.b : geo.a) && (
            <path d={(pedals?.which === "A" ? geo.b : geo.a)!} fill="none" stroke={inkA(0.28)} strokeWidth={1.1} />
          )}
          {pedalPaths.map((r, i) => (
            <path key={i} d={r.d} fill="none" stroke={PEDAL_COLOR[r.state]} strokeWidth={2} strokeLinecap="round" />
          ))}
        </>
      ) : (
        <>
          {geo.b && <path d={geo.b} fill="none" stroke={CH.b} strokeWidth={1.5} opacity={0.85} />}
          {geo.a && <path d={geo.a} fill="none" stroke={CH.a} strokeWidth={1.7} />}
        </>
      )}
      {/* Where the file has no path between two points: dashed, never solid. */}
      {geo.cutB && <path d={geo.cutB} fill="none" stroke={CH.b} strokeWidth={1.2} strokeDasharray="2 3" />}
      {geo.cutA && <path d={geo.cutA} fill="none" stroke={CH.a} strokeWidth={1.2} strokeDasharray="2 3" />}

      {corners.map((c) => {
        const k = sampleAt(c.apex_pct, geo.n);
        const cx = geo.p.X(geo.cx[k]);
        const cy = geo.p.Y(geo.cy[k]);
        const on = c.id === selectedId;
        return (
          <g
            key={c.id}
            onClick={() => onPick(c.id)}
            onPointerDown={(e) => e.stopPropagation()}
            style={{ cursor: "pointer" }}
          >
            <circle cx={cx} cy={cy} r={10} fill={on ? CH.a : INK.bg} opacity={on ? 0.28 : 0.66} />
            <text
              x={cx}
              y={cy + 3.4}
              fill={on ? CH.a : textInk(0.66)}
              fontSize={9.5}
              fontWeight={500}
              textAnchor="middle"
            >
              {cornerLabel(c)}
            </text>
          </g>
        );
      })}

      <g pointerEvents="none">
        <circle cx={geo.p.X(geo.cx[ci])} cy={geo.p.Y(geo.cy[ci])} r={8} fill="none" stroke={INK.text} strokeWidth={1.2} opacity={0.7} />
        {dotB && <circle cx={dotB.cx} cy={dotB.cy} r={3} fill={CH.b} stroke={INK.bg} strokeWidth={1} />}
        {dotA && <circle cx={dotA.cx} cy={dotA.cy} r={3} fill={CH.a} stroke={INK.bg} strokeWidth={1} />}
        {!dotA && !dotB && <circle cx={geo.p.X(geo.cx[ci])} cy={geo.p.Y(geo.cy[ci])} r={3.2} fill={INK.text} />}
      </g>
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

const ZW = 400;
const ZH = 300;

function CornerZoom({
  tb,
  tw,
  corner,
  traceA,
  traceB,
  cursor,
  pedals,
}: {
  tb: TrackBoundary | null;
  tw: TrackWidthData | null;
  corner: Corner;
  traceA: Trace | null;
  traceB: Trace | null;
  /** The shared cursor, a lap fraction. Dots on both lines while it is here. */
  cursor: number;
  pedals: { which: "A" | "B"; name: string; states: PedalState[] } | null;
}) {
  const geo = useMemo(() => {
    const centre = centreOf(tb, tw);
    const n = centre.n;
    // A little either side of the corner window, so the entry and the exit are
    // both in frame — the line through a corner is decided before it starts.
    const pad = Math.round(n * 0.02);
    const from = Math.floor(corner.start_pct * n) - pad;
    const to = Math.ceil(corner.end_pct * n) + pad;

    // True scale here, always: this is the panel that exists so there is
    // somewhere to read real metres.
    const surfL = tb ? boundaryEdge(tb, "left_m") : null;
    const surfR = tb ? boundaryEdge(tb, "right_m") : null;
    const bandL = tw ? edges(tw, "left_m") : null;
    const bandR = tw ? edges(tw, "right_m") : null;
    const a = drivenAgainst(traceA, centre);
    const b = drivenAgainst(traceB, centre);

    const slice = (src: { x: number[]; y: number[] } | null) => {
      if (!src) return null;
      const x: number[] = [];
      const y: number[] = [];
      for (let i = from; i <= to; i++) {
        const k = wrapIndex(i, n);
        if (!Number.isFinite(src.x[k])) continue;
        x.push(src.x[k]);
        y.push(src.y[k]);
      }
      return x.length ? { x, y } : null;
    };

    const fit = [slice(surfL), slice(surfR), slice(bandL), slice(bandR)].filter(
      Boolean,
    ) as { x: number[]; y: number[] }[];
    const p = projectAll(fit.length ? fit : [{ x: centre.x, y: centre.y }], ZW, ZH, 20);
    // Metres per viewBox unit, for the scale bar. The projection is uniform, so
    // one number covers both axes.
    const dx = Math.abs(p.X(1) - p.X(0)) || 1;

    const apex = wrapIndex(Math.floor(corner.apex_pct * n), n);
    const surfaceWidth =
      tb && tb.left_m[apex] != null && tb.right_m[apex] != null
        ? tb.left_m[apex]! - tb.right_m[apex]!
        : null;

    return {
      p,
      pxPerMetre: dx,
      surface: surfL && surfR ? surfaceRibbon(p, surfL, surfR, from, to) : null,
      band: bandL && bandR ? ribbonPath(p, bandL, bandR, from, to, 1) : null,
      centre: linePath(p, { x: centre.x, y: centre.y }, from, to, 1),
      cx: centre.x,
      cy: centre.y,
      a: a ? linePath(p, a, from, to, 1) : null,
      b: b ? linePath(p, b, from, to, 1) : null,
      cutA: a ? cutLinks(p, a, from, to) : "",
      cutB: b ? cutLinks(p, b, from, to) : "",
      aLine: a,
      bLine: b,
      from,
      to,
      apex,
      surfaceWidth,
      usedWidth: tw?.used_width_m[apex] ?? null,
    };
  }, [tb, tw, corner, traceA, traceB]);

  // A 10 m bar, drawn at the projection's own scale.
  const barPx = 10 * geo.pxPerMetre;

  const pedalPaths = useMemo(() => {
    if (!pedals) return null;
    const line = pedals.which === "A" ? geo.aLine : geo.bLine;
    if (!line) return null;
    return pedalRuns(pedals.states, geo.from, geo.to).map((r) => ({
      state: r.state,
      d: linePath(geo.p, line, r.from, r.to, 1),
    }));
  }, [pedals, geo]);
  const shares = pedals ? pedalShares(pedals.states, geo.from, geo.to) : null;

  const dotOn = (line: { x: number[]; y: number[] } | null) => {
    if (!line || line.x.length === 0) return null;
    const m = line.x.length;
    const k = sampleAt(cursor, m);
    if (unwrapInto(k, m, geo.from, geo.to) == null) return null;
    if (!Number.isFinite(line.x[k]) || !Number.isFinite(line.y[k])) return null;
    return { cx: geo.p.X(line.x[k]), cy: geo.p.Y(line.y[k]) };
  };
  const dotA = dotOn(geo.aLine);
  const dotB = dotOn(geo.bLine);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <svg
        viewBox={`0 0 ${ZW} ${ZH}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ width: "100%", flex: 1, minHeight: 0, display: "block" }}
        aria-hidden
      >
        {geo.surface && (
          <path d={geo.surface} fill={inkA(0.11)} stroke={inkA(0.3)} strokeWidth={1} />
        )}
        {geo.band && (
          <path
            d={geo.band}
            fill={geo.surface ? tint(INK.accent, 0.24) : tint(INK.accent, 0.18)}
            stroke={geo.surface ? "none" : inkA(0.14)}
            strokeWidth={0.8}
          />
        )}
        <path d={geo.centre} fill="none" stroke={inkA(0.2)} strokeWidth={1} strokeDasharray="4 5" />
        {pedalPaths ? (
          <>
            {(pedals?.which === "A" ? geo.b : geo.a) && (
              <path d={(pedals?.which === "A" ? geo.b : geo.a)!} fill="none" stroke={inkA(0.3)} strokeWidth={1.4} />
            )}
            {pedalPaths.map((r, i) => (
              <path key={i} d={r.d} fill="none" stroke={PEDAL_COLOR[r.state]} strokeWidth={2.8} strokeLinecap="round" />
            ))}
          </>
        ) : (
          <>
            {geo.b && <path d={geo.b} fill="none" stroke={CH.b} strokeWidth={2.2} opacity={0.9} />}
            {geo.a && <path d={geo.a} fill="none" stroke={CH.a} strokeWidth={2.4} />}
          </>
        )}
        {/* Where the file has no path between two points: dashed, never solid. */}
        {geo.cutB && <path d={geo.cutB} fill="none" stroke={CH.b} strokeWidth={1.6} strokeDasharray="3 4" />}
        {geo.cutA && <path d={geo.cutA} fill="none" stroke={CH.a} strokeWidth={1.6} strokeDasharray="3 4" />}
        {dotB && <circle cx={dotB.cx} cy={dotB.cy} r={4} fill={CH.b} stroke={INK.bg} strokeWidth={1.2} />}
        {dotA && <circle cx={dotA.cx} cy={dotA.cy} r={4} fill={CH.a} stroke={INK.bg} strokeWidth={1.2} />}

        <circle
          cx={geo.p.X(geo.cx[geo.apex])}
          cy={geo.p.Y(geo.cy[geo.apex])}
          r={4}
          fill="none"
          stroke={inkA(0.5)}
          strokeWidth={1.2}
        />

        {barPx > 8 && barPx < ZW * 0.7 && (
          <g>
            <line
              x1={16}
              y1={ZH - 14}
              x2={16 + barPx}
              y2={ZH - 14}
              stroke={inkA(0.45)}
              strokeWidth={1.4}
            />
            <line x1={16} y1={ZH - 18} x2={16} y2={ZH - 10} stroke={inkA(0.45)} strokeWidth={1.4} />
            <line
              x1={16 + barPx}
              y1={ZH - 18}
              x2={16 + barPx}
              y2={ZH - 10}
              stroke={inkA(0.45)}
              strokeWidth={1.4}
            />
            <text x={16 + barPx / 2} y={ZH - 20} fill={textInk(0.45)} fontSize={9} textAnchor="middle">
              10 m
            </text>
          </g>
        )}
      </svg>

      <div style={{ display: "flex", gap: "var(--space-4)", flex: "none", paddingTop: 6 }}>
        {geo.surfaceWidth != null && (
          <div>
            <Eyebrow size={9}>track at the apex</Eyebrow>
            <div className="num" style={{ font: "500 15px var(--font-heading)", marginTop: 2, color: CH.a }}>
              {fixed(geo.surfaceWidth, 1)} <span style={{ fontSize: 10, color: dim(38) }}>m</span>
            </div>
          </div>
        )}
        {geo.usedWidth != null && (
          <div>
            <Eyebrow size={9}>of which you used</Eyebrow>
            <div className="num" style={{ font: "500 15px var(--font-heading)", marginTop: 2 }}>
              {fixed(geo.usedWidth, 1)} <span style={{ fontSize: 10, color: dim(38) }}>m</span>
            </div>
          </div>
        )}
        <div>
          <Eyebrow size={9}>corner</Eyebrow>
          <div style={{ fontSize: 12, color: dim(62), marginTop: 4 }}>
            {fmtCornerGeometry(corner.radius_m, corner.dir)}
          </div>
        </div>
        {shares && pedals && (
          <div>
            <Eyebrow size={9}>{`${pedals.name}, through this stretch`}</Eyebrow>
            <div className="num" style={{ fontSize: 12, color: dim(62), marginTop: 4, display: "flex", gap: 8 }}>
              {(Object.keys(PEDAL_COLOR) as PedalState[])
                .filter((k) => shares[k] > 0)
                .map((k) => (
                  <span key={k} style={{ color: PEDAL_COLOR[k] }}>
                    {PEDAL_LABEL[k]} {Math.round(shares[k] * 100)}%
                  </span>
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function WidthProfile({
  tb,
  tw,
  corners,
  selectedId,
}: {
  tb: TrackBoundary | null;
  tw: TrackWidthData | null;
  corners: Corner[];
  selectedId: number | null;
}) {
  const VBW = 620;
  const VBH = 96;
  const PLOT_TOP = 16;
  const PLOT_BOTTOM = 74;

  const geo = useMemo(() => {
    // The measured track when there is one, else the band the driver used.
    // Nulls survive as gaps in the plot, the same as they do on the map.
    const w: (number | null)[] = tb
      ? tb.left_m.map((l, i) => (l == null || tb.right_m[i] == null ? null : l - tb.right_m[i]!))
      : (tw?.used_width_m ?? []);
    const n = w.length;
    const seen = w.filter((v): v is number => v != null);
    const hi = Math.max(1, ...seen);
    const X = (i: number) => 30 + (i / Math.max(n - 1, 1)) * (VBW - 34);
    const Y = (v: number) => PLOT_BOTTOM - (v / hi) * (PLOT_BOTTOM - PLOT_TOP);
    // ~200 points is enough for the shape and keeps the path string small.
    // Runs of measured bins become separate filled shapes, so an unmeasured
    // stretch is a gap in the plot rather than a dip to zero width.
    const step = Math.max(1, Math.round(n / 200));
    const parts: string[] = [];
    let run: string[] = [];
    let runStart = 0;
    const flush = (endIdx: number) => {
      if (run.length >= 2) {
        parts.push(
          `M ${X(runStart).toFixed(1)} ${PLOT_BOTTOM} L ${run.join(" L ")} L ${X(endIdx).toFixed(1)} ${PLOT_BOTTOM} Z`,
        );
      }
      run = [];
    };
    for (let i = 0; i < n; i += step) {
      const v = w[i];
      if (v == null) {
        flush(Math.max(0, i - step));
        continue;
      }
      if (run.length === 0) runStart = i;
      run.push(`${X(i).toFixed(1)} ${Y(v).toFixed(1)}`);
    }
    flush(n - 1);

    return { hi, X, Y, area: parts.join(" "), n };
  }, [tb, tw]);

  return (
    <svg viewBox={`0 0 ${VBW} ${VBH}`} style={{ width: "100%", height: VBH, display: "block" }} aria-hidden>
      {corners.map((c) => {
        const x = geo.X(Math.floor(c.start_pct * geo.n));
        const w = Math.max(2, geo.X(Math.ceil(c.end_pct * geo.n)) - x);
        const on = c.id === selectedId;
        return (
          <g key={c.id}>
            <rect x={x} y={PLOT_TOP - 6} width={w} height={PLOT_BOTTOM - PLOT_TOP + 6} fill={inkA(on ? 0.09 : 0.04)} />
            <text
              x={x + w / 2}
              y={PLOT_TOP - 9}
              fill={on ? CH.a : textInk(0.32)}
              fontSize={8.5}
              fontWeight={500}
              textAnchor="middle"
            >
              {cornerLabel(c)}
            </text>
          </g>
        );
      })}

      <line x1={30} y1={PLOT_BOTTOM} x2={VBW - 4} y2={PLOT_BOTTOM} stroke={inkA(0.12)} />
      <path d={geo.area} fill={tint(INK.accent, 0.22)} stroke={CH.a} strokeWidth={1.2} />

      <text x={26} y={PLOT_TOP + 3} fill={textInk(0.34)} fontSize={9} textAnchor="end">
        {geo.hi.toFixed(0)} m
      </text>
      <text x={26} y={PLOT_BOTTOM + 3} fill={textInk(0.34)} fontSize={9} textAnchor="end">
        0
      </text>
      <text x={30} y={VBH - 4} fill={textInk(0.3)} fontSize={9}>
        start
      </text>
      <text x={VBW - 4} y={VBH - 4} fill={textInk(0.3)} fontSize={9} textAnchor="end">
        one lap, by distance
      </text>
    </svg>
  );
}

