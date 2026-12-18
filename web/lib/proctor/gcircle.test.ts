import { describe, expect, it } from "vitest";

import { envelopeAt, rimTicks, ringStep } from "@/lib/proctor/gcircle";
import type { EnvelopePoint, TrackEvent } from "@/lib/proctor/types";

/** A round envelope of radius `g`, binned every 30°. */
const round = (g: number): EnvelopePoint[] =>
  Array.from({ length: 12 }, (_, i) => ({ angle_deg: i * 30, g }) as EnvelopePoint);

const slip = (kind: TrackEvent["kind"], lat: number | null, lon: number | null): TrackEvent => ({
  kind,
  pct: 0.5,
  lap_number: 3,
  inputs: {
    speed_kmh: 100,
    gear: 3,
    throttle_pct: 0,
    brake_pedal_pct: 0,
    brake_applied_pct: 0,
    steer_deg: 0,
    lateral_g: lat,
    longitudinal_g: lon,
  },
});

describe("envelopeAt", () => {
  it("reads between bins, across the 360° seam too", () => {
    const env = [
      { angle_deg: 0, g: 1 },
      { angle_deg: 90, g: 2 },
      { angle_deg: 180, g: 1 },
      { angle_deg: 270, g: 2 },
    ] as EnvelopePoint[];
    expect(envelopeAt(env, 45)).toBeCloseTo(1.5);
    expect(envelopeAt(env, 315)).toBeCloseTo(1.5);
    expect(envelopeAt([], 10)).toBeNull();
  });
});

describe("rimTicks", () => {
  const scale = 100; // px per g, centre at 210

  it("puts every tick outside the oval", () => {
    const { ticks } = rimTicks(round(1.5), [slip("lockup", 0.2, -1.2), slip("wheelspin", -0.4, 0.5)], scale, 210);
    for (const t of ticks) {
      expect(Math.hypot(t.x1 - 210, t.y1 - 210)).toBeGreaterThan(1.5 * scale);
    }
  });

  it("puts a lockup under braking below the centre, wheelspin on power above", () => {
    const { ticks } = rimTicks(round(1.5), [slip("lockup", 0, -1.2), slip("wheelspin", 0, 0.5)], scale, 210);
    expect(ticks[0].y1).toBeGreaterThan(210);
    expect(ticks[1].y1).toBeLessThan(210);
  });

  it("counts a slip with no force reading instead of guessing where it goes", () => {
    const { ticks, unplaced } = rimTicks(round(1.5), [slip("lockup", null, -1), slip("lockup", 0, 0)], scale, 210);
    expect(ticks).toHaveLength(0);
    expect(unplaced).toBe(2);
  });

  it("tells a slip with no readings kept apart from one the file had no force for", () => {
    const bare: TrackEvent = { kind: "wheelspin", pct: 0.4, lap_number: 5 };
    const { ticks, unplaced, unread } = rimTicks(round(1.5), [bare, bare, slip("lockup", null, -1)], scale, 210);
    expect(ticks).toHaveLength(0);
    expect(unread).toBe(2);
    expect(unplaced).toBe(1);
  });
});

describe("ringStep", () => {
  it("leaves a handful of rings whatever the car", () => {
    for (const g of [1.2, 2.4, 4, 9]) {
      const rings = Math.floor(g / ringStep(g));
      expect(rings).toBeGreaterThanOrEqual(2);
      expect(rings).toBeLessThanOrEqual(5);
    }
  });
});
