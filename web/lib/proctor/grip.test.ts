/* What the grip readings may say (the 2026-12-14 audit).
 *
 * The car's accelerometer cannot feel downforce: the wings push the car down
 * and the road pushes back just as hard, so the vertical reading stays near
 * 1 g at any speed (0.97–1.0 g in every speed band of Road Atlanta's GT3 R
 * session). So nothing may present the vertical reading as the tires' load,
 * read downforce or rubber off it, or call a band with no corner in it the
 * car's grip at that speed. */

import { describe, expect, it } from "vitest";

import { explainGrip } from "./explain";
import { describeLoadCurve, forceBySpeed } from "./grip";
import type { GripBand, GripData, GripLoadCurve } from "./types";

const FORBIDDEN = /downforce (shows|appears)|load[- ]sensitiv|rubber|signature/i;

const curve: GripLoadCurve = {
  measured: true,
  bins: [
    { load_g: 0.72, ticks: 300, measured: true, peak_horizontal_g: 1.1 },
    { load_g: 1.0, ticks: 9000, measured: true, peak_horizontal_g: 2.2 },
    { load_g: 1.38, ticks: 200, measured: true, peak_horizontal_g: 2.05 },
  ] as GripLoadCurve["bins"],
  load_sensitivity_note: "Mu falls as load rises: the signature of load-sensitive rubber.",
  mu_per_g_of_load: -0.4,
};

// Road Atlanta, GT3 R (s43): the fastest band is the back straight.
const bands: GripBand[] = [
  { band: "0-90 km/h", ticks: 900, measured: true, peak_combined_g: 1.73, peak_mu: 1.8, median_vertical_load_g: 0.99 },
  { band: "144-198 km/h", ticks: 9000, measured: true, peak_combined_g: 2.32, peak_mu: 2.35, median_vertical_load_g: 0.98 },
  { band: "252+ km/h", ticks: 4000, measured: true, peak_combined_g: 1.35, peak_mu: 1.36, median_vertical_load_g: 0.97 },
  { band: "90-144 km/h", ticks: 20, measured: false, reason: "too few ticks" },
];

describe("describeLoadCurve", () => {
  it("describes the two ends and claims nothing about rubber", () => {
    const s = describeLoadCurve(curve)!;
    expect(s).toBe("From the lightest bin (0.72 g) to the heaviest (1.38 g), the most force went from 1.10 g to 2.05 g.");
    expect(s).not.toMatch(FORBIDDEN);
  });

  it("says nothing without two bins", () => {
    expect(describeLoadCurve({ ...curve, bins: curve.bins.slice(0, 1) })).toBeNull();
    expect(describeLoadCurve(null)).toBeNull();
  });
});

describe("forceBySpeed", () => {
  it("compares the band where the car made the most force with the slowest, not the straight", () => {
    expect(forceBySpeed(bands)).toEqual({ top: bands[1], slow: bands[0] });
  });

  it("needs two measured bands", () => {
    expect(forceBySpeed(bands.slice(3))).toBeNull();
    expect(forceBySpeed([bands[0], bands[3]])).toBeNull();
  });
});

describe("explainGrip", () => {
  const grip = {
    session: { peak_mu: 2.4, median_mu: 0.9, peak_combined_g: 2.32 },
    bands,
    downforce: {
      slowest_band: "0-90 km/h",
      fastest_band: "252+ km/h",
      load_change_g: -0.02,
      peak_mu_change: -0.44,
      downforce_note: "",
      mu_note: "",
    },
    states: [],
    corners: [],
    stint: { measured: false },
  } as unknown as GripData;

  it("never reads the straight as the car finding less grip at speed", () => {
    const said = explainGrip(grip).map((e) => `${e.headline} ${e.detail}`).join(" ");
    expect(said).not.toMatch(/did not find more grip at speed/);
    expect(said).toMatch(/2\.32 g at 144-198 km\/h/);
    expect(said).not.toMatch(FORBIDDEN);
  });

  it("does not call the vertical reading the load pressing the car into the road", () => {
    const said = explainGrip(grip).map((e) => e.headline).join(" ");
    expect(said).not.toMatch(/for every 1 g of load/);
  });
});
