/* Sector times: iRacing's split points when the session kept them and thirds,
 * said, when it did not; each sector read off the lap's own clock so a lap's
 * sectors add up to its lap time; bests only from clean laps. */

import { describe, expect, it } from "vitest";

import { clockAt, fmtSector, lapSectors, sectorSplit, sectorTable, THIRDS } from "./sectors";
import type { Lap, Trace } from "./types";

const N = 1000;
const pct = Array.from({ length: N }, (_, i) => (i + 0.5) / N);

/** A lap whose own clock runs at `pace(p)` seconds per whole lap at each
 *  point: constant pace is constant speed. */
function trace(lap: number, lapTime: number, pace: (p: number) => number = () => lapTime): Trace {
  const elapsed = [0];
  for (let i = 1; i < N; i++) elapsed.push(elapsed[i - 1] + pace((pct[i - 1] + pct[i]) / 2) / N);
  const zeros = new Array(N).fill(0);
  return {
    lap_number: lap,
    lap_time_s: lapTime,
    grid_pct: pct,
    elapsed_s: elapsed,
    speed: new Array(N).fill(50),
    throttle: zeros,
    brake: zeros,
    brake_raw: zeros,
    steer: zeros,
    gear: zeros,
    rpm: zeros,
    lat_accel: zeros,
    long_accel: zeros,
    lat_gps: zeros,
    lon_gps: zeros,
    abs_active: null,
  } as unknown as Trace;
}

const lap = (n: number, t: number | null, clean = true): Lap => ({
  lap_number: n,
  lap_time_s: t,
  is_valid: clean,
  is_out_lap: !clean,
  incident_delta: 0,
  is_anomalous: false,
});

describe("sectorSplit", () => {
  it("takes the file's split points when the session kept them", () => {
    expect(sectorSplit({ available: true, starts_pct: [0, 0.338011, 0.672113] })).toEqual({
      starts: [0, 0.338011, 0.672113],
      source: "iracing",
    });
  });

  it("cleans them: ordered, deduplicated, in range, from the line", () => {
    expect(sectorSplit({ available: true, starts_pct: [0.5, 0.25, 0.25, 1.4, "x"] }).starts).toEqual([0, 0.25, 0.5]);
  });

  it("falls back to thirds, and says so, without them", () => {
    expect(sectorSplit(undefined)).toBe(THIRDS);
    expect(sectorSplit({ available: false, insufficient_data: true })).toBe(THIRDS);
    expect(sectorSplit({ available: true, starts_pct: [0] })).toBe(THIRDS);
    expect(THIRDS.source).toBe("thirds");
  });
});

describe("clockAt", () => {
  it("reads between grid points and straight on past the ends", () => {
    const clock = [0, 1, 2, 3];
    const p = [0.125, 0.375, 0.625, 0.875];
    expect(clockAt(clock, p, 0.5)).toBeCloseTo(1.5, 9);
    expect(clockAt(clock, p, 0)).toBeCloseTo(-0.5, 9);
    expect(clockAt(clock, p, 1)).toBeCloseTo(3.5, 9);
  });
});

describe("lapSectors", () => {
  it("adds up to the lap time exactly", () => {
    const t = trace(3, 92.345, (p) => (p < 0.5 ? 80 : 104));
    const s = lapSectors(t, [0, 0.338011, 0.672113])!;
    expect(s).toHaveLength(3);
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(92.345, 9);
  });

  it("times each sector off the lap's own clock", () => {
    // Constant pace: each sector takes its share of the lap.
    const s = lapSectors(trace(1, 90), [0, 0.25, 0.75])!;
    expect(s[0]).toBeCloseTo(22.5, 6);
    expect(s[1]).toBeCloseTo(45, 6);
    expect(s[2]).toBeCloseTo(22.5, 6);
  });

  it("has none for a lap with no time", () => {
    expect(lapSectors({ ...trace(1, 90), lap_time_s: 0 }, [0, 0.5])).toBeNull();
  });
});

describe("sectorTable", () => {
  it("marks the best clean time in each sector and adds the bests up", () => {
    const traces = {
      1: trace(1, 95), // the out lap: quickest in the last third, never counted
      2: trace(2, 90, (p) => (p <= 0.5 ? 84 : 96)),
      3: trace(3, 90, (p) => (p <= 0.5 ? 96 : 84)),
    };
    const t = sectorTable([lap(1, 95, false), lap(2, 90), lap(3, 90)], traces, { starts: [0, 0.5], source: "iracing" });
    expect(t.clean).toBe(2);
    expect(t.bestLap).toEqual([2, 3]);
    expect(t.best[0]).toBeCloseTo(42, 6);
    expect(t.best[1]).toBeCloseTo(42, 6);
    // Neither lap drove it: the sum of the two best halves.
    expect(t.addedUp).toBeCloseTo(84, 6);
    expect(t.rows.find((r) => r.lap === 1)!.usable).toBe(false);
  });

  it("gives an out lap, a partial lap and a lap with no trace no sectors; a flagged lap shows them uncounted", () => {
    const flagged = { ...lap(4, 88), is_anomalous: true };
    const t = sectorTable(
      [lap(1, null), lap(2, 90, false), lap(3, 90), flagged],
      { 1: trace(1, 90), 2: trace(2, 90), 4: trace(4, 88) },
      THIRDS,
    );
    expect(t.rows[0].sectors).toBeNull(); // partial
    expect(t.rows[1].sectors).toBeNull(); // out lap
    expect(t.rows[2].sectors).toBeNull(); // no trace
    expect(t.rows[3].sectors).toHaveLength(3);
    expect(t.clean).toBe(0);
    expect(t.best).toEqual([null, null, null]);
    expect(t.addedUp).toBeNull();
  });
});

describe("fmtSector", () => {
  it("prints a sector the way a timing screen does", () => {
    expect(fmtSector(24.5124)).toBe("24.512");
    expect(fmtSector(64.5)).toBe("1:04.500");
    expect(fmtSector(NaN)).toBe("—");
  });
});
