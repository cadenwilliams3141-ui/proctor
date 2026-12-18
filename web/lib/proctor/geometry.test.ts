/* The projection every circuit drawing goes through.
 *
 * The rule under test is the one the track boundary depends on: an unmeasured
 * bin is a GAP, and a gap must cost exactly the road it covers. Before this was
 * handled, a single NaN reached Math.min, which answers NaN for the whole set —
 * so one unmeasured bin anywhere on the lap made every projected coordinate NaN
 * and the panel rendered nothing at all.
 */

import { describe, expect, it } from "vitest";

import { brokenPath, curveControls, cutLinks, project, projectAll, smoothPiece, smoothRing, type Pt } from "./geometry";

const finite = (p: { X: (v: number) => number; Y: (v: number) => number }, v: number) =>
  Number.isFinite(p.X(v)) && Number.isFinite(p.Y(v));

describe("fitting a circuit that has holes in it", () => {
  it("projects the measured points when some bins are unmeasured", () => {
    const p = project([0, 10, NaN, 30, 40], [0, 5, NaN, 15, 20], 620, 560, 26);
    expect(finite(p, 0)).toBe(true);
    expect(finite(p, 40)).toBe(true);
  });

  it("fits to the same box whether or not the gaps are there", () => {
    const whole = project([0, 10, 20, 30], [0, 10, 20, 30], 620, 560, 26);
    const holed = project([0, NaN, 20, 30], [0, NaN, 20, 30], 620, 560, 26);
    // The gap sat inside the extent, so it changes nothing about the fit.
    expect(holed.X(30)).toBeCloseTo(whole.X(30), 6);
    expect(holed.Y(0)).toBeCloseTo(whole.Y(0), 6);
  });

  it("survives a set with nothing finite in it at all", () => {
    // An empty panel is the honest outcome for a boundary nothing was measured
    // in. A NaN projection that silently draws nothing is not — it looks the
    // same on screen but every caller downstream is handling garbage.
    const p = project([NaN, NaN], [NaN, NaN], 620, 560, 26);
    expect(finite(p, 0)).toBe(true);
  });

  it("ignores a sample whose partner is missing", () => {
    // Edge builders write NaN into x and y together, but a half-written pair
    // must not be able to stretch the frame either.
    const p = project([0, 10, 1e6], [0, 10, NaN], 620, 560, 26);
    const whole = project([0, 10], [0, 10], 620, 560, 26);
    expect(p.X(10)).toBeCloseTo(whole.X(10), 6);
  });

  it("keeps a gap in one set from blanking the others", () => {
    const p = projectAll(
      [
        { x: [0, 10, 20], y: [0, 10, 20] },
        { x: [NaN, NaN], y: [NaN, NaN] },
      ],
      620,
      560,
      26,
    );
    expect(finite(p, 20)).toBe(true);
  });

  it("still centres and preserves aspect ratio", () => {
    // A wide, flat circuit: the scale is set by the long axis, and the short one
    // is centred rather than stretched to fill.
    const p = project([0, 100], [0, 10], 620, 560, 26);
    const spanX = p.X(100) - p.X(0);
    const spanY = p.Y(0) - p.Y(10);
    expect(spanX).toBeCloseTo(620 - 52, 6);
    expect(spanY).toBeCloseTo(spanX / 10, 6);
    // Centred on the short axis.
    expect((p.Y(10) + p.Y(0)) / 2).toBeCloseTo(560 / 2, 6);
  });
});

describe("averaging offsets before magnifying them", () => {
  /* The .ibt stores Lat/Lon as float32, so positions land on a grid roughly half
     a metre across. An offset is a difference of two of those. Magnified 8x for
     legibility, that rounding draws as several metres of sawtooth on every line
     on the map — so it is averaged out first, at the scale of the sensor and no
     further. */

  it("is the identity at a window of 1, which is what true scale uses", () => {
    const v = [1, 5, 2, 9, 4];
    expect(smoothRing(v, 1)).toEqual(v);
    expect(smoothRing(v, 0)).toEqual(v);
  });

  it("wraps across the start/finish line", () => {
    // Bin 0 averages with the end of the lap, not with a truncated window.
    const v = [0, 0, 0, 0, 6];
    expect(smoothRing(v, 3)[0]).toBeCloseTo(2, 6);
    expect(smoothRing(v, 3)[4]).toBeCloseTo(2, 6);
  });

  it("leaves a gap a gap, and does not average across it", () => {
    const v = [4, null, 4, 4, 4, 4, 4];
    const out = smoothRing(v, 3);
    expect(out[1]).toBeNull();
    // Its neighbours average only over what was actually measured.
    expect(out[0]).toBeCloseTo(4, 6);
    expect(out[2]).toBeCloseTo(4, 6);
    expect(out).toHaveLength(7);
  });

  it("cuts quantisation noise well below the signal it sits on", () => {
    // A racing line that swings over hundreds of metres, plus half-metre
    // rounding bin to bin: the swing must survive, the rounding must not.
    const n = 400;
    const signal = Array.from({ length: n }, (_, i) => 4 * Math.sin((2 * Math.PI * i) / n));
    const noisy = signal.map((v, i) => v + (i % 2 ? 0.5 : -0.5));
    const out = smoothRing(noisy, 5) as number[];

    const wiggle = (a: number[]) =>
      Math.sqrt(a.slice(2).reduce((s, _, i) => s + (a[i + 2] - 2 * a[i + 1] + a[i]) ** 2, 0) / (a.length - 2));
    expect(wiggle(out)).toBeLessThan(wiggle(noisy) / 3);

    // And the driving underneath is still there, to within the sensor's grid.
    const drift = Math.max(...out.map((v, i) => Math.abs(v - signal[i])));
    expect(drift).toBeLessThan(0.5);
  });

  it("does not shift a straight line sideways", () => {
    const v = Array(50).fill(3);
    expect(smoothRing(v, 7) as number[]).toSatisfy((a: number[]) =>
      a.every((x) => Math.abs(x - 3) < 1e-9),
    );
  });
});

describe("a lap's line in pieces", () => {
  const id = { X: (v: number) => v, Y: (v: number) => v };
  const line = (n: number) => ({
    x: Array.from({ length: n }, (_, i) => i),
    y: Array.from({ length: n }, () => 0),
  });

  /** Every x, y pair in a path, in order. */
  const pairs = (d: string) => {
    const v = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    return Array.from({ length: v.length / 2 }, (_, i) => [v[2 * i], v[2 * i + 1]]);
  };

  it("is one piece when nothing is missing, a curve through every sample", () => {
    const d = brokenPath(id, line(10), 0, 9, 1);
    expect(d.match(/M/g)?.length).toBe(1);
    expect(d.match(/C/g)?.length).toBe(9);
    expect(d.startsWith("M 0.0 0.0 C")).toBe(true);
    expect(d.endsWith(" 9.0 0.0")).toBe(true);
    // A straight line stays straight: every control point on it, none past
    // either end.
    for (const [x, y] of pairs(d)) {
      expect(y).toBe(0);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(9);
    }
  });

  it("leaves a gap at a point with no position, never a line to nowhere", () => {
    const l = line(10);
    l.x[4] = NaN;
    const d = brokenPath(id, l, 0, 9, 1);
    expect(d).not.toContain("NaN");
    expect(d.match(/M/g)?.length).toBe(2);
  });

  it("stops at a cut even when every other sample is drawn and the cut falls between", () => {
    const l = { ...line(10), cut: new Array(10).fill(false) };
    l.cut[3] = true; // the step 3 → 4; at step 2 the samples drawn are 2 and 4
    const pieces = brokenPath(id, l, 0, 9, 2).split(/(?=M)/);
    expect(pieces).toHaveLength(2);
    expect(pieces[0].startsWith("M 0.0 0.0")).toBe(true);
    expect(pieces[0].trim().endsWith(" 2.0 0.0")).toBe(true);
    expect(pieces[1].startsWith("M 4.0 0.0")).toBe(true);
    expect(pieces[1].match(/C/g)?.length).toBe(2);
    expect(cutLinks(id, l)).toBe("M 3.0 0.0 L 4.0 0.0");
    // Only the cuts inside the range asked for.
    expect(cutLinks(id, l, 5, 9)).toBe("");
    expect(cutLinks(id, line(10))).toBe("");
  });
});

describe("a smooth line through the points", () => {
  /** Points along the cubic Bézier b, c1, c2, c. */
  const along = (b: Pt, c1: Pt, c2: Pt, c: Pt) =>
    Array.from({ length: 21 }, (_, k) => {
      const t = k / 20;
      const u = 1 - t;
      return [0, 1].map((j) => u * u * u * b[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t * t * t * c[j]);
    });

  it("never loops back, even round a right angle after unevenly spaced points", () => {
    // 1 m, then 9 m, then a right angle in one point: a uniform spline
    // doubles back here. This one only ever moves on along each step.
    const pts: Pt[] = [
      [0, 0],
      [1, 0],
      [10, 0],
      [10, 10],
    ];
    for (let j = 0; j + 1 < pts.length; j++) {
      const a = j > 0 ? pts[j - 1] : pts[j];
      const d = j + 2 < pts.length ? pts[j + 2] : pts[j + 1];
      const [c1, c2] = curveControls(a, pts[j], pts[j + 1], d);
      const ux = pts[j + 1][0] - pts[j][0];
      const uy = pts[j + 1][1] - pts[j][1];
      const run = along(pts[j], c1, c2, pts[j + 1]).map(([x, y]) => x * ux + y * uy);
      for (let k = 1; k < run.length; k++) expect(run[k]).toBeGreaterThan(run[k - 1]);
    }
  });

  it("follows a corner's arc between unevenly spaced points", () => {
    // A 20 m radius, points 1 to 6 m apart, as a lap's grid can be through a
    // hairpin: the curve between them stays within 15 cm of the arc.
    const at = [0, 0.05, 0.35, 0.45, 0.7, 0.75, 1.0, 1.3, 1.35, 1.6];
    const pts: Pt[] = at.map((a) => [20 * Math.sin(a), 20 - 20 * Math.cos(a)]);
    for (let j = 1; j + 2 < pts.length; j++) {
      const [c1, c2] = curveControls(pts[j - 1], pts[j], pts[j + 1], pts[j + 2]);
      for (const [x, y] of along(pts[j], c1, c2, pts[j + 1])) {
        expect(Math.abs(Math.hypot(x, y - 20) - 20)).toBeLessThan(0.15);
      }
    }
  });

  it("passes through every point, and meets the line either side without a corner", () => {
    const f = (q: Pt) => `${q[0]} ${q[1]}`;
    const d = smoothPiece(
      [
        [0, 0],
        [4, 1],
        [8, 4],
      ],
      [-4, 0],
      [11, 8],
      f,
    );
    expect(d.startsWith("M0 0C")).toBe(true);
    const ends = d.split("C").slice(1).map((c) => c.trim().split(" ").slice(4).join(" "));
    expect(ends).toEqual(["4 1", "8 4"]);
    // Two points with nothing either side: a straight line.
    expect(smoothPiece([[0, 0], [3, 4]], null, null, f)).toBe("M0 0L3 4");
    expect(smoothPiece([[1, 1]], null, null, f)).toBe("M1 1");
  });

  it("joins a run of cut steps as one curve, a lone cut as a straight line", () => {
    const id = { X: (v: number) => v, Y: (v: number) => v };
    const n = 12;
    const l = {
      x: Array.from({ length: n }, (_, i) => 10 * Math.sin(i / 4)),
      y: Array.from({ length: n }, (_, i) => 10 - 10 * Math.cos(i / 4)),
      cut: new Array(n).fill(false),
    };
    for (let i = 3; i <= 6; i++) l.cut[i] = true;
    l.cut[9] = true;
    const pieces = cutLinks(id, l).split(/(?=M)/);
    expect(pieces).toHaveLength(2);
    expect(pieces[0].match(/C/g)?.length).toBe(4);
    expect(pieces[1].trim()).toBe(`M ${l.x[9].toFixed(1)} ${l.y[9].toFixed(1)} L ${l.x[10].toFixed(1)} ${l.y[10].toFixed(1)}`);
  });
});
