"""Wheel slip and ride height on the grid, and the suspension module.

The suspension channels are optional (session.OPTIONAL_CHANNEL_MAP): every test
here plants them with known values and checks what comes back, and checks that
a file without them parses as before with the payload saying what is absent.
"""

import json

import numpy as np

from proctor_parser import parse_ibt
from proctor_parser.analysis import compute_all, suspension
from proctor_parser.laps import GRID_POINTS, axle_slip, grid_least, grid_peak
from tests.synthetic import build_ibt, make_core_channels

TICKS = 720


def _with_suspension(*, ride: bool = True, defl: bool = True, flip: bool = False):
    """Core channels plus all four corners' shock velocity and, optionally,
    ride height and deflection. Ride height bobs 4 mm about 60 mm at a few
    cycles a lap; the shock velocity is its rate with the sign turned over, so
    a POSITIVE velocity is the corner coming DOWN (bump), unless `flip`."""
    ch = make_core_channels()
    n = len(ch["Lap"])
    t = np.arange(n) / 60.0
    for k, c in enumerate(("LF", "RF", "LR", "RR")):
        w = 2 * np.pi * (1.3 + 0.2 * k)
        height = 0.060 + 0.004 * np.sin(w * t)
        rate = 0.004 * w * np.cos(w * t)  # m/s, d(height)/dt
        ch[f"{c}shockVel"] = rate if flip else -rate
        if ride:
            ch[f"{c}rideHeight"] = height
        if defl:
            ch[f"{c}shockDefl"] = 0.05 - (height - 0.060)
    return ch


def _session(ch):
    return parse_ibt(build_ibt(ch))[0]


# ── Grid helpers ─────────────────────────────────────────────────────────────


def test_grid_peak_keeps_the_value_furthest_from_zero_with_its_sign():
    m = GRID_POINTS * 4
    dist = (np.arange(m) + 0.5) / m
    v = np.zeros(m)
    v[100 * 4 + 1] = -0.4  # a lockup tick among zeros
    v[200 * 4 + 2] = 0.3
    v[200 * 4 + 3] = -0.1
    g = grid_peak(dist, v)
    assert g.dtype == np.float32 and len(g) == GRID_POINTS
    assert g[100] == np.float32(-0.4)
    assert g[200] == np.float32(0.3)
    assert g[99] == 0 and g[101] == 0


def test_grid_least_keeps_the_lowest():
    m = GRID_POINTS * 3
    dist = (np.arange(m) + 0.5) / m
    v = np.full(m, 0.06)
    v[500 * 3 + 1] = 0.041
    assert grid_least(dist, v)[500] == np.float32(0.041)


def test_a_slice_of_nan_ticks_stays_missing_and_an_empty_slice_takes_the_nearest():
    m = GRID_POINTS * 2
    dist = (np.arange(m) + 0.5) / m
    v = np.ones(m)
    v[300 * 2 : 302 * 2] = np.nan
    g = grid_peak(dist, v)
    assert np.isnan(g[300]) and np.isnan(g[301]) and g[302] == 1
    # One tick every 2.5 slices: the empty slices take their nearest tick.
    sparse = np.arange(0.0005, 1.0, 2.5 / GRID_POINTS)
    g = grid_peak(sparse, np.arange(sparse.size, dtype=float))
    assert np.isfinite(g).all()


def test_axle_slip_reads_the_wheel_further_from_the_car_and_skips_a_crawl():
    ground = np.array([50.0, 50.0, 50.0, 3.0])
    left = np.array([50.0, 40.0, 55.0, 0.0])
    right = np.array([50.0, 49.0, 50.0, 0.0])
    s = axle_slip(ground, left, right)
    assert s[0] == 0
    assert np.isclose(s[1], -0.2)  # the left wheel, 20% slow: a lockup's shape
    assert np.isclose(s[2], 0.1)
    assert np.isnan(s[3])  # under 5 m/s: no ratio, never a lockup


# ── Through the parser ───────────────────────────────────────────────────────


def test_every_lap_carries_wheel_slip_and_it_finds_a_planted_lockup():
    ch = make_core_channels()
    lap, start = 2, 2 * TICKS + 300
    ch["LFspeed"] = ch["LFspeed"].copy()
    ch["LFspeed"][start : start + 6] = ch["Speed"][start : start + 6] * 0.6
    s = _session(ch)
    for l in s.laps:
        assert len(l.grid["slip_front"]) == GRID_POINTS
        assert len(l.grid["slip_rear"]) == GRID_POINTS
        assert "ride_front" not in l.grid  # no ride-height channel: absent, never 0
    two = next(l for l in s.laps if l.lap_number == lap)
    assert np.nanmin(two.grid["slip_front"]) < -0.39
    assert np.nanmax(np.abs(two.grid["slip_rear"])) < 1e-6
    # The out lap's stationary start is missing, not a lockup.
    out = next(l for l in s.laps if l.is_out_lap)
    assert np.isnan(out.grid["slip_front"]).any()


def test_ride_height_on_the_grid_is_the_axle_mean_at_its_lowest():
    s = _session(_with_suspension())
    l = next(l for l in s.laps if l.is_valid)
    assert len(l.grid["ride_front"]) == GRID_POINTS
    assert 0.0555 < float(np.min(l.grid["ride_front"])) < 0.0605
    assert float(np.max(l.grid["ride_rear"])) <= 0.0641


# ── The module ───────────────────────────────────────────────────────────────


def test_without_the_channels_it_says_so():
    p = suspension.compute(_session(make_core_channels()))
    assert p["insufficient_data"] is True
    assert "LFshockVel" in p["absent_channels"] and "RRrideHeight" in p["absent_channels"]
    json.dumps(p)


def test_dampers_spread_and_which_way_is_bump_read_from_the_file():
    p = suspension.compute(_session(_with_suspension()))
    json.dumps(p)
    assert p["dampers_available"] is True and p["absent_channels"] == []
    lf = p["dampers"]["lf"]
    assert len(lf["share_pct"]) == int(2 * p["range_mm_s"] / p["bin_mm_s"])
    assert abs(sum(lf["share_pct"]) + lf["below_pct"] + lf["above_pct"] - 100) < 0.05
    # A sine's velocity is symmetric: about half each way, median near zero.
    assert 45 < lf["positive_pct"] < 55 and abs(lf["p50_mm_s"]) < 3
    # Peak |v| = 4 mm * w ≈ 33 mm/s at 1.3 Hz: inside ±40, nothing past ±200.
    assert 25 < lf["p95_mm_s"] < 40 and lf["above_pct"] == 0
    # Positive velocity was planted as the corner coming down.
    assert lf["bump_sign"] == 1 and lf["sign_r"] < -0.95
    assert lf["bump_pct"] == lf["positive_pct"]


def test_a_file_signed_the_other_way_round_is_read_the_other_way_round():
    p = suspension.compute(_session(_with_suspension(flip=True)))
    assert p["dampers"]["rr"]["bump_sign"] == -1
    assert p["dampers"]["rr"]["bump_pct"] == p["dampers"]["rr"]["negative_pct"]


def test_without_ride_height_the_sides_are_not_named():
    p = suspension.compute(_session(_with_suspension(ride=False)))
    lf = p["dampers"]["lf"]
    assert lf["available"] is True and lf["bump_sign"] is None and "bump_pct" not in lf
    assert p["ride_height"]["front"]["available"] is False
    assert "LFrideHeight" in p["ride_height"]["front"]["reason"]


def test_ride_height_per_lap_in_millimetres():
    p = suspension.compute(_session(_with_suspension()))
    rows = p["ride_height"]["rear"]["per_lap"]
    assert [r["lap"] for r in rows] == p["laps"]
    for r in rows:
        assert 55.9 < r["lowest_mm"] <= r["median_mm"] < 64.1


def test_registered_and_serialisable_through_compute_all():
    out = compute_all(_session(_with_suspension()))
    assert "suspension" in out and "error" not in out["suspension"]
    json.dumps(out["suspension"])
