/* The road built from where the car went (road.ts), on a circuit whose real
 * edges are known. Half of it is a 400 m straight, a chicane (25 degrees left,
 * 50 right, 25 left, all at 60 m), a 300 m straight, a 90-degree right hairpin
 * at 40 m, a 250 m straight and another; the second half repeats it. The road
 * is 12 m wide. The laps follow a minimum-curvature line with a little
 * preference for the shorter path, as a driver's line does, and a wobble. */

import { describe, expect, it } from "vitest";

import {
  CAR_HALF_WIDTH_M,
  REACHED_M,
  REACH_STEP_M,
  ROAD_WIDTH_M,
  bandSolve,
  buildRoad,
  touches,
  type Road,
  type RoadLap,
} from "./road";
import type { TrackBoundary } from "./types";

const N = 1000;
const ORIGIN = { lat: 34.15, lon: -83.81 };
const M = 111320;
const KX = M * Math.cos((ORIGIN.lat * Math.PI) / 180);
const HALF_ROAD = 6;

// ─── the test circuit ───────────────────────────────────────────────────────

const deg = Math.PI / 180;
const arc = (angle: number, r: number): [number, number] => [Math.abs(angle) * deg * r, Math.sign(angle) / r];
/** [length m, curvature 1/m, left-positive] for each piece, round the lap. */
const HALF: [number, number][] = [
  [400, 0],
  arc(25, 60),
  arc(-50, 60),
  arc(25, 60),
  [300, 0],
  arc(-90, 40),
  [250, 0],
  arc(-90, 40),
];
const PIECES = [...HALF, ...HALF];
const TOTAL = PIECES.reduce((s, [l]) => s + l, 0);

/** The true centreline and its left normal at every grid point, exactly. */
const C = (() => {
  const starts: { x: number; y: number; th: number; s: number }[] = [];
  let x = 0;
  let y = 0;
  let th = 0;
  let s0 = 0;
  for (const [len, k] of PIECES) {
    starts.push({ x, y, th, s: s0 });
    if (k === 0) {
      x += len * Math.cos(th);
      y += len * Math.sin(th);
    } else {
      x += (Math.sin(th + k * len) - Math.sin(th)) / k;
      y -= (Math.cos(th + k * len) - Math.cos(th)) / k;
    }
    th += k * len;
    s0 += len;
  }
  const cx: number[] = [];
  const cy: number[] = [];
  const nx: number[] = [];
  const ny: number[] = [];
  let p = 0;
  for (let i = 0; i < N; i++) {
    const s = (i / N) * TOTAL;
    while (p < PIECES.length - 1 && s >= starts[p + 1].s) p++;
    const st = starts[p];
    const k = PIECES[p][1];
    const d = s - st.s;
    const h = st.th + k * d;
    cx.push(k === 0 ? st.x + d * Math.cos(st.th) : st.x + (Math.sin(h) - Math.sin(st.th)) / k);
    cy.push(k === 0 ? st.y + d * Math.sin(st.th) : st.y - (Math.cos(h) - Math.cos(st.th)) / k);
    nx.push(-Math.sin(h));
    ny.push(Math.cos(h));
  }
  return { cx, cy, nx, ny, closeErr: Math.hypot(x, y) };
})();

/** Grid points where a stretch of the first half starts and ends (the second
 *  half is 500 on). */
const at = (s: number) => Math.round((s / TOTAL) * N);
const CHICANE = [at(400), at(504.7)];
const HAIRPINS_AND_BETWEEN = [at(804.7), at(TOTAL / 2)];

/** The car centre's offset from the centreline (left-positive) on the line
 *  that bends least within +-bound, with `mu` per metre squared charged for
 *  every step across the road. */
function racingLine(bound: number, mu: number): number[] {
  const pad = N;
  const T = N + 2 * pad;
  const wrap = (t: number) => (((t - pad) % N) + N) % N;
  const B = 2;
  const base = new Float64Array(T * (B + 1));
  const rhs0 = new Float64Array(T);
  const add = (u: number, v: number, w: number) => {
    base[Math.min(u, v) * (B + 1) + Math.abs(u - v)] += w;
  };
  for (let t = 1; t < T - 1; t++) {
    const js = [t - 1, t, t + 1];
    const cs = [1, -2, 1];
    let dx = 0;
    let dy = 0;
    for (let a = 0; a < 3; a++) {
      dx += cs[a] * C.cx[wrap(js[a])];
      dy += cs[a] * C.cy[wrap(js[a])];
    }
    for (let a = 0; a < 3; a++) {
      const ia = wrap(js[a]);
      for (let b = a; b < 3; b++) {
        const ib = wrap(js[b]);
        add(js[a], js[b], cs[a] * cs[b] * (C.nx[ia] * C.nx[ib] + C.ny[ia] * C.ny[ib]));
      }
      rhs0[js[a]] -= cs[a] * (C.nx[ia] * dx + C.ny[ia] * dy);
    }
  }
  for (let t = 0; t < T; t++) add(t, t, 1e-7);
  for (let t = 0; t + 1 < T; t++) {
    add(t, t, mu);
    add(t + 1, t + 1, mu);
    add(t, t + 1, -mu);
  }
  const held = new Int8Array(T);
  let z: Float64Array = new Float64Array(T);
  for (let pass = 0; pass < 200; pass++) {
    const A = base.slice();
    const rhs = rhs0.slice();
    for (let t = 0; t < T; t++) {
      if (!held[t]) continue;
      A[t * (B + 1)] += 1e6;
      rhs[t] += 1e6 * held[t] * bound;
    }
    z = bandSolve(A, rhs, T, B);
    let changed = false;
    for (let t = 0; t < T; t++) {
      const h = z[t] > bound ? 1 : z[t] < -bound ? -1 : 0;
      if (h !== held[t]) changed = true;
      held[t] = h;
    }
    if (!changed) break;
  }
  return Array.from({ length: N }, (_, i) => Math.max(-bound, Math.min(bound, z[pad + i])));
}

/** The car's side stops 0.3 m short of each edge. */
const BOUND = HALF_ROAD - CAR_HALF_WIDTH_M - 0.3;
const LINE = racingLine(BOUND, 0.003);
/** A deterministic wobble, so the tests do not depend on a random seed. */
const wobble = (k: number, i: number) => 0.25 * Math.sin(0.05 * i + 1.3 * k) + 0.1 * Math.sin(0.31 * i + k);
const clampLine = (v: number) => Math.max(-BOUND, Math.min(BOUND, v));
const OFFS = Array.from({ length: 12 }, (_, k) => (i: number) => clampLine(LINE[i] + wobble(k, i)));

/** A lap whose centre sits `off(i)` metres left of the true centreline. */
function lap(off: (i: number) => number): RoadLap {
  const lat: number[] = [];
  const lon: number[] = [];
  for (let i = 0; i < N; i++) {
    const o = off(i);
    lat.push(ORIGIN.lat + (C.cy[i] + o * C.ny[i]) / M);
    lon.push(ORIGIN.lon + (C.cx[i] + o * C.nx[i]) / KX);
  }
  return { lat_gps: lat, lon_gps: lon };
}
const LAPS = OFFS.map(lap);
/** The line's own length round the lap, metres: shorter than the
 *  centreline's, as a racing line is. */
const LINE_LENGTH = (() => {
  let len = 0;
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    len += Math.hypot(
      C.cx[j] + LINE[j] * C.nx[j] - C.cx[i] - LINE[i] * C.nx[i],
      C.cy[j] + LINE[j] * C.ny[j] - C.cy[i] - LINE[i] * C.ny[i],
    );
  }
  return len;
})();

/** Each edge's offset from the true centreline, along its true normal. */
function offsets(road: Road) {
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < N; i++) {
    left.push((road.leftX[i] - C.cx[i]) * C.nx[i] + (road.leftY[i] - C.cy[i]) * C.ny[i]);
    right.push((road.rightX[i] - C.cx[i]) * C.nx[i] + (road.rightY[i] - C.cy[i]) * C.ny[i]);
  }
  return { left, right };
}

/** The worst edge error over grid points [a, z) of both halves, metres. */
function worstError(o: ReturnType<typeof offsets>, a: number, z: number): number {
  let e = 0;
  for (const h of [0, N / 2]) {
    for (let i = a + h; i < z + h; i++) {
      e = Math.max(e, Math.abs(o.left[i % N] - HALF_ROAD), Math.abs(o.right[i % N] + HALF_ROAD));
    }
  }
  return e;
}

/** How far any edge marked reached lies outside the real edge, metres: the
 *  claim REACHED makes is that the real edge is there or further out. */
function outsideWhereReached(road: Road): number {
  const o = offsets(road);
  let out = 0;
  for (let i = 0; i < N; i++) {
    if (road.reachedLeft[i]) out = Math.max(out, o.left[i] - HALF_ROAD);
    if (road.reachedRight[i]) out = Math.max(out, -HALF_ROAD - o.right[i]);
  }
  return out;
}

/** The sharpest notch in an edge: how much more it turns at one point than
 *  its neighbours within six points either side do (their median), degrees. */
function worstNotch(X: number[], Y: number[]): number {
  const turn: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = (i + N - 1) % N;
    const z = (i + 1) % N;
    let d = Math.atan2(Y[z] - Y[i], X[z] - X[i]) - Math.atan2(Y[i] - Y[a], X[i] - X[a]);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    turn.push(d / deg);
  }
  let worst = 0;
  for (let i = 0; i < N; i++) {
    const near: number[] = [];
    for (let j = -6; j <= 6; j++) if (j) near.push(turn[(i + j + N) % N]);
    near.sort((p, q) => p - q);
    worst = Math.max(worst, Math.abs(turn[i] - (near[5] + near[6]) / 2));
  }
  return worst;
}

// ─── the tests ──────────────────────────────────────────────────────────────

describe("the test circuit", () => {
  it("closes, and its line touches the hairpins' edges", () => {
    expect(C.closeErr).toBeLessThan(1e-6);
    // Apex on the inside of each hairpin; turn-in and track-out outside.
    const touching = (i: number) => Math.abs(LINE[i]) > BOUND - 0.05;
    expect(touching(354) && LINE[354] < 0).toBe(true);
    expect(touching(318) && LINE[318] > 0).toBe(true);
    expect(touching(400) && LINE[400] > 0).toBe(true);
  });
});

describe("the road from a session's clean laps", () => {
  const road = buildRoad(LAPS, ORIGIN)!;
  const o = offsets(road);

  it("holds every lap's car inside it", () => {
    // Up to the float32 allowance the coverage is given (0.2 m) and a little
    // smoothing of the furthest reach.
    let poke = 0;
    for (const off of OFFS) {
      for (let i = 0; i < N; i++) {
        poke = Math.max(poke, off(i) + CAR_HALF_WIDTH_M - o.left[i], o.right[i] - (off(i) - CAR_HALF_WIDTH_M));
      }
    }
    expect(poke).toBeLessThan(0.3);
  });

  it("puts the edge on the car where the line touches it", () => {
    // The car's side stops 0.3 m short of the edge, and the coverage is given
    // 0.2 m of float32 allowance: the touched edge reads up to half a metre in.
    for (let i = 0; i < N; i++) {
      if (LINE[i] > BOUND - 0.05) expect(Math.abs(o.left[i] - HALF_ROAD)).toBeLessThan(0.6);
      if (LINE[i] < -BOUND + 0.05) expect(Math.abs(o.right[i] + HALF_ROAD)).toBeLessThan(0.6);
    }
  });

  it("draws the hairpins and the straight between them within a metre", () => {
    expect(worstError(o, HAIRPINS_AND_BETWEEN[0], HAIRPINS_AND_BETWEEN[1])).toBeLessThan(1);
  });

  it("can be metres out where the line clips no edge (the chicane), and calls those edges assumed", () => {
    // The line runs through this gentle chicane without touching either
    // side, so nothing places the road there but the assumptions. This is
    // the model's known limit, measured: about 6 m on this circuit.
    expect(worstError(o, CHICANE[0], CHICANE[1])).toBeLessThan(6.5);
    let reached = 0;
    for (let i = CHICANE[0]; i < CHICANE[1]; i++) reached += Number(road.reachedLeft[i]) + Number(road.reachedRight[i]);
    expect(reached / (2 * (CHICANE[1] - CHICANE[0]))).toBeLessThan(0.35);
  });

  it("is the assumed width where the laps show less, and never narrower", () => {
    expect(Math.min(...road.width)).toBeGreaterThan(ROAD_WIDTH_M - 1e-9);
    expect(road.medianWidth).toBeCloseTo(ROAD_WIDTH_M, 6);
  });

  it("is smooth", () => {
    // Heading change between neighbouring edge segments, degrees: the
    // hairpins (40 m radius) turn 3.4 degrees a grid step themselves.
    for (const [X, Y] of [
      [road.leftX, road.leftY],
      [road.rightX, road.rightY],
    ]) {
      let worst = 0;
      for (let i = 0; i < N; i++) {
        const a = (i + N - 1) % N;
        const z = (i + 1) % N;
        let d = Math.atan2(Y[z] - Y[i], X[z] - X[i]) - Math.atan2(Y[i] - Y[a], X[i] - X[a]);
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        worst = Math.max(worst, Math.abs(d) / deg);
      }
      expect(worst).toBeLessThan(5);
      expect(worstNotch(X, Y)).toBeLessThan(1);
    }
  });

  it("marks an edge reached where the car went to it, and the far side assumed", () => {
    // The first hairpin's apex is on its right edge.
    expect(road.reachedRight[354]).toBe(true);
    expect(road.reachedLeft[354]).toBe(false);
    expect(road.reachedShare).toBeGreaterThan(0.05);
    expect(road.reachedShare).toBeLessThan(0.6);
    // An edge marked reached is never outside the real one; an assumed edge
    // can be either side of it (the chicane).
    expect(outsideWhereReached(road)).toBeLessThan(0.05);
  });

  it("says how many laps it was built from and how long their line is", () => {
    expect(road.laps).toBe(12);
    expect(LINE_LENGTH).toBeLessThan(TOTAL - 20);
    // Smoothing the line over LINE_SMOOTH_M rounds the hairpins off a
    // little: 5.6 m short here, a quarter of a percent.
    expect(Math.abs(road.lengthM - LINE_LENGTH)).toBeLessThan(10);
  });
});

describe("where the line meets an edge", () => {
  // Read from the line itself, before any lap's wobble.
  const x = LINE.map((v, i) => C.cx[i] + v * C.nx[i]);
  const y = LINE.map((v, i) => C.cy[i] + v * C.ny[i]);
  const found = touches(x, y, TOTAL / N);

  it("finds each hairpin's apex inside, and its turn-in and track-out outside, within 10 m", () => {
    const near = (i: number, left: boolean) =>
      found.some((c) => c.left === left && Math.min(Math.abs(c.i - (i % N)), N - Math.abs(c.i - (i % N))) <= 4);
    for (const h of [0, N / 2]) {
      // Where the line really touches: 315-321 before the first hairpin,
      // 353-356 at its apex, from 389 out of it; 485-488 at the second's
      // apex and 520-527 out of it.
      expect(near(318 + h, true)).toBe(true);
      expect(near(354 + h, false)).toBe(true);
      expect(near(389 + h, true)).toBe(true);
      expect(near(487 + h, false)).toBe(true);
      expect(near(523 + h, true)).toBe(true);
    }
  });
});

describe("a lap with a moment in it", () => {
  it("widens the road by at most one step past the other laps", () => {
    const base = offsets(buildRoad(LAPS, ORIGIN)!);
    const wide = (i: number) => OFFS[3](i) + (i >= 240 && i < 270 ? 10 : 0);
    const withMoment = offsets(buildRoad([...LAPS, lap(wide)], ORIGIN)!);
    let moved = 0;
    for (let i = 0; i < N; i++) moved = Math.max(moved, withMoment.left[i] - base.left[i]);
    expect(moved).toBeLessThanOrEqual(REACH_STEP_M + 0.3);
  });
});

describe("other sessions' reach", () => {
  /** Other sessions' cars reached `left(i)` and `right(i)` metres from the
   *  centreline (their reference point, as track_boundaries stores it; null
   *  where none ever went). */
  const boundary = (left: (i: number) => number | null, right: (i: number) => number | null): TrackBoundary => ({
    track_name: "Test circuit",
    origin: ORIGIN,
    centre_x_m: C.cx.slice(),
    centre_y_m: C.cy.slice(),
    normal_x: C.nx.slice(),
    normal_y: C.ny.slice(),
    left_m: Array.from({ length: N }, (_, i) => left(i)),
    right_m: Array.from({ length: N }, (_, i) => right(i)),
    sessions_contributed: 3,
    laps_contributed: 40,
    updated_at: null,
    discarded_bins: 0,
  });

  it("is ignored where it leaps off the road: a tow, a trip across the infield", () => {
    const base = offsets(buildRoad(LAPS, ORIGIN)!);
    const towed = buildRoad(
      LAPS,
      ORIGIN,
      boundary(
        (i) => (i >= 600 && i < 650 ? 30 : null),
        () => null,
      ),
    )!;
    const o = offsets(towed);
    let moved = 0;
    for (let i = 0; i < N; i++) moved = Math.max(moved, Math.abs(o.left[i] - base.left[i]));
    expect(moved).toBeLessThan(0.05);
    expect(towed.fromOtherSessions).toBe(0);
  });

  it("widens it where it agrees: other sessions that used more of the road", () => {
    // Their cars' sides reached the real edges (centres 5 m out), a little
    // past this session's wherever this session came near one.
    const base = buildRoad(LAPS, ORIGIN)!;
    const more = buildRoad(
      LAPS,
      ORIGIN,
      boundary(
        () => HALF_ROAD - CAR_HALF_WIDTH_M,
        () => -(HALF_ROAD - CAR_HALF_WIDTH_M),
      ),
    )!;
    expect(more.fromOtherSessions).toBeGreaterThan(N / 10);
    expect(more.reachedShare).toBeGreaterThan(base.reachedShare);
    // What it reached is still never outside the real edge (but for the
    // REACHED_M an edge may sit past the coverage and still count).
    expect(outsideWhereReached(more)).toBeLessThan(REACHED_M);
    expect(worstError(offsets(more), HAIRPINS_AND_BETWEEN[0], HAIRPINS_AND_BETWEEN[1])).toBeLessThan(1);
  });

  it("leaves no notch where it flickers either side of its limit", () => {
    // Their cars reached a little under BOUNDARY_STEP_M past this session's
    // at one point and a little over at the next, all the way round: one
    // point's yes or no must not step the road.
    const reach = (i: number, side: 1 | -1) =>
      side * Math.max(...OFFS.map((f) => side * f(i))) + side * (1.4 + 0.2 * (i % 2));
    const flicker = buildRoad(
      LAPS,
      ORIGIN,
      boundary(
        (i) => reach(i, 1),
        (i) => reach(i, -1),
      ),
    )!;
    expect(worstNotch(flicker.leftX, flicker.leftY)).toBeLessThan(1);
    expect(worstNotch(flicker.rightX, flicker.rightY)).toBeLessThan(1);
  });
});

describe("what it will not build from", () => {
  it("returns nothing without laps, or with laps that never had a position", () => {
    expect(buildRoad([], ORIGIN)).toBeNull();
    const dead = { lat_gps: new Array(N).fill(0), lon_gps: new Array(N).fill(0) };
    expect(buildRoad([dead], ORIGIN)).toBeNull();
  });

  it("builds from one lap, the assumed width wide", () => {
    const one = buildRoad([LAPS[0]], ORIGIN)!;
    expect(one).not.toBeNull();
    expect(Math.min(...one.width)).toBeGreaterThan(ROAD_WIDTH_M - 1e-9);
  });

  it("bridges a dropout in a lap's positions", () => {
    const gappy = LAPS.map((l, k) =>
      k === 0
        ? {
            lat_gps: l.lat_gps.map((v, i) => (i >= 500 && i < 520 ? 0 : v)),
            lon_gps: l.lon_gps.map((v, i) => (i >= 500 && i < 520 ? 0 : v)),
          }
        : l,
    );
    const road = buildRoad(gappy, ORIGIN)!;
    expect(road.width.every(Number.isFinite)).toBe(true);
    expect(road.leftX.every(Number.isFinite)).toBe(true);
  });
});

describe("the banded solver", () => {
  it("agrees with a dense solve", () => {
    const n = 14;
    const B = 3;
    // A random-ish SPD banded matrix: diagonally dominant.
    const full: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++)
      for (let d = 1; d <= B && i + d < n; d++) {
        const v = Math.sin(i * 7 + d * 3) * 0.6;
        full[i][i + d] = v;
        full[i + d][i] = v;
      }
    for (let i = 0; i < n; i++) full[i][i] = 4 + Math.cos(i);
    const band = new Float64Array(n * (B + 1));
    for (let i = 0; i < n; i++) for (let d = 0; d <= B && i + d < n; d++) band[i * (B + 1) + d] = full[i][i + d];
    const b = Float64Array.from({ length: n }, (_, i) => Math.sin(i) + 0.5);
    const x = bandSolve(band, b, n, B);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += full[i][j] * x[j];
      expect(s).toBeCloseTo(b[i], 10);
    }
  });
});
