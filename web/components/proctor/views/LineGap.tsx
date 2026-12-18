"use client";

/* How far apart the two lines were, sideways, all the way round the lap.
 *
 * Lap A is the zero line and is drawn in lap A's colour; the curve is lap B,
 * in lap B's colour, above zero where B was nearer the inside of the corner it
 * was in or lining up for and below where it was wider. The series is
 * line.ts insideGap, the same one the report card reads its apex figure off,
 * so the chart at an apex says what the card says. Press and drag to move the
 * shared cursor. */

import { useEffect, useMemo, useRef, useState } from "react";

import { CH, INK, dim, inkA, textInk } from "@/lib/proctor/channels";
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { insideSide } from "@/lib/proctor/line";
import { pctAt, sampleAt } from "@/lib/proctor/scrub";
import { useFrameCallback } from "@/lib/proctor/useScrub";
import type { Corner } from "@/lib/proctor/types";

const H = 150;
const L = 52;
const R = 12;
const T = 18;
const B = 22;

/** Within this the two lines are the same line, as far as a reading goes. */
export const SAME_LINE_M = 0.1;

export default function LineGap({
  gap,
  corners,
  selectedId,
  cursor,
  onCursor,
  lineA,
  lineB,
  nameB,
  joins = [],
}: {
  gap: (number | null)[];
  corners: Corner[];
  selectedId: number | null;
  /** Lap fraction. */
  cursor: number;
  onCursor: (pct: number) => void;
  /** Whose line each is: "your best line", "Alex's line", "lap 7's line". */
  lineA: string;
  lineB: string;
  /** Lap B in a sentence: "lap 7". */
  nameB: string;
  /** Where lap A, when it is the joined ideal lap (lib/proctor/ideal.ts), hands
   *  over from one driven lap to the next, as lap fractions. Lap A's line steps
   *  sideways there; the curve breaks and the join is marked, so the step is
   *  never read as a move either car made. */
  joins?: number[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = gap.length;
  const geom = useMemo(() => {
    let hi = 0;
    for (const v of gap) if (v != null && Number.isFinite(v)) hi = Math.max(hi, Math.abs(v));
    // A whole number of metres, at least one, so the axis reads in round figures.
    const D = Math.max(1, Math.ceil(hi));
    const X = (i: number) => L + ((i + 0.5) / Math.max(1, n)) * (W - L - R);
    const Y = (v: number) => T + (1 - (v + D) / (2 * D)) * (H - T - B);
    /* Runs of measured samples, each its own subpath, so a gap stays a gap.
       A run also ends where the inside changes sides — leaving one corner's
       pull for the next one's — because the sign means something different
       either side of that point, and joining them would draw a swing across
       the road that never happened. */
    const side = insideSide(corners, n);
    const joinAt = new Set(joins.map((p) => Math.round(p * (n - 1))));
    const line: string[] = [];
    const area: string[] = [];
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 2) {
        const pts = run.map((k) => `${X(k).toFixed(1)},${Y(gap[k] as number).toFixed(1)}`);
        line.push(`M${pts.join("L")}`);
        area.push(`M${X(run[0]).toFixed(1)},${Y(0).toFixed(1)}L${pts.join("L")}L${X(run[run.length - 1]).toFixed(1)},${Y(0).toFixed(1)}Z`);
      }
      run = [];
    };
    for (let k = 0; k < n; k++) {
      const v = gap[k];
      if (v == null || !Number.isFinite(v)) flush();
      else {
        if (run.length > 0 && (side[k] !== side[run[run.length - 1]] || joinAt.has(k))) flush();
        run.push(k);
      }
    }
    flush();
    return { D, X, Y, line: line.join(""), area: area.join(""), joinAt: [...joinAt] };
  }, [gap, n, W, corners, joins]);

  const emit = useFrameCallback((pct: number) => onCursor(pct));
  const dragging = useRef(false);
  const pctAtX = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const f = Math.max(0, Math.min(0.999999, (x - L) / (W - L - R)));
    return pctAt(Math.floor(f * n), n);
  };

  const ci = sampleAt(cursor, n);
  const here = gap[ci];
  const cx = geom.X(ci);
  const flip = cx > W - 220;

  return (
    <div ref={box} style={{ width: "100%" }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        role="img"
        aria-label={`How far ${lineB} was from ${lineA}, sideways, round the lap`}
        style={{ display: "block", cursor: "crosshair", touchAction: "pan-y", userSelect: "none" }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          emit(pctAtX(e));
        }}
        onPointerMove={(e) => {
          if (dragging.current) emit(pctAtX(e));
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
      >
        {corners.map((c) => {
          const x0 = geom.X(Math.floor(c.start_pct * n));
          const x1 = geom.X(Math.ceil(c.end_pct * n));
          const on = c.id === selectedId;
          // A corner that straddles the line is drawn as its two ends.
          const parts = x1 >= x0 ? [[x0, x1]] : [[x0, W - R], [L, x1]];
          return (
            <g key={c.id}>
              {parts.map(([p, q], j) => (
                <rect key={j} x={p} y={T} width={Math.max(2, q - p)} height={H - T - B} fill={inkA(on ? 0.09 : 0.035)} />
              ))}
              <text
                x={(parts[0][0] + parts[0][1]) / 2}
                y={T - 5}
                fontSize={9}
                fontWeight={500}
                textAnchor="middle"
                fill={on ? CH.a : textInk(0.34)}
              >
                {cornerLabel(c)}
              </text>
            </g>
          );
        })}

        {[geom.D, -geom.D].map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={geom.Y(v)} y2={geom.Y(v)} stroke={inkA(0.06)} />
            <text x={L - 6} y={geom.Y(v) + 3} textAnchor="end" fontSize={10} fill={textInk(0.38)} className="num">
              {geom.D} m
            </text>
          </g>
        ))}
        <text x={L - 6} y={T + 22} textAnchor="end" fontSize={9} fill={textInk(0.32)}>
          inside
        </text>
        <text x={L - 6} y={H - B - 16} textAnchor="end" fontSize={9} fill={textInk(0.32)}>
          wider
        </text>

        {geom.joinAt.map((k) => (
          <g key={`join-${k}`}>
            <line x1={geom.X(k)} x2={geom.X(k)} y1={T} y2={H - B} stroke={CH.a} strokeWidth={1} strokeDasharray="1 3" opacity={0.55} />
            <text x={geom.X(k)} y={H - B + 11} textAnchor="middle" fontSize={8.5} fill={CH.a} opacity={0.75}>
              join
            </text>
          </g>
        ))}
        <path d={geom.area} fill={CH.b} opacity={0.16} />
        {/* Lap A is the zero line: the curve is measured from it. */}
        <line x1={L} x2={W - R} y1={geom.Y(0)} y2={geom.Y(0)} stroke={CH.a} strokeWidth={1.4} opacity={0.85} />
        <path d={geom.line} fill="none" stroke={CH.b} strokeWidth={1.6} />

        <text x={L} y={H - 6} fontSize={9.5} fill={textInk(0.3)}>
          start
        </text>
        <text x={W - R} y={H - 6} fontSize={9.5} fill={textInk(0.3)} textAnchor="end">
          one lap, by distance
        </text>

        <g pointerEvents="none">
          <line x1={cx} x2={cx} y1={T} y2={H - B} stroke={INK.text} strokeWidth={1} opacity={0.5} />
          {here != null && Number.isFinite(here) && (
            <circle cx={cx} cy={geom.Y(here)} r={3.6} fill={CH.b} stroke={INK.bg} strokeWidth={1.2} />
          )}
          <text x={flip ? cx - 6 : cx + 6} y={T + 12} textAnchor={flip ? "end" : "start"} fontSize={10.5} fill={dim(70)}>
            {gapWords(here ?? null, lineA, nameB)}
          </text>
        </g>
      </svg>
    </div>
  );
}

/** The cursor's reading in words. Describes; never advises. */
export function gapWords(v: number | null, lineA: string, nameB: string): string {
  if (v == null || !Number.isFinite(v)) return "no reading here";
  if (Math.abs(v) < SAME_LINE_M) return `${nameB} on ${lineA}`;
  return `${nameB} ${Math.abs(v).toFixed(1)} m ${v > 0 ? "nearer the inside" : "wider"}`;
}
