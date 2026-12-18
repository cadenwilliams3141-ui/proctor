import { describe, expect, it } from "vitest";

import { RIG_CATALOG } from "@/lib/proctor/rigCatalog";
import { panelSize } from "@/lib/proctor/rigAdvice";
import {
  BASE_DECK_Y,
  BASE_FRONT_Z,
  baseBody,
  brakeLook,
  monitorDrawable,
  panelArc,
  pedalRow,
  rimOutline,
  sideTurn,
} from "@/lib/proctor/rigDraw";

describe("baseBody", () => {
  it("draws a direct-drive base larger as its torque rises", () => {
    const sizes = [5, 8, 12, 20, 32].map((t) => baseBody({ drive: "direct", torqueNm: t })!);
    expect(sizes.map((s) => s.sizeClass)).toEqual([1, 2, 3, 4, 5]);
    for (let i = 1; i < sizes.length; i++) {
      expect(sizes[i].width).toBeGreaterThan(sizes[i - 1].width);
      expect(sizes[i].length).toBeGreaterThan(sizes[i - 1].length);
    }
  });

  it("keeps a direct-drive housing on the shaft and behind the front face", () => {
    const b = baseBody({ drive: "direct", torqueNm: 15 })!;
    expect(b.centerY).toBe(0);
    expect(b.centerZ + b.length / 2).toBeLessThan(BASE_FRONT_Z);
  });

  it("stands a belt or gear unit on the deck, whatever its torque", () => {
    const b = baseBody({ drive: "gear", torqueNm: 2.2 })!;
    expect(b.kind).toBe("desk");
    expect(b.centerY - b.height / 2).toBeCloseTo(BASE_DECK_Y, 6);
    expect(baseBody({ drive: "belt", torqueNm: null })!.kind).toBe("desk");
  });

  it("draws nothing for a direct-drive base with no torque figure", () => {
    expect(baseBody({ drive: "direct", torqueNm: null })).toBeNull();
    expect(baseBody(null)).toBeNull();
  });

  it("puts every catalogue base with a torque in a class", () => {
    for (const p of RIG_CATALOG.filter((x) => x.base)) {
      const b = baseBody(p.base);
      if (p.base!.drive === "direct" && p.base!.torqueNm == null) expect(b).toBeNull();
      else expect(b, p.id).not.toBeNull();
    }
  });
});

describe("pedalRow", () => {
  it("places clutch, brake and throttle left to right", () => {
    const row = pedalRow({ count: 3, brake: "load cell", brakeKg: 100, brakeKgAt: "sensor" })!;
    expect(row.map((p) => p.role)).toEqual(["clutch", "brake", "throttle"]);
    expect(row[0].x).toBeLessThan(row[1].x);
    expect(row[1].x).toBeLessThan(row[2].x);
  });

  it("draws two pedals as brake and throttle", () => {
    expect(pedalRow({ count: 2, brake: "potentiometer", brakeKg: null, brakeKgAt: null })!.map((p) => p.role)).toEqual([
      "brake",
      "throttle",
    ]);
  });

  it("keeps the generic set when the count is unknown", () => {
    expect(pedalRow({ count: null, brake: null, brakeKg: null, brakeKgAt: null })).toBeNull();
  });

  it("draws the brake by its sensor", () => {
    const p = (brake: Parameters<typeof brakeLook>[0]["brake"]) => brakeLook({ count: 3, brake, brakeKg: null, brakeKgAt: null });
    expect(p("load cell")).toBe("stack");
    expect(p("hydraulic")).toBe("cylinder");
    expect(p("active")).toBe("motor");
    expect(p("potentiometer")).toBe("spring");
    expect(p(null)).toBe("spring");
  });
});

describe("rimOutline", () => {
  const span = (loop: [number, number][], k: 0 | 1) => Math.max(...loop.map((p) => p[k])) - Math.min(...loop.map((p) => p[k]));

  it("draws a round rim at its diameter", () => {
    const o = rimOutline({ shape: "round", diameterMm: 330, display: false })!;
    // the loop is the grip's centre line: the diameter less one grip thickness
    expect(span(o.loop, 0)).toBeCloseTo(0.33 - 2 * 0.0135, 3);
    expect(span(o.loop, 1)).toBeCloseTo(0.33 - 2 * 0.0135, 3);
  });

  it("cuts a flat-bottomed rim off at the bottom only", () => {
    const o = rimOutline({ shape: "flat", diameterMm: 320, display: false })!;
    const top = Math.max(...o.loop.map((p) => p[1]));
    const bottom = Math.min(...o.loop.map((p) => p[1]));
    expect(top).toBeGreaterThan(-bottom);
    expect(span(o.loop, 0)).toBeCloseTo(0.32 - 2 * 0.0135, 3);
  });

  it("draws a GT wheel wider than tall", () => {
    const o = rimOutline({ shape: "gt", diameterMm: 300, display: true })!;
    expect(span(o.loop, 0)).toBeGreaterThan(span(o.loop, 1));
  });

  it("leaves a formula wheel to its parts", () => {
    expect(rimOutline({ shape: "formula", diameterMm: 280, display: true })!.loop).toEqual([]);
  });

  it("draws nothing without a diameter, and a shapeless rim round", () => {
    expect(rimOutline({ shape: "gt", diameterMm: null, display: null })).toBeNull();
    expect(rimOutline({ shape: null, diameterMm: 300, display: null })!.shape).toBe("round");
  });
});

describe("screens", () => {
  it("turns side screens by the same angle the field of view uses", () => {
    // 27" 16:9 at 62 cm, no bezel: three screens make three times one
    const p = panelSize({ diagonalIn: 27, aspect: [16, 9], res: null, refreshHz: null, curveR: null, panel: null });
    const turn = sideTurn(p.chordM, 0, 0.62)!;
    const half = Math.atan(p.chordM / 2 / 0.62);
    expect(turn).toBeCloseTo(2 * half, 9);
    expect(sideTurn(p.chordM, 0.01, 0.62)!).toBeGreaterThan(turn);
    expect(sideTurn(p.chordM, 0, 0)).toBeNull();
  });

  it("brings a curved panel's edges forward by its sag", () => {
    const m = { diagonalIn: 34, aspect: [21, 9] as const, res: null, refreshHz: null, curveR: 1500, panel: null };
    const p = panelSize(m);
    const arc = panelArc(p.widthM, m.curveR, 24);
    expect(arc[12][1]).toBeCloseTo(0, 9);
    expect(arc[0][1]).toBeCloseTo(p.sagittaM, 9);
    expect(arc[24][0] - arc[0][0]).toBeCloseTo(p.chordM, 9);
  });

  it("keeps a flat panel flat", () => {
    const arc = panelArc(0.6, null, 4);
    expect(arc.every((q) => q[1] === 0)).toBe(true);
    expect(arc[4][0] - arc[0][0]).toBeCloseTo(0.6, 9);
  });

  it("draws every catalogue monitor", () => {
    for (const p of RIG_CATALOG.filter((x) => x.slot === "monitors" && x.monitor)) {
      expect(monitorDrawable(p.monitor), p.id).toBe(true);
    }
    expect(monitorDrawable(null)).toBe(false);
  });
});
