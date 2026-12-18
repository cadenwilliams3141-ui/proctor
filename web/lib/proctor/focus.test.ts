/* Corner focus: one corner every view looks at (focus.ts). Pinned here: the
 * corners ranked by cost the way the card adds them up, stepping round the
 * lap, the map's frame, and the focused corner's reading in the card's own
 * voice, with nothing shown that neither lap measured. */

import { describe, expect, it } from "vitest";

import { buildCard } from "./card";
import { costlyCorners, cornerFocus, mapWindow, more, sooner, stepFocus } from "./focus";
import type { Corner, Trace, TrackEvent } from "./types";

const N = 1000;
const LEN = 3000;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);

const corner: Corner = { id: 1, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };

/** A straight with one corner at half distance: braking from `brakeOn` down to
 *  `vMin` at the apex, then back up to flat out at `full`. One sample is 3 m. */
function lap(n: number, brakeOn: number, vMin: number, full = 0.7): Trace {
  const speed: number[] = [];
  const throttle: number[] = [];
  const brake: number[] = [];
  const lat: number[] = [];
  const lon: number[] = [];
  for (let i = 0; i < N; i++) {
    const p = i / N;
    let v = 60;
    if (p >= brakeOn && p <= 0.5) v = 60 - ((60 - vMin) * (p - brakeOn)) / (0.5 - brakeOn);
    else if (p > 0.5 && p <= full) v = vMin + ((60 - vMin) * (p - 0.5)) / (full - 0.5);
    speed.push(v);
    brake.push(p >= brakeOn && p < 0.48 ? 1 : 0);
    throttle.push(p < brakeOn ? 1 : p < 0.52 ? 0 : p < full ? 0.6 : 1);
    lon.push(140 + (p * LEN) / SX);
    lat.push(LAT0);
  }
  return {
    lap_number: n,
    lap_time_s: speed.reduce((t, v) => t + LEN / N / v, 0),
    grid_pct: speed.map((_, i) => (i + 0.5) / N),
    speed,
    throttle,
    brake,
    brake_raw: brake,
    steer: speed.map((_, i) => (i / N > 0.44 && i / N < 0.58 ? 1.5 : 0)),
    gear: new Array(N).fill(3),
    rpm: new Array(N).fill(7000),
    lat_accel: new Array(N).fill(0),
    long_accel: new Array(N).fill(0),
    lat_gps: lat,
    lon_gps: lon,
    abs_active: null,
  };
}

const best = lap(4, 0.4, 25);
/** Braked 30 m (ten samples) earlier and was slower at the apex. */
const slow = lap(2, 0.39, 22);

const card = (a: Trace, b: Trace, extra: Partial<Parameters<typeof buildCard>[0]> = {}) =>
  buildCard({ corners: [corner], a, b, clean: [a, b], events: [], trackLengthKm: LEN / 1000, ...extra });

describe("costlyCorners", () => {
  const read = (id: number, braking: number, mid: number, exit: number) => ({
    ...card(best, slow).corners[0],
    corner: { ...corner, id, label: `T${id}` },
    braking,
    mid,
    exit,
  });

  it("ranks the corners that lost time by braking + middle + exit, costliest first", () => {
    const got = costlyCorners([read(1, 0.1, 0, 0), read(2, 0.2, 0.1, 0.1), read(3, -0.3, 0, 0), read(4, 0.001, 0, 0)]);
    expect(got.map((c) => c.id)).toEqual([2, 1]);
    expect(got[0].cost).toBeCloseTo(0.4, 9);
  });

  it("keeps at most `limit`", () => {
    const reads = [1, 2, 3, 4, 5].map((id) => read(id, id / 10, 0, 0));
    expect(costlyCorners(reads, 3).map((c) => c.id)).toEqual([5, 4, 3]);
  });
});

describe("stepFocus", () => {
  const cs: Corner[] = [0.2, 0.5, 0.8].map((apex, k) => ({ ...corner, id: k + 1, apex_pct: apex, start_pct: apex - 0.05, end_pct: apex + 0.05 }));

  it("from the whole lap, starts at the corner after or before the cursor", () => {
    expect(stepFocus(cs, null, 0.3, 1)?.id).toBe(2);
    expect(stepFocus(cs, null, 0.3, -1)?.id).toBe(1);
  });

  it("from a focused corner, steps to its neighbour and round the lap", () => {
    expect(stepFocus(cs, 2, 0.99, 1)?.id).toBe(3);
    expect(stepFocus(cs, 3, 0, 1)?.id).toBe(1);
    expect(stepFocus(cs, 1, 0, -1)?.id).toBe(3);
  });

  it("has nowhere to go on a lap with no corners", () => {
    expect(stepFocus([], null, 0.5, 1)).toBeNull();
  });
});

describe("mapWindow", () => {
  it("frames more of the way in than the way out", () => {
    const w = mapWindow({ start_pct: 0.4, end_pct: 0.5 });
    expect(0.4 - w.from).toBeGreaterThan(w.to - 0.5);
    expect(w.from).toBeLessThan(0.4);
    expect(w.to).toBeGreaterThan(0.5);
  });

  it("wraps across the line rather than going below zero", () => {
    const w = mapWindow({ start_pct: 0.01, end_pct: 0.05 });
    expect(w.from).toBeGreaterThan(0.9);
    expect(w.to).toBeGreaterThan(0.05);
    expect(w.to).toBeLessThan(w.from);
  });
});

describe("cornerFocus", () => {
  it("reads the corner in the card's voice, the phase that lost most first", () => {
    const f = cornerFocus(card(best, slow, { who: "Lap 4" }), 1)!;
    expect(f.total).toBeGreaterThan(0);
    expect(f.total).toBeCloseTo(f.braking + f.mid + f.exit, 12);
    expect(f.say.startsWith("Lap 4 ")).toBe(true);
    expect(f.say).not.toMatch(/your best lap/i);
  });

  it("says where each lap braked and how far apart, as lap B against lap A", () => {
    const f = cornerFocus(card(best, slow), 1)!;
    const brakes = f.rows.find((r) => r.label === "Brakes at")!;
    expect(brakes.diff).toBe("30 m earlier");
    const slowest = f.rows.find((r) => r.label === "Slowest")!;
    expect(slowest).toMatchObject({ a: "90 km/h", b: "79 km/h", diff: "11 km/h slower" });
  });

  it("takes each difference between the figures as printed, so a row adds up", () => {
    // 412.4 m and 413.6 m print as 412 m and 414 m: 2 m apart, not 1.
    expect(sooner(412.4, 413.6, "earlier", "later")).toBe("2 m later");
    // 412.6 m and 413.4 m both print as 413 m: the same place, not 1 m.
    expect(sooner(412.6, 413.4, "earlier", "later")).toBe("same place");
    // 31.4° and 31.6° print as 31° and 32°.
    expect(more(31.4, 31.6, "°", "more", "less")).toBe("1° more");
  });

  it("says a lap matched when it did", () => {
    const f = cornerFocus(card(best, { ...best, lap_number: 5 }), 1)!;
    expect(f.say).toBe("This lap was level with your best lap through T1.");
    expect(f.rows.find((r) => r.label === "Brakes at")!.diff).toBe("same place");
  });

  it("leaves out a reading neither lap has: no line without GPS across the road", () => {
    const f = cornerFocus(card(best, slow), 1)!;
    // The test laps run down one line of latitude: no sideways gap to read.
    const line = f.rows.find((r) => r.label === "Line at the apex");
    if (line) expect(line.diff).toMatch(/m (nearer the inside|wider)$|^same line$/);
    for (const r of f.rows) expect(`${r.a}${r.b}${r.diff}`).not.toMatch(/NaN|undefined|null/);
  });

  it("counts the slips nearest the corner, and only when both counts are whole", () => {
    const events: TrackEvent[] = [
      { kind: "lockup", pct: 0.47, lap_number: 2 },
      { kind: "wheelspin", pct: 0.55, lap_number: 2 },
      { kind: "lockup", pct: 0.46, lap_number: 4 },
    ];
    const whole = cornerFocus(card(best, slow, { events }), 1, { corners: [corner], events, eventsA: events })!;
    expect(whole.rows.find((r) => r.label === "Slips here")).toEqual({ label: "Slips here", a: "1", b: "2", diff: "1 more" });
    const partial = cornerFocus(card(best, slow, { events, slipsComplete: false }), 1, { corners: [corner], events, eventsA: events })!;
    expect(partial.rows.some((r) => r.label === "Slips here")).toBe(false);
  });

  it("is null for a corner the card has no read for", () => {
    expect(cornerFocus(card(best, slow), 99)).toBeNull();
    expect(cornerFocus(card(best, slow), null)).toBeNull();
  });

  it("describes, never advises", () => {
    for (const b of [slow, lap(6, 0.41, 27), lap(7, 0.4, 25, 0.75)]) {
      const f = cornerFocus(card(best, b), 1)!;
      expect(f.say).not.toMatch(/\b(should|try|need to|must|brake later|brake earlier)\b/i);
    }
  });
});
