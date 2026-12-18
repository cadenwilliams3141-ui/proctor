"use client";

/* The "Consistency" panel (2026-12-15): how widely this session's clean laps
 * spread through each corner, widest first.
 *
 * One row per corner. Each dot is one clean lap's time through the corner's
 * stretch (the one the report card uses), in seconds behind that corner's
 * quickest lap, so every row starts at 0 and one scale serves them all. The
 * shaded bar holds the middle half of the laps and the tick in it is the
 * middle lap; the number is the bar's width (lib/proctor/consistency.ts).
 * Laps A and B are drawn in their own colours when they are laps of this
 * session.
 *
 * A row picks its corner for every panel. A dot, clicked, puts that lap in B
 * and keeps the corner, so the slow lap through T3 is one click from being
 * laid over the quick one. On a touchscreen a tap reads and picks the corner
 * only: reading the dots never changes lap B by accident.
 *
 * Every number comes from the laps on screen. Nothing is graded: a wide
 * spread says the laps differed there, not which of them was right. */

import { useEffect, useMemo, useRef, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import { CH, INK, dim, inkA, textInk } from "@/lib/proctor/channels";
import {
  MIN_SPREAD_LAPS,
  bySpread,
  fmtMid,
  sessionSpreads,
  swarmLanes,
  upperFence,
  type CornerSpread,
  type LapMark,
} from "@/lib/proctor/consistency";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { kmh } from "@/lib/proctor/format";
import { niceStep, ticks } from "@/lib/proctor/lapTraces";
import { pickCorner, useProctor } from "@/lib/proctor/store";
import type { Trace } from "@/lib/proctor/types";

const LABEL_W = 36;
const VALUE_W = 50;
const GAP = 8;
const ROW_H = 26;
const DOT_R = 3;
/** Never less than this much road on the scale, so laps a few hundredths
 *  apart do not fill a row and read as a large spread. */
const MIN_SCALE_S = 0.2;

export default function Consistency({ metresPerSample }: { metresPerSample: number | null }) {
  const { bundle, cleanLaps, state, selectedCornerId, dispatch } = useProctor();
  const list = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [hover, setHover] = useState<{ corner: number; lap: number } | null>(null);
  const [touch, setTouch] = useState(false);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(160, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const clean = useMemo<Trace[]>(
    () => (bundle ? cleanLaps.map((n) => bundle.traces[n]).filter((t): t is Trace => t != null) : []),
    [bundle, cleanLaps],
  );
  const rows = useMemo(
    () => (bundle ? bySpread(sessionSpreads(bundle.corners, clean, metresPerSample)) : []),
    [bundle, clean, metresPerSample],
  );

  // One scale for every row: seconds behind each corner's quickest, out to
  // the furthest fence (consistency.upperFence) any corner has.
  const scale = useMemo(() => {
    let reach = MIN_SCALE_S;
    for (const r of rows) {
      if (!r.quickest) continue;
      const far = r.time ? upperFence(r.time) : Math.max(...r.laps.map((l) => l.mark.timeS));
      reach = Math.max(reach, far - r.quickest.mark.timeS);
    }
    const step = niceStep(reach, 4);
    const max = Math.ceil(reach / step - 1e-9) * step;
    return { max, ticks: ticks(0, max, 4) };
  }, [rows]);

  const stripW = Math.max(60, width - LABEL_W - VALUE_W - 2 * GAP);
  const X = (s: number) => DOT_R + 1 + (Math.min(s, scale.max) / scale.max) * (stripW - 2 * DOT_R - 2);
  const lapA = state.against ? null : state.lapA;
  const lapB = state.lapB;
  const selected = rows.find((r) => r.corner.id === selectedCornerId) ?? null;

  const pickLap = (r: CornerSpread, lap: number) => {
    // A or B already: the click picks the corner and changes no lap.
    if (lap !== lapB && lap !== lapA) dispatch({ t: "lapB", lap });
    // A new lap B drops the corner everywhere (store "lapB"); the choice was
    // made at this one, so it is picked again.
    dispatch(pickCorner(bundle?.corners ?? [], r.corner.id));
  };

  const say = (text: string) => <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: dim(62) }}>{text}</p>;
  let body: React.ReactNode;
  if (!bundle) body = say("Reading the session…");
  else if (bundle.corners.length === 0) body = say("No corners were found on this lap, so there is nothing to spread.");
  else if (clean.length < 2) body = say(`This session has ${clean.length} clean lap${clean.length === 1 ? "" : "s"}: a spread needs more than one.`);
  else
    body = (
      <>
        {say(
          clean.length < MIN_SPREAD_LAPS
            ? `${clean.length} clean laps. The middle half needs ${MIN_SPREAD_LAPS}; each lap is drawn.`
            : `${clean.length} clean laps. Each corner, widest spread first:`,
        )}
        <div ref={list} role="list" aria-label="Corners by how widely the laps spread" style={{ display: "flex", flexDirection: "column" }}>
          {rows.map((r) => (
            <Row
              key={r.corner.id}
              r={r}
              stripW={stripW}
              X={X}
              scaleMax={scale.max}
              selected={r.corner.id === selected?.corner.id}
              lapA={lapA}
              lapB={lapB}
              hoverLap={hover?.corner === r.corner.id ? hover.lap : null}
              touch={touch}
              onHover={(lap) => setHover(lap == null ? null : { corner: r.corner.id, lap })}
              onTouch={setTouch}
              onPickCorner={() => dispatch(pickCorner(bundle.corners, r.corner.id))}
              onPickLap={(lap) => pickLap(r, lap)}
            />
          ))}
        </div>
        <svg width={width} height={30} aria-hidden style={{ display: "block", flex: "none", marginTop: -4 }}>
          {scale.ticks.map((v) => (
            <text
              key={v}
              x={LABEL_W + GAP + X(v)}
              y={11}
              textAnchor={v === 0 ? "start" : "middle"}
              fontSize={10}
              fill={textInk(0.38)}
              className="num"
            >
              {v === 0 ? "0" : v.toFixed(niceStep(scale.max, 4) < 0.1 ? 2 : 1)}
            </text>
          ))}
          <text x={LABEL_W + GAP + stripW} y={25} textAnchor="end" fontSize={10} fill={textInk(0.36)}>
            s behind each corner&apos;s quickest lap
          </text>
        </svg>
        {selected && <Detail r={selected} hoverLap={hover?.corner === selected.corner.id ? hover.lap : null} />}
      </>
    );

  return (
    <section
      aria-label="Consistency"
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: "8px 12px 10px",
        overflowY: "auto",
      }}
    >
      <div style={{ flex: "none", display: "flex", alignItems: "flex-start", gap: 8 }}>
        <span style={{ flex: 1 }} />
        <Fine width={330}>
          <p style={{ margin: "0 0 6px" }}>
            Each dot is one clean lap&apos;s time through the corner&apos;s stretch (the one the report card uses), in
            seconds behind that corner&apos;s quickest lap. The shaded bar holds the middle half of the laps (25th to
            75th percentile) and the tick in it is the middle lap. The number is the bar&apos;s width.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            Widest first. The middle half needs {MIN_SPREAD_LAPS} clean laps, and one lap with a moment in it barely
            moves it. A lap past the right edge is drawn at the edge as ▸.
          </p>
          <p style={{ margin: "0 0 6px" }}>
            Under the list, the picked corner&apos;s braking point and slowest point are spread the same way (the width
            of their middle half); braking over the laps that braked for the turn.
          </p>
          <p style={{ margin: 0 }}>
            Click a row to pick its corner, or a dot to compare that lap as <b>B</b>. This ranks how alike the laps were,
            nothing else: a narrow spread is not a good one.
          </p>
        </Fine>
      </div>
      {body}
    </section>
  );
}

function Row({
  r,
  stripW,
  X,
  scaleMax,
  selected,
  lapA,
  lapB,
  hoverLap,
  touch,
  onHover,
  onTouch,
  onPickCorner,
  onPickLap,
}: {
  r: CornerSpread;
  stripW: number;
  X: (s: number) => number;
  scaleMax: number;
  selected: boolean;
  lapA: number | null;
  lapB: number | null;
  hoverLap: number | null;
  touch: boolean;
  onHover: (lap: number | null) => void;
  onTouch: (t: boolean) => void;
  onPickCorner: () => void;
  onPickLap: (lap: number) => void;
}) {
  const q = r.quickest?.mark.timeS ?? 0;
  const mid = ROW_H / 2;
  const edge = X(scaleMax);
  const special = (lap: number) => lap === lapA || lap === lapB;
  // Laps on the scale as dots; laps past it as one caret at the edge, which
  // stands for lap B if B is among them, else A, else the slowest.
  const on = r.laps.filter((l) => l.mark.timeS - q <= scaleMax);
  const off = r.laps.filter((l) => l.mark.timeS - q > scaleMax).sort((a, b) => b.mark.timeS - a.mark.timeS);
  const offLap = off.find((l) => l.lap === lapB) ?? off.find((l) => l.lap === lapA) ?? off[0] ?? null;
  const xs = on.map((l) => X(l.mark.timeS - q));
  const lanes = swarmLanes(xs, 2 * DOT_R + 0.5, 3);
  // The lap under the pointer, if it is near enough a dot to mean it.
  const near = (x: number): number | null => {
    let best: number | null = null;
    let d = Infinity;
    on.forEach((l, k) => {
      const dk = Math.abs(xs[k] - x);
      if (dk < d) {
        d = dk;
        best = l.lap;
      }
    });
    if (offLap && Math.abs(edge - x) < d) {
      d = Math.abs(edge - x);
      best = offLap.lap;
    }
    return d <= DOT_R + 4 ? best : null;
  };
  const at = (lap: number) => {
    const k = on.findIndex((l) => l.lap === lap);
    return k >= 0 ? xs[k] : edge;
  };
  const caret = (x: number) => `M${x - 6},${mid - 6} L${x + 3},${mid} L${x - 6},${mid + 6} Z`;
  const label = cornerLabel(r.corner);
  const what = r.time
    ? `${label}: middle half of ${r.time.n} laps within ${fmtMid(r.time)}`
    : `${label}: ${r.laps.length} laps, too few for a middle half`;
  const hovered = hoverLap == null ? null : (r.laps.find((l) => l.lap === hoverLap) ?? null);

  return (
    // The row is one button, its strip inside it: a finger on a dot is then
    // on this row's button. With the strip beside the button, a touchscreen's
    // tap adjustment sent taps near a row's edge to the next row's button.
    <div role="listitem" style={{ position: "relative" }}>
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${what}. Pick ${label}`}
        onClick={onPickCorner}
        style={{
          display: "grid",
          gridTemplateColumns: `${LABEL_W}px ${stripW}px ${VALUE_W}px`,
          alignItems: "center",
          gap: GAP,
          width: "100%",
          height: ROW_H + 4,
          border: 0,
          padding: 0,
          color: "inherit",
          font: "inherit",
          textAlign: "left",
          cursor: "pointer",
          borderRadius: "var(--radius-sm)",
          background: selected ? dim(6) : "transparent",
        }}
      >
        <span style={{ paddingLeft: 4, font: "500 12.5px var(--font-heading)" }}>{label}</span>
        <svg
          width={stripW}
          height={ROW_H}
          aria-hidden
          style={{ display: "block", touchAction: "pan-y" }}
          onPointerMove={(e) => {
            onTouch(e.pointerType === "touch");
            onHover(near(e.clientX - e.currentTarget.getBoundingClientRect().left));
          }}
          onPointerDown={(e) => onTouch(e.pointerType === "touch")}
          onPointerLeave={(e) => e.pointerType !== "touch" && onHover(null)}
          onClick={(e) => {
            // The button's own click would pick the corner a second time.
            e.stopPropagation();
            const lap = near(e.clientX - e.currentTarget.getBoundingClientRect().left);
            if (lap != null && !touch) onPickLap(lap);
            else {
              onHover(lap);
              onPickCorner();
            }
          }}
        >
          <line x1={X(0)} x2={X(0)} y1={3} y2={ROW_H - 3} stroke={inkA(0.14)} />
          {r.time && (
            <g>
              <rect
                x={X(r.time.q1 - q)}
                y={mid - 8}
                width={Math.max(2, X(r.time.q3 - q) - X(r.time.q1 - q))}
                height={16}
                rx={3}
                fill={inkA(selected ? 0.13 : 0.09)}
              />
              <line
                x1={X(r.time.median - q)}
                x2={X(r.time.median - q)}
                y1={mid - 8}
                y2={mid + 8}
                stroke={inkA(0.4)}
                strokeWidth={1.5}
              />
            </g>
          )}
          {on.map((l, k) =>
            special(l.lap) ? null : (
              <circle
                key={l.lap}
                cx={xs[k]}
                cy={mid + lanes[k] * (DOT_R + 1.5)}
                r={l.lap === hoverLap ? DOT_R + 1.5 : DOT_R}
                fill={l.lap === hoverLap ? inkA(0.85) : INK.context}
                stroke={INK.surface}
                strokeWidth={1.2}
              />
            ),
          )}
          {off.some((l) => !special(l.lap)) && (
            <path d={caret(edge)} fill={offLap && offLap.lap === hoverLap && !special(offLap.lap) ? inkA(0.85) : INK.context} />
          )}
          {/* A and B on top, in their own colours, always on the middle lane;
              past the edge, a caret in their colour. B is drawn last. */}
          {[lapA, lapB].map((lap, i) => {
            const l = lap == null ? null : r.laps.find((k) => k.lap === lap);
            if (!l) return null;
            const fill = i === 1 ? CH.b : CH.a;
            const big = l.lap === hoverLap;
            return l.mark.timeS - q > scaleMax ? (
              <path key={i} d={caret(edge)} fill={fill} stroke={INK.surface} strokeWidth={big ? 0.5 : 1.2} />
            ) : (
              <circle
                key={i}
                cx={at(l.lap)}
                cy={mid}
                r={big ? DOT_R + 2.5 : DOT_R + 1.5}
                fill={fill}
                stroke={INK.surface}
                strokeWidth={1.5}
              />
            );
          })}
        </svg>
        <span className="num" style={{ textAlign: "right", fontSize: 12, color: r.time ? dim(85) : dim(40) }}>
          {r.time ? fmtMid(r.time) : "—"}
        </span>
      </button>
      {hovered && (
        <Tip
          r={r}
          l={hovered}
          others={hovered.lap === offLap?.lap ? off.filter((k) => k.lap !== hovered.lap) : []}
          x={LABEL_W + GAP + at(hovered.lap)}
          width={LABEL_W + GAP + stripW + GAP + VALUE_W}
          lapA={lapA}
          lapB={lapB}
          touch={touch}
        />
      )}
    </div>
  );
}

function Tip({
  r,
  l,
  others,
  x,
  width,
  lapA,
  lapB,
  touch,
}: {
  r: CornerSpread;
  l: LapMark;
  /** The other laps past the edge, when the caret is what is pointed at. */
  others: LapMark[];
  x: number;
  width: number;
  lapA: number | null;
  lapB: number | null;
  touch: boolean;
}) {
  const behind = l.mark.timeS - (r.quickest?.mark.timeS ?? l.mark.timeS);
  const left = x < width * 0.6;
  const role = l.lap === lapB ? "lap B" : l.lap === lapA ? "lap A" : touch ? null : "click to compare as B";
  return (
    <div
      role="status"
      style={{
        position: "absolute",
        zIndex: 2,
        bottom: "100%",
        marginBottom: -4,
        ...(left ? { left: x + 10 } : { right: Math.max(0, width - x + 10) }),
        pointerEvents: "none",
        padding: "5px 8px",
        borderRadius: "var(--radius-sm)",
        background: "var(--color-bg)",
        boxShadow: "var(--shadow-md)",
        whiteSpace: "nowrap",
        fontSize: 11,
        color: dim(60),
        lineHeight: 1.45,
      }}
    >
      <span className="num" style={{ color: dim(92), fontWeight: 600 }}>
        lap {l.lap} · {l.mark.timeS.toFixed(2)} s
      </span>
      {behind > 0.0005 ? ` · +${behind.toFixed(2)}` : " · quickest here"}
      {others.length > 0 && (
        <div className="num">
          also past the edge:{" "}
          {others
            .slice(0, 3)
            .map((k) => `lap ${k.lap} (${k.mark.timeS.toFixed(2)})`)
            .join(", ")}
          {others.length > 3 ? ` and ${others.length - 3} more` : ""}
        </div>
      )}
      {role && <div style={{ color: dim(45) }}>{role}</div>}
    </div>
  );
}

/** The picked corner in one line: its middle half in seconds, and how widely
 *  the braking point and the slowest point moved over the same laps. */
function Detail({ r, hoverLap }: { r: CornerSpread; hoverLap: number | null }) {
  const parts: string[] = [];
  if (r.time) parts.push(`middle half ${r.time.q1.toFixed(2)}–${r.time.q3.toFixed(2)} s`);
  if (r.brake) parts.push(`braking point spread ${Math.round(r.brake.mid)} m`);
  if (r.slowest) parts.push(`${r.corner.kind === "lift" ? "apex speed" : "slowest point"} spread ${kmh(r.slowest.mid)} km/h`);
  if (r.quickest) parts.push(`quickest ${r.quickest.mark.timeS.toFixed(2)} s (lap ${r.quickest.lap})`);
  return (
    <p
      aria-live={hoverLap == null ? "polite" : "off"}
      style={{ margin: 0, fontSize: 11.5, lineHeight: 1.5, color: dim(55) }}
    >
      <span style={{ color: dim(85), fontWeight: 500 }}>{cornerLabel(r.corner)}</span>
      {parts.length ? ` · ${parts.join(" · ")}` : " · too few laps for a spread"}
    </p>
  );
}
