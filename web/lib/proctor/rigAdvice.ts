/* What the Rig page works out from the driver's hardware, and from what the
 * open session's file says the hardware did.
 *
 * Two kinds of figure live here, and the page labels them apart:
 *
 *   - GEOMETRY. The field of view and the side-screen angle are worked out
 *     from a screen's size, shape and curve and the distance the driver sits
 *     from it. Static figures, like a calculator's: nothing here comes from
 *     telemetry, and the page says so (CLAUDE.md: "FOV calculator is a static
 *     tool, not telemetry analysis").
 *   - THE FILE AGAINST THE HARDWARE. The force-feedback setting the file shows,
 *     against the base's rated torque; the frame rate the file shows, against
 *     the screen's refresh rate; the brake's own maximum, against the kind of
 *     sensor the pedal has. The reading is the driver's; the product figure is
 *     the catalogue's, and the catalogue names its sources.
 *
 * Every function returns null when a figure it needs is missing, so the page
 * shows the reason rather than a number built on a guess. None of it is about
 * the driving: these are figures about the equipment and its setup.
 */

import type { BaseSpec, MonitorSpec, PedalSpec, RigProduct } from "@/lib/proctor/rigCatalog";
import type { RigScreens } from "@/lib/proctor/rig";
import type { HardwareData, RigFfbSetting, RigFrame } from "@/lib/proctor/types";

export const INCH_M = 0.0254;
const deg = (rad: number) => (rad * 180) / Math.PI;

/* ── Screens ──────────────────────────────────────────────────────────────── */

export interface PanelSize {
  /** Across the panel, along its curve if it has one. */
  widthM: number;
  heightM: number;
  /** Straight across from edge to edge. The width, for a flat panel. */
  chordM: number;
  /** How far the middle of a curved panel sits behind the line between its
   *  edges. Zero for a flat panel. */
  sagittaM: number;
}

/** A panel's size from its diagonal and shape. A curved panel's diagonal is
 *  the flat panel's, so its width is measured along the curve. */
export function panelSize(m: MonitorSpec): PanelSize {
  const d = m.diagonalIn * INCH_M;
  const [aw, ah] = m.aspect;
  const hyp = Math.hypot(aw, ah);
  const w = (d * aw) / hyp;
  const h = (d * ah) / hyp;
  if (!m.curveR) return { widthM: w, heightM: h, chordM: w, sagittaM: 0 };
  const r = m.curveR / 1000;
  const phi = w / (2 * r);
  return { widthM: w, heightM: h, chordM: 2 * r * Math.sin(phi), sagittaM: r * (1 - Math.cos(phi)) };
}

export interface FieldOfView {
  /** Across everything on show: one screen, or all three. */
  hFovDeg: number;
  vFovDeg: number;
  /** Across one screen. */
  singleHFovDeg: number;
  /** Triples: how far each side screen is turned in from the centre one. */
  sideAngleDeg: number | null;
  panel: PanelSize;
  distanceM: number;
}

/** The field of view a screen fills from where the driver sits.
 *
 *  One screen: 2·atan(half the width / the distance), the width taken edge to
 *  edge and the distance to the line between the edges (the same thing for a
 *  flat panel; a curved one's middle sits back by its sag).
 *
 *  Triples: the side screens are turned in until each faces the eye the way
 *  the centre one does, so all three are the same distance from it and meet
 *  edge to edge. Each then turns by 2·atan((half the width + one bezel) / the
 *  distance), and the picture spans twice that angle plus one half-screen. With
 *  no bezel, that is exactly three times one screen. */
export function fieldOfView(m: MonitorSpec, screens: RigScreens, distanceM: number, bezelM = 0): FieldOfView | null {
  if (!(distanceM >= 0.2 && distanceM <= 5)) return null;
  const panel = panelSize(m);
  const plane = distanceM - panel.sagittaM;
  if (plane <= 0.05) return null;
  const half = Math.atan(panel.chordM / 2 / plane);
  const single = deg(2 * half);
  const vFovDeg = deg(2 * Math.atan(panel.heightM / 2 / distanceM));
  if (screens === "single") {
    return { hFovDeg: single, vFovDeg, singleHFovDeg: single, sideAngleDeg: null, panel, distanceM };
  }
  const theta = 2 * Math.atan((panel.chordM / 2 + Math.max(0, bezelM)) / plane);
  return { hFovDeg: deg(2 * (theta + half)), vFovDeg, singleHFovDeg: single, sideAngleDeg: deg(theta), panel, distanceM };
}

/** Pixels the PC draws for one frame across every screen, or null without a resolution. */
export function pixelsPerFrame(m: MonitorSpec, screens: RigScreens): number | null {
  if (!m.res) return null;
  return m.res[0] * m.res[1] * (screens === "triple" ? 3 : 1);
}

/* ── The file against the hardware ───────────────────────────────────────── */

export interface FfbAdvice {
  maxForceNm: number | null;
  atFullPct: number | null;
  baseNm: number | null;
  /** The base's torque over the max-force setting: how much of the column's
   *  force reaches the hands, with the base's own strength at 100%. */
  handShare: number | null;
}

export function ffbAdvice(s: RigFfbSetting | null, base: BaseSpec | null): FfbAdvice | null {
  if (!s || !s.available) return null;
  const baseNm = base?.torqueNm ?? null;
  const share = baseNm != null && s.max_force_nm ? baseNm / s.max_force_nm : null;
  return { maxForceNm: s.max_force_nm, atFullPct: s.at_full_pct, baseNm, handShare: share };
}

export interface RefreshAdvice {
  refreshHz: number;
  /** Share of the driving the game ran under the screen's refresh rate. */
  belowPct: number;
  medianFps: number | null;
}

/** The frame rate against the screen's refresh rate. Null unless the session
 *  measured the share for exactly that rate. */
export function refreshAdvice(frame: RigFrame | null, m: MonitorSpec | null): RefreshAdvice | null {
  if (!frame || !frame.available || !m || m.refreshHz == null) return null;
  const below = frame.share_below_pct[String(m.refreshHz)];
  if (below == null) return null;
  return { refreshHz: m.refreshHz, belowPct: below, medianFps: frame.median_fps };
}

/* Makers who sell bases with their own quick release, so their rims are made
   for it. A rim from anyone else is usually bought with a hub for the base. */
const BASE_MAKERS = new Set([
  "Fanatec", "Moza", "Simagic", "Logitech", "Thrustmaster", "Asetek", "Simucube",
  "Conspit", "Cammus", "VNM", "PXN", "VRS",
]);

/** Whether a rim and a base are likely to fit as they are. A general rule
 *  about quick releases, not a check of either product; the page says so. */
export function quickReleaseNote(rim: RigProduct | null, base: RigProduct | null): string | null {
  if (!rim || !base || !rim.make || !base.make || rim.make === base.make) return null;
  if (BASE_MAKERS.has(rim.make)) {
    return `${rim.make} rims are made for ${rim.make}'s own quick release, so on a ${base.make} base this needs an adapter or a hub made for it.`;
  }
  return `${rim.make} rims are sold with a hub for the base they go on: the one fitted needs to be for a ${base.make} base.`;
}

/** What the brake measures, and how much of its range the session used. */
export function brakeNote(p: PedalSpec, ceilingPct: number | null): string | null {
  if (p.brake === "potentiometer" || p.brake === "hall") {
    return "This brake measures how far the pedal moves, not how hard it is pressed.";
  }
  if (p.brake === "load cell" || p.brake === "hydraulic" || p.brake === "active") {
    const what = "This brake measures how hard it is pressed, and where 100% sits is set in the pedal's own software.";
    if (ceilingPct == null) return what;
    const unused = Math.round((100 - ceilingPct) * 10) / 10;
    return unused > 0.5
      ? `${what} Your hardest press this session read ${ceilingPct}%, so the top ${unused}% of that range went unused.`
      : `${what} Your hardest press this session reached the top of that range (${ceilingPct}%).`;
  }
  return null;
}

/** True when the session was read before any rig and PC block existed
 *  (2026-12-18): every block is absent, so the Rig health panel says so once
 *  instead of seven rows each saying it. A block that is present but could not
 *  read anything is a reading with a reason, not this. */
export function rigPcUnread(hw: Pick<HardwareData, "frame" | "glitches" | "pedalRange" | "ffbSetting" | "recordGaps" | "network" | "load">): boolean {
  return [hw.frame, hw.glitches, hw.pedalRange, hw.ffbSetting, hw.recordGaps, hw.network, hw.load].every((b) => b == null);
}
