"use client";

/* The "Whole lap" panel: the gap, speed, throttle, brake and steering of both
 * laps from the line round to the line, one lane each, on one distance axis.
 *
 * The corner tabs show one corner at a time; this is the whole lap at once,
 * so a driver can see where the gap opens and what both laps were doing there
 * without stepping corner by corner. It shares the screen's cursor: drag across
 * it and the map's marker and every corner chart follow, and letting go inside
 * a corner opens that corner in the tabs, as letting go on the map does.
 *
 * Drag across it to highlight a stretch: the stretch is read against lap A
 * (lib/proctor/stretch.ts) in a card above the traces, and marked on the map.
 * A click outside the stretch lets it go; Esc does too.
 *
 * Scroll over it to zoom about the pointer (shift-scroll to slide along),
 * double-click for the whole lap again. Every line and scale is read off the
 * two traces (lib/proctor/lapTraces.ts); nothing drawn here is a number of its
 * own. When lap A is the joined ideal lap its line breaks at each join, and
 * the joins are marked, so a hand-over between two driven laps is never drawn
 * as something the car did. */

import { useEffect, useId, useMemo, useRef, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import StretchCard from "@/components/proctor/lap/StretchCard";
import { CH, TEXT, dim, inkA } from "@/lib/proctor/channels";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import {
  buildLanes,
  cornerBands,
  distanceTicks,
  linePath,
  panView,
  ticks,
  zoomView,
  type Lane,
  type View,
} from "@/lib/proctor/lapTraces";
import { deltaCurve } from "@/lib/proctor/ledger";
import { sampleAt } from "@/lib/proctor/scrub";
import { toStretch, type Stretch, type StretchRead } from "@/lib/proctor/stretch";
import { useFrameCallback } from "@/lib/proctor/useScrub";
import { cornerView, laneY, unitAfter } from "@/lib/proctor/traceChannels";
import type { Corner, Trace } from "@/lib/proctor/types";

/* Drawing room, in pixels. The SVG is drawn at the size it is shown at, so
   text is real 10px text at any panel size. */
const GUTTER = 40;
const RIGHT = 8;
const TOP = 16;
const AXIS = 18;
const LANE_GAP = 6;

export default function LapTraces({
  a,
  b,
  corners,
  selected,
  onPick,
  cursor,
  onScrub,
  onScrubEnd,
  joins = [],
  metresPerSample,
  nameA,
  nameB,
  stretch = null,
  stretchRead = null,
  onStretch,
  limitsSpeed = null,
  focus = null,
}: {
  a: Trace;
  b: Trace;
  corners: Corner[];
  selected: number | null;
  onPick: (id: number) => void;
  /** The shared cursor, a lap fraction. */
  cursor: number;
  onScrub: (pct: number) => void;
  onScrubEnd: (pct: number) => void;
  /** Lap fractions where lap A, the joined ideal lap, hands over between laps. */
  joins?: number[];
  metresPerSample: number | null;
  nameA: string;
  nameB: string;
  /** The highlighted stretch, and its read against lap A. */
  stretch?: Stretch | null;
  stretchRead?: StretchRead | null;
  onStretch?: (s: Stretch | null) => void;
  /** The limits lap's speed (lib/proctor/limits.ts), m/s per sample: drawn
   *  dashed in the speed lane while its chip is on. */
  limitsSpeed?: number[] | null;
  /** The focused corner (corner focus, 2026-12-18): the lanes zoom to it,
   *  and back out to the whole lap when it is let go. */
  focus?: Corner | null;
}) {
  const n = a.speed.length;
  const gap = useMemo(() => deltaCurve(a, b), [a, b]);
  const [showLimits, setShowLimits] = useState(false);
  const model = showLimits && limitsSpeed && limitsSpeed.length === n ? limitsSpeed : null;
  const lanes = useMemo(() => buildLanes(a, b, gap, model), [a, b, gap, model]);
  const bands = useMemo(() => cornerBands(corners), [corners]);
  const joinIdx = useMemo(() => new Set(joins.map((p) => Math.round(p * (n - 1)))), [joins, n]);

  const uid = useId().replace(/:/g, "");
  const plotClip = `lt-plot-${uid}`;
  const [view, setView] = useState<View>([0, 1]);
  const zoomed = view[0] > 0 || view[1] < 1;

  useEffect(() => {
    setView(focus ? cornerView(focus) : [0, 1]);
    // The corner's id is what changes; its geometry is the session's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.id]);

  // Keep the marker in sight: when the arrow keys or the map move it off the
  // zoomed stretch, the stretch slides to it.
  useEffect(() => {
    setView((v) => {
      if (cursor >= v[0] && cursor <= v[1]) return v;
      const w = v[1] - v[0];
      return panView(v, cursor - (v[0] + w / 2));
    });
  }, [cursor]);

  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.max(1, Math.floor(e.contentRect.width));
      const h = Math.max(1, Math.floor(e.contentRect.height));
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = size?.w ?? 0;
  const H = size?.h ?? 0;
  const plotW = Math.max(1, W - GUTTER - RIGHT);
  const plotTop = TOP;
  const plotBottom = Math.max(plotTop + 1, H - AXIS);

  // Lane rectangles, stacked by weight.
  const rects = useMemo(() => {
    const total = lanes.reduce((s, l) => s + l.weight, 0);
    const room = plotBottom - plotTop - LANE_GAP * (lanes.length - 1);
    let y = plotTop;
    return lanes.map((l) => {
      const h = Math.max(8, (room * l.weight) / total);
      const r = { y, h };
      y += h + LANE_GAP;
      return r;
    });
  }, [lanes, plotTop, plotBottom]);

  const [v0, v1] = view;
  const xOfPct = (p: number) => GUTTER + ((p - v0) / (v1 - v0)) * plotW;
  const xOf = (i: number) => xOfPct(i / (n - 1));
  const i0 = Math.floor(v0 * (n - 1)) - 1;
  const i1 = Math.ceil(v1 * (n - 1)) + 1;

  // Paths are rebuilt for a new lap pair, size or view; a cursor move does not.
  const paths = useMemo(() => {
    if (!size) return null;
    return lanes.map((l, k) => {
      const { y, h } = rects[k];
      const [lo, hi] = l.domain;
      const yOf = laneY(lo, hi, y, h);
      return {
        a: linePath(l.a, i0, i1, xOf, yOf, l.b ? joinIdx : new Set()),
        b: l.b ? linePath(l.b, i0, i1, xOf, yOf) : null,
        model: l.model ? linePath(l.model, i0, i1, xOf, yOf) : null,
        zero: lo < 0 && hi > 0 ? yOf(0) : null,
        grid: ticks(lo, hi, Math.max(1, Math.floor(h / 28))).map((v) => ({ v, y: yOf(v) })),
      };
    });
    // xOf depends only on the view, the size and n, all listed.
  }, [lanes, rects, size, v0, v1, n, joinIdx]);

  // Distance along the bottom: metres when the lap's length is known.
  const lapM = metresPerSample != null ? metresPerSample * n : null;
  const axis = useMemo(() => {
    if (!size) return [];
    if (lapM != null) {
      return distanceTicks(v0 * lapM, v1 * lapM, Math.max(2, Math.floor(plotW / 90))).map(({ m, label }) => ({
        p: m / lapM,
        label,
      }));
    }
    return ticks(v0 * 100, v1 * 100, Math.max(2, Math.floor(plotW / 90))).map((q) => ({ p: q / 100, label: `${q}%` }));
  }, [size, lapM, v0, v1, plotW]);

  /* Pointer: press and drag to move the cursor; scroll to zoom. */
  const emit = useFrameCallback(onScrub);
  const pctAtClient = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (!r) return null;
    const p = v0 + ((clientX - r.left - GUTTER) / plotW) * (v1 - v0);
    return Math.min(1, Math.max(0, p));
  };
  /* A press that moves more than a few pixels highlights a stretch; one that
     does not is a click, which moves the marker. The marker follows the
     pointer either way. */
  const drag = useRef<{ p0: number; x0: number; selecting: boolean } | null>(null);
  const [pending, setPending] = useState<Stretch | null>(null);
  const shown = pending ?? stretch;

  const live = useRef({ view, plotW });
  live.current = { view, plotW };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const { view: v, plotW: pw } = live.current;
      const at = v[0] + ((e.clientX - r.left - GUTTER) / pw) * (v[1] - v[0]);
      if (at < v[0] || at > v[1]) return;
      e.preventDefault();
      const sideways = e.shiftKey ? e.deltaY : e.deltaX;
      if (Math.abs(sideways) > Math.abs(e.shiftKey ? 0 : e.deltaY)) {
        setView(panView(v, (sideways / pw) * (v[1] - v[0])));
      } else {
        setView(zoomView(v, at, e.deltaY > 0 ? 1.25 : 0.8));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size]);

  const c = sampleAt(cursor, n);
  const cursorX = cursor >= v0 && cursor <= v1 ? xOfPct(cursor) : null;
  const sel = corners.find((k) => k.id === selected) ?? null;

  const zoomTo = (from: number, to: number) => {
    const pad = Math.max(0.01, (to - from) * 0.35);
    setView(zoomView([0, 1], (from + to) / 2, Math.min(1, to - from + 2 * pad)));
  };
  const zoomToCorner = () => {
    if (sel) zoomTo(sel.start_pct, sel.end_pct >= sel.start_pct ? sel.end_pct : 1);
  };

  return (
    <section
      aria-label="The whole lap, channel by channel"
      style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "6px 10px 8px", gap: 4 }}
    >
      <div
        style={{
          flex: "none",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "4px 12px",
          fontSize: 11.5,
          color: dim(60),
          minWidth: 0,
        }}
      >
        <Key color={CH.a}>{nameA}</Key>
        <Key color={CH.b}>{nameB}</Key>
        {model && <Key color={limitsInk()} dashed>limits lap</Key>}
        {joins.length > 0 && <span style={{ color: dim(45) }}>dashed: a join</span>}
        <span style={{ flex: 1 }} />
        {limitsSpeed && limitsSpeed.length === n && (
          <button
            type="button"
            className="pk"
            aria-pressed={showLimits}
            onClick={() => setShowLimits((v) => !v)}
            style={{ ...chip, background: showLimits ? dim(16) : dim(7) }}
            title="Draw your limits lap's speed: a model from your quickest clean laps"
          >
            Limits lap
          </button>
        )}
        {!stretch && onStretch && <span style={{ color: dim(40), whiteSpace: "nowrap" }}>Drag to highlight</span>}
        {sel && (
          <button type="button" className="pk" onClick={zoomToCorner} style={chip}>
            Zoom to {cornerLabel(sel)}
          </button>
        )}
        {zoomed && (
          <button type="button" className="pk" onClick={() => setView([0, 1])} style={chip}>
            Whole lap
          </button>
        )}
        <Fine>
          Both laps from the line round to the line. The gap is how far {nameB} was behind (above the middle line) or ahead
          (below) of {nameA} at each point: the same curve the map is coloured by and the card adds up. Speed and steering
          are scaled to what the two laps did; the pedals use their full travel. The brake is the pedal under the foot,
          before the ABS. Shaded bands are the corners; click a corner&apos;s number to open it. Click to move the marker,
          drag to highlight a stretch and read it, scroll to zoom, shift-scroll to slide along, double-click for the whole
          lap. The Limits lap chip draws your limits lap&apos;s speed, dashed: a model from your quickest clean laps, not
          a lap anyone drove.
        </Fine>
      </div>

      {stretch && stretchRead && (
        <StretchCard
          read={stretchRead}
          nameA={nameA}
          nameB={nameB}
          onZoom={() => zoomTo(stretch.from, stretch.to)}
          onClear={() => onStretch?.(null)}
        />
      )}

      <div ref={box} style={{ flex: 1, minHeight: 0, position: "relative" }}>
        {size && paths && (
          <svg
            ref={svg}
            width={W}
            height={H}
            viewBox={`0 0 ${W} ${H}`}
            style={{ position: "absolute", inset: 0, display: "block", cursor: "crosshair", userSelect: "none", touchAction: "pan-y" }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const p = pctAtClient(e.clientX);
              if (p == null) return;
              drag.current = { p0: p, x0: e.clientX, selecting: false };
              e.currentTarget.setPointerCapture(e.pointerId);
              emit(p);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              const p = pctAtClient(e.clientX);
              if (p == null) return;
              if (!d.selecting && onStretch && Math.abs(e.clientX - d.x0) > 4) d.selecting = true;
              if (d.selecting) setPending({ from: Math.min(d.p0, p), to: Math.max(d.p0, p) });
              emit(p);
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              if (!d) return;
              drag.current = null;
              setPending(null);
              const p = pctAtClient(e.clientX);
              if (p == null) return;
              if (d.selecting) {
                const s = toStretch(d.p0, p, n);
                if (s) onStretch?.(s);
                return;
              }
              if (stretch && (p < stretch.from || p > stretch.to)) onStretch?.(null);
              onScrubEnd(p);
            }}
            onPointerCancel={() => {
              drag.current = null;
              setPending(null);
            }}
            onDoubleClick={() => setView([0, 1])}
          >
            <defs>
              <clipPath id={plotClip}>
                <rect x={GUTTER} y={0} width={plotW} height={H} />
              </clipPath>
            </defs>

            {/* Corner bands, behind everything, with their numbers on top. */}
            <g clipPath={`url(#${plotClip})`}>
              {bands.map((band, k) => {
                const on = band.id === selected;
                const x0 = xOfPct(band.from);
                const x1 = xOfPct(band.to);
                const corner = corners.find((q) => q.id === band.id)!;
                return (
                  <g key={k}>
                    <rect x={x0} y={plotTop} width={Math.max(0, x1 - x0)} height={plotBottom - plotTop} fill={inkA(on ? 0.075 : 0.03)} />
                    {/* No name for a corner that ends before the view starts:
                        held at the edge, the names piled up there. */}
                    {band.labelled && x1 > GUTTER + 14 && (
                      <text
                        x={Math.max(GUTTER + 2, x0 + 2)}
                        y={11}
                        fontSize={10}
                        fontWeight={on ? 600 : 500}
                        fill={on ? "var(--color-text)" : dim(48)}
                        style={{ cursor: "pointer" }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => onPick(band.id)}
                      >
                        {cornerLabel(corner)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>

            {/* The highlighted stretch, over the bands and under the lines. */}
            {shown && (
              <g clipPath={`url(#${plotClip})`} style={{ pointerEvents: "none" }}>
                <rect
                  x={xOfPct(shown.from)}
                  y={plotTop}
                  width={Math.max(1, xOfPct(shown.to) - xOfPct(shown.from))}
                  height={plotBottom - plotTop}
                  fill="var(--color-text)"
                  opacity={0.07}
                />
                {[shown.from, shown.to].map((q, k) => (
                  <line key={k} x1={xOfPct(q)} x2={xOfPct(q)} y1={plotTop} y2={plotBottom} stroke="var(--color-text)" strokeOpacity={0.35} />
                ))}
              </g>
            )}

            {lanes.map((l, k) => {
              const { y, h } = rects[k];
              const p = paths[k];
              return (
                <g key={l.key}>
                  <rect x={GUTTER} y={y} width={plotW} height={h} fill="none" stroke={dim(7)} />
                  {p.grid.map((g) => (
                    <g key={g.v}>
                      <line x1={GUTTER} x2={GUTTER + plotW} y1={g.y} y2={g.y} stroke={dim(5)} />
                      {/* A tick on a lane's edge is labelled inside the lane,
                          so it never meets the next lane's label. */}
                      <text
                        x={GUTTER - 5}
                        y={g.y - y < 6 ? g.y + 8 : y + h - g.y < 6 ? g.y - 1 : g.y + 3}
                        fontSize={9}
                        textAnchor="end"
                        fill={dim(34)}
                        className="num"
                      >
                        {l.fmt(g.v)}
                      </text>
                    </g>
                  ))}
                  {p.zero != null && (
                    <line x1={GUTTER} x2={GUTTER + plotW} y1={p.zero} y2={p.zero} stroke={dim(l.key === "gap" ? 26 : 12)} />
                  )}
                  <g clipPath={`url(#${plotClip})`}>
                    {l.key === "gap" ? (
                      <GapCurve id={`${plotClip}-gap`} d={p.a} zero={p.zero ?? y + h / 2} y={y} h={h} x0={GUTTER} w={plotW} />
                    ) : (
                      <>
                        {p.model && (
                          <path d={p.model} fill="none" stroke={limitsInk()} strokeWidth={1.3} strokeDasharray="4 3" strokeLinejoin="round" />
                        )}
                        {p.b && <path d={p.b} fill="none" stroke={CH.b} strokeWidth={1.3} strokeLinejoin="round" />}
                        <path d={p.a} fill="none" stroke={CH.a} strokeWidth={1.3} strokeLinejoin="round" />
                      </>
                    )}
                  </g>
                  <LaneLabel lane={l} x={GUTTER + 5} y={y + 11} at={c} />
                </g>
              );
            })}

            {/* Joins in lap A when it is the joined ideal lap. */}
            <g clipPath={`url(#${plotClip})`}>
              {joins.map((p, k) => {
                const x = xOfPct(p);
                return <line key={k} x1={x} x2={x} y1={plotTop} y2={plotBottom} stroke={dim(40)} strokeDasharray="3 3" />;
              })}
            </g>

            {/* Distance along the bottom. */}
            {axis.map((t) => {
              const x = xOfPct(t.p);
              if (x < GUTTER - 0.5 || x > GUTTER + plotW + 0.5) return null;
              return (
                <g key={t.p}>
                  <line x1={x} x2={x} y1={plotBottom} y2={plotBottom + 3} stroke={dim(25)} />
                  <text x={x} y={plotBottom + 13} fontSize={9} textAnchor="middle" fill={dim(38)} className="num">
                    {t.label}
                  </text>
                </g>
              );
            })}

            {cursorX != null && (
              <line x1={cursorX} x2={cursorX} y1={plotTop} y2={plotBottom} stroke="var(--color-text)" strokeOpacity={0.55} />
            )}
          </svg>
        )}
      </div>
    </section>
  );
}

/** The lane's name and unit, and both laps' values at the cursor. */
function LaneLabel({ lane, x, y, at }: { lane: Lane; x: number; y: number; at: number }) {
  const va = lane.a[at];
  const vb = lane.b?.[at];
  const vm = lane.model?.[at];
  const show = (v: number | undefined) => (v != null && Number.isFinite(v) ? lane.fmt(v) : "—");
  return (
    /* A halo in the panel's colour keeps the label readable over the lines. */
    <text
      x={x}
      y={y}
      fontSize={10}
      className="num"
      stroke="var(--color-surface)"
      strokeWidth={3}
      paintOrder="stroke"
      strokeLinejoin="round"
      style={{ pointerEvents: "none" }}
    >
      <tspan fill={dim(62)} fontWeight={500}>
        {lane.label}
      </tspan>
      {unitAfter(lane.label, lane.unit) && <tspan fill={dim(36)}> {lane.unit}</tspan>}
      {lane.b ? (
        <>
          <tspan fill={CH.a} dx={8}>
            {show(va)}
          </tspan>
          <tspan fill={TEXT.b} dx={6}>
            {show(vb)}
          </tspan>
          {lane.model && (
            <tspan fill={limitsInk()} dx={6}>
              {show(vm)}
            </tspan>
          )}
        </>
      ) : (
        <tspan dx={8} fill={Number.isFinite(va) ? (va > 0 ? TEXT.loss : va < 0 ? TEXT.gain : dim(60)) : dim(40)}>
          {show(va)}
        </tspan>
      )}
    </text>
  );
}

/** The gap: one line, red above zero (lap B behind) and green below. */
function GapCurve({
  id,
  d,
  zero,
  y,
  h,
  x0,
  w,
}: {
  id: string;
  d: string;
  zero: number;
  y: number;
  h: number;
  x0: number;
  w: number;
}) {
  return (
    <>
      <defs>
        <clipPath id={`${id}-up`}>
          <rect x={x0} y={y} width={w} height={Math.max(0, zero - y)} />
        </clipPath>
        <clipPath id={`${id}-dn`}>
          <rect x={x0} y={zero} width={w} height={Math.max(0, y + h - zero)} />
        </clipPath>
      </defs>
      <path d={d} fill="none" stroke={CH.loss} strokeWidth={1.4} clipPath={`url(#${id}-up)`} />
      <path d={d} fill="none" stroke={CH.gain} strokeWidth={1.4} clipPath={`url(#${id}-dn)`} />
    </>
  );
}

/* The limits lap is a model, not a lap: a neutral ink, dashed, so it never
   reads as lap A or lap B. */
const limitsInk = () => dim(70);

function Key({ color, dashed = false, children }: { color: string; dashed?: boolean; children: React.ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap", minWidth: 0 }}>
      <span
        style={{
          width: 12,
          height: dashed ? 0 : 3,
          borderRadius: 2,
          background: dashed ? undefined : color,
          borderTop: dashed ? `2px dashed ${color}` : undefined,
          flex: "none",
        }}
      />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{children}</span>
    </span>
  );
}

const chip: React.CSSProperties = {
  padding: "2px 8px",
  border: 0,
  borderRadius: 6,
  fontSize: 11,
  color: "var(--color-text)",
  background: dim(7),
  whiteSpace: "nowrap",
};
