"use client";

/* What lap A did differently over the stretch the driver highlighted on the
 * Whole lap panel (lib/proctor/stretch.ts): one sentence for the time, then
 * the three differences that stand out most, in road order. The rest are one
 * click away, and how "stands out" is measured is behind the (i). */

import { useState } from "react";
import { X } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import { CARD_THRESHOLDS } from "@/lib/proctor/card";
import { TEXT, dim, MATCHED_BAND_S } from "@/lib/proctor/channels";
import { fmtGap, G_SPAN_M, NOTICE, type StretchRead } from "@/lib/proctor/stretch";

const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function StretchCard({
  read,
  nameA,
  nameB,
  onZoom,
  onClear,
}: {
  read: StretchRead;
  nameA: string;
  nameB: string;
  onZoom: () => void;
  onClear: () => void;
}) {
  const [all, setAll] = useState(false);
  const notes = all ? [...read.top, ...read.more] : read.top;
  const tone = read.change > MATCHED_BAND_S ? TEXT.loss : read.change < -MATCHED_BAND_S ? TEXT.gain : dim(70);

  return (
    <div
      role="region"
      aria-label="The highlighted stretch"
      style={{
        flex: "none",
        display: "flex",
        flexDirection: "column",
        gap: 3,
        padding: "7px 10px 8px",
        borderRadius: "var(--radius-sm)",
        background: dim(4),
        boxShadow: `inset 2px 0 0 ${tone}`,
        fontSize: 12,
        lineHeight: 1.4,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <strong style={{ fontWeight: 600 }}>{read.title}</strong>
        {read.lengthM != null && (
          <span className="num" style={{ color: dim(45) }}>
            {Math.round(read.lengthM)} m
          </span>
        )}
        <span className="num" style={{ color: tone, fontWeight: 600 }}>
          {Math.abs(read.change) <= MATCHED_BAND_S ? "±0" : `${read.change > 0 ? "+" : "−"}${fmtGap(read.change)}`}
        </span>
        {read.joins > 0 && <span style={{ color: dim(45) }}>{read.joins === 1 ? "1 join" : `${read.joins} joins`}</span>}
        <span style={{ flex: 1 }} />
        <button type="button" className="pk" onClick={onZoom} style={chip}>
          Zoom
        </button>
        <Fine label="How a stretch is read">
          The time is how much {nameB} lost (+) or gained (−) on {nameA} between the two ends: {nameA} took{" "}
          {read.timeA.toFixed(2)} s, {nameB} {read.timeB.toFixed(2)} s. A difference is listed only past {NOTICE.metres} m
          (or one grid step, if longer), {NOTICE.kmh} km/h, {NOTICE.lockDeg}° of lock, a gear, a slip, {NOTICE.lineM} m
          of line or {NOTICE.g} g of cornering; the ones furthest past that line come first. Braking starts where the pedal
          passes {pct(CARD_THRESHOLDS.brakeHold)} on its way past {pct(CARD_THRESHOLDS.brakeOn)}; flat out is {pct(CARD_THRESHOLDS.full)} throttle or more, held. Line is the
          gap across the road at each apex, as the card reads it. Cornering is the car&apos;s sideways force (lateral g),
          averaged over {G_SPAN_M} m and compared corner by corner. The slowest point and the cornering peak count only
          inside the stretch, not at an end.
          {read.noDistance && " This lap's length is not known from its GPS, so no distances are given."}
          {read.unchecked.map((u) => ` ${u}`).join("")}
          {read.joins > 0 &&
            ` ${nameA} is joined from several laps, and the stretch crosses a join: the two sides were driven on different laps.`}
        </Fine>
        <button type="button" className="pk" onClick={onClear} aria-label="Clear the highlight" style={{ ...chip, padding: "2px 4px" }}>
          <X size={12} strokeWidth={2} />
        </button>
      </div>
      <div style={{ color: dim(80) }}>{read.head}</div>
      {notes.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 6px", color: dim(66) }}>
          {notes.map((n, k) => (
            <span key={n.key + k} style={{ whiteSpace: "nowrap" }}>
              {k > 0 && <span style={{ color: dim(30), marginRight: 6 }}>·</span>}
              {n.say}
            </span>
          ))}
          {read.more.length > 0 && (
            <button
              type="button"
              className="pk"
              onClick={() => setAll((v) => !v)}
              style={{ border: 0, background: "none", padding: 0, color: dim(45), fontSize: 12, textDecoration: "underline" }}
            >
              {all ? "fewer" : `+${read.more.length} more`}
            </button>
          )}
        </div>
      ) : (
        read.quiet && <div style={{ color: dim(50) }}>{read.quiet}</div>
      )}
    </div>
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
  display: "inline-flex",
  alignItems: "center",
};
