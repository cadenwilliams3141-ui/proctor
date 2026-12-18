/* How the 3D rig draws a picked product: sizes and positions, worked out from
 * the catalogue's figures, kept apart from three.js so they can be tested.
 *
 * What is drawn to size and what is not:
 *   - a rim: its shape and diameter (or width) as the catalogue gives them;
 *   - a screen: diagonal, aspect and curve, so its width, height and sag;
 *   - a pedal set: two or three pedals, and what the brake's sensor looks like;
 *   - a wheel base: by size class only. Nothing in the catalogue gives a
 *     housing's dimensions, so a direct-drive base is drawn in one of five sizes
 *     by its rated torque, and a belt or gear base as a desk unit. The page's
 *     caption says so.
 *
 * Every function returns null when the figure it needs is missing, and the
 * drawing then keeps the generic part rather than a size made up for it.
 *
 * Frames are the model's slot frames (public/rig/*.glb): metres, y up, the
 * driver looking down -z. A rim sits in its slot's x-y plane with the column
 * running back along -z; a wheel base's front face is at z = +0.048 with its
 * shaft on y = 0 and the deck it stands on at y = -0.075; a pedal plate's top
 * is y = 0 with the driver's heels toward +z. */

import type { BaseSpec, MonitorSpec, PedalSpec, RimSpec } from "@/lib/proctor/rigCatalog";

/** What the drawing is given: the catalogue's figures for each drawn slot, or
 *  null where nothing is picked (or the pick has no figures), which keeps the
 *  generic part. */
export interface RigHardware {
  rim: RimSpec | null;
  base: BaseSpec | null;
  pedals: PedalSpec | null;
  monitor: MonitorSpec | null;
}

export const NO_HARDWARE: RigHardware = { rim: null, base: null, pedals: null, monitor: null };

/* ── Wheel base ───────────────────────────────────────────────────────────── */

export const BASE_FRONT_Z = 0.048;
export const BASE_DECK_Y = -0.075;

export interface BaseBody {
  /** "dd": a square housing on the shaft; "desk": a belt or gear unit with the
   *  shaft near its top. */
  kind: "dd" | "desk";
  /** Size class, smallest first; desk units are class 0. */
  sizeClass: number;
  width: number;
  height: number;
  length: number;
  /** Centre of the housing, in the slot frame. */
  centerY: number;
  centerZ: number;
}

/* Direct-drive housings by rated torque: up to each limit, a square of this
   side and this length. Round figures typical of each class, not any one
   product's. */
const DD_CLASSES: readonly { upTo: number; side: number; length: number }[] = [
  { upTo: 6, side: 0.105, length: 0.17 },
  { upTo: 10, side: 0.12, length: 0.205 },
  { upTo: 17, side: 0.135, length: 0.245 },
  { upTo: 25, side: 0.15, length: 0.285 },
  { upTo: Infinity, side: 0.17, length: 0.33 },
];

export function baseBody(b: BaseSpec | null | undefined): BaseBody | null {
  if (!b) return null;
  if (b.drive !== "direct") {
    const width = 0.24;
    const height = 0.17;
    const length = 0.24;
    return {
      kind: "desk", sizeClass: 0, width, height, length,
      centerY: BASE_DECK_Y + height / 2,
      centerZ: BASE_FRONT_Z - 0.012 - length / 2,
    };
  }
  if (b.torqueNm == null) return null;
  const i = DD_CLASSES.findIndex((c) => b.torqueNm! <= c.upTo);
  const c = DD_CLASSES[i];
  return {
    kind: "dd", sizeClass: i + 1, width: c.side, height: c.side, length: c.length,
    centerY: 0,
    centerZ: BASE_FRONT_Z - 0.014 - c.length / 2,
  };
}

/* ── Pedals ───────────────────────────────────────────────────────────────── */

export type PedalRole = "clutch" | "brake" | "throttle";

/** Where each pedal stands across the plate, left to right from the seat. */
export function pedalRow(p: PedalSpec | null | undefined): { role: PedalRole; x: number }[] | null {
  if (!p || p.count == null) return null;
  return p.count === 3
    ? [{ role: "clutch", x: -0.135 }, { role: "brake", x: 0 }, { role: "throttle", x: 0.135 }]
    : [{ role: "brake", x: -0.07 }, { role: "throttle", x: 0.075 }];
}

/** What sits behind the brake: a spring, a stack (load cell), a cylinder
 *  (hydraulic) or a motor (active). Unknown sensors get a spring. */
export function brakeLook(p: PedalSpec): "spring" | "stack" | "cylinder" | "motor" {
  switch (p.brake) {
    case "load cell": return "stack";
    case "hydraulic": return "cylinder";
    case "active": return "motor";
    default: return "spring";
  }
}

/* ── Rim ──────────────────────────────────────────────────────────────────── */

export interface RimOutline {
  shape: "round" | "flat" | "gt" | "formula";
  /** Across the rim, metres. */
  width: number;
  height: number;
  /** The centre line of the grip, a closed loop in the rim's plane. Empty for
   *  a formula wheel, which is drawn as a body and two grips. */
  loop: [number, number][];
}

/** A rim's outline from its catalogue figures. Without a diameter there is no
 *  size to draw, so null; a rim with a size but no shape is drawn round. */
export function rimOutline(r: RimSpec | null | undefined, grip = 0.0135, n = 72): RimOutline | null {
  if (!r || r.diameterMm == null) return null;
  const width = r.diameterMm / 1000;
  const shape = r.shape ?? "round";
  const R = width / 2 - grip;
  if (shape === "formula") return { shape, width, height: width * 0.5, loop: [] };
  if (shape === "gt") {
    // a rounded rectangle: a superellipse, 0.72 as tall as wide
    const a = R;
    const b = (width * 0.72) / 2 - grip;
    const e = 2 / 3.2;
    const loop: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * 2 * Math.PI;
      const c = Math.cos(t);
      const s = Math.sin(t);
      loop.push([a * Math.sign(c) * Math.abs(c) ** e, b * Math.sign(s) * Math.abs(s) ** e]);
    }
    return { shape, width, height: width * 0.72, loop };
  }
  if (shape === "flat") {
    // round with the bottom cut flat at 0.82 of the radius
    const flatY = -0.82 * R;
    const loop: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * 2 * Math.PI;
      const x = R * Math.cos(t);
      const y = R * Math.sin(t);
      loop.push([x, Math.max(y, flatY)]);
    }
    return { shape, width, height: R + 0.82 * R + 2 * grip, loop };
  }
  const loop: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 2 * Math.PI;
    loop.push([R * Math.cos(t), R * Math.sin(t)]);
  }
  return { shape: "round", width, height: width, loop };
}

/* ── Screens ──────────────────────────────────────────────────────────────── */

/** The angle each side screen turns about the eye so it faces it the way the
 *  centre one does and meets it edge to edge: the drawing's own distance, which
 *  is the model's, not the driver's. Radians. */
export function sideTurn(chordM: number, bezelM: number, planeM: number): number | null {
  if (!(planeM > 0.05) || !(chordM > 0)) return null;
  return 2 * Math.atan((chordM / 2 + Math.max(0, bezelM)) / planeM);
}

/** Points across a panel's front: x and z (depth toward the eye) for each of
 *  `n + 1` steps from the left edge to the right, the middle at z = 0. A
 *  curved panel's edges come forward by its sag. */
export function panelArc(widthM: number, curveRmm: number | null, n = 24, offsetM = 0): [number, number][] {
  const out: [number, number][] = [];
  if (!curveRmm) {
    for (let i = 0; i <= n; i++) out.push([-widthM / 2 + (widthM * i) / n, -offsetM]);
    return out;
  }
  const R = curveRmm / 1000;
  const phi = widthM / (2 * R);
  const r = R + offsetM;
  for (let i = 0; i <= n; i++) {
    const a = -phi + (2 * phi * i) / n;
    out.push([r * Math.sin(a), R - r * Math.cos(a)]);
  }
  return out;
}

/** Enough figures to draw a monitor at its size. */
export function monitorDrawable(m: MonitorSpec | null | undefined): m is MonitorSpec {
  return !!m && m.diagonalIn > 0 && m.aspect[0] > 0 && m.aspect[1] > 0;
}
