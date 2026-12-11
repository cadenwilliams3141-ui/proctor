import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ANATOMY_MODEL_URL, ANATOMY_PARTS } from "@/lib/proctor/anatomy";
import { COVERED_BY, PICK_TARGETS, activeTarget, pickTargetOf, rigTag, type PickTarget } from "@/lib/proctor/carPicker";
import { LAP_TABS, THROTTLE_VIEWS } from "@/lib/proctor/screens";

/* The model's component names, read from the GLB's JSON chunk without a 3D
   library, the same way anatomy.test.ts does. */
function modelNames(): string[] {
  const buf = readFileSync(fileURLToPath(new URL(`../../public${ANATOMY_MODEL_URL}`, import.meta.url)));
  const gltf = JSON.parse(buf.toString("utf8", 20, 20 + buf.readUInt32LE(12))) as {
    scene?: number;
    scenes: { nodes: number[] }[];
    nodes: { name?: string }[];
  };
  return gltf.scenes[gltf.scene ?? 0].nodes.map((i) => gltf.nodes[i].name ?? "");
}

const names = modelNames();
const claimed = (id: PickTarget) => names.filter((n) => pickTargetOf(n) === id);

describe("the car picks the tabs round 2 chose", () => {
  it("maps each system to its own components and nothing else", () => {
    expect(claimed("braking").sort()).toEqual(
      ["front", "rear"].flatMap((e) => ["left", "right"].flatMap((s) => [`${e}_${s}_brake_caliper`, `${e}_${s}_brake_disc`])).sort(),
    );
    expect(claimed("steering").sort()).toEqual(["steering_column", "steering_display", "steering_rack", "steering_wheel"]);
    expect(claimed("throttle").sort()).toEqual(["airbox", "intake_plenum"]);
    expect(claimed("rpm").sort()).toEqual(["cylinder_head_left", "cylinder_head_right", "engine_block", "exhaust_left", "exhaust_right"]);
    expect(claimed("gears").sort()).toEqual(["bellhousing", "driveshaft_left", "driveshaft_right", "gearbox", "prop_shaft"]);
    expect(claimed("line").sort()).toEqual(["floor", "skid_plank", "splitter"]);
    // Four corners, each with its tyre, rim, nut, upright, two wishbones,
    // coil-over damper and steering or toe link. No pushrods or rockers on a GT3.
    expect(claimed("grip")).toHaveLength(4 * 8);
  });

  it("leaves the bodywork and aero as see-through context", () => {
    for (const n of ["front_bumper", "hood", "hood_stripe", "door_left", "roll_cage", "diffuser", "rear_wing", "windscreen", "seat"]) {
      expect(names, n).toContain(n);
      expect(pickTargetOf(n), n).toBeNull();
    }
  });

  it("hangs every label from a component that exists and belongs to it", () => {
    for (const t of PICK_TARGETS) {
      expect(names, t.anchor).toContain(t.anchor);
      expect(pickTargetOf(t.anchor)).toBe(t.id);
    }
  });

  it("opens a real tab, and RPM and Gears open views inside Throttle", () => {
    for (const t of PICK_TARGETS) expect(LAP_TABS).toContain(t.tab);
    expect(new Set(PICK_TARGETS.map((t) => t.tab))).toEqual(new Set(LAP_TABS));
    expect(PICK_TARGETS.filter((t) => t.tab === "throttle").map((t) => t.view).sort()).toEqual([...THROTTLE_VIEWS].sort());
  });

  it("lights the part for the tab and view on screen", () => {
    expect(activeTarget("braking", "rpm")).toBe("braking");
    expect(activeTarget("throttle", "throttle")).toBe("throttle");
    expect(activeTarget("throttle", "rpm")).toBe("rpm");
    expect(activeTarget("throttle", "gears")).toBe("gears");
    expect(activeTarget("line", "gears")).toBe("line");
    // Every target is reachable from some tab and view.
    const reached = new Set(LAP_TABS.flatMap((tab) => THROTTLE_VIEWS.map((v) => activeTarget(tab, v))));
    expect(reached).toEqual(new Set(PICK_TARGETS.map((t) => t.id)));
  });

  it("keeps the rig tags the Anatomy screen uses, and none for the floor", () => {
    for (const t of PICK_TARGETS) {
      if (t.rig) expect(ANATOMY_PARTS.map((p) => p.id)).toContain(t.rig);
    }
    expect(rigTag("braking")).toBe("Pedals");
    expect(rigTag("steering")).toBe("Wheel base");
    expect(rigTag("grip")).toBe("Motion");
    expect(rigTag("line")).toBeNull();
  });

  it("only covers a part with one that exists", () => {
    const ids = PICK_TARGETS.map((t) => t.id);
    for (const [hidden, cover] of Object.entries(COVERED_BY)) {
      expect(ids).toContain(hidden);
      expect(ids).toContain(cover);
    }
  });
});
