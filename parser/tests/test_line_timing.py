"""Lap times read at the line, between ticks.

The lap counter turns over on a tick, so a lap timed by counting ticks is
only good to 1/60 s. The line itself falls somewhere between two ticks, in a
different place on each lap. These sessions put it there on purpose, at a
known place, and check that it is found.
"""

import numpy as np
import pytest

from proctor_parser import GRID_POINTS, parse_ibt
from proctor_parser.laps import line_crossing
from tests.synthetic import build_ibt, make_core_channels

# 720.4 ticks a lap: the line falls between ticks. Counting ticks gives
# 12.000 s or 12.017 s; every lap took 12.00667 s.
LAP_TICKS = 720.4
EXACT_S = LAP_TICKS / 60


def _laps(lag: int = 0, edit=None):
    """A session whose car crosses the line every LAP_TICKS ticks at a steady
    pace, with a lap counter that turns over `lag` ticks after the line."""
    ch = make_core_channels(slow_lap=None, incident_lap=None)
    n = len(ch["Lap"])
    driven = np.arange(n) / LAP_TICKS  # laps driven by each tick
    lap = np.floor(driven)
    if lag:
        lap = np.concatenate([np.full(lag, lap[0]), lap[:-lag]])
    ch["Lap"] = lap
    ch["LapDistPct"] = driven % 1.0
    ch["OnPitRoad"] = (lap == 0).astype(float)
    if edit is not None:
        edit(ch)
    return parse_ibt(build_ibt(ch))[0].laps


def _valid(laps):
    valid = [lap for lap in laps if lap.is_valid]
    assert len(valid) == 5
    return valid


def test_each_lap_is_timed_from_line_to_line():
    laps = _laps()
    for lap in _valid(laps):
        assert lap.timed_at_line
        assert lap.lap_time_s == pytest.approx(EXACT_S, abs=1e-4)
    # The out lap starts in the pits, not at the line: it keeps its tick count.
    assert not laps[0].timed_at_line
    assert laps[0].lap_time_s == pytest.approx(len(laps[0].raw["dist"]) / 60)


@pytest.mark.parametrize("lag", [1, 2, 5])
def test_a_lap_counter_that_turns_over_late_does_not_move_the_line(lag):
    for lap in _valid(_laps(lag=lag)):
        assert lap.timed_at_line
        assert lap.lap_time_s == pytest.approx(EXACT_S, abs=1e-4)


@pytest.mark.parametrize("lag", [0, 2])
def test_the_lap_clock_runs_from_grid_point_zero(lag):
    # At a steady pace each grid cell takes a thousandth of the lap, so grid
    # point k comes k thousandths of the lap time after grid point 0, and the
    # last one is a cell short of the line.
    expected = np.arange(GRID_POINTS) * EXACT_S / GRID_POINTS
    for lap in _valid(_laps(lag=lag)):
        np.testing.assert_allclose(lap.grid["elapsed_s"], expected, rtol=0, atol=2e-5)


def test_a_lap_without_the_line_at_both_ends_keeps_its_tick_count():
    def move_the_car(ch):
        # Lap 3 begins at tick 2162 (the line is at 2161.2). Around it the car
        # sits mid-track instead: moved there, never driven over the line.
        ch["LapDistPct"][2150:2175] = 0.5

    by_number = {lap.lap_number: lap for lap in _laps(edit=move_the_car)}
    for number in (2, 3):
        lap = by_number[number]
        assert not lap.timed_at_line
        assert lap.lap_time_s == pytest.approx(len(lap.raw["dist"]) / 60)
    for number in (1, 4, 5):
        assert by_number[number].timed_at_line
        assert by_number[number].lap_time_s == pytest.approx(EXACT_S, abs=1e-4)


def test_the_crossing_is_read_between_the_two_ticks_either_side():
    dist = np.array([0.9984, 0.9990, 0.9996, 0.0002, 0.0008])
    # From 0.9996 to 1.0002 the car covered 0.0006 of a lap, and reached the
    # line 0.0004 of the way: two thirds of the tick after tick 2.
    assert line_crossing(dist, 3, 0, len(dist), 60) == pytest.approx(2 + 0.0004 / 0.0006)
    # Found from either side of the counter's change, within a tenth of a second.
    assert line_crossing(dist, 1, 0, len(dist), 60) == pytest.approx(2 + 0.0004 / 0.0006)


@pytest.mark.parametrize(
    "dist",
    [
        [0.95, 0.95, 0.95, 0.02, 0.02],          # a reset or tow moves the car over it
        [0.0008, 0.0002, 0.9996, 0.9990, 0.9984],  # backwards over the line
        [0.40, 0.41, 0.42, 0.43, 0.44],          # nowhere near it
        [0.9996, 0.0002, 0.9998, 0.0004, 0.0010],  # over it twice: which one?
        [-1.0, -1.0, -1.0, 0.0004, 0.0010],      # off track, then on
    ],
)
def test_what_is_not_one_clean_crossing_is_no_answer(dist):
    dist = np.asarray(dist)
    assert line_crossing(dist, 3, 0, len(dist), 60) is None


def test_a_crossing_outside_the_session_is_not_read():
    dist = np.array([0.9996, 0.0002, 0.0008, 0.0014, 0.0020])
    assert line_crossing(dist, 1, 0, len(dist), 60) == pytest.approx(0 + 0.0004 / 0.0006)
    # The tick before the line belongs to another session.
    assert line_crossing(dist, 1, 1, len(dist), 60) is None
