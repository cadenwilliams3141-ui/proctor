import { describe, expect, it } from "vitest";

import {
  CHANNEL_KEYS,
  FIXED_LANE_PX,
  G,
  PAGE_MAIN,
  buildChannel,
  cornerView,
  defaultChannels,
  domainIn,
  fmtGear,
  gapSeries,
  laneRects,
  minLanesHeight,
  LANE_LABEL_PX,
  laneY,
  readAt,
  shownNumber,
  unitAfter,
  readChannels,
  runs,
  stepPath,
  toggleChannel,
  viewAround,
  type Series,
} from "./traceChannels";
import { MIN_VIEW } from "./lapTraces";
import { LAP_TABS } from "./screens";
import { SURFACE, type Trace } from "./types";

const n = 40;
const z = () => Array.from({ length: n }, () => 0);
function trace(lap: number, over: Partial<Trace> = {}): Trace {
  return {
    lap_number: lap,
    lap_time_s: 90,
    grid_pct: Array.from({ length: n }, (_, i) => (i + 0.5) / n),
    speed: Array.from({ length: n }, (_, i) => 20 + i),
    throttle: z(),
    brake: z(),
    brake_raw: z(),
    steer: z(),
    gear: z(),
    rpm: z(),
    lat_accel: z(),
    long_accel: z(),
    lat_gps: z(),
    lon_gps: z(),
    abs_active: null,
    ...over,
  };
}

const ok = (b: ReturnType<typeof buildChannel>): Series => {
  if (!b.ok) throw new Error(`expected ${b.key} to be drawable: ${b.reason}`);
  return b.series;
};

describe("buildChannel", () => {
  it("draws speed in km/h, pedals in %, steering in degrees and forces in g", () => {
    const a = trace(1, {
      throttle: z().map(() => 0.5),
      steer: z().map(() => Math.PI / 2),
      lat_accel: z().map(() => G),
      long_accel: z().map(() => -2 * G),
    });
    const b = trace(2);
    expect(ok(buildChannel("speed", a, b)).a![0]).toBeCloseTo(72);
    expect(ok(buildChannel("throttle", a, b)).a![0]).toBeCloseTo(50);
    expect(ok(buildChannel("steer", a, b)).a![0]).toBeCloseTo(90);
    expect(ok(buildChannel("lat_g", a, b)).a![0]).toBeCloseTo(1);
    expect(ok(buildChannel("long_g", a, b)).a![0]).toBeCloseTo(-2);
    // Total g is the two measured forces together, never more than they are.
    expect(ok(buildChannel("total_g", a, b)).a![0]).toBeCloseTo(Math.sqrt(5));
  });

  it("draws the pedal before the ABS when the file has it, and both brake channels then", () => {
    const a = trace(1, { brake: z().map(() => 0.4), brake_raw: z().map(() => 0.9) });
    const b = trace(2, { brake: z().map(() => 0.3), brake_raw: z().map(() => 0.8) });
    expect(ok(buildChannel("pedal", a, b)).a![0]).toBeCloseTo(90);
    expect(ok(buildChannel("brake", a, b)).a![0]).toBeCloseTo(40);
  });

  it("does not draw the one brake channel twice", () => {
    const a = trace(1, { brake: z().map(() => 0.4) });
    const b = trace(2, { brake: z().map(() => 0.3) });
    expect(ok(buildChannel("pedal", a, b)).a![0]).toBeCloseTo(40);
    const brake = buildChannel("brake", a, b);
    expect(brake.ok).toBe(false);
    if (!brake.ok) expect(brake.reason).toMatch(/one brake channel/);
  });

  it("says a car without an ABS channel has none, and never draws it as zero", () => {
    const none = buildChannel("abs", trace(1), trace(2));
    expect(none.ok).toBe(false);
    // One lap with it (lap A from another session): that lap's strip, and the
    // other lap read as not recorded rather than as off.
    const one = ok(buildChannel("abs", trace(1, { abs_active: z().map((_, i) => (i > 30 ? 1 : 0)) }), trace(2)));
    expect(one.kind).toBe("flag");
    expect(one.b).toBeNull();
    expect(readAt(one, 35)).toEqual({ a: "on", b: "not recorded", diff: null });
    expect(readAt(one, 3).a).toBe("off");
  });

  it("calls revs that read zero all lap missing, not an engine at rest", () => {
    expect(buildChannel("rpm", trace(1), trace(2)).ok).toBe(false);
    expect(buildChannel("rpm", trace(1, { rpm: z().map(() => 7000) }), trace(2)).ok).toBe(true);
  });

  it("draws the gear as steps on a scale with room above and below", () => {
    const g = ok(buildChannel("gear", trace(1, { gear: z().map((_, i) => (i < 20 ? 3 : 4)) }), trace(2, { gear: z().map(() => 2) })));
    expect(g.kind).toBe("step");
    expect(g.domain[0]).toBeLessThan(2);
    expect(g.domain[1]).toBeGreaterThan(4);
    expect(fmtGear(0)).toBe("N");
    expect(fmtGear(-1)).toBe("R");
    expect(fmtGear(5)).toBe("5");
  });

  it("names a surface only when the laps carry one", () => {
    expect(buildChannel("surface", trace(1), trace(2)).ok).toBe(false);
    const s = ok(
      buildChannel(
        "surface",
        trace(1, { surface: z().map(() => SURFACE.road) }),
        trace(2, { surface: z().map((_, i) => (i === 7 ? SURFACE.kerb : SURFACE.road)) }),
      ),
    );
    expect(readAt(s, 7)).toEqual({ a: "road", b: "kerb", diff: null });
  });

  it("reads the line as lap B against lap A, left and right", () => {
    // Two straight laps heading north, lap B 2 m to the west (left).
    const lat = Array.from({ length: n }, (_, i) => 45 + (i * 5) / 111_320);
    const metresOfLon = 111_320 * Math.cos((45 * Math.PI) / 180);
    const a = trace(1, { lat_gps: lat, lon_gps: z().map(() => 7) });
    const b = trace(2, { lat_gps: lat, lon_gps: z().map(() => 7 - 2 / metresOfLon) });
    const s = ok(buildChannel("line", a, b));
    expect(s.kind).toBe("offset");
    expect(s.b).toBeNull();
    expect(s.a![20]).toBeCloseTo(2, 1);
    expect(readAt(s, 20).diff).toBe("2.0 m left");
  });

  it("says when the two laps' positions cannot be read side by side", () => {
    const b = buildChannel("line", trace(1), trace(2, { lat_gps: [1, 2], lon_gps: [1, 2] }));
    expect(b.ok).toBe(false);
  });

  it("has every key drawable or refused with a reason, never thrown", () => {
    for (const k of CHANNEL_KEYS) {
      const b = buildChannel(k, trace(1), trace(2));
      if (!b.ok) expect(b.reason.length).toBeGreaterThan(10);
    }
  });
});

describe("readAt", () => {
  it("prints A, B and B − A, with a dash where a lap has no reading", () => {
    const s = ok(buildChannel("speed", trace(1), trace(2, { speed: z().map(() => NaN) })));
    expect(readAt(s, 0)).toEqual({ a: "72", b: "—", diff: "—" });
    const t = ok(buildChannel("speed", trace(1), trace(2, { speed: z().map(() => 10) })));
    expect(readAt(t, 0)).toEqual({ a: "72", b: "36", diff: "−36" });
    expect(readAt(t, 39).diff).toBe("−176");
  });

  it("takes B − A from the numbers shown, so a row adds up", () => {
    // 127.6 and 128.4 both print as 128: the difference is 0, not −1.
    const close = ok(buildChannel("speed", trace(1, { speed: z().map(() => 128.4 / 3.6) }), trace(2, { speed: z().map(() => 127.6 / 3.6) })));
    expect(readAt(close, 0)).toEqual({ a: "128", b: "128", diff: "0" });
    // 29.4 and 29.6 print as 29 and 30: the difference is +1, not "+0".
    const t = (v: number) => z().map(() => v / 100);
    const thr = ok(buildChannel("throttle", trace(1, { throttle: t(29.4) }), trace(2, { throttle: t(29.6) })));
    expect(readAt(thr, 0)).toEqual({ a: "29", b: "30", diff: "+1" });
  });

  it("reads a printed number back, and nothing else", () => {
    expect(shownNumber("128")).toBe(128);
    expect(shownNumber("−0.25")).toBe(-0.25);
    expect(shownNumber("+1.5")).toBe(1.5);
    expect(shownNumber("—")).toBeNaN();
    expect(shownNumber("on")).toBeNaN();
  });

  it("counts a gear difference in gears", () => {
    const g = ok(buildChannel("gear", trace(1, { gear: z().map(() => 3) }), trace(2, { gear: z().map(() => 4) })));
    expect(readAt(g, 0)).toEqual({ a: "3", b: "4", diff: "+1" });
  });

  it("reads the time gap in words", () => {
    const g = gapSeries([0.1234, -0.05, 0], 0.05);
    expect(readAt(g, 0).diff).toBe("0.123 s behind");
    expect(readAt(g, 1).diff).toBe("0.050 s ahead");
    expect(readAt(g, 2).diff).toBe("level");
    expect(g.domain[0]).toBeLessThan(-0.1234);
  });

  it("reads outside the lap as missing", () => {
    const s = ok(buildChannel("speed", trace(1), trace(2)));
    expect(readAt(s, -1).a).toBe("—");
    expect(readAt(s, n).a).toBe("—");
  });
});

describe("which channels a page shows", () => {
  it("opens each page on its own input and speed", () => {
    for (const p of LAP_TABS) {
      expect(defaultChannels(p)[0]).toBe(PAGE_MAIN[p]);
      expect(defaultChannels(p)).toContain("speed");
    }
    expect(defaultChannels("braking")).toEqual(["pedal", "speed"]);
  });

  it("keeps the page's own input first whatever was stored", () => {
    expect(readChannels(["speed", "rpm", "rpm", "bogus", 4], "throttle")).toEqual(["throttle", "speed", "rpm"]);
    expect(readChannels(null, "grip")).toEqual(["total_g", "speed"]);
    expect(readChannels([], "steering")).toEqual(["steer"]);
  });

  it("adds and removes channels, but never the page's own", () => {
    const l = defaultChannels("braking");
    expect(toggleChannel(l, "abs", "braking")).toEqual(["pedal", "speed", "abs"]);
    expect(toggleChannel(l, "speed", "braking")).toEqual(["pedal"]);
    expect(toggleChannel(l, "pedal", "braking")).toBe(l);
  });
});

describe("lanes", () => {
  it("gives flags and codes a fixed height and shares the rest by weight", () => {
    const r = laneRects(
      [
        { kind: "line", weight: 1 },
        { kind: "flag", weight: 0 },
        { kind: "line", weight: 2 },
      ],
      0,
      300 + FIXED_LANE_PX + 12,
      6,
    );
    expect(r[1].h).toBe(FIXED_LANE_PX);
    expect(r[0].h).toBeCloseTo(100);
    expect(r[2].h).toBeCloseTo(200);
    expect(r[2].y + r[2].h).toBeCloseTo(300 + FIXED_LANE_PX + 12);
  });

  it("needs more room for more lanes", () => {
    const one = minLanesHeight([{ kind: "line", weight: 1 }], 6);
    const three = minLanesHeight(
      [
        { kind: "line", weight: 1 },
        { kind: "line", weight: 1 },
        { kind: "code", weight: 0 },
      ],
      6,
    );
    expect(three).toBeGreaterThan(one * 2);
  });

  it("splits a flag into runs, leaving gaps blank", () => {
    expect(runs([0, 0, 1, 1, NaN, 1, 0], 0, 6)).toEqual([
      { from: 0, to: 1, v: 0 },
      { from: 2, to: 3, v: 1 },
      { from: 5, to: 5, v: 1 },
      { from: 6, to: 6, v: 0 },
    ]);
    expect(runs([1, 1, 1], 1, 9)).toEqual([{ from: 1, to: 2, v: 1 }]);
  });

  it("draws a gear change as a step halfway between samples", () => {
    const d = stepPath([3, 3, 4, NaN, 4], 0, 4, (i) => i * 10, (v) => v);
    expect(d).toBe("M0.0,3.0H15.0V4.0H20.0M40.0,4.0H40.0");
  });
});

describe("zoom", () => {
  it("zooms to what was dragged across, never narrower than the least view", () => {
    expect(viewAround(0.4, 0.2)).toEqual([0.2, 0.4]);
    const [lo, hi] = viewAround(0.5, 0.501);
    expect(hi - lo).toBeCloseTo(MIN_VIEW);
    expect((lo + hi) / 2).toBeCloseTo(0.5005);
    expect(viewAround(-0.2, 0.001)[0]).toBe(0);
    expect(viewAround(0.999, 1.4)[1]).toBe(1);
  });

  it("shows a corner with room either side", () => {
    const [lo, hi] = cornerView({ start_pct: 0.4, end_pct: 0.5 });
    expect(lo).toBeCloseTo(0.365);
    expect(hi).toBeCloseTo(0.535);
  });

  it("shows a corner across the line on the side holding more of it", () => {
    const [lo, hi] = cornerView({ start_pct: 0.97, end_pct: 0.05 });
    expect(lo).toBe(0);
    expect(hi).toBeGreaterThan(0.05);
    const [lo2, hi2] = cornerView({ start_pct: 0.9, end_pct: 0.02 });
    expect(hi2).toBe(1);
    expect(lo2).toBeLessThan(0.9);
  });
});

describe("domainIn", () => {
  it("fits the time gap to the stretch on screen, not a spin elsewhere", () => {
    const gap = Array.from({ length: 100 }, (_, i) => (i < 80 ? i * 0.002 : 10));
    const g = gapSeries(gap, 0.05);
    expect(g.domain[1]).toBeGreaterThan(10);
    const [lo, hi] = domainIn(g, 10, 40);
    expect(hi).toBeGreaterThanOrEqual(0.08);
    expect(hi).toBeLessThan(0.1);
    expect(lo).toBe(-hi);
    // Never tighter than the floor, and the whole lap is the whole-lap scale.
    expect(domainIn(g, 0, 3)[1]).toBeCloseTo(0.05 * 1.08);
    expect(domainIn(g, 0, 99)).toBe(g.domain);
  });

  it("keeps every other channel on its whole-lap scale", () => {
    const s = ok(buildChannel("speed", trace(1), trace(2)));
    expect(domainIn(s, 3, 9)).toBe(s.domain);
  });
});

describe("unitAfter", () => {
  it("leaves out a unit the label already ends in", () => {
    expect(unitAfter("Total g", "g")).toBe("");
    expect(unitAfter("Lateral g", "g")).toBe("");
    expect(unitAfter("Speed", "km/h")).toBe("km/h");
    expect(unitAfter("Gear", "")).toBe("");
    // A label that merely contains the letter is not one that ends in the unit.
    expect(unitAfter("Steering", "g")).toBe("g");
  });
});

describe("laneY", () => {
  it("keeps the label strip clear: the top value sits below it, the bottom at the floor", () => {
    const yOf = laneY(-4, 104, 100, 200);
    expect(yOf(-4)).toBe(300);
    expect(yOf(104)).toBe(100 + LANE_LABEL_PX);
    // Full throttle draws below the name, which sits 11 px into the lane.
    expect(yOf(100)).toBeGreaterThan(100 + 11 + 2);
  });
  it("gives up at most a quarter of a short lane", () => {
    const yOf = laneY(0, 1, 0, 40);
    expect(yOf(1)).toBe(10);
    expect(yOf(0)).toBe(40);
  });
});
