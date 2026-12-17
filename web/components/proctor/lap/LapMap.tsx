"use client";

/* The "Where time went" panel: the circuit coloured by where this lap lost
 * (red) and gained (green) time on the lap it is compared with, with the
 * corners ranked underneath. Apex numbers and chips both pick the corner the
 * tabs look at. The circuit is drawn at the size of the room the panel leaves
 * it, so a bigger panel is a bigger map, not a letterboxed one. */

import { useEffect, useMemo, useRef, useState } from "react";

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
  stretch = null,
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
  /** The stretch highlighted on the Whole lap panel, as lap fractions. */
  stretch?: { from: number; to: number } | null;
}) {
  const colors = useMemo(() => timeColors(traceA, traceB), [traceA, traceB]);
  // Built once per lap pair; a cursor move only indexes into it.
  const delta = useMemo(() => deltaCurve(traceA, traceB), [traceA, traceB]);
  const here = readAt(traceA, traceB, delta, cursor, lapLengthM);
  const highlight = useMemo(
    () =>
      stretch
        ? {
            from: Math.round(stretch.from * (x.length - 1)),
            to: Math.round(stretch.to * (x.length - 1)),
            color: "var(--color-text)",
            soft: true,
          }
        : null,
    [stretch, x.length],
  );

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

  /* A wide panel puts the key, the readout and the chips in a column beside
     the circuit; a tall one stacks them under it. Either way the circuit gets
     the room that is left, measured, and is drawn at that size. */
  const outer = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setWide(width >= 560 && width > height * 1.45);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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

  const key = (
    <div style={{ flex: "none", display: "flex", alignItems: "center", gap: 12, fontSize: 11.5, color: dim(60) }}>
      <Swatch color={CH.loss}>lost</Swatch>
      <Swatch color={CH.gain}>gained</Swatch>
      <Swatch color={INK.neutral700}>even</Swatch>
      <span style={{ flex: 1 }} />
      <Fine>
        Each stretch of track is coloured by how fast this lap was losing or
        gaining time on {nameA} there. The colour shows where; the card&apos;s
        numbers say how much. Click a corner number to open it in the tabs.
        Drag along the track to move the marker; every chart on this screen
        follows it. The arrow keys step it (hold shift for bigger steps),
        [ and ] jump to the corner before or after, and 1 to 5 pick a tab.
      </Fine>
    </div>
  );

  const chips = (
    <div style={{ flex: "none" }}>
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
  );

  const readout = here && <Readout here={here} nameA={nameA} nameB={nameB} stacked={wide} />;

  return (
    <section
      ref={outer}
      aria-label="Where time went, on the map"
      style={{
        flex: 1,
        minHeight: 0,
        padding: "8px 14px 12px",
        display: "flex",
        flexDirection: wide ? "row" : "column",
        gap: wide ? 16 : 8,
        minWidth: 0,
      }}
    >
      {!wide && key}
      <div ref={room} style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative" }}>
        {size && (
          <TrackMap
            x={x}
            y={y}
            w={size.w}
            h={size.h}
            colors={colors}
            apexes={corners}
            onApex={onPick}
            selectedApex={selected}
            segWidth={5}
            highlight={highlight}
            cursor={cursor}
            onScrub={onScrub}
            onScrubEnd={onScrubEnd}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", touchAction: "pinch-zoom" }}
          />
        )}
      </div>
      {wide ? (
        <div className="scrollpane" style={{ flex: "none", width: 250, display: "flex", flexDirection: "column", gap: 14 }}>
          {key}
          {readout}
          {chips}
        </div>
      ) : (
        <>
          {readout}
          {chips}
        </>
      )}
    </section>
  );
}

/** What both laps were doing at the marker. Every figure is read off the two
 *  traces at the cursor; nothing here is a number of its own. */
function Readout({
  here,
  nameA,
  nameB,
  stacked = false,
}: {
  here: NonNullable<ReturnType<typeof readAt>>;
  nameA: string;
  nameB: string;
  /** One reading per line, for the narrow column beside a wide map. */
  stacked?: boolean;
}) {
  const d = here.delta;
  const level = Math.abs(d) < MATCHED_BAND_S;
  return (
    <div
      aria-live="polite"
      className="num"
      style={{
        flex: "none",
        display: "flex",
        flexDirection: stacked ? "column" : "row",
        flexWrap: "wrap",
        alignItems: stacked ? "flex-start" : "baseline",
        gap: stacked ? 5 : "4px 14px",
        fontSize: 11.5,
        color: dim(60),
      }}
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
