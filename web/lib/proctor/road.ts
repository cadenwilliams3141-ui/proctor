/* The road, drawn from where the car went (2026-12-15).
 *
 * iRacing's files carry no track edges. What they carry is where the car was,
 * 60 times a second, and every lap is laid on the same grid of LapDistPct:
 * iRacing's own position along the track. So at grid point i every lap sits
 * on the same cross-section of the road, wherever its line took it across.
 *
 * The road is built from the session's clean laps in four steps:
 *
 *  1. COVERAGE (measured, plus one assumption). At each grid point, how far
 *     either side the car's centre went on any clean lap, measured across the
 *     road from the laps' middle line. One car half-width, CAR_HALF_WIDTH_M
 *     (assumed: no car's width is in the file), is added either side, so this
 *     is the road the car itself covered. A lap may reach at most
 *     REACH_STEP_M past the next furthest lap: a single moment widens the
 *     road that far and no further. The covered road is then the smallest
 *     curve outside every lap's reach that is smooth over ENVELOPE_M: no
 *     lap's car is outside it, and one lap's wiggle is not the road's.
 *
 *  2. THE STORED BOUNDARY. The per-track boundary (track_boundaries: where
 *     the sim's own flag said the car was on the track, every tick of every
 *     lap of every session here, this one's included, out-laps and laps with
 *     a moment in them too) widens the coverage only where it reaches at most
 *     BOUNDARY_STEP_M past this session's, and only along stretches where it
 *     does so at most of the points within 12 m: a tow or a trip across the
 *     infield is in that table forever, and is not road.
 *
 *  3. WHERE THE LINE MEETS AN EDGE (assumed). A line that bends no more than
 *     it has to through a corridor touches the corridor's edges in a fixed
 *     pattern: outside before a bend, inside at its apex, outside after it.
 *     The pattern is written in the line's own curvature. Each bend's apex is
 *     its peak of curvature, against the inside edge (one apex per bend, two
 *     only where the bend eases off between them). Its turn-in and track-out
 *     are where the bend fades away into a stretch of straight, against the
 *     outside edge; a bend that runs straight into the next has none between.
 *     Racing lines are close to that, so those are the places where this
 *     road puts an edge against the car's side. Without them a road drawn
 *     round a line has the line down its middle.
 *
 *  4. THE ROAD (assumed width and shape). The road is ROAD_WIDTH_M wide, or
 *     as wide as the coverage where that is wider, and each contact puts one
 *     edge on the car's side. Between contacts:
 *       - contacts on one edge with the line turning less than STRAIGHT_DEG
 *         from first to last: that edge runs straight along them (the outer
 *         side of where the car's side went), however far the line drifts
 *         off it in between, as on a long straight;
 *       - a contact on one edge and the next on the other, the line turning
 *         less than STRAIGHT_DEG between: a straight band with an edge
 *         through each, the line crossing it;
 *       - otherwise, a bend: where the line runs straight on out of a
 *         contact, the edge it touched runs straight on along it, until the
 *         coverage says otherwise (the road would cross where the car went
 *         by more than FIT_M); through the bend the middle moves across the
 *         line in an S, level at each end.
 *     The middle is then smoothed over about MIDDLE_SMOOTH_M, and the road
 *     always holds the coverage: every clean lap's car is inside it. The
 *     coverage only pushes where it has to (a least-squares fit solved
 *     exactly for its bounds), so the road meets it where the assumptions
 *     put the road across the car, and nowhere else.
 *     The known limit: where the line touches neither edge (a gentle
 *     chicane, a kink taken flat), only these assumptions place the road, and
 *     it can be metres out: 6 m in the gentle chicane of the test circuit
 *     (road.test.ts). Those edges are marked assumed.
 *
 * Every edge point says which it is: REACHED (within REACHED_M of where the
 * car's side went on a clean lap, so the real edge is there or further out)
 * or ASSUMED (placed by steps 3 and 4, and the real edge may be either side
 * of it). It is never an outline of the real circuit; no map data comes from
 * outside the files. */

import { LINE_SPIKE, LINE_STALL } from "@/lib/proctor/lineCheck";
import type { TrackBoundary } from "@/lib/proctor/types";

/** Half a car's width, metres: ASSUMED, the same for every car (GT3 cars are
 *  about 2.0 m wide, GT4 1.9 m, an MX-5 1.7 m). */
export const CAR_HALF_WIDTH_M = 1.0;
/** How far one lap may reach past the next furthest lap, metres. */
export const REACH_STEP_M = 1.5;
/** How far the stored boundary may reach past these laps' coverage, metres. */
export const BOUNDARY_STEP_M = 1.5;
/** An edge this close to the coverage counts as reached, metres. */
export const REACHED_M = 0.35;
/** Positions are stored as float32: about 0.4 m north-south and 0.7 m
 *  east-west at these latitudes. The coverage is allowed this much. */
const QUANT_M = 0.2;
/** A lap position further than this from the laps' middle line is a GPS
 *  dropout, not a line. */
const FAR_M = 40;
/** The laps' middle line is smoothed over LINE_SMOOTH_M before its normals
 *  are read. */
const LINE_SMOOTH_M = 12;
/** The covered road is smooth over ENVELOPE_M (step 1). */
const ENVELOPE_M = 12;

/** The road's width where the laps don't show it, metres: ASSUMED, the same
 *  for every track. Where the coverage is wider, the coverage wins. */
export const ROAD_WIDTH_M = 12;
/** Step 3: the line's curvature is read smoothed over TOUCH_SMOOTH_M. A bend
 *  gentler than TOUCH_FLOOR of the lap's usual bend (its 90th percentile)
 *  has no apex; two peaks of one bend that never ease below DIP of the
 *  smaller are one apex. A bend's turn-in and track-out are where it eases
 *  below OUT_FRAC of its apex into at least OUT_MIN_M of quiet; of two
 *  contacts on one edge closer than TOUCH_GAP_M, the weaker goes. */
const TOUCH_SMOOTH_M = 8;
const TOUCH_FLOOR = 0.25;
const DIP = 0.7;
const OUT_FRAC = 0.1;
const OUT_MIN_M = 20;
const TOUCH_GAP_M = 12;
/** Step 4: the line is running straight where it bends less than QUIET of
 *  the lap's usual bend; an edge run straight on out of a contact stops
 *  where it would put the road more than FIT_M across where the car went. */
const QUIET = 0.2;
const FIT_M = 0.5;
/** Step 4: between two contacts on the same edge the line turns less than
 *  STRAIGHT_DEG, so the edge is taken as straight between them. The road's
 *  middle is then smoothed over about MIDDLE_SMOOTH_M with the contacts and
 *  the coverage held. */
const STRAIGHT_DEG = 12;
const MIDDLE_SMOOTH_M = 8;

const M_PER_DEG = 111320;

export interface RoadLap {
  lat_gps: number[];
  lon_gps: number[];
  /** lineCheck's codes: a point it moved (a spike put back, a spin joined)
   *  is not where the car was, so the road is not built from it. */
  line_faults?: number[];
}

export interface Road {
  /** Grid points: the laps' own grid (LapDistPct). */
  n: number;
  /** Map-frame metres (east, north) of `origin`. */
  leftX: number[];
  leftY: number[];
  rightX: number[];
  rightY: number[];
  centreX: number[];
  centreY: number[];
  /** Metres between the edges. */
  width: number[];
  /** The edge sits on what a clean lap's car covered (within REACHED_M). */
  reachedLeft: boolean[];
  reachedRight: boolean[];
  /** Clean laps the road was built from. */
  laps: number;
  /** Grid points where the stored boundary widened it (step 2). */
  fromBoundary: number;
  /** Where the line is taken to touch an edge (step 3). */
  contacts: number;
  /** Middle width, metres, and the share of each edge reached. */
  medianWidth: number;
  reachedShare: number;
  /** The laps' middle line round the lap, metres: the length of the line
   *  driven, a little shorter than the track's own length. */
  lengthM: number;
}

/** A place where the line is taken to touch an edge: grid point, side. */
export interface Contact {
  i: number;
  left: boolean;
  strength: number;
}

/** The road under a session's clean laps, in the map's frame (metres east and
 *  north of `origin`), or null when there is nothing to build it from. */
export function buildRoad(
  laps: RoadLap[],
  origin: { lat: number; lon: number },
  boundary: TrackBoundary | null = null,
): Road | null {
  const n = laps.length ? laps[0].lat_gps.length : 0;
  const use = laps.filter((l) => l.lat_gps.length === n && l.lon_gps.length === n);
  if (n < 50 || use.length === 0) return null;
  const kx = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);

  // Every lap in metres; a dropout (0, 0 or not finite) is a gap.
  const X: number[][] = [];
  const Y: number[][] = [];
  for (const l of use) {
    const x = new Array<number>(n);
    const y = new Array<number>(n);
    const moved = l.line_faults?.length === n ? l.line_faults : null;
    for (let i = 0; i < n; i++) {
      const la = l.lat_gps[i];
      const lo = l.lon_gps[i];
      const ok =
        Number.isFinite(la) &&
        Number.isFinite(lo) &&
        la !== 0 &&
        lo !== 0 &&
        !(moved && (moved[i] === LINE_SPIKE || moved[i] === LINE_STALL));
      x[i] = ok ? (lo - origin.lon) * kx : NaN;
      y[i] = ok ? (la - origin.lat) * M_PER_DEG : NaN;
    }
    X.push(x);
    Y.push(y);
  }

  // The laps' middle line, smoothed; its normal points left of travel.
  const mx = new Array<number>(n);
  const my = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    mx[i] = median(X.map((x) => x[i]));
    my[i] = median(Y.map((y) => y[i]));
  }
  if (mx.filter(Number.isFinite).length < n * 0.95) return null;
  const step0 = meanStep(mx, my);
  if (!(step0 > 0)) return null;
  const ax = fillGaps(gaussRing(mx, LINE_SMOOTH_M / step0));
  const ay = fillGaps(gaussRing(my, LINE_SMOOTH_M / step0));
  const nx = new Array<number>(n);
  const ny = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const tx = ax[(i + 1) % n] - ax[(i - 1 + n) % n];
    const ty = ay[(i + 1) % n] - ay[(i - 1 + n) % n];
    const len = Math.hypot(tx, ty) || 1;
    nx[i] = -ty / len;
    ny[i] = tx / len;
  }
  const ds = meanStep(ax, ay);
  const lengthM = ds * n;

  // 1. Coverage: each side's reach, a lap at most REACH_STEP_M past the next.
  const hi = new Array<number>(n).fill(NaN);
  const lo = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const o: number[] = [];
    for (let k = 0; k < X.length; k++) {
      const v = (X[k][i] - ax[i]) * nx[i] + (Y[k][i] - ay[i]) * ny[i];
      if (Number.isFinite(v) && Math.abs(v) <= FAR_M) o.push(v);
    }
    if (o.length === 0) continue;
    o.sort((a, b) => a - b);
    const m = o.length;
    hi[i] = m > 1 ? Math.min(o[m - 1], o[m - 2] + REACH_STEP_M) : o[0];
    lo[i] = m > 1 ? Math.max(o[0], o[1] - REACH_STEP_M) : o[0];
  }
  if (hi.filter(Number.isFinite).length < n * 0.95) return null;
  const sig = Math.max(0.5, 4 / ds);
  const covL = fillGaps(gaussRing(hi, sig)).map((v) => v + CAR_HALF_WIDTH_M - QUANT_M);
  const covR = fillGaps(gaussRing(lo, sig)).map((v) => v - CAR_HALF_WIDTH_M + QUANT_M);

  // 2. Other sessions, where they agree with this one.
  let fromBoundary = 0;
  if (boundary && boundary.left_m.length === n && boundary.centre_x_m.length === n) {
    const side = (off: (number | null)[]) => {
      const out = new Array<number>(n).fill(NaN);
      const bkx = M_PER_DEG * Math.cos((boundary.origin.lat * Math.PI) / 180);
      for (let i = 0; i < n; i++) {
        const v = off[i];
        if (v == null) continue;
        // Boundary frame -> GPS -> this frame.
        const bx = boundary.centre_x_m[i] + v * boundary.normal_x[i];
        const by = boundary.centre_y_m[i] + v * boundary.normal_y[i];
        const lat = boundary.origin.lat + by / M_PER_DEG;
        const lon = boundary.origin.lon + bx / bkx;
        const x = (lon - origin.lon) * kx;
        const y = (lat - origin.lat) * M_PER_DEG;
        out[i] = (x - ax[i]) * nx[i] + (y - ay[i]) * ny[i];
      }
      return medianRing(out, Math.max(1, Math.round(12 / ds)));
    };
    // The boundary is where cars were (their reference point) while the sim
    // said they were on the track, so their side reached one half-width
    // further, as here.
    const el = side(boundary.left_m).map((v) => v + CAR_HALF_WIDTH_M - QUANT_M);
    const er = side(boundary.right_m).map((v) => v - CAR_HALF_WIDTH_M + QUANT_M);
    // How much further they reached, where that is at most BOUNDARY_STEP_M;
    // then the median over 12 m, so it counts only along a stretch where
    // most points agree (one point's yes or no is not a stretch of road).
    const k = Math.max(1, Math.round(12 / ds));
    const moreL = medianRing(
      el.map((v, i) => (Number.isFinite(v) && v > covL[i] && v < covL[i] + BOUNDARY_STEP_M ? v - covL[i] : 0)),
      k,
    );
    const moreR = medianRing(
      er.map((v, i) => (Number.isFinite(v) && v < covR[i] && v > covR[i] - BOUNDARY_STEP_M ? covR[i] - v : 0)),
      k,
    );
    for (let i = 0; i < n; i++) {
      let used = false;
      if (moreL[i] > 0) {
        covL[i] += moreL[i];
        used = true;
      }
      if (moreR[i] > 0) {
        covR[i] -= moreR[i];
        used = true;
      }
      if (used) fromBoundary++;
    }
  }

  // The covered road: the smallest curve outside every lap's reach that is
  // smooth over ENVELOPE_M. What the cars reached is kept for "reached".
  const reachL = covL.slice();
  const reachR = covR.slice();
  const lamE = (ENVELOPE_M / ds) ** 4;
  const envL = smoothHeld(reachL, reachL, reachL.map((v) => v + FAR_M), lamE);
  const envR = smoothHeld(reachR, reachR.map((v) => v - FAR_M), reachR, lamE);

  // 3. Where the line meets an edge, from its own curvature.
  const contacts = touches(ax, ay, ds);

  // 4. The road.
  const { m, width } = placeMiddle(ax, ay, nx, ny, envL, envR, contacts, ROAD_WIDTH_M, ds);

  const leftX = new Array<number>(n);
  const leftY = new Array<number>(n);
  const rightX = new Array<number>(n);
  const rightY = new Array<number>(n);
  const centreX = new Array<number>(n);
  const centreY = new Array<number>(n);
  const reachedLeft = new Array<boolean>(n);
  const reachedRight = new Array<boolean>(n);
  for (let i = 0; i < n; i++) {
    // The coverage is held exactly; smoothing never pulls an edge inside it.
    const l = Math.max(m[i] + width[i] / 2, envL[i]);
    const r = Math.min(m[i] - width[i] / 2, envR[i]);
    width[i] = l - r;
    leftX[i] = ax[i] + l * nx[i];
    leftY[i] = ay[i] + l * ny[i];
    rightX[i] = ax[i] + r * nx[i];
    rightY[i] = ay[i] + r * ny[i];
    centreX[i] = (leftX[i] + rightX[i]) / 2;
    centreY[i] = (leftY[i] + rightY[i]) / 2;
    reachedLeft[i] = l - reachL[i] < REACHED_M;
    reachedRight[i] = reachR[i] - r < REACHED_M;
  }
  const reached = reachedLeft.filter(Boolean).length + reachedRight.filter(Boolean).length;
  return {
    n,
    leftX,
    leftY,
    rightX,
    rightY,
    centreX,
    centreY,
    width,
    reachedLeft,
    reachedRight,
    laps: use.length,
    fromBoundary,
    contacts: contacts.length,
    medianWidth: median(width),
    reachedShare: reached / (2 * n),
    lengthM,
  };
}

/** Step 3: where the line is taken to touch an edge, read from the
 *  curvature of the laps' middle line (left-positive). Each bend's apex is
 *  where the line bends most, against the inside edge; its turn-in and
 *  track-out are where the bend fades out (below OUT_FRAC of the apex's
 *  curvature) into a stretch at least OUT_MIN_M long, against the outside.
 *  A bend that runs straight into the next one has no contact between. */
export function touches(ax: number[], ay: number[], ds: number): Contact[] {
  const n = ax.length;
  const k = gaussRing(curvature(ax, ay, ds), TOUCH_SMOOTH_M / ds);
  const mags = k.map(Math.abs).sort((a, b) => a - b);
  const usual = mags[Math.floor(0.9 * (n - 1))];
  if (!(usual > 0)) return [];
  const at = (i: number) => k[((i % n) + n) % n];
  // Apexes: peaks of |k| at least TOUCH_FLOOR of the lap's usual bend; two
  // peaks of one bend count once unless it eases to DIP of the smaller
  // between them (a double apex).
  let apexes: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = Math.abs(k[i]);
    if (v < TOUCH_FLOOR * usual) continue;
    const p = at(i - 1);
    const q = at(i + 1);
    if (Math.sign(p) === Math.sign(k[i]) && Math.sign(q) === Math.sign(k[i]) && v >= Math.abs(p) && v > Math.abs(q)) {
      apexes.push(i);
    }
  }
  for (let changed = true; changed && apexes.length > 1; ) {
    changed = false;
    for (let a = 0; a < apexes.length; a++) {
      const i = apexes[a];
      const j = apexes[(a + 1) % apexes.length];
      if (Math.sign(k[i]) !== Math.sign(k[j])) continue;
      const span = (j - i + n) % n;
      const small = Math.min(Math.abs(k[i]), Math.abs(k[j]));
      let dip = Infinity;
      for (let g = 1; g < span; g++) {
        const v = at(i + g);
        dip = Math.sign(v) === Math.sign(k[i]) ? Math.min(dip, Math.abs(v)) : -1;
        if (dip < 0) break;
      }
      if (dip >= 0 && dip > DIP * small) {
        const drop = Math.abs(k[i]) < Math.abs(k[j]) ? i : j;
        apexes = apexes.filter((x) => x !== drop);
        changed = true;
        break;
      }
    }
  }
  const found: Contact[] = [];
  const outMin = Math.max(1, Math.round(OUT_MIN_M / ds));
  for (const i of apexes) {
    const left = k[i] > 0;
    const peak = Math.abs(k[i]);
    found.push({ i, left, strength: Math.min(1, peak / usual) });
    // Out of the bend either way: where it fades below OUT_FRAC of the apex,
    // if a quiet stretch follows.
    for (const dir of [-1, 1]) {
      let g = 1;
      while (g < n && Math.sign(at(i + dir * g)) === Math.sign(k[i]) && Math.abs(at(i + dir * g)) >= OUT_FRAC * peak) g++;
      let quiet = 0;
      while (quiet < outMin && Math.abs(at(i + dir * (g + quiet))) < OUT_FRAC * peak) quiet++;
      if (quiet < outMin) continue;
      found.push({ i: (((i + dir * g) % n) + n) % n, left: !left, strength: 0.5 * Math.min(1, peak / usual) });
    }
  }
  found.sort((a, b) => a.i - b.i);
  // Of two contacts on one edge too close to both be right, keep the stronger.
  let out = found;
  const gap = Math.max(1, Math.round(TOUCH_GAP_M / ds));
  for (let changed = true; changed && out.length > 1; ) {
    changed = false;
    for (let a = 0; a < out.length; a++) {
      const c = out[a];
      const d = out[(a + 1) % out.length];
      if (c === d || c.left !== d.left || (d.i - c.i + n) % n >= gap) continue;
      const drop = c.strength < d.strength ? c : d;
      out = out.filter((x) => x !== drop);
      changed = true;
      break;
    }
  }
  return out;
}

/** Step 4: the road's middle, as an offset along the laps' middle line's
 *  normals (left-positive), and its width at each grid point. */
export function placeMiddle(
  ax: number[],
  ay: number[],
  nx: number[],
  ny: number[],
  covL: number[],
  covR: number[],
  contacts: Contact[],
  w: number,
  ds: number,
): { m: number[]; width: number[] } {
  const n = covL.length;
  // Never narrower than the coverage. The middle must keep both edges
  // outside it: lo <= m <= hi.
  const width = covL.map((v, i) => Math.max(w, v - covR[i]));
  const lo = covL.map((v, i) => v - width[i] / 2);
  const hi = covR.map((v, i) => v + width[i] / 2);
  const lam = (MIDDLE_SMOOTH_M / ds) ** 4;
  if (contacts.length < 2) return { m: smoothHeld(lo.map((v, i) => (v + hi[i]) / 2), lo, hi, lam), width };

  // Start the loop at a change of side, so no run of one side is cut in two.
  const kap = gaussRing(curvature(ax, ay, ds), TOUCH_SMOOTH_M / ds);
  const usual = [...kap].map(Math.abs).sort((p, q) => p - q)[Math.floor(0.9 * (n - 1))];
  const K = contacts.length;
  const k0 = Math.max(0, contacts.findIndex((c, k) => c.left !== contacts[(k - 1 + K) % K].left));
  const cs = contacts.map((_, k) => contacts[(k0 + k) % K]);
  const heading = (i: number) =>
    Math.atan2(ay[(i + 1) % n] - ay[(i - 1 + n) % n], ax[(i + 1) % n] - ax[(i - 1 + n) % n]);
  // How much the line turns from i to j, every degree counted whichever way.
  const turned = (i: number, j: number) => {
    let total = 0;
    const span = (j - i + n) % n;
    for (let g = 0; g < span; g++) {
      let t = heading((i + g + 1) % n) - heading((i + g) % n);
      while (t > Math.PI) t -= 2 * Math.PI;
      while (t < -Math.PI) t += 2 * Math.PI;
      total += Math.abs(t);
    }
    return total;
  };
  // Runs of contacts on one edge with the line turning less than
  // STRAIGHT_DEG from the first to the last: that edge runs straight along
  // them, however far the line drifts off it in between.
  const runs: Contact[][] = [];
  for (const c of cs) {
    const run = runs[runs.length - 1];
    if (run && run[0].left === c.left && turned(run[0].i, c.i) < (STRAIGHT_DEG * Math.PI) / 180) run.push(c);
    else runs.push([c]);
  }
  const m0 = new Array<number>(n).fill(NaN);
  const reach = Math.max(1, Math.round(TOUCH_GAP_M / ds));
  for (const run of runs) {
    if (run.length < 2) continue;
    const left = run[0].left;
    const first = run[0].i;
    const span = (run[run.length - 1].i - first + n) % n;
    // The edge is the outer side of where the car's side went along the run,
    // seen from the straight between its ends (a contact can be placed a
    // few metres off, so the run is read a little past both ends).
    const j1 = (first + span) % n;
    const ux0 = ax[j1] - ax[first];
    const uy0 = ay[j1] - ay[first];
    const len = Math.hypot(ux0, uy0);
    if (!(len > 0)) continue;
    const ux = ux0 / len;
    const uy = uy0 / len;
    const vx = left ? -uy : uy;
    const vy = left ? ux : -ux;
    const cov = left ? covL : covR;
    const pts: [number, number][] = [];
    for (let g = -reach; g <= span + reach; g++) {
      const j = (((first + g) % n) + n) % n;
      const px = ax[j] + cov[j] * nx[j] - ax[first];
      const py = ay[j] + cov[j] * ny[j] - ay[first];
      pts.push([px * ux + py * uy, px * vx + py * vy]);
    }
    const hull = upperHull(pts);
    for (let g = 0; g <= span; g++) {
      const j = (first + g) % n;
      const qx = ax[j] - ax[first];
      const qy = ay[j] - ay[first];
      const t = qx * ux + qy * uy;
      const h = hullAt(hull, t) - (qx * vx + qy * vy);
      const e = h * (vx * nx[j] + vy * ny[j]);
      m0[j] = left ? e - width[j] / 2 : e + width[j] / 2;
    }
  }
  // Between runs: from a contact on one edge to one on the other.
  const anchor = (c: Contact) => (Number.isFinite(m0[c.i]) ? m0[c.i] : c.left ? lo[c.i] : hi[c.i]);
  const side = (c: Contact): [number, number] => {
    const e = c.left ? covL[c.i] : covR[c.i];
    return [ax[c.i] + e * nx[c.i], ay[c.i] + e * ny[c.i]];
  };
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const a = run[run.length - 1];
    const b = runs[(r + 1) % runs.length][0];
    const span = (b.i - a.i + n) % n || n;
    const ma = anchor(a);
    const mb = anchor(b);
    // On a straight (the line turning less than STRAIGHT_DEG), the road is
    // a straight band w wide with one edge on each contact, wherever the
    // line wanders across it in between.
    let band: { lx: number; ly: number; rx: number; ry: number; dx: number; dy: number } | null = null;
    if (a.left !== b.left && turned(a.i, b.i) < (STRAIGHT_DEG * Math.PI) / 180) {
      const [px, py] = side(a);
      const [qx, qy] = side(b);
      const len = Math.hypot(qx - px, qy - py);
      if (len > w) {
        const th = Math.atan2(qy - py, qx - px) + (a.left ? 1 : -1) * Math.asin(w / len);
        const [lx, ly, rx, ry] = a.left ? [px, py, qx, qy] : [qx, qy, px, py];
        band = { lx, ly, rx, ry, dx: Math.cos(th), dy: Math.sin(th) };
      }
    }
    // Otherwise: where the line runs straight on out of a contact (or into
    // one), the edge it touched runs straight on along it; through the bend
    // between, the middle moves across the line in an S, level at each end
    // (the line runs along the edge it touches).
    const along = (c: Contact, j: number) => {
      // The edge through the car's side at contact c, along the line there.
      const [px, py] = side(c);
      const h = heading(c.i);
      const dx = Math.cos(h);
      const dy = Math.sin(h);
      const across = dx * ny[j] - dy * nx[j];
      if (Math.abs(across) < 0.5) return NaN;
      const e = -(dx * (ay[j] - py) - dy * (ax[j] - px)) / across;
      return c.left ? e - width[j] / 2 : e + width[j] / 2;
    };
    // Straight on while the line runs straight and the road so placed
    // still holds where the car went.
    const straightOn = (c: Contact, g: number) => {
      const j = (a.i + g) % n;
      const v = along(c, j);
      return Math.abs(kap[j]) < QUIET * usual && v >= lo[j] - FIT_M && v <= hi[j] + FIT_M;
    };
    let q1 = 0;
    let q2 = span;
    if (!band) {
      while (q1 < span && straightOn(a, q1)) q1++;
      while (q2 > q1 && straightOn(b, q2)) q2--;
    }
    const ea = q1 > 0 ? along(a, (a.i + q1) % n) : ma;
    const eb = q2 < span ? along(b, (a.i + q2) % n) : mb;
    for (let g = 0; g <= span; g++) {
      const j = (a.i + g) % n;
      if (Number.isFinite(m0[j])) continue;
      const across = band ? band.dx * ny[j] - band.dy * nx[j] : 0;
      if (band && Math.abs(across) > 0.5) {
        // Where this cross-section meets each edge of the band.
        const eL = -(band.dx * (ay[j] - band.ly) - band.dy * (ax[j] - band.lx)) / across;
        const eR = -(band.dx * (ay[j] - band.ry) - band.dy * (ax[j] - band.rx)) / across;
        m0[j] = (eL + eR) / 2;
        continue;
      }
      const v = g < q1 ? along(a, j) : g > q2 ? along(b, j) : NaN;
      if (Number.isFinite(v)) {
        m0[j] = v;
        continue;
      }
      const from = Number.isFinite(ea) ? ea : ma;
      const to = Number.isFinite(eb) ? eb : mb;
      const u = q2 > q1 ? (g - q1) / (q2 - q1) : g / span;
      const uu = Math.min(1, Math.max(0, u));
      m0[j] = from + (to - from) * uu * uu * (3 - 2 * uu);
    }
  }
  return { m: smoothHeld(m0, lo, hi, lam), width };
}

/** The upper convex hull of points (t, h), by t. */
function upperHull(pts: [number, number][]): [number, number][] {
  const p = pts.slice().sort((a, b) => a[0] - b[0]);
  const hull: [number, number][] = [];
  for (const q of p) {
    while (hull.length >= 2) {
      const [x1, y1] = hull[hull.length - 2];
      const [x2, y2] = hull[hull.length - 1];
      if ((x2 - x1) * (q[1] - y1) - (y2 - y1) * (q[0] - x1) >= 0) hull.pop();
      else break;
    }
    hull.push(q);
  }
  return hull;
}

/** A hull's height at t, held level past its ends. */
function hullAt(hull: [number, number][], t: number): number {
  if (t <= hull[0][0]) return hull[0][1];
  for (let k = 1; k < hull.length; k++) {
    const [x1, y1] = hull[k - 1];
    const [x2, y2] = hull[k];
    if (t <= x2) return x2 > x1 ? y1 + ((y2 - y1) * (t - x1)) / (x2 - x1) : y2;
  }
  return hull[hull.length - 1][1];
}

/** A smooth curve close to `target` and inside [lo, hi]: least squares with
 *  a second-difference penalty (weight `lam`) round the loop, solved exactly
 *  for the bounds. A point outside its range is held at the bound and the
 *  curve solved again; a held point whose bound no longer pushes it (the fit
 *  would rather move it back inside) is let go. */
function smoothHeld(target: number[], lo: number[], hi: number[], lam: number): number[] {
  const n = target.length;
  const pad = Math.min(n, 64);
  const T = n + 2 * pad;
  const at = (t: number) => (((t - pad) % n) + n) % n;
  const B = 2;
  const W = B + 1;
  const base = new Float64Array(T * W);
  for (let t = 0; t < T; t++) base[t * W] += 1;
  for (let t = 1; t + 1 < T; t++) {
    const js = [t - 1, t, t + 1];
    const cs = [1, -2, 1];
    for (let p = 0; p < 3; p++) {
      for (let q = p; q < 3; q++) base[js[p] * W + (q - p)] += lam * cs[p] * cs[q];
    }
  }
  const HOLD = 1e6;
  // +1 held at hi, -1 held at lo, 0 free.
  const held = new Int8Array(n);
  const tried = new Set<string>();
  let x: Float64Array = new Float64Array(T);
  for (let pass = 0; pass < 60; pass++) {
    const A = base.slice();
    const rhs = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      const i = at(t);
      rhs[t] = target[i];
      if (!held[i]) continue;
      A[t * W] += HOLD;
      rhs[t] += HOLD * (held[i] > 0 ? hi[i] : lo[i]);
    }
    x = bandSolve(A, rhs, T, B);
    let changed = false;
    for (let i = 0; i < n; i++) {
      const t = pad + i;
      const v = x[t];
      if (!held[i]) {
        if (v > hi[i] + 1e-6) held[i] = 1;
        else if (v < lo[i] - 1e-6) held[i] = -1;
        else continue;
        changed = true;
        continue;
      }
      // The fit's slope here without the hold.
      let g = base[t * W] * v - target[i];
      for (let d = 1; d <= B; d++) {
        if (t + d < T) g += base[t * W + d] * x[t + d];
        if (t - d >= 0) g += base[(t - d) * W + d] * x[t - d];
      }
      if (held[i] > 0 ? g > 1e-9 : g < -1e-9) {
        held[i] = 0;
        changed = true;
      }
    }
    if (!changed) break;
    const key = held.join("");
    if (tried.has(key)) break;
    tried.add(key);
  }
  return Array.from({ length: n }, (_, i) => Math.min(hi[i], Math.max(lo[i], x[pad + i])));
}

/** Banded Cholesky for a symmetric positive-definite system: `A` holds the
 *  upper band row by row, A[u*(B+1)+d] = A(u, u+d). */
export function bandSolve(A: Float64Array, b: Float64Array, N: number, B: number): Float64Array {
  const W = B + 1;
  const L = A.slice();
  for (let j = 0; j < N; j++) {
    let s = L[j * W];
    for (let k = Math.max(0, j - B); k < j; k++) s -= L[k * W + (j - k)] ** 2;
    const d = Math.sqrt(s);
    L[j * W] = d;
    for (let i = j + 1; i <= Math.min(N - 1, j + B); i++) {
      let v = L[j * W + (i - j)];
      for (let k = Math.max(0, i - B); k < j; k++) v -= L[k * W + (j - k)] * L[k * W + (i - k)];
      L[j * W + (i - j)] = v / d;
    }
  }
  const y = new Float64Array(N);
  for (let j = 0; j < N; j++) {
    let v = b[j];
    for (let k = Math.max(0, j - B); k < j; k++) v -= L[k * W + (j - k)] * y[k];
    y[j] = v / L[j * W];
  }
  const x = new Float64Array(N);
  for (let j = N - 1; j >= 0; j--) {
    let v = y[j];
    for (let i = j + 1; i <= Math.min(N - 1, j + B); i++) v -= L[j * W + (i - j)] * x[i];
    x[j] = v / L[j * W];
  }
  return x;
}

/** Curvature of a closed line, 1/m, left-positive. */
function curvature(ax: number[], ay: number[], ds: number): number[] {
  const n = ax.length;
  const kap = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    const dx = (ax[b] - ax[a]) / (2 * ds);
    const dy = (ay[b] - ay[a]) / (2 * ds);
    const ddx = (ax[b] - 2 * ax[i] + ax[a]) / ds ** 2;
    const ddy = (ay[b] - 2 * ay[i] + ay[a]) / ds ** 2;
    const v = Math.hypot(dx, dy);
    kap[i] = v > 0 ? (dx * ddy - dy * ddx) / v ** 3 : 0;
  }
  return kap;
}

// ─── helpers ────────────────────────────────────────────────────────────────

function median(v: number[]): number {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

function meanStep(x: number[], y: number[]): number {
  const n = x.length;
  let sum = 0;
  let k = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(x[(i + 1) % n] - x[i], y[(i + 1) % n] - y[i]);
    if (Number.isFinite(d)) {
      sum += d;
      k++;
    }
  }
  return k ? sum / k : NaN;
}

/** A Gaussian along the loop, sigma in grid points; gaps are skipped and the
 *  weights renormalised, so a gap is bridged by its neighbours. */
export function gaussRing(v: number[], sigma: number): number[] {
  const n = v.length;
  const k = Math.max(1, Math.ceil(3 * sigma));
  const w: number[] = [];
  for (let j = -k; j <= k; j++) w.push(Math.exp(-0.5 * (j / sigma) ** 2));
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let t = 0;
    for (let j = -k; j <= k; j++) {
      const x = v[(((i + j) % n) + n) % n];
      if (!Number.isFinite(x)) continue;
      s += w[j + k] * x;
      t += w[j + k];
    }
    out[i] = t > 0 ? s / t : NaN;
  }
  return out;
}

function medianRing(v: number[], k: number): number[] {
  const n = v.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const w: number[] = [];
    for (let j = -k; j <= k; j++) w.push(v[(((i + j) % n) + n) % n]);
    out[i] = Number.isFinite(v[i]) ? median(w) : NaN;
  }
  return out;
}

/** Gaps filled straight across, round the loop. */
function fillGaps(v: number[]): number[] {
  const n = v.length;
  const ok = v.map(Number.isFinite);
  const first = ok.indexOf(true);
  if (first < 0) return v.slice();
  const out = v.slice();
  let prev = first;
  for (let s = 1; s <= n; s++) {
    const i = (first + s) % n;
    if (!ok[i]) continue;
    const gap = (i - prev + n) % n || n;
    for (let g = 1; g < gap; g++) {
      const f = g / gap;
      out[(prev + g) % n] = v[prev] + f * (v[i] - v[prev]);
    }
    prev = i;
  }
  return out;
}
