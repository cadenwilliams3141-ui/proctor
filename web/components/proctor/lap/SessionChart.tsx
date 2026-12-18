"use client";

/* One number per session, sessions in date order, with each session's clean
 * laps behind its point (2026-12-14, shared since 2026-12-18).
 *
 * Corner history draws the time through one corner with it, and "Progress
 * here" the quickest lap. Behind each session's point, faintly, every one of
 * its clean laps, and their middle half as a bar with the middle lap marked
 * (lib/proctor/consistency). The line joins each session's point. The open
 * session is drawn in the text ink and named; lap A's session in lap A's
 * colour, whichever session it is.
 *
 * A mouse click on the chart, or Enter on a focused session, sets that
 * session's lap as A (onPick). A tap only reads, so reading the chart on a
 * phone never changes lap A by accident; the table beside it chooses there.
 *
 * Drawn at the size it is shown at, measured, so its text is real 10px text.
 * Sessions sit evenly in date order, not on a calendar: two sessions an hour
 * apart would otherwise sit on top of each other. Every number on it comes
 * from the caller; it measures nothing. */

import { useEffect, useMemo, useRef, useState } from "react";

import { CH, INK, dim, inkA, textInk } from "@/lib/proctor/channels";
import { fmtMid, spreadCeiling, spreadOf, swarmLanes } from "@/lib/proctor/consistency";
import { fmtDay } from "@/lib/proctor/format";
import { timeDomain } from "@/lib/proctor/history";
import { niceStep, ticks } from "@/lib/proctor/lapTraces";

/** Every session but this one (INK.context). Read when drawn: the look can change. */
const context = () => INK.context;
/** This session when another session's lap is A: the text ink, lighter than
 *  every other session's gray, and still not lap A's colour. */
const here = () => inkA(0.86);

export interface SessionPoint {
  /** The session's id. */
  key: string;
  /** What the chart draws for the session, seconds. */
  value: number;
  /** When it was recorded, for the axis and the tooltip. */
  day: string | null;
  /** The session open on screen. */
  open: boolean;
  /** Marked ≈: read from a clock rebuilt from speed and path. */
  approx?: boolean;
  /** The tooltip's line under the value: date, lap, kind of session. */
  detail: string;
}

/** The default tick: `dp` decimals. One function, so the chart's layout is
 *  worked out again only when what it draws changes. */
const toFixed = (v: number, dp: number) => v.toFixed(dp);

const R = 14;
const T = 26;
const B = 20;
const MIN_H = 120;
/** A single lap's dot behind a session's point. */
const DOT = 1.8;

export default function SessionChart({
  points,
  times,
  what,
  fmt,
  unit,
  fmtTick = toFixed,
  axis = "s",
  aIndex,
  onPick,
}: {
  points: SessionPoint[];
  /** Every clean lap of each session, seconds; null where not read. */
  times: (number[] | null)[];
  /** What is drawn, for a screen reader: "Time through T5". */
  what: string;
  /** A value as its label and tooltip show it, without its unit. */
  fmt: (v: number) => string;
  /** Written after a value in the tooltip and the description: " s". */
  unit: string;
  /** A tick on the value axis, `dp` decimals. */
  fmtTick?: (v: number, dp: number) => string;
  /** The value axis's unit, over its ticks; "" for none. */
  axis?: string;
  /** The point whose lap is A, or -1. */
  aIndex: number;
  onPick: (i: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [{ W, H }, setSize] = useState({ W: 360, H: 160 });
  const [hover, setAt] = useState<number | null>(null);
  /* How the chart is being read. A tap shows a session's numbers and a
     mouse click chooses it; on a touchscreen the table's rows choose, so
     reading the chart never changes lap A by accident. */
  const [via, setVia] = useState<"mouse" | "touch" | "key">("mouse");
  const viaIs = (v: "mouse" | "touch" | "key") => setVia((p) => (p === v ? p : v));

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const next = { W: Math.max(220, Math.round(e.contentRect.width)), H: Math.max(MIN_H, Math.round(e.contentRect.height)) };
      setSize((s) => (s.W === next.W && s.H === next.H ? s : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const m = points.length;
  // What is drawn can change under a focused chart ([ and ]): a stale index is dropped.
  const at = hover != null && hover < m ? hover : null;
  const spreads = useMemo(() => times.map((t) => (t ? spreadOf(t) : null)), [times]);
  const g = useMemo(() => {
    // Every lap on the scale, up to each session's fence: a lap with a
    // moment in it is left off the top (consistency.spreadCeiling).
    const ceiling = spreadCeiling(times);
    const laps = times.flatMap((t) => t ?? []).filter((v) => ceiling == null || v <= ceiling);
    const [lo, hi] = timeDomain([...points.map((p) => p.value), ...laps]);
    const count = H >= 220 ? 4 : 3;
    const dp = Math.max(0, -Math.floor(Math.log10(niceStep(hi - lo, count)) + 1e-9));
    const yt = ticks(lo, hi, count);
    const labels = yt.map((v) => fmtTick(v, dp));
    // Room for the widest tick at 10px.
    const L = Math.max(40, Math.ceil(12 + 6 * Math.max(0, ...labels.map((s) => s.length))));
    // Clouds need room either side of the first and last sessions.
    const inset = times.some((t) => t && t.length > 1) ? 10 : 0;
    const span = W - L - R - 2 * inset;
    const X = (i: number) => (m === 1 ? (L + W - R) / 2 : L + inset + (i / (m - 1)) * span);
    const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const path = points.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.value).toFixed(1)}`).join("");
    // Each session's laps as dots in lanes either side of its x, as many
    // lanes as the room between sessions allows; none below 6 px of room.
    const room = span / Math.max(1, m - 1);
    const lanes = room >= 30 ? 5 : room >= 14 ? 3 : room >= 6 ? 1 : 0;
    const clouds = times.map((t, i) => {
      if (!t) return null;
      const on = t.filter((v) => v <= hi);
      const ys = on.map(Y);
      const lane = lanes ? swarmLanes(ys, 2 * DOT + 0.6, lanes) : [];
      return {
        dots: lanes ? ys.map((y, k) => ({ x: X(i) + lane[k] * (2 * DOT + 0.6), y })) : [],
        above: t.length - on.length,
      };
    });
    const bar = Math.max(3, Math.min(14, room * 0.6));
    return { L, X, Y, yt, labels, path, lo, hi, inset, span, clouds, bar };
  }, [points, times, W, H, m, fmtTick]);

  const open = points.findIndex((p) => p.open);
  // The oldest on a tie, as the sentences name it.
  const quick = points.reduce((q, p, i) => (p.value < points[q].value ? i : q), 0);
  // Past about one dot per 9 px the dots touch: only the ones named are drawn.
  const roomy = (W - g.L - R) / Math.max(1, m - 1) >= 9;
  const nearest = (x: number) => Math.max(0, Math.min(m - 1, Math.round(((x - g.L - g.inset) / g.span) * (m - 1))));
  const move = (to: number) => setAt(Math.max(0, Math.min(m - 1, to)));

  // Direct labels on the dots the sentence names and on lap A's, kept off
  // each other: left to right, a label that would sit on the one before it
  // moves to the other side of its dot.
  const anchor = (x: number) => (x < g.L + 24 ? "start" : x > W - R - 24 ? "end" : "middle");
  const labels = [...new Set([open, quick, aIndex].filter((i) => i >= 0))]
    .map((i) => {
      const x = g.X(i);
      const y = g.Y(points[i].value);
      return { i, x, y, below: y - 9 < T + 2 };
    })
    .sort((p, q) => p.x - q.x);
  for (let k = 1; k < labels.length; k++) {
    const [p, q] = [labels[k - 1], labels[k]];
    if (Math.abs(p.x - q.x) < 48 && Math.abs(p.y - q.y) < 16 && p.below === q.below) q.below = !q.below;
  }

  const sel = at == null ? null : points[at];
  const tipLeft = at != null && g.X(at) < W * 0.6;
  const openPoint = open >= 0 ? points[open] : null;
  const values = points.map((p) => p.value);
  const aria =
    `${what} in ${m} sessions, oldest first: from ${fmt(Math.min(...values))} to ${fmt(Math.max(...values))}${unit}` +
    (openPoint ? `; this session ${fmt(openPoint.value)}${unit}.` : ".");

  return (
    <div
      ref={box}
      tabIndex={0}
      role="group"
      aria-label={`${aria} Arrow keys step through the sessions; Enter sets one's lap as A.`}
      onFocus={() => setAt((i) => (i != null && i < m ? i : open >= 0 ? open : m - 1))}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        viaIs("key");
        if ((e.key === "Enter" || e.key === " ") && at != null) {
          onPick(at);
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const to =
          e.key === "ArrowLeft" ? (at ?? m) - 1 : e.key === "ArrowRight" ? (at ?? -1) + 1 : e.key === "Home" ? 0 : e.key === "End" ? m - 1 : null;
        if (to != null) {
          move(to);
          e.preventDefault();
          e.stopPropagation();
        } else if (e.key === "Escape" && at != null) {
          setAt(null);
          e.stopPropagation();
        }
      }}
      style={{ position: "relative", flex: "1 0 auto", minHeight: MIN_H, outlineOffset: 2, borderRadius: 6 }}
    >
      <svg
        width={W}
        height={H}
        style={{ position: "absolute", inset: 0, display: "block", touchAction: "pan-y", cursor: "pointer" }}
        aria-hidden
        onPointerMove={(e) => {
          viaIs(e.pointerType === "touch" ? "touch" : "mouse");
          setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left));
        }}
        onPointerDown={(e) => {
          viaIs(e.pointerType === "touch" ? "touch" : "mouse");
          setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left));
        }}
        /* A finger "leaves" as it lifts, before the tap focuses the chart;
           clearing then sent the tooltip to this session instead of the one
           tapped. A touch keeps its session until the chart loses focus. */
        onPointerLeave={(e) => e.pointerType !== "touch" && setAt(null)}
        onClick={(e) => {
          if (via !== "touch") onPick(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left));
        }}
      >
        {g.yt.map((v, k) => (
          <g key={v}>
            <line x1={g.L} x2={W - R} y1={g.Y(v)} y2={g.Y(v)} stroke={inkA(0.06)} />
            <text x={g.L - 6} y={g.Y(v) + 3} textAnchor="end" fontSize={10} fill={textInk(0.38)} className="num">
              {g.labels[k]}
            </text>
          </g>
        ))}
        {axis && (
          <text x={4} y={11} fontSize={10} fill={textInk(0.36)}>
            {axis}
          </text>
        )}
        <text x={g.X(0)} y={H - 5} textAnchor="start" fontSize={10} fill={textInk(0.36)}>
          {fmtDay(points[0].day)}
        </text>
        <text x={g.X(m - 1)} y={H - 5} textAnchor="end" fontSize={10} fill={textInk(0.36)}>
          {fmtDay(points[m - 1].day)}
        </text>

        {open >= 0 && (
          <g>
            <line x1={g.X(open)} x2={g.X(open)} y1={T - 4} y2={H - B} stroke={inkA(0.16)} strokeDasharray="3 3" />
            <text x={g.X(open)} y={12} textAnchor={anchor(g.X(open))} fontSize={10} fill={textInk(0.5)}>
              this session
            </text>
          </g>
        )}
        {at != null && <line x1={g.X(at)} x2={g.X(at)} y1={T - 4} y2={H - B} stroke={inkA(0.28)} />}

        {spreads.map((sp, i) =>
          sp ? (
            <g key={`band${points[i].key}`}>
              <rect
                x={g.X(i) - g.bar / 2}
                y={g.Y(sp.q3)}
                width={g.bar}
                height={Math.max(2, g.Y(sp.q1) - g.Y(sp.q3))}
                rx={2}
                fill={inkA(i === at ? 0.13 : 0.08)}
              />
              <line
                x1={g.X(i) - g.bar / 2}
                x2={g.X(i) + g.bar / 2}
                y1={g.Y(sp.median)}
                y2={g.Y(sp.median)}
                stroke={inkA(0.32)}
                strokeWidth={1.5}
              />
            </g>
          ) : null,
        )}
        {g.clouds.map((c, i) =>
          c ? (
            <g key={`laps${points[i].key}`} fill={context()} opacity={i === at ? 0.95 : 0.55}>
              {c.dots.map((d, k) => (
                <circle key={k} cx={d.x} cy={d.y} r={DOT} />
              ))}
              {c.above > 0 && <path d={`M${g.X(i) - 3.5},${T + 1}L${g.X(i)},${T - 4}L${g.X(i) + 3.5},${T + 1}Z`} />}
            </g>
          ) : null,
        )}
        <path d={g.path} fill="none" stroke={context()} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) =>
          i === open || i === aIndex || !(roomy || i === quick || i === at) ? null : (
            <circle
              key={p.key}
              cx={g.X(i)}
              cy={g.Y(p.value)}
              r={i === at ? 5 : 4}
              fill={context()}
              stroke={INK.surface}
              strokeWidth={2}
            />
          ),
        )}
        {openPoint && (
          <circle
            cx={g.X(open)}
            cy={g.Y(openPoint.value)}
            r={at === open ? 6.5 : 5.5}
            fill={open === aIndex ? CH.a : here()}
            stroke={INK.surface}
            strokeWidth={2}
          />
        )}
        {aIndex >= 0 && aIndex !== open && (
          <circle
            cx={g.X(aIndex)}
            cy={g.Y(points[aIndex].value)}
            r={at === aIndex ? 6.5 : 5.5}
            fill={CH.a}
            stroke={INK.surface}
            strokeWidth={2}
          />
        )}
        {labels.map((l) => (
          <text
            key={l.i}
            x={l.x}
            y={l.below ? l.y + 16 : l.y - 9}
            textAnchor={anchor(l.x)}
            fontSize={10.5}
            fill={textInk(0.78)}
            // A halo of the surface, so a label over a session's laps reads.
            stroke={INK.surface}
            strokeWidth={3}
            paintOrder="stroke"
            className="num"
          >
            {fmt(points[l.i].value)}
          </text>
        ))}
      </svg>

      {sel && at != null && (
        <div
          role="status"
          style={{
            position: "absolute",
            top: T - 6,
            ...(tipLeft ? { left: g.X(at) + 10 } : { right: W - g.X(at) + 10 }),
            pointerEvents: "none",
            padding: "6px 9px",
            borderRadius: "var(--radius-sm)",
            background: "var(--color-bg)",
            boxShadow: "var(--shadow-md)",
            whiteSpace: "nowrap",
            fontSize: 11,
            color: dim(60),
            lineHeight: 1.45,
          }}
        >
          <div className="num" style={{ font: "600 13px var(--font-heading)", color: dim(92) }}>
            {sel.approx ? "≈" : ""}
            {fmt(sel.value)}
            {unit}
          </div>
          <div>{sel.detail}</div>
          {sel.open && <div>this session</div>}
          {spreads[at] ? (
            <div>
              {spreads[at]!.n} clean laps · middle half {fmtMid(spreads[at]!)}
            </div>
          ) : times[at] ? (
            <div>
              {times[at]!.length} clean lap{times[at]!.length === 1 ? "" : "s"}: too few for a middle half
            </div>
          ) : null}
          {(g.clouds[at]?.above ?? 0) > 0 && (
            <div>
              {g.clouds[at]!.above} slower lap{g.clouds[at]!.above === 1 ? "" : "s"} off the top ▴
            </div>
          )}
          {at === aIndex ? (
            <div>lap A: every view compares against it</div>
          ) : via !== "touch" ? (
            <div style={{ color: dim(45) }}>{via === "key" ? "Enter" : "click"} to set as A</div>
          ) : null}
        </div>
      )}
    </div>
  );
}
