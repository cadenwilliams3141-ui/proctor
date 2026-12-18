"""Lap segmentation, validity flags, and fixed-grid resampling."""

from __future__ import annotations

import numpy as np

GRID_POINTS = 1000

# The sim forces Brake=1.0 with BrakeRaw=0 whenever the car is stopped
# (stationary auto-brake). Any Brake-vs-BrakeRaw comparison must exclude
# ticks at or below this speed or it reports false hardware faults at
# every race start.
STATIONARY_SPEED_MPS = 5.0

# A valid lap whose resampled speed profile deviates from the session median
# profile by more than this fraction (RMS, relative to the median profile's
# mean speed) is flagged anomalous. Self-referential threshold — no physics.
ANOMALY_RMS_FRACTION = 0.15

# Fewer valid laps than this and a median profile is not meaningful, so
# profile-based anomaly detection is skipped (incidents still flag).
MIN_LAPS_FOR_PROFILE = 4


def moving_mask(speed: np.ndarray) -> np.ndarray:
    """Boolean mask of ticks where the car is genuinely moving."""
    return speed > STATIONARY_SPEED_MPS


def contiguous_runs(values: np.ndarray) -> list[tuple[int, int, int]]:
    """Split an int array into contiguous runs → [(value, start, end_exclusive)]."""
    if len(values) == 0:
        return []
    bounds = np.flatnonzero(np.diff(values)) + 1
    starts = np.concatenate(([0], bounds))
    ends = np.concatenate((bounds, [len(values)]))
    return [(int(values[s]), int(s), int(e)) for s, e in zip(starts, ends)]


# Channels that stay float64 on the grid. Every other channel is float32, which
# is plenty for a speed or a pedal. A latitude is not: a float32 near 34 degrees
# can only step by 3.8e-6 degrees, which is 0.42 m north-south, and a longitude
# past +/-64 degrees steps by 0.70 m east-west at Long Beach and Road Atlanta.
# Until 2026-12-11 every lap's line was rounded to that, and the "metres nearer
# the inside" the Line tab reports were sitting on the rounding.
FULL_PRECISION_CHANNELS = frozenset({"lat_gps", "lon_gps"})


def position_fix(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """Ticks with a position. Until the car has a fix (in the pits at the start
    of a session) the sim writes latitude and longitude as exactly 0, which is
    a point in the Gulf of Guinea, not a place the car was."""
    lat = np.asarray(lat, dtype=np.float64)
    lon = np.asarray(lon, dtype=np.float64)
    return np.isfinite(lat) & np.isfinite(lon) & ~((lat == 0.0) & (lon == 0.0))


def resample_to_grid(dist_pct: np.ndarray, channels: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Resample per-tick channels onto the fixed GRID_POINTS distance grid.

    dist_pct is forced monotonic (cumulative max) to survive tick jitter.
    Outside the driven range np.interp holds edge values; laps that only
    cover part of the track are marked invalid upstream, so edge-fill is
    display-safe.

    Latitude and longitude are read only from ticks with a fix
    (position_fix). Blended in, the zeros before the first fix drew Miami's
    out lap in from 148 km a grid point away (2026-12-17); left out, the grid
    holds the first real position instead, which the web reads as not driven
    (web/lib/proctor/lineCheck.ts). With no fix at all the zeros stand.
    """
    grid = (np.arange(GRID_POINTS, dtype=np.float64) + 0.5) / GRID_POINTS
    d = np.maximum.accumulate(np.asarray(dist_pct, dtype=np.float64))
    out: dict[str, np.ndarray] = {
        "grid_pct": grid.astype(np.float32),
    }
    fix = None
    if "lat_gps" in channels and "lon_gps" in channels:
        fix = position_fix(channels["lat_gps"], channels["lon_gps"])
        if fix.all() or not fix.any():
            fix = None
    for name, values in channels.items():
        v = np.asarray(values, dtype=np.float64)
        if fix is not None and name in ("lat_gps", "lon_gps"):
            resampled = np.interp(grid, d[fix], v[fix])
        else:
            resampled = np.interp(grid, d, v)
        out[name] = resampled if name in FULL_PRECISION_CHANNELS else resampled.astype(np.float32)
    return out


def grid_clock(dist_pct: np.ndarray, tick_rate: int) -> np.ndarray:
    """When the car crossed each grid point, in seconds from grid point 0.

    Ticks are 1/tick_rate apart, so tick i came i/tick_rate after the lap's
    first; each grid point's crossing is read between the two ticks either side
    of it, on the same monotonic distance every other grid channel is resampled
    over. Counted from grid point 0 rather than from the line, so that the next
    lap's grid point 0 falls lap_time_s on: the convention the web's delta uses
    (web/lib/proctor/ledger.ts).

    This is the lap's own clock, measured. The alternative, integrating 1/speed
    across the grid, has to assume how far apart grid points are, and the same
    distance for every lap; a lap that ran wide was billed as if it had not.

    dist_pct is the lap counter's run of ticks, or, where the line was found
    at both ends, the lap as the line bounds it (line_to_line: one tick
    either side, unwrapped to just under 0 and just over 1). Read that way
    grid point 0 and the last grid point are timed between ticks even when
    the run's first tick is already past grid point 0.
    """
    grid = (np.arange(GRID_POINTS, dtype=np.float64) + 0.5) / GRID_POINTS
    d = np.maximum.accumulate(np.asarray(dist_pct, dtype=np.float64))
    at = np.interp(grid, d, np.arange(len(d), dtype=np.float64) / tick_rate)
    return at - at[0]


# Where the car was, grid point by grid point (2026-12-15).
#
# The sim says, every tick, what is under the car's reference point:
# PlayerTrackSurface (irsdk_TrkLoc: -1 not in world, 0 off track, 1 in the pit
# stall, 2 approaching the pits, 3 on track) and PlayerTrackSurfaceMaterial
# (irsdk_TrkSurf: 9-10 paint, 11-14 kerb, ...). Each grid point gets one code:
# the most telling surface any tick in its slice of the lap was on, in this
# order. Off the track outranks a kerb, a kerb the paint, the paint the road.
#
# The reference point is the middle of the car, so these say where the car's
# MIDDLE was: on the paint means the white line ran under the middle of the
# car, which puts that line exactly there. A kerb under one side's wheels only
# is not in here: the middle was still on the road.
SURFACE_NONE = 0   # no reading: pits, not in the world, or no channel
SURFACE_ROAD = 1
SURFACE_PAINT = 2
SURFACE_KERB = 3
SURFACE_OFF = 4

_TRKLOC_OFF = 0
_TRKLOC_ON = 3


def grid_surface(
    dist_pct: np.ndarray,
    track_surface: np.ndarray,
    material: np.ndarray | None = None,
) -> np.ndarray:
    """One surface code per grid point (SURFACE_*), int8.

    A grid point's slice of the lap is [k/n, (k+1)/n), the grid point at its
    middle; a slice no tick fell in (a fast car on a short slice) takes the
    tick nearest its middle. Without the material channel, on track is road:
    the paint and the kerbs cannot be told from it.
    """
    n = GRID_POINTS
    d = np.maximum.accumulate(np.asarray(dist_pct, dtype=np.float64))
    loc = np.rint(np.asarray(track_surface, dtype=np.float64)).astype(np.int64)
    codes = np.zeros(loc.size, dtype=np.int8)
    on = loc == _TRKLOC_ON
    codes[on] = SURFACE_ROAD
    if material is not None and len(material) == loc.size:
        mat = np.rint(np.asarray(material, dtype=np.float64)).astype(np.int64)
        codes[on & (mat >= 9) & (mat <= 10)] = SURFACE_PAINT
        codes[on & (mat >= 11) & (mat <= 14)] = SURFACE_KERB
    codes[loc == _TRKLOC_OFF] = SURFACE_OFF

    out = np.zeros(n, dtype=np.int8)
    if d.size == 0:
        return out
    idx = np.clip(np.floor(d * n).astype(np.int64), 0, n - 1)
    np.maximum.at(out, idx, codes)
    hit = np.zeros(n, dtype=bool)
    hit[idx] = True
    if not hit.all():
        centre = (np.arange(n, dtype=np.float64) + 0.5) / n
        empty = np.flatnonzero(~hit)
        j = np.clip(np.searchsorted(d, centre[empty]), 1, d.size - 1) if d.size > 1 else np.zeros(empty.size, dtype=np.int64)
        if d.size > 1:
            left_nearer = (centre[empty] - d[j - 1]) <= (d[j] - centre[empty])
            j = np.where(left_nearer, j - 1, j)
        out[empty] = codes[j]
    return out


# Wheel slip and ride height on the grid (2026-12-18, the Analysis page).
#
# A grid point's value is the most telling one any tick in its slice of the lap
# had, the same rule grid_surface uses: a lockup that lasted three ticks must
# not be averaged away by the ticks either side of it. For slip that is the
# value furthest from zero (sign kept: below zero the wheels turned slower than
# the car travelled, above it faster); for ride height, the lowest the car got.
#
# Missing stays missing. A tick that is NaN (the car all but stopped, where a
# slip ratio means nothing) is skipped; a slice whose ticks were all NaN is NaN.
# A slice no tick fell in at all (a fast car on a short slice) takes the tick
# nearest its middle, as grid_surface does.


def _grid_reduce(dist_pct: np.ndarray, values: np.ndarray, pick: str) -> np.ndarray:
    n = GRID_POINTS
    d = np.maximum.accumulate(np.asarray(dist_pct, dtype=np.float64))
    v = np.asarray(values, dtype=np.float64)
    out = np.full(n, np.nan)
    if d.size == 0:
        return out.astype(np.float32)
    idx = np.clip(np.floor(d * n).astype(np.int64), 0, n - 1)
    if pick == "least":
        np.fmin.at(out, idx, v)
    else:
        hi = np.full(n, np.nan)
        lo = np.full(n, np.nan)
        np.fmax.at(hi, idx, v)
        np.fmin.at(lo, idx, v)
        # fmax/fmin skip NaN, so hi and lo are NaN together (a slice of NaN
        # ticks) or finite together.
        out = np.where(np.abs(np.nan_to_num(lo)) > np.abs(np.nan_to_num(hi)), lo, hi)
    hit = np.zeros(n, dtype=bool)
    hit[idx] = True
    if not hit.all():
        centre = (np.arange(n, dtype=np.float64) + 0.5) / n
        empty = np.flatnonzero(~hit)
        if d.size > 1:
            j = np.clip(np.searchsorted(d, centre[empty]), 1, d.size - 1)
            left_nearer = (centre[empty] - d[j - 1]) <= (d[j] - centre[empty])
            j = np.where(left_nearer, j - 1, j)
        else:
            j = np.zeros(empty.size, dtype=np.int64)
        out[empty] = v[j]
    return out.astype(np.float32)


def grid_peak(dist_pct: np.ndarray, values: np.ndarray) -> np.ndarray:
    """Per grid point, the value furthest from zero in its slice, sign kept."""
    return _grid_reduce(dist_pct, values, "peak")


def grid_least(dist_pct: np.ndarray, values: np.ndarray) -> np.ndarray:
    """Per grid point, the smallest value in its slice."""
    return _grid_reduce(dist_pct, values, "least")


def axle_slip(ground: np.ndarray, left: np.ndarray, right: np.ndarray) -> np.ndarray:
    """Per tick, how far the axle's wheels turned from the car's own speed:
    wheel speed / ground speed - 1, taking whichever wheel of the two was
    further from zero. NaN where the car was all but stopped
    (STATIONARY_SPEED_MPS): a ratio over a crawl is noise, and a parked car's
    zeroed wheels would read as a lockup.

    It includes what the corner itself does to the wheels: in a turn the
    outside wheel travels further than the inside one, so a few percent either
    way is the geometry, not the tire letting go."""
    g = np.asarray(ground, dtype=np.float64)
    moving = moving_mask(g)
    safe = np.where(moving, g, 1.0)
    sl = np.asarray(left, dtype=np.float64) / safe - 1.0
    sr = np.asarray(right, dtype=np.float64) / safe - 1.0
    out = np.where(np.abs(sl) >= np.abs(sr), sl, sr)
    return np.where(moving, out, np.nan)


def grid_wheels(dist_pct: np.ndarray, raw: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """The optional grid channels read from the wheels and the suspension:

    slip_front, slip_rear   axle_slip, the slice's value furthest from zero
                            (always: wheel speeds are core channels)
    ride_front, ride_rear   the axle's ride height (mean of its two corners),
                            the lowest in the slice, metres; only when the file
                            carries both corners' ride height for that axle
    """
    out = {
        "slip_front": grid_peak(dist_pct, axle_slip(raw["speed"], raw["lf_speed"], raw["rf_speed"])),
        "slip_rear": grid_peak(dist_pct, axle_slip(raw["speed"], raw["lr_speed"], raw["rr_speed"])),
    }
    for axle, (l, r) in {"front": ("lf_ride", "rf_ride"), "rear": ("lr_ride", "rr_ride")}.items():
        if l in raw and r in raw:
            mean = (np.asarray(raw[l], dtype=np.float64) + np.asarray(raw[r], dtype=np.float64)) / 2
            out[f"ride_{axle}"] = grid_least(dist_pct, mean)
    return out


# How far either side of a lap counter's change to look for the line itself.
# The counter can turn over a tick or two after the car crossed; a tenth of a
# second covers that and is still nothing like a lap.
LINE_SEARCH_S = 0.1
# No car laps any track in under four seconds, so no car covers more than a
# quarter of a lap in a second. A bigger step across the line was the car
# being moved there (a reset, a tow), not driven.
MAX_LAPS_PER_S = 0.25


def _line_reach(tick_rate: int) -> int:
    return max(1, round(LINE_SEARCH_S * tick_rate))


def _line_near(
    dist_pct: np.ndarray, at: int, lo: int, hi: int, tick_rate: int
) -> tuple[int, float] | None:
    """(k, f): the car crossed the line f of the way from tick k-1 to tick k.

    The line is where LapDistPct turns over from just under 1 to just over 0.
    From p at one tick to q at the next the car covered (1 - p) + q of a lap,
    and at a steady pace reached the line (1 - p) / ((1 - p) + q) of the way
    across. A tick is a sixtieth of a second: the pace barely changes in it.

    Only a crossing within LINE_SEARCH_S of tick `at` is read, between ticks
    lo and hi (end exclusive: one session's), and only if it is the only one
    there. None when there is none, more than one, or a step across the line
    that no car could drive in one tick.
    """
    if not tick_rate:
        return None
    reach = _line_reach(tick_rate)
    k_lo, k_hi = max(lo + 1, at - reach), min(hi - 1, at + reach)
    if k_hi < k_lo:
        return None
    before = np.asarray(dist_pct[k_lo - 1:k_hi], dtype=np.float64)
    after = np.asarray(dist_pct[k_lo:k_hi + 1], dtype=np.float64)
    step = after + 1.0 - before
    wraps = np.flatnonzero(
        (after < before) & (step > 0.0) & (step <= MAX_LAPS_PER_S / tick_rate)
    )
    if wraps.size != 1:
        return None
    i = int(wraps[0])
    return k_lo + i, float(np.clip((1.0 - before[i]) / step[i], 0.0, 1.0))


def line_crossing(
    dist_pct: np.ndarray, at: int, lo: int, hi: int, tick_rate: int
) -> float | None:
    """When the car crossed the line near tick `at`, in ticks: between two of
    them, read as _line_near says. None if it cannot be read there."""
    near = _line_near(dist_pct, at, lo, hi, tick_rate)
    return None if near is None else near[0] - 1 + near[1]


def line_to_line(
    dist_pct: np.ndarray, a: int, b: int, lo: int, hi: int, tick_rate: int
) -> tuple[float, np.ndarray] | None:
    """The lap counter's run [a, b) timed at the line.

    Returns the ticks from the crossing near a to the crossing near b, and the
    lap's distance from the last tick short of the first crossing to the first
    tick past the second, unwrapped to run from just under 0 to just over 1:
    the lap as the line bounds it, wherever the counter turned over.

    None unless the line is found once at each end, and for a run too short
    for its two ends to be told apart (a reset's one-tick run). The lap is
    then timed by its ticks, as before.
    """
    if b - a <= 2 * _line_reach(tick_rate):
        return None
    start = _line_near(dist_pct, a, lo, hi, tick_rate)
    end = _line_near(dist_pct, b, lo, hi, tick_rate)
    if start is None or end is None:
        return None
    (k_start, f_start), (k_end, f_end) = start, end
    dist = np.array(dist_pct[k_start - 1:k_end + 1], dtype=np.float64)
    dist[0] -= 1.0   # short of the line the lap starts at
    dist[-1] += 1.0  # past the line it ends at
    return (k_end + f_end) - (k_start + f_start), dist


def anomalous_by_profile(grid_speeds: dict[int, np.ndarray]) -> set[int]:
    """Lap numbers whose grid speed deviates from the median profile.

    grid_speeds: lap_number -> resampled speed array (valid laps only).
    """
    if len(grid_speeds) < MIN_LAPS_FOR_PROFILE:
        return set()
    stack = np.stack(list(grid_speeds.values()))
    median_profile = np.median(stack, axis=0)
    scale = float(np.mean(median_profile))
    if scale <= 0:
        return set()
    flagged = set()
    for lap_number, speed in grid_speeds.items():
        rms = float(np.sqrt(np.mean((speed - median_profile) ** 2)))
        if rms / scale > ANOMALY_RMS_FRACTION:
            flagged.add(lap_number)
    return flagged
