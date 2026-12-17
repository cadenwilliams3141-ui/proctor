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
 * Positions are only ever repaired for a SPIKE, and then only between two
 * measured points. A NO_FIX point takes the nearest measured position, so
 * every reader keeps finite numbers, and is marked so that nothing draws or
 * measures it. Pure, so it is tested (lineCheck.test.ts). */

export const LINE_OK = 0;
export const LINE_NO_FIX = 1;
export const LINE_HELD = 2;
export const LINE_SPIKE = 3;
export const LINE_CUT = 4;

/** Further than this from the lap's own middle is not on any circuit: the
 *  longest, the Nordschleife, is under 10 km across. */
export const FAR_M = 25_000;
export const JUMP_RATIO = 3;
export const JUMP_EXCESS_M = 5;
/** Steps either side that set the typical step at a point. */
const WINDOW = 10;
/** The longest run of points a spike can be. */
const SPIKE_MAX = 3;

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

export function checkLine(latIn: ArrayLike<number>, lonIn: ArrayLike<number>): CheckedLine {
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

  return { lat, lon, faults: faults.some((f) => f !== LINE_OK) ? faults : null };
}

/** Drawn as part of the line: a point with a measured (or repaired) place. */
export const drawnPoint = (faults: readonly number[] | null | undefined, i: number) =>
  !faults || (faults[i] !== LINE_NO_FIX && faults[i] !== LINE_HELD);

/** A point whose position was measured where the line says: the only ones a
 *  sideways distance may be read off. */
export const measuredPoint = (faults: readonly number[] | null | undefined, i: number) =>
  !faults || faults[i] === LINE_OK || faults[i] === LINE_CUT;

/** The step from point i to the next is not in the file (a CUT). */
export const cutAfter = (faults: readonly number[] | null | undefined, i: number) =>
  !!faults && faults[i] === LINE_CUT;

/** A lap as read from the store, its line checked: spikes put back on the
 *  line, the rest marked in line_faults. Returned unchanged (the same object)
 *  when the line is sound. Positions are rounded to `dp` decimal places, as
 *  the read rounds them. */
export function checkedTrace<T extends { lat_gps: number[]; lon_gps: number[]; line_faults?: number[] }>(t: T, dp = 7): T {
  const { lat, lon, faults } = checkLine(t.lat_gps, t.lon_gps);
  if (!faults) return t;
  const f = 10 ** dp;
  const round = (v: number) => Math.round(v * f) / f;
  return { ...t, lat_gps: lat.map(round), lon_gps: lon.map(round), line_faults: faults };
}
