/* The car setup: read from the module's payload, honest when absent, laid
 * beside an earlier setup with every difference marked and nothing judged. */

import { describe, expect, it } from "vitest";

import { bySection, compareSetups, readSetup, words } from "./setup";

const payload = {
  available: true,
  setup_name: "race v3.sto",
  modified: true,
  items: [
    { path: ["TiresAero", "LeftFront", "StartingPressure"], value: "152 kPa" },
    { path: ["TiresAero", "AeroSettings", "RearWingAngle"], value: "7.5 deg" },
    { path: ["Chassis", "Front", "ArbBlades"], value: "3" },
  ],
  caveat: "The setup as the file last recorded it.",
};

describe("readSetup", () => {
  it("reads the module's payload", () => {
    const s = readSetup(payload);
    expect(s.available).toBe(true);
    if (!s.available) return;
    expect(s.name).toBe("race v3.sto");
    expect(s.modified).toBe(true);
    expect(s.items).toHaveLength(3);
  });

  it("says a session read before setups were kept needs reading again", () => {
    const s = readSetup(undefined);
    expect(s.available).toBe(false);
    if (s.available) return;
    expect(s.reason).toMatch(/read before Proctor kept car setups/);
  });

  it("passes on the module's own reason when the file had no setup", () => {
    const s = readSetup({ available: false, insufficient_data: true, reason: "The file carries no car setup (CarSetup in its session info)." });
    expect(s).toEqual({ available: false, reason: "The file carries no car setup (CarSetup in its session info)." });
  });

  it("drops malformed rows, and is no setup when none is left", () => {
    expect(readSetup({ available: true, items: [{ path: [], value: "x" }, { value: "y" }] }).available).toBe(false);
  });
});

describe("compareSetups", () => {
  const now = readSetup(payload);
  const items = now.available ? now.items : [];

  it("marks each setting whose text changed, and only those", () => {
    const before = [
      { path: ["TiresAero", "LeftFront", "StartingPressure"], value: "148 kPa" },
      { path: ["TiresAero", "AeroSettings", "RearWingAngle"], value: "7.5  deg" },
      { path: ["Chassis", "Front", "ArbBlades"], value: "3" },
    ];
    const rows = compareSetups(items, before);
    expect(rows.filter((r) => r.changed).map((r) => r.name)).toEqual(["Starting pressure"]);
    const p = rows[0];
    expect(p).toMatchObject({ section: "Tires aero · Left front", now: "152 kPa", before: "148 kPa", changed: true });
  });

  it("lists a setting only one side has, as missing on the other", () => {
    const before = [
      { path: ["Chassis", "Front", "ArbBlades"], value: "3" },
      { path: ["Chassis", "Rear", "ArbBlades"], value: "2" },
    ];
    const rows = compareSetups(items, before);
    const added = rows.find((r) => r.name === "Starting pressure")!;
    expect(added).toMatchObject({ now: "152 kPa", before: null, changed: true });
    const gone = rows[rows.length - 1];
    expect(gone).toMatchObject({ section: "Chassis · Rear", now: null, before: "2", changed: true });
  });

  it("marks nothing changed with nothing to compare against", () => {
    expect(compareSetups(items, null).some((r) => r.changed)).toBe(false);
  });

  it("groups rows by section in the garage's order", () => {
    const groups = bySection(compareSetups(items, null));
    expect(groups.map((g) => g.section)).toEqual(["Tires aero · Left front", "Tires aero · Aero settings", "Chassis · Front"]);
  });
});

describe("words", () => {
  it("turns a garage key into words", () => {
    expect(words("StartingPressure")).toBe("Starting pressure");
    expect(words("LeftFront")).toBe("Left front");
    expect(words("ARBBlades")).toBe("ARB blades");
    expect(words("InCarDials")).toBe("In car dials");
    expect(words("TractionControl1")).toBe("Traction control1");
  });
});
