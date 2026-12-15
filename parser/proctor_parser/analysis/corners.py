"""Corner detection from a reference lap's grid speed (shared helper).

Observes where the fastest lap's speed dips into a prominent local minimum and
walks back out to the flanking straights. Self-referential: these are the
corners *this* driver's reference lap carved this session — not the track's
surveyed corners. No METRIC_KEY; this module is imported by the grid metrics,
not registered as one.

Speed finds the corners. Two more of the same lap's channels, when given, make
the answer better (2026-12-15):
  - its line (GPS): a corner ends where that line runs straight again, not
    where speed has climbed back to 90% of the next straight's. After a slow
    corner onto a long straight the speed rule ran hundreds of metres down the
    straight (Road Atlanta's T7 to 0.69 of the lap, Miami's T4-T8 over 1.2 km),
    so "exit speed" was read near top speed and the corner's time was mostly
    straight.
  - its throttle: a dip the car braked hard into and drove out of flat out is a
    corner even where the next corner comes before speed has risen much. Road
    Atlanta's T1 rose 2.8 m/s before the braking for T3, under the 3 m/s noise
    floor, so T1 to T5 were one 770 m corner.
  - both together: a bend the lap lifted through without a dip deep enough to
    see is a corner too ("kind": "lift", _lift_corners). Road America's
    Carousel, on half throttle for 250 m while speed rose, was in no corner
    once corners ended where the line straightens, and its time went to the
    straights.

Corners that straddle the 0/1 start-finish boundary are not detected in v1: the
grid is treated as an open interval, so a dip wrapping the line is missed rather
than guessed.

Given the lap's GPS as well, each corner also reports the RADIUS and TURN
DIRECTION of the line the driver actually drove through it — again their own
line, not the track's surveyed radius.
"""

from __future__ import annotations

import numpy as np

SMOOTH_WINDOW = 15         # bins (~1.5% of track) for the moving-average pass
MIN_PROMINENCE_MS = 3.0    # a dip shallower than this against its flanks is noise
MERGE_DISTANCE_BINS = 25   # minima nearer than this collapse to their deepest
RECOVERY_FRACTION = 0.90   # corner ends where speed climbs back to 90% of a flank,
MIN_RECOVERED_SHARE = 0.5  # and no sooner than half the speed it lost has come back

# A dip the car slowed into by MIN_PROMINENCE_MS needs only this much rise after
# it, when the reference lap was flat out on the way out of it: full throttle
# held for FULL_RUN_BINS grid points (about 30 m on a 4 km lap). Full is
# FULL_THROTTLE of the lap's own highest throttle, so a pedal that tops out
# short of 1.0 still reads as flat out; a lap whose throttle never passed
# MIN_TOP_THROTTLE is not read at all.
MIN_RISE_MS = 1.0
FULL_THROTTLE = 0.95
FULL_RUN_BINS = 8
MIN_TOP_THROTTLE = 0.5

# A bend the reference lap lifted through without slowing into a dip deep
# enough to see (MIN_PROMINENCE_MS) is a corner too (_lift_corners): Road
# America's Carousel, on half throttle for 250 m while speed rose; Mugello's
# first Arrabbiata, 2.5 m/s off. A bend is the line tighter than BEND_RADIUS_M
# for STRAIGHT_RUN_M or more; a lift is the throttle under full for LIFT_MIN_M
# or more, in the bend or within LIFT_LEAD_M before it.
BEND_RADIUS_M = 250.0
LIFT_MIN_M = 15.0
LIFT_LEAD_M = 60.0

# The line is out of the corner where it has run this straight for this far:
# a radius of STRAIGHT_RADIUS_M or more, or a quarter of the corner's own
# tightest curvature for a sweeper gentler than that, for STRAIGHT_RUN_M.
STRAIGHT_RADIUS_M = 250.0
STRAIGHT_RUN_M = 40.0
EXIT_CHORD_M = 20.0
APEX_NEIGHBOURHOOD_BINS = 10

# Degrees of latitude per metre is ~constant; longitude shrinks by cos(lat).
# Same local equirectangular projection track_map writes as x_m/y_m — the two
# must agree, because a corner's radius and the map it is drawn on have to be
# the same geometry.
_M_PER_DEG = 111320.0

# Chord lengths the radius is fitted over, in METRES.
#
# Fixed in metres rather than as a fraction of the corner, and deliberately
# short. A corner window here runs from the braking point to where speed
# recovers on the exit, so it is far longer than the curved part — fitting a
# circle across the whole of it fits one through two straights and the bend
# between them, which is not the corner's radius. These stay inside the bend at
# any radius a real circuit has.
FIT_CHORDS_M = (12.0, 20.0, 30.0, 45.0)

# Beyond this the fit has not found a corner. An apex is the slowest point of a
# speed dip, which on a long sweeper can sit on road that is very nearly
# straight; the circle through three points there has a radius in the tens of
# thousands of metres. That is not a corner radius, so it is reported as None
# rather than printed as a measurement.
MAX_PLAUSIBLE_RADIUS_M = 1500.0


def _smooth(y: np.ndarray, window: int) -> np.ndarray:
    """Centered moving average, edge-padded so the ends are not pulled inward."""
    n = len(y)
    if window <= 1 or window >= n:
        return np.asarray(y, dtype=np.float64)
    pad_l = window // 2
    pad_r = window - 1 - pad_l
    padded = np.pad(np.asarray(y, dtype=np.float64), (pad_l, pad_r), mode="edge")
    cumsum = np.cumsum(np.insert(padded, 0, 0.0))
    return (cumsum[window:] - cumsum[:-window]) / window


def _local_minima(s: np.ndarray) -> np.ndarray:
    """Interior local-minimum indices, tolerant of flat valley floors.

    A minimum is a descent followed by an ascent with any run of equal values
    (a plateau) allowed between them; for a flat floor the run's centre bin is
    reported. A perfectly constant profile has no minima.
    """
    if len(s) < 3:
        return np.empty(0, dtype=np.int64)
    sign = np.sign(np.diff(s))
    nz_pos = np.flatnonzero(sign != 0)
    if nz_pos.size < 2:
        return np.empty(0, dtype=np.int64)
    nz_sign = sign[nz_pos]
    turns = np.flatnonzero((nz_sign[:-1] < 0) & (nz_sign[1:] > 0))
    # Floor bins span [last-descent+1 .. first-ascent]; take the run's centre.
    lo = nz_pos[turns] + 1
    hi = nz_pos[turns + 1]
    return ((lo + hi) // 2).astype(np.int64)


def _sides(s: np.ndarray, m: int) -> tuple[float, float, int]:
    """The drop into the dip at `m` and the rise out of it, each against the
    col on its side (see _prominence), and the grid point where the rise ends:
    the first after `m` lower than it, or the lap's end."""
    v = s[m]
    below_l = np.flatnonzero(s[:m] < v)
    left = s[below_l[-1] + 1:m + 1] if below_l.size else s[:m + 1]
    below_r = np.flatnonzero(s[m + 1:] < v)
    stop = m + 1 + int(below_r[0]) if below_r.size else len(s)
    right = s[m:stop]
    return float(left.max() - v), float(right.max() - v), stop


def _flat_out(throttle: np.ndarray, full: float, lo: int, hi: int) -> bool:
    """Whether the throttle was held at `full` or more for FULL_RUN_BINS grid
    points in a row somewhere in [lo, hi)."""
    run = 0
    for v in throttle[lo:hi]:
        run = run + 1 if v >= full else 0
        if run >= FULL_RUN_BINS:
            return True
    return False


def _is_corner(s: np.ndarray, m: int, throttle: np.ndarray | None, full: float = FULL_THROTTLE) -> bool:
    """A dip is a corner when it is deep against the ground either side of it
    (_prominence), or when the car slowed hard into it and then drove out of it
    flat out, however soon the next corner's braking began: Road Atlanta's T1."""
    drop, rise, stop = _sides(s, m)
    if min(drop, rise) >= MIN_PROMINENCE_MS:
        return True
    if throttle is None or drop < MIN_PROMINENCE_MS or rise < MIN_RISE_MS:
        return False
    return _flat_out(throttle, full, m, stop)


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """First and last index (both inclusive) of each run of True in `mask`."""
    edges = np.diff(np.concatenate(([0], mask.astype(np.int8), [0])))
    return list(zip(np.flatnonzero(edges == 1).tolist(), (np.flatnonzero(edges == -1) - 1).tolist()))


def _lift_corners(
    x: np.ndarray,
    y: np.ndarray,
    spacing: float,
    throttle: np.ndarray,
    full: float,
    taken: list[tuple[int, int]],
) -> list[tuple[int, int, int, int | None]]:
    """(start, apex, end, follows) of each bend the throttle was lifted for,
    outside the corners in `taken` (each an inclusive start and end). `follows`
    is the index in `taken` of a corner that ends where this bend's free part
    begins (the line was still turning when that corner ended by speed), else
    None.

    A bend is where the line is tighter than BEND_RADIUS_M for STRAIGHT_RUN_M
    or more; a straight shorter than that between two bends joins them, as
    _line_straightens reads a corner's exit, so an S lifted through is one
    corner. It counts when the throttle was under `full` for LIFT_MIN_M or more
    inside it, or within LIFT_LEAD_M before it, and came back up before the
    next corner began: a lift that runs on into a corner is that corner's
    lift-off for its brakes. Road Atlanta's esses, taken flat with the lift for
    T6 at their end, are not a corner; with a lift to half throttle in the
    middle, on another day, they are.

    The corner runs from the lift or the turn, whichever came first, to where
    the line is straight again. Its apex is where the line is tightest: through
    a bend taken on part throttle the speed may rise all the way, so the
    slowest point would be wherever the bend began.
    """
    n = len(x)
    h = max(2, round(EXIT_CHORD_M / spacing))
    run = max(2, round(STRAIGHT_RUN_M / spacing))
    lead = round(LIFT_LEAD_M / spacing)
    shortest = max(2, round(LIFT_MIN_M / spacing))

    kappa = np.zeros(n)
    for i in range(n):
        k = _signed_curvature(x, y, i, h)
        kappa[i] = abs(k) if k is not None else 0.0
    curved = kappa >= 1.0 / BEND_RADIUS_M
    for a, b in _runs(~curved):
        if a > 0 and b < n - 1 and b - a + 1 < run:
            curved[a:b + 1] = True

    covered = np.zeros(n, dtype=bool)
    owner = np.full(n, -1)
    for j, (s, e) in enumerate(taken):
        covered[max(0, s):min(n, e + 1)] = True
        owner[max(0, s):min(n, e + 1)] = j

    lifts: list[tuple[int, int]] = []
    for u, v in _runs(throttle < full):
        if covered[v] or (v + 1 < n and covered[v + 1]):
            continue  # runs on into a corner: its lift-off
        inside = np.flatnonzero(covered[u:v + 1])
        if inside.size:
            u += int(inside[-1]) + 1  # began in a corner: only the part after it
        lifts.append((u, v))

    found: list[tuple[int, int, int, int | None]] = []
    for a, b in _runs(curved & ~covered):
        if b - a + 1 < run:
            continue
        hits = [
            u for u, v in lifts
            if min(v, b) - max(u, a - lead) + 1 >= shortest and not covered[min(u, a):a].any()
        ]
        if not hits:
            continue
        # From the lift, but no more than LIFT_LEAD_M before the turn: a long
        # coast down the straight before it is not the corner.
        start = max(min(a, min(hits)), a - lead, 0)
        if found:
            start = max(start, found[-1][2] + 1)
        apex = a + int(np.argmax(kappa[a:b + 1]))
        end = b + 1 if b + 1 < n and not covered[b + 1] else b
        follows = int(owner[a - 1]) if a > 0 and covered[a - 1] else None
        found.append((start, apex, end, follows))
    return found


def _prominence(s: np.ndarray, m: int) -> float:
    """How far the dip at `m` sits below the lower of the two cols around it.

    Topographic prominence, turned over for valleys. Walk out from the dip each
    way until the profile drops strictly below it, or the lap ends; the col on
    that side is the fastest point the walk crossed. So a dip is measured
    against the ground the car had to climb back to before it got any slower,
    not against the bump beside it.

    Bounding each side at the neighbouring dip instead (as this did until
    2026-12-14) caps both dips of a chicane at the small bump between them.
    Both fall under the noise floor and the chicane vanishes: Road Atlanta's
    T10 was missing from every session there. Measured this way the deeper dip
    keeps the whole straight as its col and the shallower one, which only
    climbs to the bump, stays a part of it.
    """
    v = s[m]
    below_l = np.flatnonzero(s[:m] < v)
    left = s[below_l[-1] + 1:m + 1] if below_l.size else s[:m + 1]
    below_r = np.flatnonzero(s[m + 1:] < v)
    right = s[m:m + 1 + below_r[0]] if below_r.size else s[m:]
    return float(min(left.max(), right.max()) - v)


def _line_straightens(x: np.ndarray, y: np.ndarray, apex: int, end: int, spacing: float) -> int | None:
    """The first grid point after the apex, up to `end`, where the line has run
    straight for STRAIGHT_RUN_M: the corner is behind the car there. None when
    it does not straighten before `end`, or the line is too short to read.

    "Straight" is a radius of STRAIGHT_RADIUS_M or more, or, for a sweeper
    gentler than that, a quarter of the corner's own tightest curvature near
    its apex. A quick change of direction between the bends of an S is shorter
    than the run, so a complex is not cut between its bends.
    """
    n = len(x)
    if n < 8 or not spacing > 0:
        return None
    h = max(2, round(EXIT_CHORD_M / spacing))
    run = max(2, round(STRAIGHT_RUN_M / spacing))
    near = [
        abs(k)
        for k in (
            _signed_curvature(x, y, i, h)
            for i in range(apex - APEX_NEIGHBOURHOOD_BINS, apex + APEX_NEIGHBOURHOOD_BINS + 1)
        )
        if k is not None
    ]
    peak = max(near) if near else 0.0
    limit = 1.0 / STRAIGHT_RADIUS_M
    if peak > 0:
        limit = min(limit, peak / 4.0)
    straight = 0
    for j in range(apex + 1, end + 1):
        k = _signed_curvature(x, y, j, h)
        if k is not None and abs(k) <= limit:
            straight += 1
            if straight >= run:
                return j - run + 1
        else:
            straight = 0
    return None


def _recovered(apex_speed: float, flank: float) -> float:
    """The speed at which a corner has recovered toward one of its flanks.

    90% of the flank, the rule since v1, except where the apex is already
    above that: through a fast kink that sheds a tenth of its speed or less,
    the corner would end one sample past its apex and its exit speed would be
    read there. So never below the point where half the speed given up has
    come back. The two agree at an apex of 80% of the flank, so only corners
    shallower than that move.
    """
    return max(
        RECOVERY_FRACTION * flank,
        apex_speed + MIN_RECOVERED_SHARE * (flank - apex_speed),
    )


def _project(lat: np.ndarray, lon: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Lat/lon in degrees -> local metres about the lap centroid (x east, y north).

    Rounded to the centimetre, which is exactly what track_map stores as x_m/y_m
    and therefore exactly the line the app draws. The radius reported for a
    corner should be the radius of the line the driver is looking at, so the fit
    runs on the same numbers the map does — and the web app's own fallback fit,
    which only ever sees the stored centreline, lands on the same answer instead
    of one a metre or two away.
    """
    lat = np.asarray(lat, dtype=np.float64)
    lon = np.asarray(lon, dtype=np.float64)
    lat_mean = float(np.mean(lat))
    x = (lon - float(np.mean(lon))) * _M_PER_DEG * np.cos(np.radians(lat_mean))
    y = (lat - lat_mean) * _M_PER_DEG
    return np.round(x, 2), np.round(y, 2)


def _signed_curvature(x: np.ndarray, y: np.ndarray, i: int, h: int) -> float | None:
    """Curvature at bin `i` from three points `h` apart, positive for a left turn.

    Positive is counter-clockwise in the x-east/y-north projection, which is a
    left-hand corner. None where the three points are collinear or coincident.
    """
    n = len(x)
    a, b, c = (i - h) % n, i % n, (i + h) % n

    abx, aby = x[b] - x[a], y[b] - y[a]
    bcx, bcy = x[c] - x[b], y[c] - y[b]
    cax, cay = x[a] - x[c], y[a] - y[c]

    lab = float(np.hypot(abx, aby))
    lbc = float(np.hypot(bcx, bcy))
    lca = float(np.hypot(cax, cay))
    if min(lab, lbc, lca) < 1e-6:
        return None

    # Twice the signed area of the triangle; its sign is the turn direction.
    kappa = 2.0 * (abx * bcy - aby * bcx) / (lab * lbc * lca)
    return float(kappa) if np.isfinite(kappa) else None


def _fit_geometry(x: np.ndarray, y: np.ndarray, apex: int, spacing: float) -> dict:
    """Radius and turn direction at an apex, fitted to the driven line.

    Three points at several chord lengths, then the MEDIAN of their signed
    curvatures. A single triple is at the mercy of GPS jitter — one noisy metre
    across a short chord swings the fitted radius by hundreds of metres — so the
    spread of chords and the median are what make the number stable.

    Both keys are None together: they come from one fit, so if it does not land,
    neither half is claimed.
    """
    unfitted = {"radius_m": None, "dir": None}
    n = len(x)
    if n < 8 or not spacing > 0:
        return unfitted

    max_h = max(2, n // 8)
    offsets = sorted({min(max_h, max(2, round(m / spacing))) for m in FIT_CHORDS_M})

    kappas = [k for k in (_signed_curvature(x, y, apex, h) for h in offsets) if k is not None]
    if not kappas:
        return unfitted

    kappa = float(np.median(kappas))
    if not np.isfinite(kappa) or kappa == 0.0:
        return unfitted

    radius = 1.0 / abs(kappa)
    if radius > MAX_PLAUSIBLE_RADIUS_M:
        return unfitted

    return {"radius_m": round(radius), "dir": "left" if kappa > 0 else "right"}


def detect_corners(
    grid_speed: np.ndarray,
    grid_pct: np.ndarray,
    lat_gps: np.ndarray | None = None,
    lon_gps: np.ndarray | None = None,
    throttle: np.ndarray | None = None,
) -> list[dict]:
    """Detect corners as prominent local minima of the reference grid speed.

    Returns one dict per corner, ordered by track position:
        {"id": 1-based int, "start_pct", "apex_pct", "end_pct", "min_speed_ms"}.
    An empty list is a valid, honest answer (e.g. a constant-speed profile).

    Pass the same lap's `lat_gps`/`lon_gps` grids to also get "radius_m" and
    "dir" per corner, fitted to the line the driver drove, and to end each
    corner where that line runs straight again. "radius_m" and "dir" appear
    ONLY when GPS was supplied — a caller that did not ask for geometry gets no
    geometry, rather than a pair of nulls it has to interpret.

    Pass the same lap's grid `throttle` (0..1) to keep a corner the car braked
    hard into and left flat out, however soon the next one came (_is_corner).

    With both, a bend the lap lifted through without a dip is a corner as well
    (_lift_corners). It carries "kind": "lift", its apex is where the line is
    tightest rather than slowest, and "min_speed_ms" is the slowest speed
    anywhere in it. Every other corner carries no "kind".

    Every module that reads corners passes all of these, so they agree on where
    each corner is.
    """
    speed = np.asarray(grid_speed, dtype=np.float64)
    pct = np.asarray(grid_pct, dtype=np.float64)
    n = len(speed)
    if n < 3:
        return []

    smoothed = _smooth(speed, SMOOTH_WINDOW)
    minima = _local_minima(smoothed)
    if minima.size == 0:
        return []

    # A dip is a corner when it is deep enough against the ground around it
    # (see _prominence for why that is not the bump to the next dip), or the
    # car braked into it and drove out of it flat out (_is_corner).
    pedal = None
    full = FULL_THROTTLE
    if throttle is not None:
        pedal = np.asarray(throttle, dtype=np.float64)
        if len(pedal) != n or not np.isfinite(pedal).all() or pedal.max() < MIN_TOP_THROTTLE:
            pedal = None
        else:
            full = FULL_THROTTLE * float(pedal.max())
    kept = [int(m) for m in minima if _is_corner(smoothed, int(m), pedal, full)]

    if not kept:
        return []

    # Merge apexes closer than MERGE_DISTANCE_BINS, keeping the deepest of each run.
    groups: list[list[int]] = []
    for m in kept:
        if groups and m - groups[-1][-1] < MERGE_DISTANCE_BINS:
            groups[-1].append(m)
        else:
            groups.append([m])
    apexes = [min(group, key=lambda i: smoothed[i]) for group in groups]

    # Geometry is fitted only if this call was given GPS that actually moves —
    # a constant or absent Lat/Lon collapses to a point, which is not a line.
    geo_x = geo_y = None
    spacing = 0.0
    if lat_gps is not None and lon_gps is not None:
        lat = np.asarray(lat_gps, dtype=np.float64)
        lon = np.asarray(lon_gps, dtype=np.float64)
        if len(lat) == n and len(lon) == n and np.isfinite(lat).all() and np.isfinite(lon).all():
            geo_x, geo_y = _project(lat, lon)
            # Mean distance between consecutive samples, around the closed loop.
            steps = np.hypot(np.diff(geo_x, append=geo_x[0]), np.diff(geo_y, append=geo_y[0]))
            spacing = float(np.mean(steps))

    spans: list[tuple[int, int, int, str | None]] = []
    for idx, apex in enumerate(apexes):
        left_bound = apexes[idx - 1] if idx > 0 else 0
        right_bound = apexes[idx + 1] if idx < len(apexes) - 1 else n - 1
        left_peak = float(np.max(smoothed[left_bound:apex])) if apex > left_bound else smoothed[apex]
        right_peak = (
            float(np.max(smoothed[apex + 1:right_bound + 1]))
            if right_bound > apex else smoothed[apex]
        )

        # Walk outward until speed has recovered toward the flank (_recovered);
        # clamp to the neighbouring apex so adjacent corners never overlap.
        floor = float(smoothed[apex])
        left_seg = smoothed[left_bound:apex]
        recovered_l = np.flatnonzero(left_seg >= _recovered(floor, left_peak))
        start = int(left_bound + recovered_l[-1]) if recovered_l.size else int(left_bound)

        right_seg = smoothed[apex + 1:right_bound + 1]
        recovered_r = np.flatnonzero(right_seg >= _recovered(floor, right_peak))
        end = int(apex + 1 + recovered_r[0]) if recovered_r.size else int(right_bound)
        # The corner is over where the line runs straight again, if that comes
        # first: speed goes on climbing down the straight long after.
        if geo_x is not None:
            straight = _line_straightens(geo_x, geo_y, apex, end, spacing)
            if straight is not None:
                end = straight

        spans.append((start, apex, end, None))

    # Bends lifted through, in the stretches no corner above holds. One that
    # carries on a corner's own bend, after that corner ended by speed, is
    # still that corner when it is no longer than the corner itself (Road
    # Atlanta's T1, lifted for the crest at its end): the corner ends where its
    # line straightens. A longer one is a corner of its own.
    if geo_x is not None and pedal is not None:
        taken = [(start, end) for start, _, end, _ in spans]
        lifted = []
        for s, a, e, follows in _lift_corners(geo_x, geo_y, spacing, pedal, full, taken):
            if follows is not None:
                f_start, f_apex, f_end, f_kind = spans[follows]
                if e - f_end <= f_end - f_start:
                    spans[follows] = (f_start, f_apex, e, f_kind)
                    continue
            lifted.append((s, a, e, "lift"))
        spans = sorted(spans + lifted, key=lambda span: span[0])

    corners: list[dict] = []
    for idx, (start, apex, end, kind) in enumerate(spans):
        slowest = float(speed[apex]) if kind is None else float(speed[start:end + 1].min())
        corner = {
            "id": idx + 1,
            "start_pct": round(float(pct[start]), 4),
            "apex_pct": round(float(pct[apex]), 4),
            "end_pct": round(float(pct[end]), 4),
            "min_speed_ms": round(slowest, 3),
        }
        if kind is not None:
            corner["kind"] = kind
        if geo_x is not None:
            # The apex is the slowest point, which is where the line is
            # tightest — the right place to measure the radius. A lift
            # corner's apex is the tightest point itself.
            corner.update(_fit_geometry(geo_x, geo_y, apex, spacing))
        corners.append(corner)
    return corners
