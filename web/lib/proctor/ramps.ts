/* Two interpolated colour ramps, both built from the channel anchors.
 *
 * A ramp is a reading aid, not a measurement — every ramp in this app is
 * normalised against the driver's own data (this lap's own min/max, this
 * session's own tire range), never against an absolute scale. That is the
 * same rule the rest of the product follows: limits come from the driver's
 * own data, labelled as such.
 */

import { hexRgb, paletteVersion, RAMP } from "@/lib/proctor/channels";

type Stop = [pos: number, rgb: [number, number, number]];

function lerp(c0: [number, number, number], c1: [number, number, number], f: number): string {
  const ch = c0.map((c, i) => Math.round(c + (c1[i] - c) * f));
  return `rgb(${ch[0]},${ch[1]},${ch[2]})`;
}

function sample(stops: Stop[], t: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  for (let i = 1; i < stops.length; i++) {
    if (clamped <= stops[i][0]) {
      const [p0, c0] = stops[i - 1];
      const [p1, c1] = stops[i];
      const span = p1 - p0;
      return lerp(c0, c1, span === 0 ? 0 : (clamped - p0) / span);
    }
  }
  return lerp(stops[stops.length - 2][1], stops[stops.length - 1][1], 1);
}

/* Speed on the track map. On a dark ground brightness reads as speed (on a
   light one, depth); the warm top end marks the flat-out sections. Normalised
   per lap against that lap's own min/max. The anchors are the look's
   (channels.ts RAMP): its slow and fast ends with the accent between. */
const SPEED_AT = [0, 0.42, 0.78, 1];
const TIRE_AT = [0, 0.55, 1];
let built = -1;
let SPEED_STOPS: Stop[] = [];
let TIRE_STOPS: Stop[] = [];

function stops(): void {
  if (built === paletteVersion()) return;
  SPEED_STOPS = RAMP.speed.map((hex, i) => [SPEED_AT[i], hexRgb(hex)]);
  TIRE_STOPS = RAMP.tire.map((hex, i) => [TIRE_AT[i], hexRgb(hex)]);
  built = paletteVersion();
}

export function speedRamp(t: number): string {
  stops();
  return sample(SPEED_STOPS, t);
}

/* Tire surface temperature. Normalised across all three L/M/R bands of the
   session together, so the bands stay comparable to each other. */
export function tireRamp(t: number): string {
  stops();
  return sample(TIRE_STOPS, t);
}

/** Normalise a value into 0..1 against a min/max, safe when the range is flat. */
export function norm(v: number, lo: number, hi: number): number {
  const span = hi - lo;
  return span === 0 ? 0 : (v - lo) / span;
}
