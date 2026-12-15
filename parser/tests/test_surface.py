"""What was under the middle of the car, grid point by grid point (laps.grid_surface).

Each grid point carries the most telling surface any tick in its slice of the
lap was on: off the track, then a kerb, then the paint, then the road. The
road model on the web pins the track's edge where the middle of the car was on
the white line, so a slice that saw the paint must say so even when most of its
ticks were on the road.
"""

import numpy as np

from proctor_parser import parse_ibt
from proctor_parser.laps import (
    GRID_POINTS,
    SURFACE_KERB,
    SURFACE_NONE,
    SURFACE_OFF,
    SURFACE_PAINT,
    SURFACE_ROAD,
    grid_surface,
)
from tests.synthetic import build_ibt, make_core_channels

N = GRID_POINTS
ON, OFF, PIT, NOT_IN_WORLD = 3, 0, 1, -1
ASPHALT, PAINT, KERB, GRASS = 1, 9, 12, 15


def _lap(ticks_per_slice: int = 5):
    """Ticks evenly round the lap, `ticks_per_slice` in every grid slice."""
    m = N * ticks_per_slice
    dist = (np.arange(m) + 0.5) / m
    return dist, np.full(m, ON), np.full(m, ASPHALT)


def test_the_most_telling_surface_in_a_slice_wins():
    dist, loc, mat = _lap()
    # Slice 100: one tick on the paint among road.
    mat[100 * 5 + 2] = PAINT
    # Slice 200: paint and a kerb; slice 300: a kerb and a tick off the track.
    mat[200 * 5 + 1] = PAINT
    mat[200 * 5 + 3] = KERB
    mat[300 * 5 + 1] = KERB
    loc[300 * 5 + 4] = OFF
    mat[300 * 5 + 4] = GRASS
    s = grid_surface(dist, loc, mat)
    assert s.dtype == np.int8 and len(s) == N
    assert s[100] == SURFACE_PAINT
    assert s[200] == SURFACE_KERB
    assert s[300] == SURFACE_OFF
    assert s[99] == s[101] == SURFACE_ROAD


def test_pits_and_not_in_world_are_no_reading_never_road():
    dist, loc, mat = _lap()
    loc[: 10 * 5] = PIT
    loc[10 * 5 : 20 * 5] = 2  # approaching the pits
    loc[20 * 5 : 30 * 5] = NOT_IN_WORLD
    s = grid_surface(dist, loc, mat)
    assert (s[:30] == SURFACE_NONE).all()
    assert (s[30:] == SURFACE_ROAD).all()


def test_without_the_material_on_track_is_road():
    dist, loc, _ = _lap()
    loc[500 * 5] = OFF
    s = grid_surface(dist, loc, None)
    assert s[500] == SURFACE_OFF
    assert set(np.unique(s)) == {SURFACE_ROAD, SURFACE_OFF}


def test_a_slice_no_tick_fell_in_takes_the_nearest_tick():
    # One tick every 2.5 slices: most slices are empty.
    dist = np.arange(0.0005, 1.0, 2.5 / N)
    loc = np.full(dist.size, ON)
    mat = np.full(dist.size, ASPHALT)
    k = 40
    mat[k] = KERB  # at 0.1005, slice 100
    s = grid_surface(dist, loc, mat)
    assert s[100] == SURFACE_KERB
    # Slice 101's middle (0.1015) is nearer that tick than the next (0.1030).
    assert s[101] == SURFACE_KERB
    assert s[102] == SURFACE_ROAD
    assert (s != SURFACE_NONE).all()


def test_ticks_that_go_backwards_are_held_where_the_lap_got_to():
    dist, loc, mat = _lap()
    # Jitter: one tick reads a little behind; it is held at the furthest yet.
    dist[701] = dist[690]
    mat[701] = PAINT
    s = grid_surface(dist, loc, mat)
    assert s[700 // 5] == SURFACE_PAINT


def test_every_lap_carries_it_when_the_file_has_the_channel():
    ch = make_core_channels()
    n = len(ch["Lap"])
    ch["PlayerTrackSurface"] = np.full(n, float(ON))
    ch["PlayerTrackSurfaceMaterial"] = np.full(n, float(ASPHALT))
    ch["PlayerTrackSurfaceMaterial"][n // 2] = float(KERB)
    session = parse_ibt(build_ibt(ch))[0]
    for lap in session.laps:
        assert len(lap.grid["surface"]) == GRID_POINTS
    assert any((lap.grid["surface"] == SURFACE_KERB).any() for lap in session.laps)


def test_absent_without_the_channel_never_zero():
    session = parse_ibt(build_ibt(make_core_channels()))[0]
    for lap in session.laps:
        assert "surface" not in lap.grid
