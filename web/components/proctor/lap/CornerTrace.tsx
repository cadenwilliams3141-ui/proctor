"use client";

/* One channel through one corner, the two laps on top of each other: lap A in
 * the lap-A colour, lap B in the lap-B colour, distance along the bottom. The
 * one picture each tab draws. Markers say where a measured point (brake point,
 * back on the throttle) fell on each lap, so the card's sentence can be seen. */

import { useEffect, useMemo, useRef, useState } from "react";

import { CH, INK, dim, inkA } from "@/lib/proctor/channels";
import { sliceWrapped } from "@/lib/proctor/lapView";
import { useFrameCallback } from "@/lib/proctor/useScrub";

/* Drawn at the width it is shown at, measured, so text is real 10px text at
   any width rather than a scaled copy of a fixed drawing. */
const H = 220;
const L = 44;
const R = 12;
const T = 24;
const B = 24;

export interface TraceMarker {
  /** Sample index on the lap's grid, unwrapped like the span. */
  at: number;
  lap: "A" | "B";
  label: string;
}

export default function CornerTrace({
  a,
  b,
  from,
  to,
  apex,
  metresPerSample,
  domain,
  fmt,
  unit,
  markers = [],
  joins = [],
  step = false,
  ariaLabel,
  cursor = null,
  onCursor,
}: {
  a: number[];
  b: number[];
  from: number;
  to: number;
  /** Apex sample index, unwrapped into [from, to]. */
  apex: number | null;
  metresPerSample: number | null;
  /** Fixed y range, e.g. [0, 100] for a pedal; omitted, it fits both laps. */
  domain?: [number, number];
  fmt: (v: number) => string;
  unit: string;
  markers?: TraceMarker[];
  /** Where lap A, when it is the joined ideal lap (lib/proctor/ideal.ts), hands
   *  over from one driven lap to the next: unwrapped sample indices. Lap A's
   *  line breaks there, so a join is never drawn as something the car did. */
  joins?: number[];
  /** Draw as steps (gears), not a smooth line. */
  step?: boolean;
  ariaLabel: string;
  /** The shared cursor as a sample index, unwrapped into [from, to]; null when
   *  it is outside this corner. */
  cursor?: number | null;
  /** Press and drag across the chart to move the cursor. Unwrapped index. */
  onCursor?: (i: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(320, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geom = useMemo(() => {
    const va = sliceWrapped(a, from, to);
    const vb = sliceWrapped(b, from, to);
    const all = [...va, ...vb].filter(Number.isFinite);
    let [lo, hi] = domain ?? [Math.min(...all), Math.max(...all)];
    if (!domain) {
      const pad = (hi - lo) * 0.08 || 1;
      lo -= pad;
      hi += pad;
    }
    const span = Math.max(1, to - from);
    const X = (i: number) => L + ((i - from) / span) * (W - L - R);
    const Y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
    const path = (vals: number[], breaks: number[] = []) =>
      vals
        .map((v, k) => {
          const x = X(from + k).toFixed(1);
          const y = Y(v).toFixed(1);
          if (k === 0 || breaks.includes(from + k)) return `M${x},${y}`;
          return step ? `H${x}V${y}` : `L${x},${y}`;
        })
        .join("");
    const ticks = [0, 0.5, 1].map((f) => lo + (hi - lo) * f);
    // Distance ticks every round number of metres that gives four or five.
    const metres = metresPerSample ? span * metresPerSample : null;
    const every = metres ? niceStep(metres / 4) : null;
    const xticks: { x: number; label: string }[] = [];
    if (metres && every && metresPerSample) {
      for (let m = 0; m <= metres + 1e-6; m += every) {
        xticks.push({ x: X(from + m / metresPerSample), label: `${Math.round(m)} m` });
      }
    }
    return { pa: path(va, joins), pb: path(vb), X, Y, ticks, xticks, va, vb };
  }, [a, b, from, to, domain, metresPerSample, step, W, joins]);

  const emit = useFrameCallback((i: number) => onCursor?.(i));
  const dragging = useRef(false);
  const indexAtX = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const f = (x - L) / (W - L - R);
    return Math.round(from + Math.max(0, Math.min(1, f)) * Math.max(1, to - from));
  };
  const drag = onCursor
    ? {
        onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => {
          if (e.button !== 0) return;
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          emit(indexAtX(e));
        },
        onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => {
          if (dragging.current) emit(indexAtX(e));
        },
        onPointerUp: () => {
          dragging.current = false;
        },
        onPointerCancel: () => {
          dragging.current = false;
        },
      }
    : {};
  const at = cursor != null && cursor >= from && cursor <= to ? Math.round(cursor) : null;
  const atA = at != null ? geom.va[at - from] : null;
  const atB = at != null ? geom.vb[at - from] : null;

  return (
    <div ref={box} style={{ width: "100%" }}>
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      style={{
        display: "block",
        cursor: onCursor ? "crosshair" : undefined,
        touchAction: onCursor ? "pan-y" : undefined,
        userSelect: onCursor ? "none" : undefined,
      }}
      role="img"
      aria-label={ariaLabel}
      {...drag}
    >
      {geom.ticks.map((v, i) => (
        <g key={i}>
          <line x1={L} x2={W - R} y1={geom.Y(v)} y2={geom.Y(v)} stroke={inkA(0.06)} />
          <text x={L - 6} y={geom.Y(v) + 3} textAnchor="end" fontSize={10} fill={inkA(0.38)}>
            {fmt(v)}
          </text>
        </g>
      ))}
      <text x={4} y={11} fontSize={10} fill={inkA(0.36)}>
        {unit}
      </text>
      {geom.xticks.map((t, i) => (
        <text key={i} x={t.x} y={H - 8} textAnchor="middle" fontSize={10} fill={inkA(0.32)}>
          {t.label}
        </text>
      ))}
      {apex != null && (
        <g>
          <line x1={geom.X(apex)} x2={geom.X(apex)} y1={T} y2={H - B} stroke={inkA(0.18)} strokeDasharray="3 3" />
          <text x={geom.X(apex)} y={T - 6} textAnchor="middle" fontSize={10} fill={inkA(0.42)}>
            apex
          </text>
        </g>
      )}
      {joins
        .filter((j) => j >= from && j <= to)
        .map((j) => (
          <g key={`join-${j}`}>
            <line x1={geom.X(j)} x2={geom.X(j)} y1={T} y2={H - B} stroke={CH.a} strokeWidth={1} strokeDasharray="1 3" opacity={0.6} />
            <text x={geom.X(j) - 4} y={H - B - 6} textAnchor="end" fontSize={9.5} fill={CH.a} opacity={0.8}>
              join
            </text>
          </g>
        ))}
      <path d={geom.pa} fill="none" stroke={CH.a} strokeWidth={1.9} />
      <path d={geom.pb} fill="none" stroke={CH.b} strokeWidth={1.9} />
      {at != null && (
        <g pointerEvents="none">
          <line x1={geom.X(at)} x2={geom.X(at)} y1={T} y2={H - B} stroke={INK.text} strokeWidth={1} opacity={0.55} />
          {atA != null && Number.isFinite(atA) && (
            <circle cx={geom.X(at)} cy={geom.Y(atA)} r={3.6} fill={CH.a} stroke={INK.bg} strokeWidth={1.2} />
          )}
          {atB != null && Number.isFinite(atB) && (
            <circle cx={geom.X(at)} cy={geom.Y(atB)} r={3.6} fill={CH.b} stroke={INK.bg} strokeWidth={1.2} />
          )}
          <CursorLabel x={geom.X(at)} W={W} a={atA} b={atB} fmt={fmt} />
        </g>
      )}
      {markers.map((m, i) => {
        const x = geom.X(m.at);
        const c = m.lap === "A" ? CH.a : CH.b;
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={T} y2={H - B} stroke={c} strokeWidth={1} strokeDasharray="2 3" opacity={0.8} />
            <text
              x={m.lap === "A" ? x - 4 : x + 4}
              y={T + 12}
              textAnchor={m.lap === "A" ? "end" : "start"}
              fontSize={10}
              fill={c}
            >
              {m.label}
            </text>
          </g>
        );
      })}
    </svg>
    </div>
  );
}

/** Both laps' values at the cursor, flipped to the cursor's left near the
 *  right-hand edge so it never runs off the chart. */
function CursorLabel({
  x,
  W,
  a,
  b,
  fmt,
}: {
  x: number;
  W: number;
  a: number | null;
  b: number | null;
  fmt: (v: number) => string;
}) {
  const flip = x > W - 120;
  const tx = flip ? x - 6 : x + 6;
  const anchor = flip ? "end" : "start";
  const ok = (v: number | null): v is number => v != null && Number.isFinite(v);
  return (
    <text x={tx} y={H - B - 6} textAnchor={anchor} fontSize={10.5} className="num">
      {ok(a) && <tspan fill={CH.a}>{fmt(a)}</tspan>}
      {ok(a) && ok(b) && <tspan fill={inkA(0.4)}> · </tspan>}
      {ok(b) && <tspan fill={CH.b}>{fmt(b)}</tspan>}
    </text>
  );
}

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

/** The legend under every corner trace: which colour is which lap. */
export function LapKey({ a, b }: { a: string; b: string }) {
  return (
    <div style={{ display: "flex", gap: 14, fontSize: 11.5, color: dim(60) }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 14, height: 3, borderRadius: 2, background: CH.a }} />
        {a}
      </span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 14, height: 3, borderRadius: 2, background: CH.b }} />
        {b}
      </span>
    </div>
  );
}
