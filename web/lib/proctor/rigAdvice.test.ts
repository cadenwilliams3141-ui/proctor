import { describe, expect, it } from "vitest";

import {
  brakeNote,
  fieldOfView,
  ffbAdvice,
  panelSize,
  pixelsPerFrame,
  quickReleaseNote,
  refreshAdvice,
  rigPcUnread,
} from "@/lib/proctor/rigAdvice";
import { RIG_CATALOG, type MonitorSpec, type RigProduct } from "@/lib/proctor/rigCatalog";
import type { RigFfbSetting, RigFrame } from "@/lib/proctor/types";

const flat27: MonitorSpec = { diagonalIn: 27, aspect: [16, 9], res: [2560, 1440], refreshHz: 144, curveR: null, panel: null };
const curved34: MonitorSpec = { diagonalIn: 34, aspect: [21, 9], res: [3440, 1440], refreshHz: 175, curveR: 1800, panel: null };
const product = (id: string): RigProduct => {
  const p = RIG_CATALOG.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return p;
};

describe("panel size", () => {
  it("takes width and height from the diagonal and the shape", () => {
    const p = panelSize(flat27);
    expect(p.widthM).toBeCloseTo(0.5977, 3);
    expect(p.heightM).toBeCloseTo(0.3362, 3);
    expect(p.chordM).toBe(p.widthM);
    expect(p.sagittaM).toBe(0);
  });

  it("bends a curved panel: the chord is shorter than the panel and its middle sits back", () => {
    const p = panelSize(curved34);
    // 34" 21:9 is 0.7998 m across the curve; on an 1.8 m radius that is a
    // chord of 2R sin(w/2R) and a sag of R(1 - cos(w/2R)).
    const phi = p.widthM / 3.6;
    expect(p.chordM).toBeCloseTo(3.6 * Math.sin(phi), 6);
    expect(p.sagittaM).toBeCloseTo(1.8 * (1 - Math.cos(phi)), 6);
    expect(p.chordM).toBeLessThan(p.widthM);
  });
});

describe("field of view", () => {
  it("is 2·atan(half the width over the distance) across one flat screen", () => {
    // A 27" 16:9 screen at 60 cm: about 53 degrees across.
    const f = fieldOfView(flat27, "single", 0.6)!;
    expect(f.hFovDeg).toBeCloseTo(52.96, 1);
    expect(f.vFovDeg).toBeCloseTo((2 * Math.atan(0.3362 / 2 / 0.6) * 180) / Math.PI, 1);
    expect(f.sideAngleDeg).toBeNull();
  });

  it("measures a curved screen to the line between its edges", () => {
    const f = fieldOfView(curved34, "single", 0.7)!;
    const p = panelSize(curved34);
    const want = (2 * Math.atan(p.chordM / 2 / (0.7 - p.sagittaM)) * 180) / Math.PI;
    expect(f.hFovDeg).toBeCloseTo(want, 6);
  });

  it("turns each side screen in so the three meet, and three times one screen with no bezel", () => {
    const one = fieldOfView(flat27, "single", 0.6)!;
    const three = fieldOfView(flat27, "triple", 0.6, 0)!;
    expect(three.sideAngleDeg).toBeCloseTo(one.hFovDeg, 6);
    expect(three.hFovDeg).toBeCloseTo(3 * one.hFovDeg, 6);
  });

  it("turns the side screens further for a bezel, and the picture spans more", () => {
    const bare = fieldOfView(flat27, "triple", 0.6, 0)!;
    const bezel = fieldOfView(flat27, "triple", 0.6, 0.01)!;
    expect(bezel.sideAngleDeg!).toBeGreaterThan(bare.sideAngleDeg!);
    expect(bezel.hFovDeg).toBeGreaterThan(bare.hFovDeg);
  });

  it("gives nothing for a distance no one sits at", () => {
    expect(fieldOfView(flat27, "single", 0)).toBeNull();
    expect(fieldOfView(flat27, "single", 9)).toBeNull();
  });
});

describe("force feedback", () => {
  const setting: RigFfbSetting = {
    available: true, max_force_nm: 24, source: "worked out", at_full_pct: 1.2,
    column_median_nm: 6, column_peak_nm: 31, alternatives: [{ at_full_pct: 0, max_force_nm: 31 }],
  };

  it("says how much of the column's force reaches the hands on a base at full strength", () => {
    const a = ffbAdvice(setting, { drive: "direct", torqueNm: 8 })!;
    expect(a.maxForceNm).toBe(24);
    expect(a.handShare).toBeCloseTo(8 / 24, 6);
  });

  it("has no share without the base's torque or the setting", () => {
    expect(ffbAdvice(setting, { drive: "direct", torqueNm: null })!.handShare).toBeNull();
    expect(ffbAdvice({ ...setting, max_force_nm: null }, { drive: "direct", torqueNm: 8 })!.handShare).toBeNull();
    expect(ffbAdvice(null, null)).toBeNull();
  });
});

describe("refresh against frame rate", () => {
  const frame = { available: true, median_fps: 118, share_below_pct: { "144": 62.5, "120": 51 } } as unknown as RigFrame;

  it("reads the share of the driving below the screen's own refresh rate", () => {
    expect(refreshAdvice(frame, flat27)).toEqual({ refreshHz: 144, belowPct: 62.5, medianFps: 118 });
  });

  it("has nothing for a refresh rate it has no share for, or a screen with none listed", () => {
    expect(refreshAdvice(frame, { ...flat27, refreshHz: 160 })).toBeNull();
    expect(refreshAdvice(frame, { ...flat27, refreshHz: null })).toBeNull();
    expect(refreshAdvice(null, flat27)).toBeNull();
  });
});

describe("quick release", () => {
  it("says nothing for a rim and base from the same maker", () => {
    expect(quickReleaseNote(product("moza-ks"), product("moza-r12"))).toBeNull();
  });

  it("notes that one maker's rim needs an adapter on another's base", () => {
    expect(quickReleaseNote(product("moza-ks"), product("fanatec-csl-dd"))).toMatch(/Moza.*Fanatec/);
  });

  it("notes that a rim sold by a rim maker comes with a hub for a base", () => {
    expect(quickReleaseNote(product("cube-gt-x2"), product("simucube-2-pro"))).toMatch(/hub/);
  });

  it("says nothing for the rim that came with the base", () => {
    expect(quickReleaseNote(product("rim-with-wheelbase"), product("logitech-g923"))).toBeNull();
  });
});

describe("brake", () => {
  it("says a potentiometer brake reads travel, not force", () => {
    expect(brakeNote(product("logitech-g923-pedals").pedals!, 92)).toMatch(/how far/);
  });

  it("puts the session's brake ceiling against a force-measuring brake's range", () => {
    const note = brakeNote(product("fanatec-cs-v3").pedals!, 89.8)!;
    expect(note).toMatch(/89.8%/);
    expect(note).toMatch(/10.2%/);
  });
});

describe("pixels", () => {
  it("counts every screen's pixels in a frame", () => {
    expect(pixelsPerFrame(flat27, "triple")).toBe(3 * 2560 * 1440);
    expect(pixelsPerFrame({ ...flat27, res: null }, "single")).toBeNull();
  });
});

describe("rigPcUnread", () => {
  const none = { frame: null, glitches: null, pedalRange: null, ffbSetting: null, recordGaps: null, network: null, load: null };
  it("is true only when every rig and PC block is absent", () => {
    expect(rigPcUnread(none)).toBe(true);
    // A block that came back without a reading is still a block: its row says why.
    expect(rigPcUnread({ ...none, network: { available: false, reason: "offline", median_ms: null, p99_ms: null, max_ms: null, spikes: null, spike_threshold_ms: null, quality_median_pct: null } })).toBe(false);
  });
});
