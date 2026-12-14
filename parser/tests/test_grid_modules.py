"""Tests for the grid-based analysis modules: corners, delta_time,
input_overlay, corner_sections.

Inputs are built from the synthetic .ibt helper. The default synthetic profile
is constant-speed, so corner detection legitimately finds zero corners there —
every payload must stay well-formed and JSON-serializable in that case too.
"""

import json

import numpy as np
import pytest

from proctor_parser import parse_ibt
from proctor_parser.analysis import corner_sections, delta_time, input_overlay
from proctor_parser.analysis.corners import detect_corners
from tests.synthetic import build_ibt, make_core_channels

GRID_N = 1000


def _synthetic_session():
    sessions = parse_ibt(build_ibt(make_core_channels(slow_lap=3, incident_lap=5)))
    assert len(sessions) == 1
    return sessions[0]


def _dip_profile(depth_min=20.0, base=50.0, center=0.5, half=0.08):
    """Constant `base` m/s with one smooth cosine dip down to `depth_min`."""
    pct = (np.arange(GRID_N) + 0.5) / GRID_N
    speed = np.full(GRID_N, base)
    region = np.abs(pct - center) < half
    x = (pct[region] - center) / half            # -1..1 across the dip
    bump = 0.5 * (1.0 + np.cos(np.pi * x))        # 1 at centre, 0 at edges
    speed[region] = base - (base - depth_min) * bump
    return speed.astype(np.float32), pct.astype(np.float32)


# --------------------------------------------------------------------------- #
# corner detection
# --------------------------------------------------------------------------- #

def test_detect_corners_finds_clear_dip():
    speed, pct = _dip_profile(depth_min=20.0)
    corners = detect_corners(speed, pct)
    assert len(corners) >= 1
    corner = corners[0]
    assert corner["start_pct"] < corner["apex_pct"] < corner["end_pct"]
    assert corner["min_speed_ms"] == pytest.approx(20.0, abs=2.0)
    assert corner["apex_pct"] == pytest.approx(0.5, abs=0.05)
    assert corner["id"] == 1


def test_detect_corners_constant_speed_is_empty():
    speed = np.full(GRID_N, 50.0, dtype=np.float32)
    pct = ((np.arange(GRID_N) + 0.5) / GRID_N).astype(np.float32)
    assert detect_corners(speed, pct) == []


def _knots(points):
    """Grid speed through (pct, m/s) knots, straight lines between them."""
    pct = (np.arange(GRID_N) + 0.5) / GRID_N
    xs, ys = zip(*points)
    return np.interp(pct, xs, ys).astype(np.float32), pct.astype(np.float32)


def test_detect_corners_keeps_a_chicane_whose_two_dips_sit_either_side_of_a_small_bump():
    """The two dips of one chicane must not cancel each other out.

    Each dip used to be measured against the bump between them, so both fell
    under the noise floor and the chicane vanished: Road Atlanta's T10 was
    missing from every session there. The deeper dip is now measured against
    the straights, the ground the car had to climb back to before it got any
    slower, and the shallower one stays a part of it.
    """
    speed, pct = _knots([
        (0.0, 60.0), (0.30, 60.0),
        (0.39, 33.0),   # the first dip, the deeper
        (0.42, 35.0),   # the bump between
        (0.45, 33.6),   # the second dip
        (0.58, 60.0), (1.0, 60.0),
    ])
    corners = detect_corners(speed, pct)
    assert len(corners) == 1
    chicane = corners[0]
    assert chicane["apex_pct"] == pytest.approx(0.39, abs=0.01)
    # One corner over both dips: from the braking for the first to the exit of the second.
    assert chicane["start_pct"] < 0.36
    assert chicane["end_pct"] > 0.47


def test_detect_corners_gives_a_fast_corner_an_exit():
    """A corner that sheds a tenth of its speed or less still has an exit.

    A corner ends where speed climbs back to 90% of the flank. Through a fast
    kink the apex is already above that, so the corner used to end one sample
    past its apex and its exit speed was read there. It now ends no earlier
    than where half of the speed it gave up has come back.
    """
    speed, pct = _knots([
        (0.0, 60.0), (0.20, 60.0),
        (0.25, 55.0),   # a fast kink, 5 m/s down
        (0.32, 59.5),   # back up before the next corner's braking
        (0.40, 25.0),   # a slow corner
        (0.55, 60.0), (1.0, 60.0),
    ])
    corners = detect_corners(speed, pct)
    assert len(corners) == 2
    kink = corners[0]
    assert kink["apex_pct"] == pytest.approx(0.25, abs=0.01)
    # Half of the ~4.5 m/s it lost toward the bump is back by about 0.285.
    assert 0.27 <= kink["end_pct"] < 0.32


def _same_speed_slower_clock(session, speed=None, slower=1.02):
    """The reference lap and one other valid lap, driven at the SAME speed at
    every grid point, the other taking `slower` times as long everywhere: the
    path it drove was longer. Integrating 1/speed sees no difference at all;
    the laps' own clocks see all of it. Returns (reference, other)."""
    valid = sorted(
        (lap for lap in session.laps if lap.is_valid and not lap.is_anomalous),
        key=lambda lap: lap.lap_time_s,
    )
    ref, other = valid[0], valid[1]
    if speed is not None:
        ref.grid["speed"] = speed.copy()
    other.grid["speed"] = ref.grid["speed"].copy()
    clock = np.linspace(0.0, ref.lap_time_s, GRID_N, endpoint=False) + 0.006
    clock -= clock[0]
    ref.grid["elapsed_s"] = clock
    other.grid["elapsed_s"] = clock * slower
    other.lap_time_s = ref.lap_time_s * slower
    return ref, other


def test_delta_time_reads_each_laps_own_clock():
    session = _synthetic_session()
    ref, other = _same_speed_slower_clock(session)

    lap = delta_time.compute(session)["laps"][str(other.lap_number)]
    assert lap["final_delta_s"] == pytest.approx(0.02 * ref.lap_time_s, abs=1e-3)
    assert lap["delta_curve_s"][500] == pytest.approx(
        0.02 * ref.grid["elapsed_s"][500], abs=1e-3
    )


def test_corner_sections_read_each_laps_own_clock():
    session = _synthetic_session()
    speed, _ = _dip_profile(depth_min=20.0)
    ref, other = _same_speed_slower_clock(session, speed=speed)

    payload = corner_sections.compute(session)
    corner = payload["corners"][0]
    deltas = payload["per_lap"][str(other.lap_number)][str(corner["id"])]
    i0 = int(np.flatnonzero(ref.grid["grid_pct"] >= corner["start_pct"])[0])
    i1 = int(np.flatnonzero(ref.grid["grid_pct"] <= corner["end_pct"])[-1])
    spent = ref.grid["elapsed_s"][i1 + 1] - ref.grid["elapsed_s"][i0]
    assert sum(deltas) == pytest.approx(0.02 * spent, abs=2e-3)
    assert all(d > 0 for d in deltas)


# --------------------------------------------------------------------------- #
# corner geometry — radius and turn direction of the driven line
# --------------------------------------------------------------------------- #

def _circuit_gps(pct, arcs, track_m=4000.0, lat0=33.0, lon0=-84.0):
    """Lat/Lon for a path that is straight except for the given arcs.

    Each arc is (center_pct, half_width_pct, radius_m, +1 left / -1 right).
    Curvature is integrated to a heading and then to a position, so the arcs
    come out at exactly the radius asked for — which is what makes the fitted
    radius checkable against a known answer.
    """
    n = len(pct)
    ds = track_m / n
    kappa = np.zeros(n)
    for center, half, radius, sign in arcs:
        kappa[np.abs(pct - center) < half] = sign / radius

    theta = np.cumsum(kappa * ds)
    x = np.cumsum(np.cos(theta) * ds)
    y = np.cumsum(np.sin(theta) * ds)
    lat = lat0 + y / 111320.0
    lon = lon0 + x / (111320.0 * np.cos(np.radians(lat0)))
    return lat, lon


def test_corner_geometry_fits_a_known_radius_and_direction():
    speed, pct = _dip_profile(depth_min=20.0, center=0.5, half=0.08)
    # The ARC is narrower than the speed dip on purpose: a corner window runs
    # from the braking point to where speed recovers, so it spills onto the
    # straights either side. The fit has to stay inside the bend anyway.
    lat, lon = _circuit_gps(pct, arcs=[(0.5, 0.03, 180.0, +1)])

    corner = detect_corners(speed, pct, lat, lon)[0]
    assert corner["radius_m"] == pytest.approx(180, rel=0.05)
    assert corner["dir"] == "left"


def test_corner_geometry_reads_a_right_hander_as_right():
    speed, pct = _dip_profile(depth_min=18.0, center=0.5, half=0.08)
    lat, lon = _circuit_gps(pct, arcs=[(0.5, 0.03, 95.0, -1)])

    corner = detect_corners(speed, pct, lat, lon)[0]
    assert corner["radius_m"] == pytest.approx(95, rel=0.05)
    assert corner["dir"] == "right"


def test_corner_geometry_absent_when_no_gps_is_supplied():
    speed, pct = _dip_profile(depth_min=20.0)
    corner = detect_corners(speed, pct)[0]
    # Not null — ABSENT. A caller that did not ask for geometry is not handed a
    # pair of nulls it has to interpret.
    assert "radius_m" not in corner
    assert "dir" not in corner


def test_corner_geometry_is_null_when_the_apex_sits_on_a_straight():
    """A speed dip on straight road is not a corner, and says so."""
    speed, pct = _dip_profile(depth_min=20.0, center=0.5, half=0.08)
    lat, lon = _circuit_gps(pct, arcs=[])  # dead straight throughout

    corner = detect_corners(speed, pct, lat, lon)[0]
    assert corner["radius_m"] is None
    assert corner["dir"] is None


def test_corner_geometry_rejects_an_implausible_radius():
    """Beyond the plausibility cap the fit reports nothing, not a huge number."""
    speed, pct = _dip_profile(depth_min=20.0, center=0.5, half=0.08)
    lat, lon = _circuit_gps(pct, arcs=[(0.5, 0.03, 5000.0, +1)])

    corner = detect_corners(speed, pct, lat, lon)[0]
    assert corner["radius_m"] is None
    assert corner["dir"] is None


def test_corner_sections_carries_the_geometry():
    """The payload the UI reads gets radius and direction, not just windows."""
    session = _synthetic_session()
    ref = min(
        (l for l in session.laps if l.is_valid and not l.is_anomalous),
        key=lambda l: l.lap_time_s,
    )
    speed, pct = _dip_profile(depth_min=20.0, center=0.5, half=0.08)
    lat, lon = _circuit_gps(pct, arcs=[(0.5, 0.03, 140.0, -1)])
    ref.grid["speed"] = speed
    ref.grid["lat_gps"] = lat
    ref.grid["lon_gps"] = lon

    payload = corner_sections.compute(session)
    corner = payload["corners"][0]
    assert corner["radius_m"] == pytest.approx(140, rel=0.05)
    assert corner["dir"] == "right"
    json.dumps(payload)


# --------------------------------------------------------------------------- #
# delta_time
# --------------------------------------------------------------------------- #

def test_delta_time_reference_excludes_anomalous_laps():
    session = _synthetic_session()
    payload = delta_time.compute(session)
    # Lap 3 is slow-anomalous, lap 5 incident-anomalous → reference is clean.
    assert payload["reference_lap"] in (1, 2, 4)


def test_delta_time_slow_lap_is_positive_and_large():
    session = _synthetic_session()
    # The synthetic's slow lap drives at 30 m/s in the same 720 ticks as the
    # 50 m/s laps, which no car can do: its own clock says it was not slower at
    # all. Its clock and lap time are stretched here to agree with its speed.
    lap3 = next(lap for lap in session.laps if lap.lap_number == 3)
    lap3.lap_time_s *= 50.0 / 30.0
    lap3.grid["elapsed_s"] = lap3.grid["elapsed_s"] * (50.0 / 30.0)

    payload = delta_time.compute(session)
    slow = payload["laps"]["3"]
    assert slow["is_valid"] is True
    assert slow["final_delta_s"] > 1.0
    assert len(slow["delta_curve_s"]) == GRID_N
    # The curve's last point is the last grid point, one cell short of the
    # line; the final delta is the recorded gap, just past it.
    assert 0 < slow["final_delta_s"] - slow["delta_curve_s"][-1] < 0.05


# --------------------------------------------------------------------------- #
# all three payloads survive JSON, including the zero-corner default profile
# --------------------------------------------------------------------------- #

def test_payloads_json_serializable_with_zero_corners():
    session = _synthetic_session()
    dt = delta_time.compute(session)
    io = input_overlay.compute(session)
    cs = corner_sections.compute(session)

    # Default synthetic is constant-speed: detection finds no corners, and the
    # corner-shaped payloads must degrade gracefully rather than crash.
    assert io["corners_used"] == []
    assert cs["corners"] == []
    assert io["laps"]  # still reports per-lap input diffs

    for payload in (dt, io, cs):
        json.dumps(payload)  # raises TypeError on any numpy scalar/array leak


def test_input_and_section_payloads_with_real_corners():
    """Feed a reference lap that actually has a corner and confirm structure."""
    session = _synthetic_session()
    ref = min(
        (l for l in session.laps if l.is_valid and not l.is_anomalous),
        key=lambda l: l.lap_time_s,
    )
    # Carve a dip into the reference lap's grid speed so corners are detected.
    speed, _ = _dip_profile(depth_min=20.0)
    ref.grid["speed"] = speed

    io = input_overlay.compute(session)
    cs = corner_sections.compute(session)
    assert len(io["corners_used"]) >= 1
    assert len(cs["corners"]) >= 1
    for corner in cs["corners"]:
        assert len(corner["sections"]) == 4
        assert [s["s"] for s in corner["sections"]] == [1, 2, 3, 4]
    # brake_onset_shifts carries one entry per corner (float or explicit null)
    for lap_summary in io["laps"].values():
        assert set(lap_summary["brake_onset_shifts"]) == {
            str(c["id"]) for c in io["corners_used"]
        }
    json.dumps(io)
    json.dumps(cs)


# --------------------------------------------------------------------------- #
# insufficient-data path
# --------------------------------------------------------------------------- #

def test_insufficient_data_when_no_valid_laps():
    session = _synthetic_session()
    for lap in session.laps:
        lap.is_valid = False

    for module in (delta_time, input_overlay, corner_sections):
        payload = module.compute(session)
        assert payload["insufficient_data"] is True
        assert "reason" in payload
        json.dumps(payload)
