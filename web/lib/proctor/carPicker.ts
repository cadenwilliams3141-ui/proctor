/* The car as the Lap screen's tab picker: which component of the model opens
 * which tab. Chosen in round 2 of the 2026-12 redesign
 * (docs/redesign/round-2-answers.md, "Car parts → tabs"):
 *
 *   brakes → Braking · steering rack and wheel → Steering · intake → Throttle ·
 *   engine → RPM · gearbox → gear changes · suspension and tyres → Grip ·
 *   floor and splitter → Line
 *
 * RPM and gear changes are not tabs of their own: they are views inside the
 * Throttle tab, so the engine and the gearbox open Throttle on that view.
 *
 * The model is the same generic prototype the Anatomy screen takes apart
 * (lib/proctor/anatomy.ts). It is not the driver's car and nothing on it is
 * read from a session; it is a way to choose what to look at.
 *
 * RIG TAGS. Round 2 kept them ("Keep" over "the car just opens tabs"): each
 * label also names the piece of sim hardware that stands in for that system at
 * home, taken from the Anatomy screen's own list so the two screens never
 * disagree. The floor has no stand-in, so Line's label carries none. */

import { ANATOMY_PARTS, type AnatomyPartId } from "@/lib/proctor/anatomy";
import type { LapTab, ThrottleView } from "@/lib/proctor/screens";

/** The strip's height in pixels, shared with the placeholder it loads behind. */
export const PICKER_HEIGHT = 300;

export type PickTarget = "braking" | "steering" | "throttle" | "rpm" | "gears" | "grip" | "line";

export interface PickDef {
  id: PickTarget;
  tab: LapTab;
  /** For the Throttle tab, which of its three views this part opens. */
  view?: ThrottleView;
  label: string;
  /** What the part is on the car, for the (i) and the button's name. */
  part: string;
  /** The component the label hangs from. */
  anchor: string;
  /** The rig hardware that stands in for it, as the Anatomy screen tags it. */
  rig?: AnatomyPartId;
  test: RegExp;
}

export const PICK_TARGETS: readonly PickDef[] = [
  { id: "braking", tab: "braking", label: "Braking", part: "brakes", anchor: "front_left_brake_disc", rig: "pedals", test: /_brake_(disc|caliper)$/ },
  { id: "steering", tab: "steering", label: "Steering", part: "steering wheel and rack", anchor: "steering_wheel", rig: "base", test: /^steering_(wheel|display|rack)/ },
  { id: "throttle", tab: "throttle", view: "throttle", label: "Throttle", part: "air intake", anchor: "roof_scoop", rig: "pedals", test: /^(intake_plenum|airbox|roof_scoop)/ },
  { id: "rpm", tab: "throttle", view: "rpm", label: "RPM", part: "engine", anchor: "engine_block", rig: "pc", test: /^(engine_block|cylinder_head|motor_generator|turbo|exhaust)/ },
  { id: "gears", tab: "throttle", view: "gears", label: "Gears", part: "gearbox", anchor: "gearbox", rig: "shifter", test: /^(gearbox|bellhousing|driveshaft)/ },
  {
    id: "grip",
    tab: "grip",
    label: "Grip",
    part: "tyres and suspension",
    anchor: "rear_left_tyre",
    rig: "motion",
    test: /_(tyre|rim|wheel_nut|upright|wishbone|pushrod|rocker|damper|tie_rod|toe_link)$/,
  },
  { id: "line", tab: "line", label: "Line", part: "floor and splitter", anchor: "splitter", test: /^(floor|skid_plank|splitter)/ },
];

/** Which target a model component belongs to, or null for the body and
 *  everything else, which is drawn see-through so the systems show. */
export function pickTargetOf(name: string): PickTarget | null {
  return PICK_TARGETS.find((t) => t.test.test(name))?.id ?? null;
}

/** The target the current tab and Throttle view stand for: the part to light. */
export function activeTarget(tab: LapTab, view: ThrottleView): PickTarget {
  if (tab === "throttle") return view === "throttle" ? "throttle" : view;
  return tab;
}

/** Targets that sit inside another and are hidden by it, mapped to what hides
 *  them: the brakes are behind the wheels. While a hidden target is lit or
 *  pointed at, its cover is drawn see-through as well. */
export const COVERED_BY: Partial<Record<PickTarget, PickTarget>> = { braking: "grip" };

/** The short name of the rig hardware a target is tagged with, or null. */
export function rigTag(id: PickTarget): string | null {
  const rig = PICK_TARGETS.find((t) => t.id === id)?.rig;
  return ANATOMY_PARTS.find((p) => p.id === rig)?.short ?? null;
}
