/* The G-circle's geometry, kept apart from its drawing so it can be tested:
 * the ring spacing, the oval's radius at any angle, and where each slip lands
 * on the rim. See components/proctor/views/TractionCircle.tsx. */

import type { EnvelopePoint, TrackEvent } from "@/lib/proctor/types";

/** Ring spacing that leaves three to five rings whatever the car. */
export function ringStep(maxG: number): number {
  if (maxG <= 2.5) return 0.5;
  if (maxG <= 6) return 1;
  return Math.ceil(maxG / 5);
}

/** The oval's radius in g at an angle, read between its two nearest bins. */
export function envelopeAt(envelope: EnvelopePoint[], deg: number): number | null {
  if (envelope.length === 0) return null;
  const pts = [...envelope].sort((p, q) => p.angle_deg - q.angle_deg);
  const norm = (d: number) => ((d % 360) + 360) % 360;
  const t = norm(deg);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const from = norm(p.angle_deg);
    let span = norm(q.angle_deg) - from;
    if (span <= 0) span += 360;
    let off = t - from;
    if (off < 0) off += 360;
    if (off <= span) return p.g + ((q.g - p.g) * off) / span;
  }
  return pts[0].g;
}

export interface RimTick {
  kind: TrackEvent["kind"];
  lap: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Where each slip lands on the rim, in the drawing's pixels: `scale` pixels
 *  per g, centred on (c, c), y growing downward as SVG does. */
export function rimTicks(
  envelope: EnvelopePoint[],
  events: TrackEvent[],
  scale: number,
  c: number,
): { ticks: RimTick[]; unplaced: number; unread: number } {
  const ticks: RimTick[] = [];
  // Two different absences: `unread` slips carry no readings at all (a session
  // read before 2026-12-18 kept them only for its sharpest 50 of each kind);
  // `unplaced` ones were read but the file had no force reading at that tick.
  let unplaced = 0;
  let unread = 0;
  for (const e of events) {
    if (!e.inputs) {
      unread++;
      continue;
    }
    const lat = e.inputs.lateral_g;
    const lon = e.inputs.longitudinal_g;
    if (lat == null || lon == null || (lat === 0 && lon === 0)) {
      unplaced++;
      continue;
    }
    const deg = (Math.atan2(lon, lat) * 180) / Math.PI;
    const own = Math.hypot(lat, lon);
    const rim = Math.max(own, envelopeAt(envelope, deg) ?? own);
    const r0 = rim * scale + 5;
    const r1 = r0 + 11;
    const cos = Math.cos((deg * Math.PI) / 180);
    const sin = Math.sin((deg * Math.PI) / 180);
    ticks.push({
      kind: e.kind,
      lap: e.lap_number,
      x1: c + r0 * cos,
      y1: c - r0 * sin,
      x2: c + r1 * cos,
      y2: c - r1 * sin,
    });
  }
  return { ticks, unplaced, unread };
}

