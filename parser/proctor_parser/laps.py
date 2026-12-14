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


def resample_to_grid(dist_pct: np.ndarray, channels: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Resample per-tick channels onto the fixed GRID_POINTS distance grid.

    dist_pct is forced monotonic (cumulative max) to survive tick jitter.
    Outside the driven range np.interp holds edge values; laps that only
    cover part of the track are marked invalid upstream, so edge-fill is
    display-safe.
    """
    grid = (np.arange(GRID_POINTS, dtype=np.float64) + 0.5) / GRID_POINTS
    d = np.maximum.accumulate(np.asarray(dist_pct, dtype=np.float64))
    out: dict[str, np.ndarray] = {
        "grid_pct": grid.astype(np.float32),
    }
    for name, values in channels.items():
        resampled = np.interp(grid, d, np.asarray(values, dtype=np.float64))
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
    """
    grid = (np.arange(GRID_POINTS, dtype=np.float64) + 0.5) / GRID_POINTS
    d = np.maximum.accumulate(np.asarray(dist_pct, dtype=np.float64))
    at = np.interp(grid, d, np.arange(len(d), dtype=np.float64) / tick_rate)
    return at - at[0]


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
