"use client";

/* The G-circle: every moment of every clean lap, plotted by how hard the car
 * was cornering (across) and braking or accelerating (up and down). The oval is
 * the outer edge of those dots — what this driver used, not what the car could.
 *
 * Slips sit OUTSIDE the oval, as ticks on its rim, at the direction the car was
 * being pushed when the wheel let go. Inside the oval they would hide among the
 * dots; on the rim they read as "this is where the grip ran out". The direction
 * comes from the event's own lateral and longitudinal g at the tick the slip
 * began, which is the same pair of channels the dots are drawn from, so a tick
 * lands where its own dot would have been, pushed out to the rim.
 *
 * An event that carries no g reading is not guessed into a direction: it is
 * counted beside the legend as not drawn. */

import { useMemo } from "react";

import { CH, dim, inkA, textInk } from "@/lib/proctor/channels";
import { rimTicks, ringStep } from "@/lib/proctor/gcircle";
import type { TractionData, TrackEvent } from "@/lib/proctor/types";

const SIZE = 420;
const C = SIZE / 2;
const PAD = 40;

/* Getters: the colours are the look's at the moment they are drawn. */
export const SLIP_COLOR: Record<TrackEvent["kind"], string> = {
  get lockup() {
    return CH.loss;
  },
  get wheelspin() {
    return CH.warn;
  },
};

export default function TractionCircle({
  traction,
  events,
  height = 340,
}: {
  traction: TractionData;
  /** The slips to mark on the rim, already narrowed to the laps in view. */
  events: TrackEvent[];
  height?: number;
}) {
  const geom = useMemo(() => {
    const maxG = Math.max(1, ...traction.envelope.map((e) => e.g));
    const s = (C - PAD) / maxG;
    const X = (lat: number) => C + lat * s;
    const Y = (lon: number) => C - lon * s;
    const step = ringStep(maxG);
    const rings: { r: number; g: number }[] = [];
    for (let g = step; g <= maxG + 1e-9; g += step) rings.push({ r: g * s, g });
    const poly = traction.envelope
      .map((e) => {
        const r = (e.angle_deg * Math.PI) / 180;
        return `${X(e.g * Math.cos(r)).toFixed(1)},${Y(e.g * Math.sin(r)).toFixed(1)}`;
      })
      .join(" ");
    const dots = traction.scatter.filter((_, i) => i % 3 === 0);
    return { s, X, Y, rings, poly, dots };
  }, [traction]);

  const { ticks, unplaced, unread } = useMemo(
    () => rimTicks(traction.envelope, events, geom.s, C),
    [traction.envelope, events, geom.s],
  );

  // Every slip of the kind, drawn or not: the list beside the circle names
  // them all, so a count of only the drawn ones read as "(0)" over a full list.
  const count = (k: TrackEvent["kind"]) => events.filter((e) => e.kind === k).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 0 }}>
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        style={{ width: "100%", height, display: "block" }}
        role="img"
        aria-label="G-circle: cornering force across, braking and accelerating up and down, with slips marked on the rim"
      >
        {geom.rings.map((r) => (
          <g key={r.g}>
            <circle cx={C} cy={C} r={r.r} fill="none" stroke={inkA(0.07)} />
            <text x={C + 4} y={C - r.r + 11} fill={textInk(0.28)} fontSize={9}>
              {r.g.toFixed(r.g < 10 ? 1 : 0)} g
            </text>
          </g>
        ))}
        <line x1={C} y1={14} x2={C} y2={SIZE - 14} stroke={inkA(0.07)} />
        <line x1={14} y1={C} x2={SIZE - 14} y2={C} stroke={inkA(0.07)} />

        {geom.dots.map(([lat, lon], i) => (
          <circle key={i} cx={geom.X(lat)} cy={geom.Y(lon)} r={1.3} fill={CH.a} opacity={0.28} />
        ))}

        <polygon points={geom.poly} fill="none" stroke={CH.a} strokeWidth={1.6} opacity={0.9} />

        {ticks.map((t, i) => (
          <line
            key={i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={SLIP_COLOR[t.kind]}
            strokeWidth={2.4}
            strokeLinecap="round"
          >
            <title>{`${t.kind === "lockup" ? "Lockup" : "Wheelspin"} on lap ${t.lap}`}</title>
          </line>
        ))}

        <text x={C + 6} y={24} fill={textInk(0.36)} fontSize={10}>accelerating</text>
        <text x={C + 6} y={SIZE - 14} fill={textInk(0.36)} fontSize={10}>braking</text>
        <text x={16} y={C - 6} fill={textInk(0.36)} fontSize={10}>left</text>
        <text x={SIZE - 40} y={C - 6} fill={textInk(0.36)} fontSize={10}>right</text>
      </svg>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 11.5, color: dim(62) }}>
        <Key color={CH.a} dot>your grip, every clean lap</Key>
        <Key color={SLIP_COLOR.lockup}>lockup ({count("lockup")})</Key>
        <Key color={SLIP_COLOR.wheelspin}>wheelspin ({count("wheelspin")})</Key>
        {unplaced > 0 && (
          <span style={{ color: dim(45) }}>
            {unplaced} not drawn: no force reading at that moment
          </span>
        )}
        {unread > 0 && (
          <span style={{ color: dim(45) }} data-slips-unread={unread}>
            {unread} not drawn: readings not kept when this session was read
          </span>
        )}
      </div>
    </div>
  );
}

function Key({ color, dot, children }: { color: string; dot?: boolean; children: React.ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span
        style={{
          width: dot ? 7 : 3,
          height: dot ? 7 : 11,
          borderRadius: dot ? "50%" : 2,
          background: color,
          flex: "none",
        }}
      />
      {children}
    </span>
  );
}
