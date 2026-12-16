/* "Since last session": which corners it lists, and what it says changed.
 *
 *   - the previous session is the one just before the open one, by date;
 *   - its corners are ranked by what a typical lap lost to the quickest there,
 *     and only ones that lost something worth following are listed;
 *   - the changes are typical-to-typical and quickest-to-quickest;
 *   - it says why when it cannot answer, never a zero. */

import { describe, expect, it } from "vitest";

import type { CornerHistory, HistoryLap } from "./history";
import { MIN_SINCE_LAPS, SINCE_CORNERS, SINCE_FLOOR_S, sinceLast } from "./since";
import type { Corner } from "./types";

const corner = (id: number): Corner =>
  ({ id, start_pct: id / 10, apex_pct: id / 10 + 0.02, end_pct: id / 10 + 0.04, radius_m: null, dir: null }) as Corner;
const corners = [1, 2, 3, 4, 5].map(corner);

/** A session whose clean laps went through each corner in these times. */
function session(id: string, day: string, times: Record<number, number[]>, open = false, best = 90): HistoryLap {
  return {
    session_id: id,
    recorded_at: `2026-12-${day}T20:00:00Z`,
    session_type: "Practice",
    lap_number: 3,
    lap_time_s: best,
    open,
    clock: "measured",
    corners: {},
    times: Object.fromEntries(Object.entries(times).map(([k, v]) => [k, [...v].sort((a, b) => a - b)])),
  };
}

const history = (laps: HistoryLap[], capped = false): CornerHistory => ({ laps, capped, metres: true });

// Last session: corner 3 cost a typical lap 0.40 s, corner 1 0.20 s, corner 5
// 0.10 s, corner 2 0.05 s, corner 4 nothing.
const then = session("10", "10", {
  1: [10.0, 10.2, 10.2, 10.3],
  2: [8.0, 8.05, 8.05, 8.1],
  3: [12.0, 12.4, 12.4, 12.6],
  4: [6.0, 6.0, 6.0, 6.0],
  5: [9.0, 9.1, 9.1, 9.2],
});

describe("sinceLast", () => {
  it("lists last session's costliest corners and what the open one did there", () => {
    const now = session(
      "20",
      "14",
      {
        1: [10.0, 10.1, 10.1, 10.2], // typical 0.10 quicker, lost 0.10 now
        2: [8.0, 8.05, 8.05, 8.1],
        3: [11.9, 12.1, 12.1, 12.2], // typical 0.30 quicker, quickest 0.10 quicker
        4: [6.0, 6.1, 6.1, 6.1], // typical 0.10 slower
        5: [9.0, 9.1, 9.1, 9.2],
      },
      true,
      89.6,
    );
    const r = sinceLast(history([then, now]), corners);
    if (!("ok" in r)) throw new Error(r.missing);
    expect(r.ok.previous.session_id).toBe("10");
    expect(r.ok.corners.map((c) => c.cornerId)).toEqual([3, 1, 5]);
    expect(r.ok.corners).toHaveLength(SINCE_CORNERS);
    const [c3, c1] = r.ok.corners;
    expect(c3.lostThen).toBeCloseTo(0.4);
    expect(c3.typicalChange).toBeCloseTo(-0.3);
    expect(c3.quickestChange).toBeCloseTo(-0.1);
    expect(c3.lostNow).toBeCloseTo(0.2);
    expect(c1.typicalChange).toBeCloseTo(-0.1);
    expect(r.ok.listedChange).toBeCloseTo(-0.4);
    // Corners 2 and 4: 0 and +0.10.
    expect(r.ok.otherCount).toBe(2);
    expect(r.ok.otherChange).toBeCloseTo(0.1);
    expect(r.ok.bestChange).toBeCloseTo(-0.4);
  });

  it("compares with the session just before the open one, not the newest", () => {
    const later = session("30", "20", { 3: [11.0, 11.0, 11.0] });
    const now = session("20", "14", { 3: [12.0, 12.2, 12.2, 12.3] }, true);
    const r = sinceLast(history([then, now, later]), corners);
    if (!("ok" in r)) throw new Error(r.missing);
    expect(r.ok.previous.session_id).toBe("10");
  });

  it("leaves out corners that cost a typical lap almost nothing", () => {
    const flat = session("10", "10", { 1: [10, 10.01, 10.01, 10.01], 3: [12, 12.5, 12.5, 12.6] });
    const now = session("20", "14", { 1: [10, 10, 10], 3: [12, 12.2, 12.3] }, true);
    const r = sinceLast(history([flat, now]), corners);
    if (!("ok" in r)) throw new Error(r.missing);
    expect(r.ok.corners.map((c) => c.cornerId)).toEqual([3]);
    expect(0.01).toBeLessThan(SINCE_FLOOR_S);
  });

  it("says why when it cannot answer", () => {
    const now = session("20", "14", { 1: [10, 10.1, 10.2] }, true);
    const first = sinceLast(history([now]), corners);
    expect("missing" in first && first.missing).toMatch(/first session/);
    const capped = sinceLast(history([now], true), corners);
    expect("missing" in capped && capped.missing).toMatch(/quickest sessions/);
    const unread = sinceLast(history([{ ...then, times: undefined }, now]), corners);
    expect("missing" in unread && unread.missing).toMatch(/not read/);
    const thin = sinceLast(history([session("10", "10", { 1: [10, 10.2] }), now]), corners);
    expect("missing" in thin && thin.missing).toMatch(new RegExp(`needs ${MIN_SINCE_LAPS}`));
    const even = session("10", "10", { 1: [10, 10, 10, 10] });
    const none = sinceLast(history([even, now]), corners);
    expect("missing" in none && none.missing).toMatch(/no corner cost/);
  });

  it("reads a corner only where both sessions have enough laps through it", () => {
    const now = session("20", "14", { 1: [10, 10.1, 10.1], 3: [12, 12.1] }, true);
    const r = sinceLast(history([then, now]), corners);
    if (!("ok" in r)) throw new Error(r.missing);
    // Corner 3 has two laps now: not read, so not listed, and not "other".
    expect(r.ok.corners.map((c) => c.cornerId)).toEqual([1]);
    expect(r.ok.otherCount).toBe(0);
  });
});
