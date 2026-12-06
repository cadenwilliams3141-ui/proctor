"use client";

/* The map beside the card: the circuit coloured by where this lap lost (red)
 * and gained (green) time on the lap it is compared with, with the corners
 * ranked underneath. Apex numbers and chips both pick the corner the tabs
 * below look at. */

import { useMemo } from "react";

import TrackMap from "@/components/proctor/ui/TrackMap";
import Fine from "@/components/proctor/lap/Fine";
import { CH, dim, INK, MATCHED_BAND_S } from "@/lib/proctor/channels";
import type { CornerRead } from "@/lib/proctor/card";
import { timeColors } from "@/lib/proctor/lapView";
import type { Corner, Trace } from "@/lib/proctor/types";

export default function LapMap({
  x,
  y,
  corners,
  reads,
  traceA,
  traceB,
  selected,
  onPick,
  nameA,
}: {
  x: number[];
  y: number[];
  corners: Corner[];
  reads: CornerRead[];
  traceA: Trace;
  traceB: Trace;
  selected: number | null;
  onPick: (id: number) => void;
  nameA: string;
}) {
  const colors = useMemo(() => timeColors(traceA, traceB), [traceA, traceB]);

  /* Ranked by what each corner cost, the same three phases the card adds up,
     so a chip and the card never disagree about a corner. */
  const ranked = useMemo(
    () =>
      reads
        .map((r) => ({ id: r.corner.id, v: r.braking + r.mid + r.exit }))
        .sort((p, q) => q.v - p.v),
    [reads],
  );
  const costly = ranked.filter((r) => r.v > MATCHED_BAND_S).slice(0, 6);

  return (
    <section
      aria-label="Where time went, on the map"
      style={{
        background: "var(--color-surface)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-sm)",
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 11.5, color: dim(60) }}>
        <span style={{ font: "500 12.5px var(--font-heading)", color: "var(--color-text)" }}>Where time went</span>
        <Swatch color={CH.loss}>lost</Swatch>
        <Swatch color={CH.gain}>gained</Swatch>
        <Swatch color={INK.neutral700}>even</Swatch>
        <span style={{ flex: 1 }} />
        <Fine>
          Each stretch of track is coloured by how fast this lap was losing or
          gaining time on {nameA} there. The colour shows where; the card&apos;s
          numbers say how much. Click a corner number to look at it below.
        </Fine>
      </div>

      <TrackMap
        x={x}
        y={y}
        w={560}
        h={400}
        colors={colors}
        apexes={corners}
        onApex={onPick}
        selectedApex={selected}
        segWidth={5}
        style={{ width: "100%", height: "auto", display: "block" }}
      />

      <div>
        <div style={{ fontSize: 11, color: dim(45), marginBottom: 6 }}>
          {costly.length > 0 ? "Corners that cost the most" : `No corner cost time against ${nameA}.`}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {costly.map((r) => {
            const on = r.id === selected;
            return (
              <button
                key={r.id}
                type="button"
                className="pk"
                aria-pressed={on}
                onClick={() => onPick(r.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "baseline",
                  gap: 6,
                  padding: "4px 9px",
                  borderRadius: 7,
                  border: 0,
                  font: "500 12px var(--font-heading)",
                  color: on ? INK.bg : "var(--color-text)",
                  background: on ? INK.text : dim(6),
                }}
              >
                T{r.id}
                <span className="num" style={{ fontSize: 11.5, color: on ? INK.bg : CH.loss }}>
                  +{r.v.toFixed(2)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Swatch({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
      <span style={{ width: 14, height: 4, borderRadius: 2, background: color }} />
      {children}
    </span>
  );
}
