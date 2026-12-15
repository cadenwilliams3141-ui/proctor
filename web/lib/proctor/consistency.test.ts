/* How widely a session's clean laps spread through a corner. What has to hold:
 *
 *   - the middle half is the 25th to the 75th percentile, read between laps as
 *     numpy reads them, and one wild lap barely moves it;
 *   - it needs five laps, and with fewer there is no spread, not a small one;
 *   - each lap is read through the corner exactly as the history reads one, so
 *     a lap's time through a corner is the same number in both;
 *   - the corners with no spread are listed last, never as the steadiest;
 *   - the history reads the open session's laps always, then the newest
 *     sessions whole while they fit. */

import { describe, expect, it } from "vitest";

import {
  MIN_SPREAD_LAPS,
  bySpread,
  lapTimesByCorner,
  quantile,
  sessionSpreads,
  spreadCeiling,
  spreadOf,
  swarmLanes,
  upperFence,
} from "./consistency";
import { readCornerMarks, spreadSessions } from "./history";
import type { Corner, Trace } from "./types";

const N = 1000;
const MPS = 3;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);

const corners: Corner[] = [
  { id: 1, start_pct: 0.12, apex_pct: 0.2, end_pct: 0.28, radius_m: 60, dir: "right" },
  { id: 2, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" },
];

/** A lap 3000 m long with a slow point at each apex. `slow2` is the speed at
 *  the second corner's apex and `brake2` where braking for it begins. */
function lap(lapNumber: number, slow2: number, brake2 = 0.4): Trace {
  const speed: number[] = [];
  const brake: number[] = [];
  for (let i = 0; i < N; i++) {
    const p = i / N;
    let v = 60;
    if (p >= 0.15 && p <= 0.2) v = 60 - (30 * (p - 0.15)) / 0.05;
    else if (p > 0.2 && p <= 0.3) v = 30 + (30 * (p - 0.2)) / 0.1;
    else if (p >= brake2 && p <= 0.5) v = 60 - ((60 - slow2) * (p - brake2)) / (0.5 - brake2);
    else if (p > 0.5 && p <= 0.62) v = slow2 + ((60 - slow2) * (p - 0.5)) / 0.12;
    speed.push(v);
    brake.push((p >= 0.15 && p < 0.19) || (p >= brake2 && p < 0.48) ? 1 : 0);
  }
  return {
    lap_number: lapNumber,
    lap_time_s: speed.reduce((t, v) => t + MPS / v, 0),
    grid_pct: speed.map((_, i) => (i + 0.5) / N),
    speed,
    throttle: new Array(N).fill(1),
    brake,
    brake_raw: brake,
    steer: new Array(N).fill(0),
    gear: new Array(N).fill(3),
    rpm: new Array(N).fill(7000),
    lat_accel: new Array(N).fill(0),
    long_accel: new Array(N).fill(0),
    lat_gps: new Array(N).fill(LAT0),
    lon_gps: speed.map((_, i) => 140 + (i * MPS) / SX),
    abs_active: null,
  };
}

describe("the middle half", () => {
  it("reads quantiles between laps, as numpy does by default", () => {
    const v = [10, 11, 12, 13, 20];
    expect(quantile(v, 0.25)).toBe(11);
    expect(quantile(v, 0.5)).toBe(12);
    expect(quantile(v, 0.75)).toBe(13);
    // numpy.percentile([1, 2, 3, 4], 25) = 1.75
    expect(quantile([1, 2, 3, 4], 0.25)).toBeCloseTo(1.75, 12);
    expect(quantile([1, 2, 3, 4], 0.75)).toBeCloseTo(3.25, 12);
  });

  it("is the 25th to the 75th percentile, and one wild lap barely moves it", () => {
    const steady = [18.1, 18.2, 18.15, 18.3, 18.25, 18.2];
    const s = spreadOf(steady)!;
    expect(s.n).toBe(6);
    expect(s.q1).toBeCloseTo(quantile([...steady].sort(), 0.25), 12);
    expect(s.mid).toBeCloseTo(s.q3 - s.q1, 12);
    // A lap with a slide in it: the full range grows by seconds, the middle
    // half by a fraction of one lap's gap.
    const wild = spreadOf([...steady, 21.5])!;
    expect(wild.max - wild.min).toBeGreaterThan(3);
    expect(wild.mid - s.mid).toBeLessThan(0.05);
  });

  it(`needs ${MIN_SPREAD_LAPS} laps: fewer is no spread, not a small one`, () => {
    expect(spreadOf([18.1, 18.2, 18.3, 18.4])).toBeNull();
    expect(spreadOf([18.1, 18.2, 18.3, 18.4, 18.5])).not.toBeNull();
    // A number that is no lap's is left out before counting.
    expect(spreadOf([18.1, 18.2, 18.3, 18.4, NaN])).toBeNull();
  });

  it("puts the fence one and a half middle halves past the slow end", () => {
    const s = spreadOf([1, 2, 3, 4, 5])!; // q1 2, q3 4
    expect(upperFence(s)).toBe(7);
  });

  it("keeps a chart of several sessions to their fences, not to one slow lap", () => {
    // Session one's slow lap (30) is past its fence (7); session two's
    // slowest lap (12.4) is short of its own (12.6): each reaches as far as
    // its laps, never past its fence.
    expect(spreadCeiling([[1, 2, 3, 4, 30], [12, 12.1, 12.2, 12.3, 12.4]])).toBeCloseTo(12.4, 9);
    expect(spreadCeiling([[1, 2, 3, 4, 30]])).toBe(7);
    // A session too small for a spread sets nothing; none at all is null.
    expect(spreadCeiling([[1, 2, 3, 4, 5], [40, 41], undefined, null])).toBe(5);
    expect(spreadCeiling([[40, 41], undefined])).toBeNull();
  });
});

describe("a session's laps through each corner", () => {
  // Lap 4 is slowest through corner 2; the others step in by 1 m/s.
  const laps = [lap(1, 27), lap(2, 26), lap(3, 25), lap(4, 22), lap(5, 26.5), lap(6, 25.5)];

  it("reads every lap as the history reads one", () => {
    const rows = sessionSpreads(corners, laps, MPS);
    const t2 = rows.find((r) => r.corner.id === 2)!;
    expect(t2.laps.map((l) => l.lap)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const l of t2.laps) {
      const t = laps.find((x) => x.lap_number === l.lap)!;
      expect(l.mark).toEqual(readCornerMarks(corners, t, MPS)[2]);
    }
    // And the history's per-session times are the same numbers, to the ms.
    const times = lapTimesByCorner(corners, laps)[2];
    expect(times).toEqual(t2.laps.map((l) => Math.round(l.mark.timeS * 1000) / 1000).sort((a, b) => a - b));
  });

  it("names the quickest lap through the corner and the spread of each mark", () => {
    const t2 = sessionSpreads(corners, laps, MPS).find((r) => r.corner.id === 2)!;
    expect(t2.quickest!.lap).toBe(1); // highest apex speed, quickest through
    expect(t2.time!.n).toBe(6);
    expect(t2.slowest!.min).toBeCloseTo(22, 6);
    expect(t2.slowest!.max).toBeCloseTo(27, 6);
    // Every lap braked at the same point: no spread in where.
    expect(t2.brake!.mid).toBeCloseTo(0, 9);
  });

  it("leaves a lap that did not brake out of the braking spread, not at zero", () => {
    const noBrake = { ...lap(7, 26), brake: new Array(N).fill(0), brake_raw: new Array(N).fill(0) };
    const t2 = sessionSpreads(corners, [...laps, noBrake], MPS).find((r) => r.corner.id === 2)!;
    expect(t2.time!.n).toBe(7);
    expect(t2.brake!.n).toBe(6);
  });

  it("has no spread with fewer than five laps, and lists those corners last", () => {
    const few = sessionSpreads(corners, laps.slice(0, 4), MPS);
    expect(few.every((r) => r.time == null)).toBe(true);
    expect(bySpread(few).map((r) => r.corner.id)).toEqual([1, 2]);

    const rows = sessionSpreads(corners, laps, MPS);
    const ranked = bySpread([{ ...rows[0], time: null }, rows[1]]);
    expect(ranked.map((r) => r.corner.id)).toEqual([2, 1]);
  });

  it("ranks the widest middle half first", () => {
    const rows = sessionSpreads(corners, laps, MPS);
    // Corner 1 is driven identically every lap; corner 2 is not.
    expect(rows[0].time!.mid).toBeLessThan(1e-9);
    expect(rows[1].time!.mid).toBeGreaterThan(0.01);
    expect(bySpread(rows).map((r) => r.corner.id)).toEqual([2, 1]);
  });

  it("leaves a lap with no recorded time out", () => {
    const untimed = { ...lap(8, 26), lap_time_s: 0 };
    const t2 = sessionSpreads(corners, [...laps, untimed], MPS).find((r) => r.corner.id === 2)!;
    expect(t2.laps.map((l) => l.lap)).not.toContain(8);
    expect(lapTimesByCorner(corners, [untimed])[2]).toEqual([]);
  });
});

describe("whose laps the history reads", () => {
  const rows = [
    { session_id: "10", recorded_at: "2026-07-01T10:00:00Z", open: false },
    { session_id: "11", recorded_at: "2026-07-08T10:00:00Z", open: false },
    { session_id: "12", recorded_at: "2026-07-15T10:00:00Z", open: false },
    { session_id: "13", recorded_at: "2026-06-01T10:00:00Z", open: true },
  ];

  it("reads the open session, then the newest, while they fit", () => {
    const counts = new Map([
      ["10", 30],
      ["11", 30],
      ["12", 30],
      ["13", 30],
    ]);
    expect(spreadSessions(rows, counts, 100)).toEqual({ ids: ["13", "12", "11"], capped: true });
    expect(spreadSessions(rows, counts, 120)).toEqual({ ids: ["13", "12", "11", "10"], capped: false });
  });

  it("stops at the first session that does not fit, so what is read is the newest run", () => {
    const counts = new Map([
      ["10", 5],
      ["11", 80],
      ["12", 30],
      ["13", 30],
    ]);
    // 11 does not fit; 10 would, but it is older than a session left out.
    expect(spreadSessions(rows, counts, 100)).toEqual({ ids: ["13", "12"], capped: true });
  });

  it("always reads the open session, and skips sessions with no clean lap", () => {
    const counts = new Map([
      ["12", 0],
      ["13", 250],
    ]);
    expect(spreadSessions(rows, counts, 100)).toEqual({ ids: ["13"], capped: false });
  });
});

describe("dots that would sit on each other", () => {
  it("move to the next lane out, alternating sides", () => {
    // Three laps a hair apart, then one well clear.
    expect(swarmLanes([10, 10.5, 11, 30], 4)).toEqual([0, -1, 1, 0]);
  });

  it("keep their lanes in the input's order", () => {
    expect(swarmLanes([30, 11, 10.5, 10], 4)).toEqual([0, 1, -1, 0]);
  });

  it("share lane 0 once every lane is taken", () => {
    expect(swarmLanes([1, 1, 1, 1], 4, 3)).toEqual([0, -1, 1, 0]);
  });
});
