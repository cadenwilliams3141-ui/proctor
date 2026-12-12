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
import { cornerLabel } from "@/lib/proctor/cornerNames";
import { kmh } from "@/lib/proctor/format";
import { deltaCurve } from "@/lib/proctor/ledger";
import { timeColors } from "@/lib/proctor/lapView";
import { readAt } from "@/lib/proctor/scrub";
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
  nameB,
  cursor,
  onScrub,
  onScrubEnd,
  lapLengthM,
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
  nameB: string;
  /** The shared cursor, a lap fraction. */
  cursor: number;
  onScrub: (pct: number) => void;
  onScrubEnd: (pct: number) => void;
  lapLengthM: number | null;
}) {
  const colors = useMemo(() => timeColors(traceA, traceB), [traceA, traceB]);
  // Built once per lap pair; a cursor move only indexes into it.
  const delta = useMemo(() => deltaCurve(traceA, traceB), [traceA, traceB]);
  const here = readAt(traceA, traceB, delta, cursor, lapLengthM);

  /* Ranked by what each corner cost, the same three phases the card adds up,
     so a chip and the card never disagree about a corner. */
  const ranked = useMemo(
    () =>
      reads
        .map((r) => ({
          id: r.corner.id,
          label: cornerLabel(r.corner),
          name: r.corner.name ?? null,
          v: r.braking + r.mid + r.exit,
        }))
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
          Drag along the track to move the marker; every chart on this screen
          follows it. The arrow keys step it (hold shift for bigger steps), and
          [ and ] jump to the corner before or after.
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
        cursor={cursor}
        onScrub={onScrub}
        onScrubEnd={onScrubEnd}
        style={{ width: "100%", height: "auto", display: "block", touchAction: "pinch-zoom" }}
      />

      {here && <Readout here={here} nameA={nameA} nameB={nameB} />}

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
                {r.label}
                {r.name && (
                  <span style={{ fontWeight: 400, fontSize: 11.5, color: on ? INK.bg : dim(55) }}>{r.name}</span>
                )}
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

/** What both laps were doing at the marker. Every figure is read off the two
 *  traces at the cursor; nothing here is a number of its own. */
function Readout({
  here,
  nameA,
  nameB,
}: {
  here: NonNullable<ReturnType<typeof readAt>>;
  nameA: string;
  nameB: string;
}) {
  const d = here.delta;
  const level = Math.abs(d) < MATCHED_BAND_S;
  return (
    <div
      aria-live="polite"
      className="num"
      style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 14px", fontSize: 11.5, color: dim(60) }}
    >
      <span style={{ color: dim(45) }}>
        {here.metres != null ? `${Math.round(here.metres)} m from the line` : "position on the lap"}
      </span>
      <span>
        <Dot color={CH.a} />
        {nameA} {kmh(here.speedA)} km/h · gear {gearLabel(here.gearA)}
      </span>
      <span>
        <Dot color={CH.b} />
        {nameB} {kmh(here.speedB)} km/h · gear {gearLabel(here.gearB)}
      </span>
      <span style={{ color: level ? dim(60) : d > 0 ? CH.loss : CH.gain }}>
        {level
          ? `level with ${nameA} here`
          : `${nameB} ${Math.abs(d).toFixed(2)} s ${d > 0 ? "behind" : "ahead"} here`}
      </span>
    </div>
  );
}

/** iRacing writes neutral as 0 and reverse as −1. */
function gearLabel(g: number): string {
  if (!Number.isFinite(g)) return "—";
  return g === 0 ? "N" : g < 0 ? "R" : String(Math.round(g));
}

function Dot({ color }: { color: string }) {
  return (
    <span
      style={{ display: "inline-block", width: 7, height: 7, borderRadius: 4, background: color, marginRight: 6 }}
    />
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
