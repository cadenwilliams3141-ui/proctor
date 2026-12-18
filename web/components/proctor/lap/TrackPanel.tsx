"use client";

/* The "Road" panel (2026-12-15): the road at true scale, its edges, and the
 * two laps' lines on it.
 *
 * The road is built here from this session's clean laps (lib/proctor/road.ts):
 * what their cars covered, the stored boundary where it agrees, and an
 * assumed road width placed by where the line meets the edges. An edge is
 * solid where a clean lap's car reached it and dashed where it is assumed;
 * the darker band is where the clean laps ran. Laps A and B are drawn on it,
 * each with its car at the shared cursor.
 *
 * Three views: the whole lap and the corner the tabs are on, both turned to
 * fill the panel unless north up is asked for, and a chase view behind lap
 * B's car that turns with the road. The wheel zooms at the pointer, a drag
 * moves the map, a click puts the cursor on lap B's line, a double click puts
 * the view back.
 *
 * A replay starts both cars level and runs each on its own lap's clock, so
 * the gap between them on the road is the time between them, and the chip
 * says how much. In the corner view it goes round the corner again and again.
 *
 * Under the map, the road across at the cursor: its edges, where each clean
 * lap's car was, and laps A and B, with the room lap B left to the widest
 * clean lap either side. Every position is measured except the dashed
 * edges and a lap's dotted stretches (lineCheck's CUT and STALL), and the
 * panel says which is which.
 *
 * On the road, what the sim said was under the middle of the car: kerbs
 * where it rode one, dots where it crossed the white line at an edge, and a
 * mark where a lap left the track; a click on a mark shows that lap. */

import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Pause, Play, Plus } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import { CH, INK, dim } from "@/lib/proctor/channels";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { elapsedCurve } from "@/lib/proctor/ledger";
import { PEDAL_COLOR, PEDAL_LABEL, pedalRuns, pedalStates, type PedalState } from "@/lib/proctor/pedals";
import { CAR_HALF_WIDTH_M, ROAD_WIDTH_M, buildRoad } from "@/lib/proctor/road";
import { indexAt, nearestSample, pctAt, sampleAt } from "@/lib/proctor/scrub";
import { pickCorner, useProctor } from "@/lib/proctor/store";
import {
  advanceRun,
  camMatrix,
  clusterMarks,
  cornerIndices,
  cornerSpan,
  cutBridges,
  dotsPath,
  edgeRuns,
  excursionMarks,
  fitCam,
  fitTurned,
  followCam,
  frameAt,
  ghostIndex,
  grooveBand,
  labelAnchor,
  lapPath,
  loopPath,
  nextLap,
  panBy,
  poseAtIndex,
  ribbonPath,
  roadHeading,
  roadOrigin,
  runGap,
  scaleBar,
  sectionAt,
  spanPath,
  startRun,
  surfaceMarks,
  toScreen,
  toWorld,
  zoomAt,
  type Cam,
  type Excursion,
  type Run,
  type Section,
} from "@/lib/proctor/trackView";
import type { Trace } from "@/lib/proctor/types";

type View = "lap" | "corner" | "chase";

const ASPHALT = "#373a47";
const GROOVE = "rgba(14,15,22,.5)";
const PAD = 26;
/** The chase view shows this much road, bottom to top, until zoomed. */
const CHASE_SPAN_M = 160;
/** The car marker: drawn, not measured. Its width is the road model's. */
const CAR_LENGTH_M = 4.6;
/** Closest zoom, pixels per metre. */
const MAX_S = 60;
/** Replay speeds, times real time. */
const RATES = [0.25, 0.5, 1, 2, 4];
/** How often a replay moves the shared cursor: the other panels follow it,
 *  and redrawing them every frame is not needed to keep up. */
const SYNC_MS = 100;
const NORTH_KEY = "proctor-road-north-v1";
/** A kerb is drawn this wide, in blocks this long, metres: assumed. The data
 *  says where the middle of the car was on one, not how big it is. */
const KERB_W_M = 1;
const KERB_BLOCK_M = 1.5;
const KERB_RED = "#b8433a";
const KERB_WHITE = "#d8d8de";

export default function TrackPanel() {
  const { bundle, cleanLaps, traceA, traceB, state, dispatch, selectedCornerId, whoA, whoB } = useProctor();
  const [view, setView] = useState<View>("corner");
  const [byPedals, setByPedals] = useState(false);
  const [custom, setCustom] = useState<{ key: string; cam: Cam } | null>(null);
  const [span, setSpan] = useState(CHASE_SPAN_M);
  const [northUp, setNorthUp] = useState(false);
  useEffect(() => {
    try {
      setNorthUp(localStorage.getItem(NORTH_KEY) === "1");
    } catch {}
  }, []);
  const turnNorth = (v: boolean) => {
    setNorthUp(v);
    setCustom(null);
    try {
      localStorage.setItem(NORTH_KEY, v ? "1" : "0");
    } catch {}
  };

  const room = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = room.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.max(1, Math.floor(e.contentRect.width));
      const h = Math.max(1, Math.floor(e.contentRect.height));
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* The road, from the clean laps; from lap B alone when there are none. */
  const fallback = cleanLaps.length === 0 ? traceB : null;
  const built = useMemo(() => {
    if (!bundle) return null;
    const clean = cleanLaps.map((n) => bundle.traces[n]).filter((t): t is Trace => t != null);
    const from = clean.length ? clean : fallback ? [fallback] : [];
    const origin = roadOrigin(bundle.trackWidth?.origin, bundle.trackBoundary?.origin, from);
    if (!origin) return null;
    const road = buildRoad(from, origin, bundle.trackBoundary);
    if (!road) return null;
    const laps = from.map((t) => lapPath(t, origin));
    const band = clean.length ? grooveBand(road, laps) : null;
    // What was under the car, from every lap that carries the reading.
    const read = Object.values(bundle.traces)
      .filter((t) => t.surface)
      .map((t) => ({ lap: t.lap_number, path: lapPath(t, origin), surface: t.surface }));
    const marks = surfaceMarks(road, read);
    const trips = bundle.trackEdges?.surface?.excursions ?? [];
    const timed = new Set(bundle.laps.filter((l) => l.lap_time_s != null).map((l) => l.lap_number));
    const offs = excursionMarks(trips, bundle.traces, timed, origin);
    return {
      origin,
      road,
      laps,
      clean: clean.length,
      ribbon: ribbonPath(road.leftX, road.leftY, road.rightX, road.rightY),
      groove: band ? ribbonPath(band.lx, band.ly, band.rx, band.ry) : null,
      reached: edgeRuns(road.leftX, road.leftY, road.reachedLeft, true) + edgeRuns(road.rightX, road.rightY, road.reachedRight, true),
      assumed:
        edgeRuns(road.leftX, road.leftY, road.reachedLeft, false) + edgeRuns(road.rightX, road.rightY, road.reachedRight, false),
      anchors: (bundle.corners ?? []).map((c) => ({ corner: c, at: labelAnchor(road, sampleAt(c.apex_pct, road.n)) })),
      marks,
      kerbs: marks.kerbs.map((k) => spanPath(k, 0, k.x.length - 1)).join(""),
      offs,
      tripsLeftOut: trips.length - offs.length,
    };
  }, [bundle, cleanLaps, fallback]);
  /* The white line's dots: lap B's own drawn in its colour. */
  const dots = useMemo(() => {
    if (!built) return null;
    const mine = built.marks.paint.filter((p) => p.lap === state.lapB);
    const rest = built.marks.paint.filter((p) => p.lap !== state.lapB);
    return { mine: dotsPath(mine), rest: dotsPath(rest) };
  }, [built, state.lapB]);

  const lineA = useMemo(() => (built && traceA ? lapPath(traceA, built.origin) : null), [built, traceA]);
  const lineB = useMemo(() => (built && traceB ? lapPath(traceB, built.origin) : null), [built, traceB]);
  const dA = useMemo(() => (lineA ? loopPath(lineA) : ""), [lineA]);
  const dB = useMemo(() => (lineB ? loopPath(lineB) : ""), [lineB]);
  // Where a lap's line jumped and the file has no path between (lineCheck).
  const cutA = useMemo(() => (lineA ? cutBridges(lineA) : ""), [lineA]);
  const cutB = useMemo(() => (lineB ? cutBridges(lineB) : ""), [lineB]);
  const pedalPaths = useMemo(() => {
    if (!byPedals || !lineB || !traceB) return null;
    const states = pedalStates(traceB);
    return pedalRuns(states, 0, states.length).map((r) => ({ state: r.state, d: spanPath(lineB, r.from, r.to) }));
  }, [byPedals, lineB, traceB]);
  const clockA = useMemo(() => (traceA ? elapsedCurve(traceA) : null), [traceA]);
  const clockB = useMemo(() => (traceB ? elapsedCurve(traceB) : null), [traceB]);

  const corner = bundle?.corners.find((c) => c.id === selectedCornerId) ?? null;
  const ds = built ? built.road.lengthM / built.road.n : 0;

  /* The replay. Its clocks are kept in it, so a frame never mixes laps; its
     tag says which view started it, and only that view resumes it. */
  const [run, setRun] = useState<(Run & { tag: string }) | null>(null);
  const [rate, setRate] = useState(1);
  const sent = useRef<number[]>([]);
  const lastSync = useRef(0);
  useEffect(() => setRun(null), [traceA, traceB]);
  useEffect(() => {
    if (!run?.playing) return;
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      // A tab in the background pauses frames: never jump on its return.
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setRun((r) => (r && r.playing ? advanceRun(r, dt * rate) : r));
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [run?.playing, rate]);
  const n = built?.road.n ?? 0;
  const runCursor = run && n ? pctAt(run.uB, n) : null;
  // The other panels follow the replay, a few times a second and exactly
  // where it stops.
  useEffect(() => {
    if (runCursor == null || !run) return;
    const now = performance.now();
    if (run.playing && now - lastSync.current < SYNC_MS) return;
    lastSync.current = now;
    sent.current = [...sent.current.slice(-3), runCursor];
    dispatch({ t: "cursor", cursor: runCursor });
  }, [runCursor, run, dispatch]);
  // Moving the cursor anywhere else ends the replay.
  useEffect(() => {
    if (run && !sent.current.includes(state.cursor)) setRun(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.cursor]);

  const tag = view === "corner" && corner ? `corner:${corner.id}` : "lap";
  const resumable = run != null && !run.playing && run.uB < run.end && run.tag === tag;
  const play = () => {
    if (!built || !clockB || !traceB) return;
    if (resumable) {
      setRun({ ...run, playing: true });
      return;
    }
    const r = built.road;
    let from = indexAt(state.cursor, r.n);
    let end = from + r.n;
    let loop = false;
    if (view === "corner" && corner) {
      // Round the corner with a little road either side, inside its frame.
      const sp = cornerSpan(corner, r.n, { ds });
      from = Math.round((sp.from + sp.lo) / 2);
      end = Math.round((sp.hi + sp.to) / 2);
      loop = true;
    }
    lastSync.current = 0;
    setRun({
      ...startRun(clockB, traceB.lap_time_s, traceA ? clockA : null, traceA?.lap_time_s ?? 0, from, end, loop),
      tag,
    });
  };
  const pause = () => run && setRun({ ...run, playing: false });

  /* The view's own framing; a zoom or drag replaces it until the view, the
     corner or the turn changes. */
  const key = `${view}:${selectedCornerId ?? "-"}:${northUp ? "n" : "t"}`;
  const auto = useMemo(() => {
    if (!built || !size) return null;
    const r = built.road;
    const fit = northUp ? fitCam : fitTurned;
    const whole = () => fit([...r.leftX, ...r.rightX], [...r.leftY, ...r.rightY], size.w, size.h, PAD);
    if (view === "corner" && corner) {
      const idx = cornerIndices(corner, r.n, { ds });
      return (
        fit(
          idx.flatMap((i) => [r.leftX[i], r.rightX[i]]),
          idx.flatMap((i) => [r.leftY[i], r.rightY[i]]),
          size.w,
          size.h,
          PAD,
        ) ?? whole()
      );
    }
    return whole();
  }, [built, size, view, corner, northUp, ds]);

  // Where the cars are: at the cursor, or on their own clocks in a replay.
  const fB = run ? run.uB : n ? indexAt(state.cursor, n) : 0;
  const gA = run ? ghostIndex(run) : null;
  const fA = run ? (gA ?? fB) : fB;
  const poseA = lineA ? poseAtIndex(lineA, fA) : null;
  const poseB = lineB ? poseAtIndex(lineB, fB) : null;
  let cam: Cam | null = custom && custom.key === key ? custom.cam : auto;
  if (view === "chase" && built && size) {
    const at = poseB ?? poseA;
    if (at) cam = followCam(at.x, at.y, roadHeading(built.road, fB), span, size.h);
  }

  /* The wheel zooms; read through a ref so the listener is added once. */
  const live = useRef({ cam, view, key, size, auto });
  live.current = { cam, view, key, size, auto };
  useEffect(() => {
    const el = room.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const { cam, view, key, size, auto } = live.current;
      if (!cam || !size) return;
      e.preventDefault();
      const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : 1) * 0.0015);
      if (view === "chase") {
        setSpan((s) => Math.min(4000, Math.max(30, s / k)));
        return;
      }
      const r = el.getBoundingClientRect();
      const floor = (auto?.s ?? cam.s) * 0.5;
      const kk = Math.min(MAX_S, Math.max(floor, cam.s * k)) / cam.s;
      setCustom({ key, cam: zoomAt(cam, size.w, size.h, e.clientX - r.left, e.clientY - r.top, kk) });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomBy = (k: number) => {
    if (!cam || !size) return;
    if (view === "chase") {
      setSpan((s) => Math.min(4000, Math.max(30, s / k)));
      return;
    }
    const floor = (auto?.s ?? cam.s) * 0.5;
    const kk = Math.min(MAX_S, Math.max(floor, cam.s * k)) / cam.s;
    setCustom({ key, cam: zoomAt(cam, size.w, size.h, size.w / 2, size.h / 2, kk) });
  };
  const reset = () => {
    setCustom(null);
    setSpan(CHASE_SPAN_M);
  };

  /* A drag moves the map; a press that does not move is a click, and puts
     the cursor at the nearest point of lap B's line. */
  const drag = useRef<{ x: number; y: number; moved: boolean; cam: Cam } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !cam) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, moved: false, cam };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    if (view !== "chase") setCustom({ key, cam: panBy(d.cam, dx, dy) });
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved || !cam || !size || !room.current) return;
    const line = lineB ?? lineA;
    if (!line) return;
    const r = room.current.getBoundingClientRect();
    const [wx, wy] = toWorld(cam, size.w, size.h, e.clientX - r.left, e.clientY - r.top);
    const near = nearestSample(wx, wy, line.x, line.y);
    if (near && near.dist * cam.s < 40) dispatch({ t: "cursor", cursor: pctAt(near.index, line.x.length) });
  };

  const nameA = whoA?.mid ?? "lap A";
  const nameB = whoB?.mid ?? `lap ${state.lapB ?? "B"}`;

  if (!bundle) return null;
  if (!built) {
    return (
      <section aria-label="Track" style={{ flex: 1, padding: "14px 16px", fontSize: 12, color: dim(55) }}>
        No road to draw: no lap of this session has positions.
      </section>
    );
  }
  const { road } = built;
  const at = ((Math.round(fB) % road.n) + road.n) % road.n;
  const section = built.clean > 0 ? sectionAt(road, at, built.laps, lineA, lineB) : null;
  const gap = run ? runGap(run) : null;
  const startTick = run ? frameAt(road, ((Math.round(run.from) % road.n) + road.n) % road.n) : null;

  return (
    <section
      aria-label="Track"
      style={{ flex: 1, minHeight: 0, minWidth: 0, padding: "8px 12px 10px", display: "flex", flexDirection: "column", gap: 7 }}
    >
      <div style={{ flex: "none", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px" }}>
        <Seg
          label="View"
          value={view}
          onChange={(v) => setView(v)}
          options={[
            ["lap", "Lap"],
            ["corner", "Corner"],
            ["chase", "Chase"],
          ]}
          disabled={{ corner: !corner }}
        />
        <Seg
          label="Colour lap B by"
          value={byPedals ? "pedals" : "lap"}
          onChange={(v) => setByPedals(v === "pedals")}
          options={[
            ["lap", "Lines"],
            ["pedals", "Pedals"],
          ]}
        />
        <Fine width={360}>
          <TrackNote
            clean={built.clean}
            gaps={cutA !== "" || cutB !== ""}
            road={road}
            sessions={bundle.trackBoundary?.sessions_contributed ?? 1}
            surface={{
              laps: built.marks.laps,
              of: Object.keys(bundle.traces).length,
              kerbs: built.marks.kerbs.length,
              paint: built.marks.paint.length,
              offs: built.offs.length,
              leftOut: built.tripsLeftOut,
              measured: bundle.trackEdges?.surface?.measured === true,
            }}
          />
        </Fine>
        <Legend
          nameA={nameA}
          nameB={nameB}
          pedals={byPedals}
          hasBand={built.groove != null}
          kerbs={built.kerbs !== ""}
          paint={built.marks.paint.length > 0}
          offs={built.offs.length > 0}
          cut={cutA !== "" || cutB !== ""}
        />
      </div>

      <div
        ref={room}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={reset}
        style={{
          flex: 1,
          minHeight: 0,
          position: "relative",
          borderRadius: "var(--radius-sm)",
          overflow: "hidden",
          background: "rgba(0,0,0,.14)",
          cursor: view === "chase" ? "pointer" : "grab",
          touchAction: "none",
          userSelect: "none",
          WebkitUserSelect: "none",
        }}
      >
        {size && cam && (
          <svg
            width={size.w}
            height={size.h}
            viewBox={`0 0 ${size.w} ${size.h}`}
            role="img"
            aria-label={`The road under your clean laps, with ${nameA} and ${nameB} on it`}
            style={{ position: "absolute", inset: 0, display: "block" }}
          >
            <g transform={`matrix(${camMatrix(cam, size.w, size.h).map((v) => +v.toFixed(5)).join(" ")})`}>
              <path d={built.ribbon} fill={ASPHALT} />
              {built.groove && <path d={built.groove} fill={GROOVE} />}
              {built.kerbs && <Kerbs d={built.kerbs} s={cam.s} />}
              <StartLine road={road} />
              {startTick && (
                <line
                  x1={startTick.cx + startTick.half * startTick.ux}
                  y1={startTick.cy + startTick.half * startTick.uy}
                  x2={startTick.cx - startTick.half * startTick.ux}
                  y2={startTick.cy - startTick.half * startTick.uy}
                  stroke={dim(70)}
                  strokeWidth={1.4}
                  strokeDasharray="3 2"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <path d={built.assumed} fill="none" stroke={dim(42)} strokeWidth={1.1} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
              <path d={built.reached} fill="none" stroke={INK.text} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              {dA && (
                <path d={dA} fill="none" stroke={CH.a} strokeWidth={1.6} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              )}
              {cutA && (
                <path d={cutA} fill="none" stroke={CH.a} strokeWidth={1.4} strokeDasharray={CUT_DASH} vectorEffect="non-scaling-stroke" />
              )}
              {pedalPaths
                ? pedalPaths.map((p, k) => (
                    <path
                      key={k}
                      d={p.d}
                      fill="none"
                      stroke={PEDAL_COLOR[p.state]}
                      strokeWidth={2.4}
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))
                : dB && (
                    <path d={dB} fill="none" stroke={CH.b} strokeWidth={2.2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  )}
              {cutB && (
                <path d={cutB} fill="none" stroke={CH.b} strokeWidth={1.8} strokeDasharray={CUT_DASH} vectorEffect="non-scaling-stroke" />
              )}
              {dots?.rest && (
                <path d={dots.rest} fill="none" stroke={KERB_WHITE} strokeOpacity={0.75} strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              )}
              {dots?.mine && (
                <g>
                  <path d={dots.mine} fill="none" stroke={INK.bg} strokeWidth={6.5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  <path d={dots.mine} fill="none" stroke={CH.b} strokeWidth={4} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </g>
              )}
            </g>
            {built.offs.length > 0 && (
              <OffMarks
                marks={built.offs}
                cam={cam}
                w={size.w}
                h={size.h}
                lapB={state.lapB}
                onPick={(lap, pct) => {
                  dispatch({ t: "lapB", lap });
                  dispatch({ t: "cursor", cursor: pct });
                }}
              />
            )}
            <Labels
              anchors={built.anchors}
              cam={cam}
              w={size.w}
              h={size.h}
              selected={selectedCornerId}
              onPick={(id) => dispatch(pickCorner(bundle.corners, id))}
            />
            {poseA && <Car pose={poseA} cam={cam} w={size.w} h={size.h} color={CH.a} ghost />}
            {poseB && <Car pose={poseB} cam={cam} w={size.w} h={size.h} color={CH.b} />}
            <ScaleBar s={cam.s} h={size.h} />
          </svg>
        )}
        {cam && (
          <North rot={cam.rot} northUp={northUp} onToggle={view === "chase" ? null : () => turnNorth(!northUp)} />
        )}
        {traceB && clockB && (
          <div style={{ position: "absolute", left: 8, top: 8, display: "flex", alignItems: "center", gap: 4 }}>
            <IconButton
              label={
                run?.playing
                  ? "Pause the replay"
                  : resumable
                    ? "Carry on with the replay"
                    : view === "corner" && corner
                      ? "Replay this corner"
                      : "Replay from here"
              }
              onClick={run?.playing ? pause : play}
            >
              {run?.playing ? <Pause size={12} strokeWidth={2.2} /> : <Play size={12} strokeWidth={2.2} />}
            </IconButton>
            <IconButton
              label={`Replay speed ${rate}×`}
              onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
              wide
            >
              <span style={{ font: "600 10px var(--font-heading)" }}>{rate < 1 ? `${rate === 0.25 ? "¼" : "½"}×` : `${rate}×`}</span>
            </IconButton>
            {gap != null && <GapChip gap={gap} nameA={nameA} nameB={nameB} />}
          </div>
        )}
        <div style={{ position: "absolute", right: 8, bottom: 8, display: "flex", gap: 4 }}>
          <IconButton label="Zoom in" onClick={() => zoomBy(1.5)}>
            <Plus size={13} strokeWidth={2} />
          </IconButton>
          <IconButton label="Zoom out" onClick={() => zoomBy(1 / 1.5)}>
            <Minus size={13} strokeWidth={2} />
          </IconButton>
        </div>
      </div>

      {section && size && <Across sec={section} w={size.w} nameB={nameB} />}
    </section>
  );
}

/** The time between the cars in a replay: how much longer lap B has taken
 *  from the start than lap A took to the same place. */
function GapChip({ gap, nameA, nameB }: { gap: number; nameA: string; nameB: string }) {
  const behind = gap > 0.0005;
  const ahead = gap < -0.0005;
  return (
    <span
      title={`From the replay's start to here, ${nameB} has taken ${Math.abs(gap).toFixed(3)} s ${behind ? "longer than" : ahead ? "less than" : "the same as"} ${nameA}`}
      style={{
        padding: "3px 7px",
        borderRadius: 6,
        background: "rgba(22,24,38,.82)",
        boxShadow: `inset 0 0 0 1px ${dim(14)}`,
        font: "600 10.5px var(--font-heading)",
        color: behind ? CH.loss : ahead ? CH.gain : dim(70),
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {gap >= 0 ? "+" : "−"}
      {Math.abs(gap).toFixed(2)} s
    </span>
  );
}

/** A choice of a few, in one row. */
function Seg<T extends string>({
  label,
  value,
  onChange,
  options,
  disabled = {},
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
  disabled?: Partial<Record<T, boolean>>;
}) {
  return (
    <div role="group" aria-label={label} style={{ display: "flex", gap: 2, padding: 2, borderRadius: 8, background: dim(6) }}>
      {options.map(([v, text]) => {
        const on = v === value;
        const off = disabled[v] === true;
        return (
          <button
            key={v}
            type="button"
            className="pk"
            aria-pressed={on}
            disabled={off}
            onClick={() => onChange(v)}
            style={{
              border: 0,
              padding: "3px 9px",
              whiteSpace: "nowrap",
              borderRadius: 6,
              font: "500 10.5px var(--font-heading)",
              color: on ? INK.bg : off ? dim(28) : dim(62),
              background: on ? INK.text : "transparent",
            }}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

/** A lap's line where the file has no path: short dashes, apart from the
 *  long ones of an assumed edge. */
const CUT_DASH = "2 3";

function Legend({
  nameA,
  nameB,
  pedals,
  hasBand,
  kerbs,
  paint,
  offs,
  cut,
}: {
  nameA: string;
  nameB: string;
  pedals: boolean;
  hasBand: boolean;
  kerbs: boolean;
  paint: boolean;
  offs: boolean;
  cut: boolean;
}) {
  const key = (swatch: React.ReactNode, text: string) => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
      {swatch}
      {text}
    </span>
  );
  const line = (color: string, dashed = false) => (
    <svg width={16} height={6} aria-hidden>
      <line x1={0} y1={3} x2={16} y2={3} stroke={color} strokeWidth={dashed ? 1.2 : 1.6} strokeDasharray={dashed ? "4 3" : undefined} />
    </svg>
  );
  return (
    <div
      style={{
        marginLeft: "auto",
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "flex-end",
        gap: "4px 11px",
        alignItems: "center",
        fontSize: 10.5,
        color: dim(50),
      }}
    >
      {key(line(INK.text), "edge reached")}
      {key(line(dim(42), true), "assumed")}
      {hasBand &&
        key(
          <svg width={16} height={9} aria-hidden>
            <rect width={16} height={9} rx={2} fill={ASPHALT} />
            <rect y={2.5} width={16} height={4} fill={GROOVE} />
          </svg>,
          "your laps",
        )}
      {kerbs &&
        key(
          <svg width={16} height={6} aria-hidden>
            <line x1={0} y1={3} x2={16} y2={3} stroke={KERB_WHITE} strokeWidth={4} />
            <line x1={0} y1={3} x2={16} y2={3} stroke={KERB_RED} strokeWidth={4} strokeDasharray="3 3" />
          </svg>,
          "kerb",
        )}
      {paint &&
        key(
          <svg width={8} height={8} aria-hidden>
            <circle cx={4} cy={4} r={1.7} fill={KERB_WHITE} />
          </svg>,
          "white line",
        )}
      {offs &&
        key(
          <svg width={12} height={12} aria-hidden>
            <path d={diamond(5, 6, 6)} fill={CH.loss} stroke={INK.bg} strokeWidth={1.2} />
          </svg>,
          "off track",
        )}
      {key(line(CH.a), nameA)}
      {pedals
        ? (Object.keys(PEDAL_COLOR) as PedalState[]).map((k) => (
            <span key={k}>{key(line(PEDAL_COLOR[k]), PEDAL_LABEL[k])}</span>
          ))
        : key(line(CH.b), nameB)}
      {cut &&
        key(
          <svg width={16} height={6} aria-hidden>
            <line x1={0} y1={3} x2={16} y2={3} stroke={dim(70)} strokeWidth={1.4} strokeDasharray={CUT_DASH} />
          </svg>,
          "not recorded",
        )}
    </div>
  );
}

/** The fine print: what is measured, what is assumed, and the known limit. */
interface SurfaceSummary {
  /** Laps that carry what was under the car, of how many laps here. */
  laps: number;
  of: number;
  kerbs: number;
  paint: number;
  /** Trips off the track drawn, and those on laps with no time. */
  offs: number;
  leftOut: number;
  /** Whether the sim's off-track flag was read for this session at all. */
  measured: boolean;
}

function TrackNote({
  clean,
  gaps,
  road,
  sessions,
  surface,
}: {
  clean: number;
  /** Lap A or B has a stretch the file does not record (a jump or a spin). */
  gaps: boolean;
  road: ReturnType<typeof buildRoad> & object;
  sessions: number;
  surface: SurfaceSummary;
}) {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <>
      <p style={{ margin: "0 0 8px" }}>
        The road is drawn from where your car went.{" "}
        {clean > 0 ? `${clean} clean ${clean === 1 ? "lap" : "laps"}` : "Lap B alone (no clean lap)"} set how far
        either side your car reached, a car&apos;s width wide (assumed {2 * CAR_HALF_WIDTH_M} m).
        {road.fromBoundary > 0 &&
          ` The sim's own on-track flag, over every lap of ${sessions} ${sessions === 1 ? "session" : "sessions"} here, widened it at ${pct(road.fromBoundary / road.n)} of the lap, where it agrees with these laps.`}
      </p>
      <p style={{ margin: "0 0 8px" }}>
        Beyond that it is assumed: a road {ROAD_WIDTH_M} m wide, placed so its edges sit against your car where a
        line usually touches them (outside before a bend, inside at the apex, outside after). Solid edges are
        where a clean lap&apos;s car got to, {pct(road.reachedShare)} of them here: the real edge is there or
        further out. Dashed edges are the assumption, and the real edge can be either side.
      </p>
      <p style={{ margin: 0 }}>
        Where your line touches neither edge, such as a chicane taken straight, only the assumption places the
        road and it can be several metres out. No map data comes from outside your files. The darker band is the
        middle 80% of your clean laps, a car wide.
      </p>
      <p style={{ margin: "8px 0 0" }}>
        Each lap&apos;s line is a smooth curve through its recorded points.
        {gaps &&
          " Dotted is not recorded: straight where the car moved further than lap distance did, curved where it spun (lap distance stalled while it turned), joining the points either side. Nothing is measured off a dotted stretch."}
      </p>
      <p style={{ margin: "8px 0 0" }}>
        {surface.laps > 0 ? (
          <>
            Kerbs are where the middle of your car was on one, over{" "}
            {surface.laps === surface.of ? `all ${surface.of}` : `${surface.laps} of ${surface.of}`} laps, drawn
            where those laps rode them and {KERB_W_M} m wide (assumed). A wheel on a kerb with the middle of the car still
            on the road is not in the data, so the track has more kerb than is drawn.
            {surface.paint > 0 &&
              " White dots are the middle of the car on the white line near an edge: half the car past it. Lap B's own are in its colour."}
          </>
        ) : (
          "Kerbs and the white line show once this session's file is uploaded again: what was under the car is recorded for new uploads only."
        )}
        {surface.offs > 0 &&
          ` Red marks are where a lap left the track by the sim's own flag (${surface.offs} ${surface.offs === 1 ? "time" : "times"}${
            surface.leftOut > 0
              ? `; ${surface.leftOut} on ${surface.leftOut === 1 ? "a lap with no time is" : "laps with no time are"} left out`
              : ""
          }). Click one to show that lap.`}
        {surface.offs === 0 &&
          surface.leftOut === 0 &&
          surface.measured &&
          " By the sim's own flag, no lap left the track."}
      </p>
    </>
  );
}

/** The kerbs the middle of a car rode: red and white blocks, true size when
 *  the map is close enough, never thinner than a few pixels. */
function Kerbs({ d, s }: { d: string; s: number }) {
  const w = Math.max(3, KERB_W_M * s).toFixed(2);
  const dash = Math.max(3, KERB_BLOCK_M * s).toFixed(2);
  return (
    <g pointerEvents="none">
      <path d={d} fill="none" stroke={KERB_WHITE} strokeWidth={w} vectorEffect="non-scaling-stroke" />
      <path d={d} fill="none" stroke={KERB_RED} strokeWidth={w} strokeDasharray={`${dash} ${dash}`} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

const diamond = (r: number, cx = 0, cy = 0) => `M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z`;

/** "4", "4 and 9", "4, 9 and 17". */
function lapList(laps: number[]): string {
  return laps.length < 2 ? laps.join("") : `${laps.slice(0, -1).join(", ")} and ${laps[laps.length - 1]}`;
}

function offTitle(m: Excursion): string {
  const onto = m.surface && !m.surface.startsWith("material") ? ` onto ${m.surface}` : "";
  return `Lap ${m.lap} left the track here${onto}, for ${(m.ms / 1000).toFixed(2)} s. Click to show it.`;
}

/** Where laps left the track: a mark at the middle of the car where the sim
 *  first said it was off. Marks that would sit on one another are one, with
 *  the number of laps on it, and a click shows each of its laps in turn. */
function OffMarks({
  marks,
  cam,
  w,
  h,
  lapB,
  onPick,
}: {
  marks: Excursion[];
  cam: Cam;
  w: number;
  h: number;
  lapB: number | null;
  onPick: (lap: number, pct: number) => void;
}) {
  const pts = marks.map((m) => {
    const [sx, sy] = toScreen(cam, w, h, m.x, m.y);
    return { sx, sy };
  });
  return (
    <g>
      {clusterMarks(pts, 12).map((g) => {
        const { sx, sy } = pts[g[0]];
        if (sx < -12 || sy < -12 || sx > w + 12 || sy > h + 12) return null;
        const laps = [...new Set(g.map((i) => marks[i].lap))].sort((a, b) => a - b);
        const mine = lapB != null && laps.includes(lapB);
        const title =
          g.length === 1
            ? offTitle(marks[g[0]])
            : `${laps.length === 1 ? "Lap" : "Laps"} ${lapList(laps)} left the track here (${g.length} times). Click to show ${laps.length === 1 ? "it" : "each in turn"}.`;
        const pick = () => {
          const lap = nextLap(laps, lapB);
          const at = g.find((i) => marks[i].lap === lap) ?? g[0];
          onPick(lap, marks[at].pct);
        };
        return (
          <g
            key={g[0]}
            transform={`translate(${sx.toFixed(1)} ${sy.toFixed(1)})`}
            style={{ cursor: "pointer" }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={pick}
            role="button"
            aria-label={title}
          >
            <title>{title}</title>
            <circle r={12} fill="transparent" />
            <path d={diamond(laps.length > 1 ? 7.5 : 6)} fill={CH.loss} stroke={mine ? INK.text : INK.bg} strokeWidth={mine ? 1.8 : 1.3} strokeLinejoin="round" />
            {laps.length > 1 && (
              <text textAnchor="middle" y={3} style={{ font: "700 8px var(--font-heading)" }} fill={INK.bg}>
                {laps.length}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

/** The start and finish, across the road at the first sample. */
function StartLine({ road }: { road: { leftX: number[]; leftY: number[]; rightX: number[]; rightY: number[] } }) {
  const [x1, y1, x2, y2] = [road.leftX[0], road.leftY[0], road.rightX[0], road.rightY[0]];
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={INK.text} strokeWidth={4} vectorEffect="non-scaling-stroke" />
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={INK.bg} strokeWidth={4} strokeDasharray="2.5 2.5" vectorEffect="non-scaling-stroke" />
    </g>
  );
}

/** Corner numbers off the outside edge at each apex, skipping any that would
 *  sit on one already placed (the picked corner always shows). */
function Labels({
  anchors,
  cam,
  w,
  h,
  selected,
  onPick,
}: {
  anchors: { corner: { id: number; name?: string | null }; at: { x: number; y: number; dx: number; dy: number } }[];
  cam: Cam;
  w: number;
  h: number;
  selected: number | null;
  onPick: (id: number) => void;
}) {
  const placed: { id: number; x: number; y: number; text: string; on: boolean }[] = [];
  const order = [...anchors].sort((p, q) => Number(q.corner.id === selected) - Number(p.corner.id === selected));
  for (const { corner, at } of order) {
    const [sx, sy] = toScreen(cam, w, h, at.x, at.y);
    const [ox, oy] = toScreen(cam, w, h, at.x + at.dx, at.y + at.dy);
    const len = Math.hypot(ox - sx, oy - sy) || 1;
    const x = sx + ((ox - sx) / len) * 14;
    const y = sy + ((oy - sy) / len) * 14;
    if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
    const on = corner.id === selected;
    if (!on && placed.some((p) => Math.abs(p.x - x) < 26 && Math.abs(p.y - y) < 17)) continue;
    placed.push({ id: corner.id, x, y, text: cornerLabel(corner as Parameters<typeof cornerLabel>[0]), on });
  }
  return (
    <g>
      {placed.map((p) => {
        const wpx = 8 + p.text.length * 6.4;
        return (
          <g
            key={p.id}
            transform={`translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`}
            style={{ cursor: "pointer" }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={() => onPick(p.id)}
            role="button"
            aria-label={`Corner ${p.text}`}
            aria-pressed={p.on}
          >
            <rect x={-wpx / 2} y={-8} width={wpx} height={16} rx={5} fill={p.on ? INK.text : "rgba(22,24,38,.82)"} stroke={p.on ? "none" : dim(18)} />
            <text textAnchor="middle" y={3.6} style={{ font: "600 10px var(--font-heading)" }} fill={p.on ? INK.bg : dim(78)}>
              {p.text}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** A car at the cursor, at true size when the map is close enough to show it. */
function Car({
  pose,
  cam,
  w,
  h,
  color,
  ghost = false,
}: {
  pose: { x: number; y: number; heading: number };
  cam: Cam;
  w: number;
  h: number;
  color: string;
  ghost?: boolean;
}) {
  const [sx, sy] = toScreen(cam, w, h, pose.x, pose.y);
  const [ax, ay] = toScreen(cam, w, h, pose.x + Math.cos(pose.heading), pose.y + Math.sin(pose.heading));
  const deg = (Math.atan2(ay - sy, ax - sx) * 180) / Math.PI;
  const L = Math.max(CAR_LENGTH_M * cam.s, 13);
  const W = Math.max(2 * CAR_HALF_WIDTH_M * cam.s, 6.5);
  return (
    <g transform={`translate(${sx.toFixed(1)} ${sy.toFixed(1)}) rotate(${deg.toFixed(1)})`} pointerEvents="none">
      <rect
        x={-L / 2}
        y={-W / 2}
        width={L}
        height={W}
        rx={W / 3}
        fill={ghost ? "rgba(22,24,38,.55)" : color}
        stroke={ghost ? color : INK.bg}
        strokeWidth={ghost ? 1.6 : 1.2}
      />
      {/* The nose, so the way it points reads at any size. */}
      <path d={`M${L / 2 - W * 0.55} ${-W * 0.28} L${L / 2 - W * 0.12} 0 L${L / 2 - W * 0.55} ${W * 0.28}`} fill="none" stroke={ghost ? color : INK.bg} strokeWidth={1.2} />
    </g>
  );
}

function ScaleBar({ s, h }: { s: number; h: number }) {
  const { m, px } = scaleBar(s, 80);
  const y = h - 12;
  return (
    <g pointerEvents="none">
      <path d={`M12 ${y - 4}V${y}H${12 + px}V${y - 4}`} fill="none" stroke={dim(55)} strokeWidth={1.2} />
      <text x={12 + px / 2} y={y - 6} textAnchor="middle" style={{ font: "500 10px var(--font-heading)" }} fill={dim(55)}>
        {m >= 1000 ? `${m / 1000} km` : `${m} m`}
      </text>
    </g>
  );
}

/** Which way north is. In the lap and corner views it also switches between
 *  north up and turned to fill the panel. */
function North({ rot, northUp, onToggle }: { rot: number; northUp: boolean; onToggle: (() => void) | null }) {
  const deg = (-rot * 180) / Math.PI;
  // A compass needle: the north half lit, the south half dim.
  const arrow = (
    <svg width={22} height={22} viewBox="-11 -11 22 22" aria-hidden style={{ display: "block" }}>
      <g transform={`rotate(${deg.toFixed(1)})`}>
        <path d="M0 -8.5 L3.2 0 L-3.2 0 Z" fill={northUp ? INK.text : dim(72)} />
        <path d="M0 8.5 L3.2 0 L-3.2 0 Z" fill={dim(26)} />
      </g>
    </svg>
  );
  const box: React.CSSProperties = { position: "absolute", right: 8, top: 8 };
  if (!onToggle) {
    return (
      <div style={{ ...box, pointerEvents: "none", opacity: 0.85 }} aria-hidden>
        {arrow}
      </div>
    );
  }
  const label = northUp ? "North up: turn the map to fill the panel" : "Turned to fill the panel: put north up";
  return (
    <div style={box}>
      <IconButton label={label} onClick={onToggle} pressed={northUp}>
        {arrow}
      </IconButton>
    </div>
  );
}

function IconButton({
  label,
  onClick,
  children,
  wide = false,
  pressed,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  wide?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className="pk"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={onClick}
      style={{
        minWidth: wide ? 30 : 24,
        height: 24,
        padding: 0,
        display: "grid",
        placeItems: "center",
        border: 0,
        borderRadius: 6,
        color: dim(75),
        background: "rgba(22,24,38,.82)",
        boxShadow: `inset 0 0 0 1px ${dim(14)}`,
      }}
    >
      {children}
    </button>
  );
}

/** The road across at the cursor, seen from the driver's seat: its edges,
 *  each clean lap's car, laps A and B, and the room lap B left to the widest
 *  clean lap on either side. */
function Across({ sec, w, nameB }: { sec: Section; w: number; nameB: string }) {
  const H = 30;
  const half = sec.width / 2;
  const k = (w - 90) / (sec.width + 2);
  // Left of travel on the left.
  const X = (o: number) => w / 2 - o * k;
  const carW = 2 * CAR_HALF_WIDTH_M * k;
  const room = (v: number | null) => (v == null ? null : Math.abs(v) < 0.05 ? 0 : v);
  const left = sec.b != null && sec.widestLeft != null ? room(sec.widestLeft - sec.b) : null;
  const right = sec.b != null && sec.widestRight != null ? room(sec.b - sec.widestRight) : null;
  // Room to the widest clean lap; past it, how far past, never a negative room.
  const tag = (v: number | null) =>
    v == null ? "" : v === 0 ? "widest" : v < 0 ? `${(-v).toFixed(1)} m wider` : `${v.toFixed(1)} m`;
  const say = (v: number | null, side: string) =>
    v == null
      ? ""
      : v === 0
        ? `level with your widest clean lap on the ${side}`
        : v < 0
          ? `${(-v).toFixed(1)} m wider than your widest clean lap on the ${side}`
          : `${v.toFixed(1)} m in from your widest clean lap on the ${side}`;
  const said = [say(left, "left"), say(right, "right")].filter(Boolean).join(", ");
  return (
    <div style={{ flex: "none", userSelect: "none" }} aria-label={`Across the road at the marker${said ? `: ${nameB} ${said}` : ""}`}>
      <svg width={w} height={H} style={{ display: "block" }} aria-hidden>
        <text x={4} y={19} style={{ font: "500 10px var(--font-heading)" }} fill={dim(50)}>
          {left != null ? `← ${tag(left)}` : ""}
        </text>
        <text x={w - 4} y={19} textAnchor="end" style={{ font: "500 10px var(--font-heading)" }} fill={dim(50)}>
          {right != null ? `${tag(right)} →` : ""}
        </text>
        <rect x={X(half)} y={6} width={X(-half) - X(half)} height={18} rx={2} fill={ASPHALT} />
        {[
          [half, sec.reachedLeft],
          [-half, sec.reachedRight],
        ].map(([o, reached], j) => (
          <line
            key={j}
            x1={X(o as number)}
            x2={X(o as number)}
            y1={3}
            y2={27}
            stroke={reached ? INK.text : dim(42)}
            strokeWidth={reached ? 1.5 : 1.1}
            strokeDasharray={reached ? undefined : "3 2"}
          />
        ))}
        {sec.laps.map((o, j) => (
          <line key={j} x1={X(o)} x2={X(o)} y1={10} y2={20} stroke={dim(30)} strokeWidth={1} />
        ))}
        {sec.a != null && <rect x={X(sec.a) - carW / 2} y={9} width={carW} height={12} rx={2} fill="none" stroke={CH.a} strokeWidth={1.4} />}
        {sec.b != null && <rect x={X(sec.b) - carW / 2} y={10} width={carW} height={10} rx={2} fill={CH.b} />}
      </svg>
    </div>
  );
}
