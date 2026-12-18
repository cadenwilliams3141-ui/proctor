import { describe, expect, it } from "vitest";

import { SETUP_DONE, SETUP_STEPS, isSetupDone, openingStep, stepOf } from "@/lib/setup";

describe("openingStep", () => {
  const first = SETUP_STEPS[0];

  it("opens a plain first visit on the laps, not the setup", () => {
    expect(openingStep({ asked: false })).toBeNull();
  });

  it("runs when asked", () => {
    expect(openingStep({ asked: true })).toBe(first);
  });
});

describe("isSetupDone", () => {
  it("is done only when the cookie says so", () => {
    expect(isSetupDone(SETUP_DONE)).toBe(true);
    expect(isSetupDone(undefined)).toBe(false);
    expect(isSetupDone(null)).toBe(false);
    expect(isSetupDone("")).toBe(false);
    expect(isSetupDone("1")).toBe(false);
  });
});

describe("stepOf", () => {
  it("counts the steps from one, in order", () => {
    expect(SETUP_STEPS.map(stepOf)).toEqual(SETUP_STEPS.map((_, i) => `${i + 1} of ${SETUP_STEPS.length}`));
  });

  it("is the rig alone: the detail level went with the tiers", () => {
    expect(SETUP_STEPS).toEqual(["rig"]);
  });
});
