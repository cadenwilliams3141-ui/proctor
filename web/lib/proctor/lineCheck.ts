/* Where a lap's recorded line cannot be trusted, caught before anything draws
 * or measures it.
 *
 * A lap's line is its GPS, resampled by the parser onto a grid of lap distance
 * (parser laps.resample_to_grid). Four things put points on that grid that are
 * not where the car was. Each was found in the real sessions on 2026-12-17:
 *
 *   NO_FIX  No position at all. iRacing records latitude and longitude as 0
 *           until the car has a fix (in the pits at session start), and before
 *           the parser dropped those samples they were blended into the first
 *           real one: Miami's out lap ran a straight line in from the Gulf of
 *           Guinea, 148 km a grid point. Also anything not finite, and anything
 *           further than FAR_M from the lap's own middle.
 *   HELD    Not driven. Where a partial lap has no samples the parser repeats
 *           its first or last position. Drawn, the closing line of the loop
 *           cuts across the infield.
 *   SPIKE   A point or two thrown off the line and straight back, beside a
 *           corner where lap distance stalled (Miami lap 3: 13 m out, 11 m
 *           back, in 5 m of lap). Put back on the straight between the points
 *           either side, and marked, so nothing measures it.
 *   CUT     One step far longer than the steps around it, where the car spun
 *           or ran wide and lap distance stopped following it (Road Atlanta
 *           laps 1 and 5, 17 m in one step). Both ends are real; the path
 *           between is not in the grid. Left as it is, drawn dashed.
 *   STALL   (2026-12-18) A spin: lap distance all but stopped while the car
 *           turned round, so the grid holds a few places the car passed
 *           through facing the wrong way. The line runs in, stops, and leaves
 *           at a right angle (Miami lap 3 at T5: 98 degrees in one step, the
 *           clock 7.7 s over 5 m of lap). See "Spins" below.
 *
 * "Far longer" is against the lap's own steps either side, never a fixed
 * distance: a grid step is 0.1% of the lap, 2 m at one circuit and 7 m at
 * another, and longer on the outside of a hairpin than the inside. A step is
 * a jump when it is more than JUMP_RATIO times the typical step around it AND
 * at least JUMP_EXCESS_M longer than it. Over all 185 laps stored on
 * 2026-12-17 that flagged one spike (the Miami lap) and six cuts inside a
 * lap, every cut on a lap already marked out or anomalous. It also caught
 * eight laps whose two ends do not meet: seven out laps, and VIR lap 1,
 * whose first point sits 18 m from its last. The step round the end of the
 * lap is checked like any other.
 *
 * Spins. A car on the road cannot turn more than CUSP_DEG between one grid
 * step and the next: over the 185 laps stored on 2026-12-18 no clean lap
 * turned more than 46 degrees in a step (Okayama, where single precision
 * shakes each heading by up to 20 degrees), and every lap that did, 65 to 139
 * degrees, spun or stopped there. Such a turn is joined: the points from
 * STALL_MARGIN before it to STALL_MARGIN after are replaced by one smooth
 * curve (a cubic Hermite) that leaves the last point before along the line
 * the car drove in on and meets the first point after along the line it
 * drove away on. Where the lap has its own clock (elapsed_s), the join also
 * takes in every step the clock stalled over beside the turn: a step that took
 * STALL_RATIO times the steps around it AND STALL_EXCESS_S more. On its own a
 * stalled clock moves nothing: a car that slowed to a crawl on a straight was
 * where its positions say.
 *
 * Positions are only ever repaired for a SPIKE or a STALL, and then only
 * between two measured points. A NO_FIX point takes the nearest measured
 * position, so every reader keeps finite numbers, and is marked so that
 * nothing draws or measures it. Pure, so it is tested (lineCheck.test.ts). */

export const LINE_OK = 0;
export const LINE_NO_FIX = 1;
export const LINE_HELD = 2;
export const LINE_SPIKE = 3;
export const LINE_CUT = 4;
export const LINE_STALL = 5;

/** Further than this from the lap's own middle is not on any circuit: the
 *  longest, the Nordschleife, is under 10 km across. */
export const FAR_M = 25_000;
export const JUMP_RATIO = 3;
export const JUMP_EXCESS_M = 5;
/** Steps either side that set the typical step at a point. */
const WINDOW = 10;
/** The longest run of points a spike can be. */
const SPIKE_MAX = 3;
/** Sharper than this from one grid step to the next is not driving. */
export const CUSP_DEG = 55;
/** A clock step this many times the steps around it, and STALL_EXCESS_S
 *  longer, is lap distance stalling. Over every stored lap with a clock, an
 *  ordinary step was at most 2.9 times its neighbours and 0.15 s longer. */
export const STALL_RATIO = 5;
export const STALL_EXCESS_S = 0.75;
/** Points either side of a spin that the join replaces. */
const STALL_MARGIN = 3;
/** How far past its margin a join may reach for a measured point to start or
 *  end on. */
const STALL_REACH = 20;
/** A step shorter than this has no heading worth reading. */
const MIN_HEADING_STEP_M = 0.5;

const M_PER_DEG = 111320;

export interface CheckedLine {
  lat: number[];
  lon: number[];
  /** One code per point, LINE_*: null when the whole line is sound. A CUT
   *  sits on the point the long step leaves from. */
  faults: number[] | null;
}

const wrap = (i: number, n: number) => ((i % n) + n) % n;

function median(values: number[]): number {
  const s = values.slice().sort((p, q) => p - q);
  return s.length ? s[s.length >> 1] : NaN;
}

export function checkLine(
  latIn: ArrayLike<number>,
  lonIn: ArrayLike<number>,
  elapsed?: ArrayLike<number> | null,
): CheckedLine {
  const n = Math.min(latIn.length, lonIn.length);
  const lat = Array.from({ length: n }, (_, i) => Number(latIn[i]));
  const lon = Array.from({ length: n }, (_, i) => Number(lonIn[i]));
  const faults = new Array<number>(n).fill(LINE_OK);

  const fix = lat.map((la, i) => Number.isFinite(la) && Number.isFinite(lon[i]) && !(la === 0 && lon[i] === 0));
  const fixed = fix.reduce((c, f) => c + (f ? 1 : 0), 0);
  if (fixed < 3) {
    if (fixed === n) return { lat, lon, faults: null };
    return { lat, lon, faults: faults.fill(LINE_NO_FIX) };
  }

  const lat0 = median(lat.filter((_, i) => fix[i]));
  const lon0 = median(lon.filter((_, i) => fix[i]));
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const x = lon.map((v) => (v - lon0) * kx);
  const y = lat.map((v) => (v - lat0) * M_PER_DEG);
  for (let i = 0; i < n; i++) if (fix[i] && Math.hypot(x[i], y[i]) > FAR_M) fix[i] = false;
  for (let i = 0; i < n; i++) if (!fix[i]) faults[i] = LINE_NO_FIX;
  if (!fix.some(Boolean)) return { lat, lon, faults };

  // The parser's fill either side of a partial lap: the same position again.
  const same = (i: number, j: number) => fix[j] && lat[j] === lat[i] && lon[j] === lon[i];
  let a = fix.indexOf(true);
  while (a + 1 < n && same(a, a + 1)) faults[a++] = LINE_HELD;
  let b = fix.lastIndexOf(true);
  while (b - 1 >= 0 && same(b, b - 1)) faults[b--] = LINE_HELD;

  const good = (i: number) => faults[i] === LINE_OK;
  // st[i]: the step from point i to the next, round the lap.
  const st = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const j = wrap(i + 1, n);
    if (good(i) && good(j)) st[i] = Math.hypot(x[j] - x[i], y[j] - y[i]);
  }
  const lapStep = median(st.filter(Number.isFinite));
  if (Number.isFinite(lapStep)) {
    const typical = (i: number) => {
      const near: number[] = [];
      for (let d = -WINDOW; d <= WINDOW; d++) {
        if (Math.abs(d) <= 2) continue;
        const v = st[wrap(i + d, n)];
        if (Number.isFinite(v)) near.push(v);
      }
      return near.length >= 5 ? median(near) : lapStep;
    };
    const long = st.map((s, i) => {
      if (!Number.isFinite(s)) return false;
      const t = typical(i);
      return s > JUMP_RATIO * t && s > t + JUMP_EXCESS_M;
    });

    const used = new Set<number>();
    for (let i = 0; i < n; i++) {
      if (!long[i] || used.has(i)) continue;
      // Out on step i and back on step j: the points between are the spike,
      // when the points either side of it are as near as the steps around.
      for (let span = 1; span <= SPIKE_MAX; span++) {
        const j = wrap(i + span, n);
        const back = wrap(j + 1, n);
        if (!long[j] || used.has(j) || !good(back)) continue;
        const t = typical(i);
        const chord = Math.hypot(x[back] - x[i], y[back] - y[i]);
        if (chord > (span + 1) * t * 1.8 + 2) continue;
        for (let k = 1; k <= span; k++) {
          const p = wrap(i + k, n);
          const f = k / (span + 1);
          lat[p] = lat[i] + (lat[back] - lat[i]) * f;
          lon[p] = lon[i] + (lon[back] - lon[i]) * f;
          faults[p] = LINE_SPIKE;
        }
        used.add(i);
        used.add(j);
        break;
      }
    }
    for (let i = 0; i < n; i++) if (long[i] && !used.has(i)) faults[i] = LINE_CUT;
  }

  // No position: the nearest measured one, so readers keep finite numbers.
  // The mark says it is not to be drawn or measured.
  const measured: number[] = [];
  for (let i = 0; i < n; i++) if (fix[i]) measured.push(i);
  for (let i = 0; i < n; i++) {
    if (fix[i]) continue;
    let best = measured[0];
    for (const m of measured) if (Math.abs(m - i) < Math.abs(best - i)) best = m;
    lat[i] = lat[best];
    lon[i] = lon[best];
  }

  joinSpins(lat, lon, faults, elapsed ?? null, { lat0, lon0, kx });

  return { lat, lon, faults: faults.some((f) => f !== LINE_OK) ? faults : null };
}

/** Steps (i to i + 1) the lap's clock stalled over: see the header. */
function stalledSteps(elapsed: ArrayLike<number>, n: number): number[] {
  const dt = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const v = Number(elapsed[i + 1]) - Number(elapsed[i]);
    dt[i] = Number.isFinite(v) ? v : NaN;
  }
  const out: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    if (!(dt[i] > 0)) continue;
    const near: number[] = [];
    for (let d = -WINDOW; d <= WINDOW; d++) {
      if (Math.abs(d) <= 2) continue;
      const v = dt[i + d];
      if (v > 0) near.push(v);
    }
    if (near.length < 5) continue;
    const t = median(near);
    if (dt[i] > STALL_RATIO * t && dt[i] > t + STALL_EXCESS_S) out.push(i);
  }
  return out;
}

/** Find each spin (see the header) and put the points around it on one
 *  smooth curve, marked STALL. Works in place. */
function joinSpins(
  lat: number[],
  lon: number[],
  faults: number[],
  elapsed: ArrayLike<number> | null,
  frame: { lat0: number; lon0: number; kx: number },
): void {
  const n = lat.length;
  if (n < 2 * STALL_MARGIN + 3) return;
  const x = lon.map((v) => (v - frame.lon0) * frame.kx);
  const y = lat.map((v) => (v - frame.lat0) * M_PER_DEG);
  const drawn = (i: number) => faults[i] !== LINE_NO_FIX && faults[i] !== LINE_HELD;

  // The turns: never round the end of the lap, where the clock starts again.
  const ranges: [number, number][] = [];
  for (let i = 1; i < n - 1; i++) {
    // A cut step counts: both its ends are real, and a spin often leaves one
    // (Road Atlanta laps 1 and 5, 17 m in a step and then 139 degrees).
    if (!drawn(i - 1) || !drawn(i) || !drawn(i + 1)) continue;
    const ax = x[i] - x[i - 1];
    const ay = y[i] - y[i - 1];
    const bx = x[i + 1] - x[i];
    const by = y[i + 1] - y[i];
    if (Math.hypot(ax, ay) < MIN_HEADING_STEP_M || Math.hypot(bx, by) < MIN_HEADING_STEP_M) continue;
    const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * (180 / Math.PI);
    if (turn >= CUSP_DEG) ranges.push([i, i]);
  }
  if (ranges.length === 0) return;

  // Each turn takes in the clock's stall beside it, and turns whose joins
  // would overlap become one.
  const stalls = elapsed && elapsed.length === n ? stalledSteps(elapsed, n) : [];
  for (let changed = true; changed; ) {
    changed = false;
    for (const r of ranges) {
      for (const k of stalls) {
        const near = k >= r[0] - STALL_MARGIN && k + 1 <= r[1] + STALL_MARGIN;
        if (near && (k < r[0] || k + 1 > r[1])) {
          r[0] = Math.min(r[0], k);
          r[1] = Math.max(r[1], k + 1);
          changed = true;
        }
      }
    }
    ranges.sort((p, q) => p[0] - q[0]);
    for (let j = 1; j < ranges.length; j++) {
      if (ranges[j][0] - STALL_MARGIN <= ranges[j - 1][1] + STALL_MARGIN) {
        ranges[j - 1][1] = Math.max(ranges[j - 1][1], ranges[j][1]);
        ranges.splice(j--, 1);
        changed = true;
      }
    }
  }

  // A join starts and ends on a measured point.
  const anchor = (i: number) => i >= 0 && i < n && (faults[i] === LINE_OK || faults[i] === LINE_CUT);
  for (const [a, b] of ranges) {
    let s = Math.max(0, a - STALL_MARGIN);
    let e = Math.min(n - 1, b + STALL_MARGIN);
    const sMin = Math.max(0, s - STALL_REACH);
    const eMax = Math.min(n - 1, e + STALL_REACH);
    while (s > sMin && !anchor(s)) s--;
    while (e < eMax && !anchor(e)) e++;
    if (!anchor(s) || !anchor(e) || e - s < 2) continue;
    // Never across a stretch that was not driven.
    let driven = true;
    for (let k = s + 1; k < e; k++) if (!drawn(k)) driven = false;
    if (!driven) continue;

    const chordX = x[e] - x[s];
    const chordY = y[e] - y[s];
    const chord = Math.hypot(chordX, chordY);
    if (!(chord > 0)) continue;
    // Along the line the car drove in on, and the one it drove away on: the
    // chord where that step is not there to read.
    const heading = (i: number, j: number, ok: boolean): [number, number] => {
      const dx = x[j] - x[i];
      const dy = y[j] - y[i];
      const len = Math.hypot(dx, dy);
      return ok && len >= MIN_HEADING_STEP_M ? [dx / len, dy / len] : [chordX / chord, chordY / chord];
    };
    const [t0x, t0y] = heading(s - 1, s, s > 0 && drawn(s - 1) && faults[s - 1] !== LINE_CUT);
    const [t1x, t1y] = heading(e, e + 1, e < n - 1 && drawn(e + 1) && faults[e] !== LINE_CUT);
    for (let k = s + 1; k < e; k++) {
      const u = (k - s) / (e - s);
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      const px = h00 * x[s] + h10 * chord * t0x + h01 * x[e] + h11 * chord * t1x;
      const py = h00 * y[s] + h10 * chord * t0y + h01 * y[e] + h11 * chord * t1y;
      lon[k] = frame.lon0 + px / frame.kx;
      lat[k] = frame.lat0 + py / M_PER_DEG;
      faults[k] = LINE_STALL;
    }
  }
}

export interface LineStall {
  /** The measured points either side of the join. */
  from: number;
  to: number;
  /** What the lap's clock ran from `from` to `to`; null without a clock. */
  seconds: number | null;
}

/** The joins in a lap's line (STALL runs), each with the measured points it
 *  runs between and the time the lap's own clock took across them. */
export function lineStalls(
  faults: readonly number[] | null | undefined,
  elapsed: ArrayLike<number> | null | undefined,
): LineStall[] {
  const out: LineStall[] = [];
  if (!faults) return out;
  const n = faults.length;
  for (let i = 0; i < n; i++) {
    if (faults[i] !== LINE_STALL) continue;
    let j = i;
    while (j + 1 < n && faults[j + 1] === LINE_STALL) j++;
    const from = Math.max(0, i - 1);
    const to = Math.min(n - 1, j + 1);
    const t = elapsed && elapsed.length === n ? Number(elapsed[to]) - Number(elapsed[from]) : NaN;
    out.push({ from, to, seconds: Number.isFinite(t) ? t : null });
    i = j;
  }
  return out;
}

/** Drawn as part of the line: a point with a measured (or repaired) place. */
export const drawnPoint = (faults: readonly number[] | null | undefined, i: number) =>
  !faults || (faults[i] !== LINE_NO_FIX && faults[i] !== LINE_HELD);

/** A point whose position was measured where the line says: the only ones a
 *  sideways distance may be read off. Never a spike put back or a join. */
export const measuredPoint = (faults: readonly number[] | null | undefined, i: number) =>
  !faults || faults[i] === LINE_OK || faults[i] === LINE_CUT;

/** The step from point i to the next is not in the file (a CUT). */
export const cutAfter = (faults: readonly number[] | null | undefined, i: number) =>
  !!faults && faults[i] === LINE_CUT;

/** A lap as read from the store, its line checked: spikes put back on the
 *  line, spins joined (by the lap's own clock where it has one), the rest
 *  marked in line_faults. Returned unchanged (the same object)
 *  when the line is sound. Positions are rounded to `dp` decimal places, as
 *  the read rounds them. */
export function checkedTrace<
  T extends { lat_gps: number[]; lon_gps: number[]; line_faults?: number[]; elapsed_s?: number[] },
>(t: T, dp = 7): T {
  const { lat, lon, faults } = checkLine(t.lat_gps, t.lon_gps, t.elapsed_s);
  if (!faults) return t;
  const f = 10 ** dp;
  const round = (v: number) => Math.round(v * f) / f;
  return { ...t, lat_gps: lat.map(round), lon_gps: lon.map(round), line_faults: faults };
}
