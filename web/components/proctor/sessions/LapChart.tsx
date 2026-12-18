"use client";

/* Every lap of the session as a bar hanging down from the driver's own best
 * clean lap: a short bar is a quick lap. Moved here from the old Report screen
 * in the 2026-12 redesign, when Report folded into Sessions. Clicking a bar
 * opens that lap's report card.
 *
 * Laps more than four times the clean spread behind are drawn clipped, with a
 * break through the bar, so one slow in-lap cannot flatten the rest. */

import { useEffect, useMemo, useState } from "react";

import Fine from "@/components/proctor/lap/Fine";
import { excludedReason } from "@/components/proctor/lap/LapList";
import { CH, INK, dim, inkA } from "@/lib/proctor/channels";
import { fmtLap } from "@/lib/proctor/format";
import { ticks as niceTicks } from "@/lib/proctor/lapTraces";
import { useProctor } from "@/lib/proctor/store";
import { isUsable } from "@/lib/proctor/types";

// The chart is drawn at the width it is shown at, so its labels stay their
// real size on a phone instead of a 1180-wide drawing shrunk to fit.
const VBW = 1180;
const MIN_W = 280;
const VBH = 230;
const TOP = 26; // the zero line: your best clean lap
const BOTTOM = 186;
const LEFT = 46;
const PAD_R = 12;

export default function LapChart({ best, sd }: { best: number | null; sd: number }) {
  const { bundle, state, dispatch } = useProctor();
  const [hover, setHover] = useState<number | null>(null);
  // A callback ref: the chart's box only exists once there is a best lap,
  // which can arrive after the first render.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [W, setW] = useState(VBW);
  const RIGHT = W - PAD_R;

  useEffect(() => {
    const el = box;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const next = Math.max(MIN_W, Math.round(e.contentRect.width));
      setW((w) => (w === next ? w : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [box]);

  const chart = useMemo(() => {
    if (!bundle || best == null) return null;
    const laps = bundle.laps;
    // The scale runs from 0 (your best) to the biggest gap any lap had, with a
    // little headroom. Excluded laps are drawn, so they count towards it: a
    // 40-second in-lap would otherwise squash every clean lap into one row, so
    // gaps past the cap are drawn clipped and labelled rather than rescaling
    // the whole chart around a lap nobody is comparing.
    const gaps = laps
      .map((l) => (l.lap_time_s == null ? null : l.lap_time_s - best))
      .filter((v): v is number => v != null);
    const cleanMax = Math.max(
      ...laps.filter(isUsable).map((l) => (l.lap_time_s as number) - best),
      sd * 2,
      0.35,
    );
    // Room for the excluded laps too, but never more than four times the clean
    // spread — beyond that they are clipped and marked.
    const cap = Math.min(Math.max(...gaps, cleanMax), cleanMax * 4);
    const slot = (RIGHT - LEFT) / Math.max(laps.length, 1);
    const barW = Math.max(2, Math.min(26, slot * 0.62));
    const X = (i: number) => LEFT + slot * (i + 0.5);
    const Y = (gap: number) => TOP + (Math.min(gap, cap) / Math.max(cap, 1e-6)) * (BOTTOM - TOP);

    // Thin the lap-number labels so they never collide: one every k laps, where
    // k is whatever keeps ~22px between them.
    const every = Math.max(1, Math.ceil(22 / Math.max(slot, 1)));

    // Ties happen. Only the first lap to set the time carries the label, or a
    // session of identical laps grows a row of identical numbers.
    const bestIndex = laps.findIndex(
      (l) => isUsable(l) && l.lap_time_s != null && l.lap_time_s - best <= 1e-9,
    );

    return { laps, cap, slot, barW, X, Y, every, bestIndex };
  }, [bundle, best, sd, RIGHT]);

  if (!bundle) return null;
  if (best == null || !chart) {
    return (
      <div style={{ fontSize: 12.5, color: dim(58), lineHeight: 1.6, maxWidth: 620 }}>
        No lap in this session was clean enough to measure the others against, so
        there is no baseline to draw. Every lap is still listed on the Analyze
        screen with the reason it was excluded.
      </div>
    );
  }

  const { laps, cap, X, Y, barW, every, bestIndex } = chart;
  // Round steps (1, 2 or 5 × 10^k): quarters of the axis read "+3.06, +6.12".
  const ticks = niceTicks(0, cap, 3);
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
  const dp = Math.max(0, Math.min(2, -Math.floor(Math.log10(step) + 1e-9)));

  return (
    <div ref={setBox}>
      <svg
        viewBox={`0 0 ${W} ${VBH}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ width: "100%", height: VBH, display: "block" }}
        role="img"
        aria-label="Each lap's gap to your best clean lap"
      >
        {/* One standard deviation of your clean laps, as a band under the zero
            line. Your own spread this session — never a benchmark. */}
        {sd > 0 && (
          <rect
            x={LEFT}
            y={Y(0)}
            width={RIGHT - LEFT}
            height={Math.max(1, Y(sd) - Y(0))}
            fill="color-mix(in srgb, #b5abfc 7%, transparent)"
          />
        )}

        {ticks.map((t, i) => (
          <g key={i}>
            <line
              x1={LEFT}
              y1={Y(t)}
              x2={RIGHT}
              y2={Y(t)}
              stroke={i === 0 ? inkA(0.3) : inkA(0.055)}
              strokeWidth={i === 0 ? 1.2 : 1}
            />
            <text x={LEFT - 8} y={Y(t) + 3.5} fill={inkA(i === 0 ? 0.5 : 0.3)} fontSize={9.5} textAnchor="end">
              {i === 0 ? "best" : `+${t.toFixed(dp)}`}
            </text>
          </g>
        ))}

        {laps.map((lap, i) => {
          if (lap.lap_time_s == null) {
            // A lap with no recorded time has no bar. Marked, not skipped.
            return (
              <g key={lap.lap_number}>
                <title>{`Lap ${lap.lap_number} — no complete lap time was recorded`}</title>
                <text
                  x={X(i)}
                  y={Y(0) + 14}
                  fill={inkA(0.26)}
                  fontSize={10}
                  textAnchor="middle"
                >
                  ·
                </text>
                {i % every === 0 && <LapTick x={X(i)} n={lap.lap_number} dim />}
              </g>
            );
          }

          const gap = lap.lap_time_s - best;
          const usable = isUsable(lap);
          const isBest = usable && i === bestIndex;
          const clipped = gap > cap + 1e-9;
          const y = Y(gap);
          const on = hover === lap.lap_number;
          const selected = lap.lap_number === state.lapA || lap.lap_number === state.lapB;
          const fill = isBest ? CH.a : usable ? "rgba(181,171,252,.55)" : "rgba(224,183,106,.42)";
          const reason = excludedReason(lap);

          return (
            <g
              key={lap.lap_number}
              onPointerEnter={() => setHover(lap.lap_number)}
              onPointerLeave={() => setHover(null)}
              onClick={() => {
                if (!bundle.traces[lap.lap_number]) return;
                // A bar opens that lap's report card, against your best lap.
                dispatch({ t: "lapB", lap: lap.lap_number });
                dispatch({ t: "screen", screen: "lap" });
              }}
              style={{ cursor: bundle.traces[lap.lap_number] ? "pointer" : "default" }}
            >
              <title>
                {`Lap ${lap.lap_number} — ${fmtLap(lap.lap_time_s)}${
                  isBest ? " · your best clean lap" : ` · +${gap.toFixed(3)} s`
                }${reason ? ` · ${reason}` : ""}`}
              </title>
              {/* A generous invisible hit area: the bars can be 2px wide. */}
              <rect x={X(i) - chart.slot / 2} y={TOP - 8} width={chart.slot} height={BOTTOM - TOP + 22} fill="transparent" />
              <rect
                x={X(i) - barW / 2}
                y={Y(0)}
                width={barW}
                height={Math.max(1.5, y - Y(0))}
                rx={Math.min(2, barW / 3)}
                fill={fill}
                opacity={on || selected ? 1 : 0.9}
                stroke={selected ? INK.text : "none"}
                strokeWidth={selected ? 1 : 0}
              />
              {clipped && (
                /* Drawn to the floor with a break in it: the bar is shortened,
                   and the chart says so rather than quietly rescaling. */
                <g>
                  <line
                    x1={X(i) - barW / 2 - 2}
                    y1={BOTTOM - 4}
                    x2={X(i) + barW / 2 + 2}
                    y2={BOTTOM - 8}
                    stroke={INK.bg}
                    strokeWidth={3}
                  />
                  <line
                    x1={X(i) - barW / 2 - 2}
                    y1={BOTTOM + 1}
                    x2={X(i) + barW / 2 + 2}
                    y2={BOTTOM - 3}
                    stroke={INK.bg}
                    strokeWidth={3}
                  />
                </g>
              )}
              {isBest && (
                <text x={X(i)} y={TOP - 9} fill={CH.a} fontSize={10} fontWeight={500} textAnchor="middle">
                  {fmtLap(lap.lap_time_s)}
                </text>
              )}
              {(i % every === 0 || on || selected) && (
                <LapTick x={X(i)} n={lap.lap_number} dim={!usable} strong={on || selected} />
              )}
            </g>
          );
        })}

        <line x1={LEFT} y1={BOTTOM} x2={RIGHT} y2={BOTTOM} stroke={inkA(0.1)} />
      </svg>

      <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
        <Key color={CH.a} label="best" />
        <Key color="rgba(181,171,252,.55)" label="clean" />
        <Key color="rgba(224,183,106,.42)" label="left out" />
        <Key color="color-mix(in srgb, #b5abfc 22%, transparent)" label="±1 SD" />
        <Fine label="How to read this" align="left">
          Every lap against your best clean lap: a short bar is a quick lap. Out, in, partial or flagged laps are
          shown, never averaged in. The band is one standard deviation of your clean laps. Click a lap to open its
          report card.
        </Fine>
      </div>
    </div>
  );
}

function LapTick({ x, n, dim: isDim, strong }: { x: number; n: number; dim?: boolean; strong?: boolean }) {
  return (
    <text
      x={x}
      y={BOTTOM + 15}
      fill={inkA(strong ? 0.72 : isDim ? 0.24 : 0.42)}
      fontSize={9.5}
      fontWeight={strong ? 600 : 400}
      textAnchor="middle"
    >
      {n}
    </text>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, color: dim(45) }}>
      <span style={{ width: 10, height: 8, borderRadius: 2, background: color }} />
      {label}
    </span>
  );
}
