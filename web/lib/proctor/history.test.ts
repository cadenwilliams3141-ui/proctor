/* The per-corner history puts one session's corner beside another's, so the
 * thing to pin is that both are measured the same way:
 *
 *   - over the same window of road, by each lap's own clock (the measured
 *     one when the lap has it);
 *   - the braking point in metres before the corner's apex, between samples,
 *     so a few metres later reads as a few metres later;
 *   - a lap that did not brake has no braking point, rather than one at the
 *     apex; a lap with no time has no marks. */

import { describe, expect, it } from "vitest";

import {
  cornerRows,
  historyPick,
  historySentence,
  isLapA,
  readCornerMarks,
  summarize,
  timeDomain,
  type CornerHistory,
  type CornerMark,
  type HistoryLap,
} from "./history";
import { cornerWindows, elapsedCurve } from "./ledger";
import type { Corner, Trace } from "./types";

const N = 1000;
/** 3000 m straight east, so one sample is 3 m. */
const MPS = 3;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);

const corner: Corner = { id: 3, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left" };

function lap(brakeOn: number, opts: { brakes?: boolean; lapTime?: number } = {}): Trace {
  const speed: number[] = [];
  const brake: number[] = [];
  for (let i = 0; i < N; i++) {
    const p = i / N;
    let v = 60;
    if (p >= brakeOn && p <= 0.5) v = 60 - (35 * (p - brakeOn)) / (0.5 - brakeOn);
    else if (p > 0.5 && p <= 0.62) v = 25 + (35 * (p - 0.5)) / 0.12;
    speed.push(v);
    brake.push(opts.brakes !== false && p >= brakeOn && p < 0.48 ? 1 : 0);
  }
  const lapTime = opts.lapTime ?? speed.reduce((t, v) => t + MPS / v, 0);
  return {
    lap_number: 1,
    lap_time_s: lapTime,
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

describe("readCornerMarks", () => {
  it("times every lap over the same window, by its own clock", () => {
    const a = lap(0.4);
    const b = { ...lap(0.4), lap_time_s: a.lap_time_s * 1.02 };
    // The same speeds, and a measured clock 2% slower everywhere: a longer path.
    b.elapsed_s = elapsedCurve(a).map((v) => v * 1.02);

    const { from, to } = cornerWindows([corner], N)[0];
    const clockA = elapsedCurve(a);
    const ma = readCornerMarks([corner], a, MPS)[3];
    const mb = readCornerMarks([corner], b, MPS)[3];
    expect(ma.timeS).toBeCloseTo(clockA[to] - clockA[from], 9);
    expect(mb.timeS).toBeCloseTo(ma.timeS * 1.02, 9);
    expect(ma.minSpeed).toBeCloseTo(25, 6);
    expect(ma.exitSpeed).toBe(a.speed[to]);
  });

  it("puts the braking point in metres before the apex, between samples", () => {
    const early = readCornerMarks([corner], lap(0.4), MPS)[3];
    const later = readCornerMarks([corner], lap(0.402), MPS)[3];
    // The pedal passes 5% a twentieth of a sample before sample 400; the apex
    // is sample 500 (round(0.5 * 999)).
    expect(early.brakeM).toBeCloseTo((500 - 399.05) * MPS, 9);
    expect(early.brakeM! - later.brakeM!).toBeCloseTo(6, 9);
  });

  it("gives no braking point to a lap that did not brake, rather than one at the apex", () => {
    expect(readCornerMarks([corner], lap(0.4, { brakes: false }), MPS)[3].brakeM).toBeNull();
    expect(readCornerMarks([corner], lap(0.4), null)[3].brakeM).toBeNull();
  });

  it("unwraps a window that opens before the line", () => {
    const first: Corner = { id: 1, start_pct: 0.005, apex_pct: 0.03, end_pct: 0.06, radius_m: 60, dir: "right" };
    const t = lap(0.4);
    const { from, to } = cornerWindows([first, corner], N)[0];
    expect(from).toBeLessThan(0);
    const clock = elapsedCurve(t);
    const mark = readCornerMarks([first, corner], t, MPS)[1];
    expect(mark.timeS).toBeCloseTo(clock[to] - (clock[from + N] - t.lap_time_s), 9);
    expect(mark.timeS).toBeGreaterThan(0);
  });

  it("reads nothing off a lap with no recorded time", () => {
    expect(readCornerMarks([corner], lap(0.4, { lapTime: 0 }), MPS)).toEqual({});
  });
});

/* A corner the detector drew round two turns: a slower one at 0.35 and the
   corner's own apex at 0.50. Braking for the first from 0.31 to 0.34; for the
   second, from 0.45 to 0.48 unless `liftOnly`. */
function twoTurns(liftOnly: boolean): Trace {
  const t = lap(0.4);
  t.speed = t.speed.map((_, i) => {
    const p = i / N;
    if (p >= 0.31 && p <= 0.35) return 60 - (40 * (p - 0.31)) / 0.04;
    if (p > 0.35 && p <= 0.4) return 20 + (40 * (p - 0.35)) / 0.05;
    if (p >= 0.45 && p <= 0.5) return 60 - (35 * (p - 0.45)) / 0.05;
    if (p > 0.5 && p <= 0.56) return 25 + (35 * (p - 0.5)) / 0.06;
    return 60;
  });
  t.brake = t.speed.map((_, i) => {
    const p = i / N;
    return (p >= 0.31 && p < 0.34) || (!liftOnly && p >= 0.45 && p < 0.48) ? 1 : 0;
  });
  t.brake_raw = t.brake;
  t.lap_time_s = t.speed.reduce((s, v) => s + MPS / v, 0);
  return t;
}
const wide: Corner = { ...corner, start_pct: 0.3, apex_pct: 0.5, end_pct: 0.6 };

describe("a corner that holds two turns", () => {
  it("reads the slowest point and the braking of the corner's own turn", () => {
    const got = readCornerMarks([wide], twoTurns(false), MPS)[3];
    // Not the 20 m/s of the turn before it, nor its braking 570 m back.
    expect(got.minSpeed).toBeCloseTo(25, 6);
    expect(got.brakeM).toBeGreaterThan(140);
    expect(got.brakeM).toBeLessThan(160);
  });

  it("finds no braking point for a turn the lap only lifted for", () => {
    const got = readCornerMarks([wide], twoTurns(true), MPS)[3];
    expect(got.minSpeed).toBeCloseTo(25, 6);
    expect(got.brakeM).toBeNull();
  });
});

describe("the panel's rows and sentence", () => {
  const mark = (timeS: number): CornerMark => ({ timeS, minSpeed: 30, brakeM: 90, exitSpeed: 50 });
  const session = (id: string, at: string, open: boolean, corners: Record<number, CornerMark>): HistoryLap => ({
    session_id: id,
    recorded_at: at,
    session_type: "Practice",
    lap_number: 4,
    lap_time_s: 90,
    open,
    clock: "measured",
    corners,
  });
  const history: CornerHistory = {
    laps: [
      session("1", "2026-11-01T10:00:00Z", false, { 3: mark(6.5) }),
      session("2", "2026-11-08T10:00:00Z", false, {}),
      session("3", "2026-11-15T10:00:00Z", false, { 3: mark(6.4) }),
      session("4", "2026-11-22T10:00:00Z", true, { 3: mark(6.45) }),
    ],
    capped: false,
    metres: true,
  };

  it("keeps a session it could not read, with no mark rather than a zero", () => {
    const rows = cornerRows(history, 3);
    expect(rows.map((r) => r.lap.session_id)).toEqual(["1", "2", "3", "4"]);
    expect(rows[1].mark).toBeNull();
  });

  it("names the quickest and the open session's distance from it", () => {
    const s = summarize(cornerRows(history, 3));
    expect(s.timed).toBe(3);
    expect(s.quickest?.lap.session_id).toBe("3");
    expect(s.open?.lap.session_id).toBe("4");
    expect(s.gapS).toBeCloseTo(0.05, 9);
  });

  it("has no distance when the open session was not read through the corner", () => {
    const s = summarize(cornerRows(history, 9));
    expect(s).toEqual({ timed: 0, quickest: null, open: null, gapS: null });
  });

  it("says where this session sits against the quickest, and nothing about what to do", () => {
    const said = historySentence(summarize(cornerRows(history, 3)));
    expect(said).toMatch(/^Quickest of 3: 6\.40 s on 15 Nov\. This session: 6\.45 s \(\+0\.05\)\.$/);
    expect(said).not.toMatch(/\b(should|try|need|must|better|worse)\b/i);
  });

  it("says so when this session is the quickest, or the only one", () => {
    const quickest = { ...history, laps: history.laps.map((l) => (l.open ? { ...l, corners: { 3: mark(6.3) } } : l)) };
    expect(historySentence(summarize(cornerRows(quickest, 3)))).toBe("This session is the quickest of 3: 6.30 s.");
    const alone = { laps: [history.laps[3]], capped: false, metres: true };
    expect(historySentence(summarize(cornerRows(alone, 3)))).toBe("Only this session so far: 6.45 s.");
    const without = { laps: history.laps.slice(0, 3), capped: false, metres: true };
    expect(historySentence(summarize(cornerRows(without, 3)))).toBe(
      "Quickest of 2: 6.40 s on 15 Nov. This session has no clean lap to set beside it.",
    );
  });

  it("gives the difference of the two times as they are printed", () => {
    const two: CornerHistory = {
      laps: [
        session("3", "2026-11-15T10:00:00Z", false, { 3: mark(17.804) }),
        session("4", "2026-11-22T10:00:00Z", true, { 3: mark(17.956) }),
      ],
      capped: false,
    metres: true,
    };
    // Unrounded the difference is 0.152, which prints +0.15 beside 17.80 and 17.96.
    expect(historySentence(summarize(cornerRows(two, 3)))).toBe(
      "Quickest of 2: 17.80 s on 15 Nov. This session: 17.96 s (+0.16).",
    );
  });

  it("keeps a hundredth of a second from filling the chart", () => {
    const [lo, hi] = timeDomain([6.41, 6.42]);
    expect(hi - lo).toBeCloseTo(0.11, 9);
    const [lo2, hi2] = timeDomain([6, 7]);
    expect([lo2, hi2]).toEqual([5.9, 7.1]);
  });
});

/* A row of the history is also a way to choose lap A: every view then compares
   against that session's lap. This session's row is its own best lap, which
   is one of the session's laps, not a lap from outside it. */
describe("choosing a session as lap A", () => {
  const row = (session_id: string, lap_number: number, open: boolean) => ({ session_id, lap_number, open });

  it("puts another session's lap in slot A from outside the session", () => {
    expect(historyPick(row("41", 9, false), null)).toEqual([{ t: "against", pick: { session: "41", lap: 9 } }]);
  });

  it("puts this session's own best lap back in slot A as one of its laps", () => {
    expect(historyPick(row("43", 12, true), null)).toEqual([{ t: "lapA", lap: 12 }]);
  });

  it("stays on the corner the choice was made at", () => {
    // A new lap A drops the selected corner everywhere (the costliest corner
    // moves with lap A), which jumped the panel to another corner. The corner
    // is selected again after the pick.
    expect(historyPick(row("41", 9, false), 3)).toEqual([
      { t: "against", pick: { session: "41", lap: 9 } },
      { t: "corner", id: 3 },
    ]);
    expect(historyPick(row("43", 12, true), 3)).toEqual([{ t: "lapA", lap: 12 }, { t: "corner", id: 3 }]);
  });

  it("marks the row whose lap is in slot A, and only that one", () => {
    const here = row("43", 12, true);
    const july = row("32", 7, false);
    // As the session opens: lap A is its best, the lap this row is.
    expect(isLapA(here, null, 12)).toBe(true);
    expect(isLapA(july, null, 12)).toBe(false);
    // Another session picked: that row, not this one.
    expect(isLapA(july, { session: "32", lap: 7 }, 12)).toBe(true);
    expect(isLapA(here, { session: "32", lap: 7 }, 12)).toBe(false);
    // Another lap of that session is not that session's row.
    expect(isLapA(july, { session: "32", lap: 8 }, 12)).toBe(false);
    // Lap 5 of this session, the ideal lap, someone else's lap: no row is A.
    expect(isLapA(here, null, 5)).toBe(false);
    expect(isLapA(here, { session: "ideal", lap: 0 }, 12)).toBe(false);
    expect(isLapA(july, { session: "77", lap: 3 }, 12)).toBe(false);
  });
});

describe("a bend lifted through", () => {
  it("reads the lap's speed at the apex, not at the start of the stretch", () => {
    const t = lap(0.4, { brakes: false });
    const speed = t.speed.map((_, i) => 40 + (20 * i) / N);
    const climb = { ...t, speed, lap_time_s: speed.reduce((s, v) => s + MPS / v, 0) };
    const k = Math.round(0.5 * (N - 1));
    const lifted = readCornerMarks([{ ...corner, kind: "lift" }], climb, MPS)[corner.id];
    expect(lifted.minSpeed).toBeCloseTo(speed[k], 9);
    expect(lifted.brakeM).toBeNull();
    // Read as a corner found by speed, the slowest point near the apex is the
    // edge of the search, PAIR_SAMPLES before it.
    const plain = readCornerMarks([corner], climb, MPS)[corner.id];
    expect(plain.minSpeed).toBeLessThan(lifted.minSpeed);
  });
});
