"use client";

/* One channel through one corner, the two laps on top of each other: lap A in
 * the lap-A colour, lap B in the lap-B colour, distance along the bottom. The
 * one picture each tab draws. Markers say where a measured point (brake point,
 * back on the throttle) fell on each lap, so the card's sentence can be seen. */

import { useEffect, useMemo, useRef, useState } from "react";

import { CH, dim, inkA } from "@/lib/proctor/channels";
import { sliceWrapped } from "@/lib/proctor/lapView";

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
  step = false,
  ariaLabel,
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
  /** Draw as steps (gears), not a smooth line. */
  step?: boolean;
  ariaLabel: string;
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
    const path = (vals: number[]) =>
      vals
        .map((v, k) => {
          const x = X(from + k).toFixed(1);
          const y = Y(v).toFixed(1);
          if (k === 0) return `M${x},${y}`;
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
    return { pa: path(va), pb: path(vb), X, Y, ticks, xticks };
  }, [a, b, from, to, domain, metresPerSample, step, W]);

  return (
    <div ref={box} style={{ width: "100%" }}>
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: "block" }} role="img" aria-label={ariaLabel}>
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
      <path d={geom.pa} fill="none" stroke={CH.a} strokeWidth={1.9} />
      <path d={geom.pb} fill="none" stroke={CH.b} strokeWidth={1.9} />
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

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

/** The legend under every corner trace: which colour is which lap. */
export function LapKey({ lapA, lapB }: { lapA: number; lapB: number }) {
  return (
    <div style={{ display: "flex", gap: 14, fontSize: 11.5, color: dim(60) }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 14, height: 3, borderRadius: 2, background: CH.a }} />
        lap {lapA}
      </span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span style={{ width: 14, height: 3, borderRadius: 2, background: CH.b }} />
        lap {lapB}
      </span>
    </div>
  );
}
