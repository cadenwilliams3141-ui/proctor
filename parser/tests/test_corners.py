"""Corner detection on shapes a real lap has (2026-12-15).

Two faults found on saved sessions: a corner braked for and left flat out
vanished into the next one when speed had not risen 3 m/s between them (Road
Atlanta's T1 inside a 770 m "T3"), and a slow corner onto a straight ran on
down the straight until speed was back to 90% of it (Road Atlanta's T7 to 0.69
of the lap, Miami's T4-T8 over 1.2 km). Each test below builds the shape of
one and checks the detector, with and without the channels that fix it.
"""

import math

import numpy as np
import pytest

from proctor_parser.analysis import balance, contact_patch, corner_context, corner_sections, grip, input_overlay
from proctor_parser.analysis.corners import detect_corners
from tests.synthetic import build_ibt, make_core_channels
from proctor_parser import parse_ibt

N = 1000
PCT = ((np.arange(N) + 0.5) / N).astype(np.float32)


def _knots(points):
    """Grid values through (pct, value) knots, straight lines between them."""
    xs, ys = zip(*points)
    return np.interp(PCT, xs, ys).astype(np.float32)


def _route(segments):
    """A lap's line from straights ("S", metres) and arcs ("L" or "R", radius
    in metres, degrees), as lat/lon on the grid, with the lap's length. The
    segments must close the loop; the lap starts where the first one does."""
    pieces = []
    x = y = h = s0 = 0.0
    for seg in segments:
        if seg[0] == "S":
            length = seg[1]
            pieces.append((s0, length, x, y, h, None, 0))
            x += length * math.cos(h)
            y += length * math.sin(h)
        else:
            r, ang = seg[1], math.radians(seg[2])
            sign = 1 if seg[0] == "L" else -1
            length = r * ang
            pieces.append((s0, length, x, y, h, r, sign))
            cx, cy = x - sign * r * math.sin(h), y + sign * r * math.cos(h)
            h += sign * ang
            x, y = cx + sign * r * math.sin(h), cy - sign * r * math.cos(h)
        s0 += length
    assert math.hypot(x, y) < 1e-6, "the route does not close"
    total = s0

    def at(s):
        for p0, length, px, py, ph, r, sign in pieces:
            if s <= p0 + length or p0 + length >= total:
                d = s - p0
                if r is None:
                    return px + d * math.cos(ph), py + d * math.sin(ph)
                cx, cy = px - sign * r * math.sin(ph), py + sign * r * math.cos(ph)
                hd = ph + sign * d / r
                return cx + sign * r * math.sin(hd), cy - sign * r * math.cos(hd)
        raise AssertionError

    pts = [at(float(p) * total) for p in PCT]
    lat0 = 33.0
    lat = np.array([lat0 + py / 111320.0 for _, py in pts])
    lon = np.array([-84.0 + px / (111320.0 * math.cos(math.radians(lat0))) for px, _ in pts])
    return lat, lon, total


# --------------------------------------------------------------------------- #
# A corner braked for and left flat out, just before a slower one
# --------------------------------------------------------------------------- #

# Road Atlanta's T1 then T3: down from the straight to 51 m/s, flat out for a
# few hundred metres but only 2.5 m/s faster before braking again, to 33.
T1_T3 = [
    (0.0, 70.0), (0.07, 70.0),
    (0.10, 51.0),
    (0.17, 53.5),
    (0.20, 33.0),
    (0.30, 60.0), (1.0, 60.0),
]


def _throttle(between):
    """Flat out over the given stretch, off the throttle around the dips."""
    lo, hi = between
    return np.where((PCT > lo) & (PCT < hi), 1.0, 0.0).astype(np.float32)


def test_a_corner_the_car_braked_into_and_left_flat_out_is_its_own_corner():
    speed = _knots(T1_T3)
    corners = detect_corners(speed, PCT, throttle=_throttle((0.11, 0.18)))
    assert [c["apex_pct"] for c in corners] == [pytest.approx(0.10, abs=0.01), pytest.approx(0.20, abs=0.01)]
    first, second = corners
    # The second corner starts after the first one's apex, at its own braking.
    assert second["start_pct"] > first["apex_pct"]
    assert first["end_pct"] <= second["start_pct"]


def test_without_the_throttle_it_stays_part_of_the_slower_corner_as_before():
    corners = detect_corners(_knots(T1_T3), PCT)
    assert len(corners) == 1
    assert corners[0]["apex_pct"] == pytest.approx(0.20, abs=0.01)
    assert corners[0]["start_pct"] < 0.10


def test_a_dip_inside_a_complex_driven_on_part_throttle_stays_part_of_it():
    """The bends of a run of esses each dip a little; the car is never flat out
    between them, so they are one corner (Miami's T4 to T8)."""
    part = np.where((PCT < 0.07) | (PCT > 0.30), 1.0, 0.0).astype(np.float32)
    part[(PCT > 0.11) & (PCT < 0.18)] = 0.6
    corners = detect_corners(_knots(T1_T3), PCT, throttle=part)
    assert len(corners) == 1


def test_flat_out_is_the_laps_own_top_throttle():
    """A pedal that tops out at 0.9 is flat out at 0.9; a lap whose throttle
    never passed half is not read at all."""
    assert len(detect_corners(_knots(T1_T3), PCT, throttle=0.9 * _throttle((0.11, 0.18)))) == 2
    assert len(detect_corners(_knots(T1_T3), PCT, throttle=0.4 * _throttle((0.11, 0.18)))) == 1


def test_a_flat_out_wiggle_with_almost_no_rise_is_not_a_corner():
    speed = _knots([(0.0, 70.0), (0.07, 70.0), (0.10, 51.0), (0.13, 51.4), (0.20, 33.0), (0.30, 60.0), (1.0, 60.0)])
    corners = detect_corners(speed, PCT, throttle=_throttle((0.11, 0.18)))
    assert len(corners) == 1


def test_a_throttle_that_does_not_fit_the_lap_is_not_read():
    short = _throttle((0.11, 0.18))[:-1]
    bad = _throttle((0.11, 0.18)).copy()
    bad[5] = np.nan
    for throttle in (short, bad):
        assert len(detect_corners(_knots(T1_T3), PCT, throttle=throttle)) == 1


# --------------------------------------------------------------------------- #
# Where a corner ends: where its line runs straight again
# --------------------------------------------------------------------------- #

# A stadium, 40 m hairpins at each end of 1600 m straights, the lap starting
# halfway down one: hairpin 1 is 800 to 925.7 m, hairpin 2 2525.7 to 2651.3 m.
STADIUM = [("S", 800.0), ("L", 40.0, 180.0), ("S", 1600.0), ("L", 40.0, 180.0), ("S", 800.0)]


def test_a_slow_corner_onto_a_straight_ends_where_the_line_straightens():
    lat, lon, total = _route(STADIUM)
    bend_end = 925.66 / total
    # Down to 20 m/s through the hairpin, then a slow climb back to 69 m/s at
    # the end of the next straight: 90% of that comes ~1 km on.
    speed = _knots([
        (0.0, 70.0), (0.19, 70.0), (0.2318, 20.0), (bend_end, 20.0),
        (bend_end + 0.05, 40.0), (bend_end + 0.15, 55.0), (bend_end + 0.30, 63.0), (0.69, 69.0),
        (0.7318, 20.0), (0.7682, 20.0), (0.82, 40.0), (1.0, 66.0),
    ])
    with_line = detect_corners(speed, PCT, lat, lon)
    speed_only = detect_corners(speed, PCT)
    assert len(with_line) == len(speed_only) == 2
    # With its line, the corner is over a few metres past the hairpin...
    assert bend_end <= with_line[0]["end_pct"] < bend_end + 0.02
    # ...where by speed alone it ran ~1 km down the straight.
    assert speed_only[0]["end_pct"] > 0.45
    # Everything else about it is the same corner.
    for key in ("start_pct", "apex_pct", "min_speed_ms"):
        assert with_line[0][key] == speed_only[0][key]
    assert with_line[0]["radius_m"] == pytest.approx(40, abs=4)


def test_a_sweeper_gentler_than_a_straight_is_not_cut_at_its_apex():
    """A 300 m radius is straighter than STRAIGHT_RADIUS_M, but it is the whole
    corner: the exit is measured against the corner's own curvature."""
    # A rounded triangle: three 120-degree sweepers of 300 m radius, 600 m
    # straights between, the lap starting 300 m before the first sweeper.
    lat, lon, total = _route([
        ("S", 300.0), ("L", 300.0, 120.0), ("S", 600.0), ("L", 300.0, 120.0), ("S", 600.0),
        ("L", 300.0, 120.0), ("S", 300.0),
    ])
    sweep_lo, sweep_hi = 300.0 / total, (300.0 + 300.0 * 2 * math.pi / 3) / total
    mid = (sweep_lo + sweep_hi) / 2
    speed = _knots([(0.0, 70.0), (sweep_lo, 70.0), (mid, 62.0), (0.42, 70.0), (1.0, 70.0)])
    corners = detect_corners(speed, PCT, lat, lon)
    assert len(corners) == 1
    sweeper = corners[0]
    assert sweeper["apex_pct"] == pytest.approx(mid, abs=0.01)
    assert sweep_hi - 0.005 <= sweeper["end_pct"] < sweep_hi + 0.02


def test_an_s_bend_is_not_cut_between_its_two_bends():
    """Left then straight into right: the line is straight for a moment where
    the turn changes direction, far too short to be the end of the corner."""
    s_bend = [("L", 40.0, 45.0), ("R", 40.0, 45.0)]
    lat, lon, total = _route(
        [("S", 300.0), *s_bend, ("S", 600.0), ("L", 40.0, 180.0), ("S", 600.0), *s_bend, ("S", 600.0),
         ("L", 40.0, 180.0), ("S", 300.0)]
    )
    s_lo = 300.0 / total
    s_hi = (300.0 + 2 * 40.0 * math.pi / 4) / total
    hair = (300.0 + 2 * 40.0 * math.pi / 4 + 600.0) / total
    speed = _knots([
        (0.0, 70.0), (s_lo - 0.035, 70.0), (s_lo, 30.0), (s_hi, 30.0), (s_hi + 0.09, 55.0),
        (hair - 0.02, 66.0), (hair, 20.0), (hair + 0.045, 20.0), (0.62, 60.0), (1.0, 60.0),
    ])
    corners = detect_corners(speed, PCT, lat, lon)
    first = corners[0]
    assert s_lo <= first["apex_pct"] <= s_hi
    assert s_hi <= first["end_pct"] < s_hi + 0.02


# --------------------------------------------------------------------------- #
# A bend lifted through with no dip in speed (Road America's Carousel)
# --------------------------------------------------------------------------- #

# Two 100 m bends at the ends of 1600 m straights: bend 1 is 800 to 1114.2 m
# (0.209 to 0.291 of the lap), bend 2 is 2714.2 to 3028.3 m (0.709 to 0.791).
OVAL = [("S", 800.0), ("L", 100.0, 180.0), ("S", 1600.0), ("L", 100.0, 180.0), ("S", 800.0)]
BEND2 = (0.709, 0.791)

# Braked from 70 to 30 m/s into bend 1, then speed climbs all the way round,
# bend 2 included: no second dip for speed to find.
CLIMB = [(0.0, 70.0), (0.17, 70.0), (0.25, 30.0), (1.0, 70.0)]


def _pedal(*spans):
    """Flat out but off the throttle braking into bend 1, and at each (lo, hi,
    level) given."""
    t = np.ones(N, dtype=np.float32)
    t[(PCT > 0.17) & (PCT < 0.25)] = 0.0
    for lo, hi, level in spans:
        t[(PCT > lo) & (PCT < hi)] = level
    return t


def test_a_bend_taken_on_part_throttle_with_no_dip_is_a_corner():
    lat, lon, _ = _route(OVAL)
    corners = detect_corners(_knots(CLIMB), PCT, lat, lon, _pedal((0.705, 0.79, 0.5)))
    assert len(corners) == 2
    hairpin, bend = corners
    assert "kind" not in hairpin
    assert bend["kind"] == "lift"
    assert [c["id"] for c in corners] == [1, 2]
    # From the lift (at 0.705, before the turn) to where the line is straight
    # again; the apex is in the bend, where the line is tightest.
    assert bend["start_pct"] == pytest.approx(0.705, abs=0.003)
    assert BEND2[1] <= bend["end_pct"] < BEND2[1] + 0.01
    assert BEND2[0] <= bend["apex_pct"] <= BEND2[1]
    assert bend["radius_m"] == pytest.approx(100, rel=0.1)
    assert bend["dir"] == "left"
    # Its slowest speed anywhere in it: where it began, as speed climbed.
    i = int(bend["start_pct"] * N)
    assert bend["min_speed_ms"] == pytest.approx(float(_knots(CLIMB)[i]), abs=0.1)
    assert hairpin["end_pct"] < bend["start_pct"]


def test_the_same_bend_taken_flat_out_is_not_a_corner():
    lat, lon, _ = _route(OVAL)
    corners = detect_corners(_knots(CLIMB), PCT, lat, lon, _pedal())
    assert len(corners) == 1
    assert "kind" not in corners[0]


def test_lift_corners_need_both_the_line_and_the_throttle():
    lat, lon, _ = _route(OVAL)
    lifted = _pedal((0.705, 0.79, 0.5))
    assert len(detect_corners(_knots(CLIMB), PCT, lat, lon)) == 1
    assert len(detect_corners(_knots(CLIMB), PCT, throttle=lifted)) == 1


def test_a_lift_shorter_than_fifteen_metres_is_not_a_corner():
    lat, lon, total = _route(OVAL)
    blip = 2 * total / N  # two grid points, under 8 m
    corners = detect_corners(_knots(CLIMB), PCT, lat, lon, _pedal((0.75, 0.75 + blip / total, 0.5)))
    assert len(corners) == 1


def test_a_lift_just_before_the_turn_is_for_the_bend_and_one_long_before_is_not():
    lat, lon, total = _route(OVAL)
    # 40 m before the bend, back to flat out at the turn.
    near = (BEND2[0] - 60 / total, BEND2[0] - 20 / total, 0.6)
    corners = detect_corners(_knots(CLIMB), PCT, lat, lon, _pedal(near))
    assert len(corners) == 2 and corners[1]["kind"] == "lift"
    assert corners[1]["start_pct"] == pytest.approx(near[0], abs=0.003)
    # 400 m before it: a lift on the straight, not for the bend.
    far = (BEND2[0] - 440 / total, BEND2[0] - 400 / total, 0.6)
    assert len(detect_corners(_knots(CLIMB), PCT, lat, lon, _pedal(far))) == 1


def test_a_lift_that_runs_on_into_the_next_corners_braking_is_that_corners():
    """Bend 2 taken flat until a lift late in it that becomes the braking for a
    slow corner just after: Road Atlanta's esses into T6."""
    lat, lon, _ = _route(OVAL)
    speed = _knots([(0.0, 70.0), (0.17, 70.0), (0.25, 30.0), (0.60, 70.0), (0.775, 70.0), (0.84, 35.0), (1.0, 70.0)])
    pedal = _pedal((0.765, 0.84, 0.0))
    corners = detect_corners(speed, PCT, lat, lon, pedal)
    assert len(corners) == 2
    assert all("kind" not in c for c in corners)
    assert corners[1]["apex_pct"] == pytest.approx(0.84, abs=0.01)


def test_a_bend_lifted_through_with_a_speed_corner_before_it_starts_after_that_corner():
    """Feathered out of a slow corner and on into a bend: the lift corner
    begins where the corner before it ends, never inside it."""
    lat, lon, _ = _route(OVAL)
    speed = _knots([(0.0, 70.0), (0.6, 70.0), (0.66, 30.0), (1.0, 70.0)])
    pedal = np.ones(N, dtype=np.float32)
    pedal[(PCT > 0.6) & (PCT < 0.66)] = 0.0
    pedal[(PCT >= 0.66) & (PCT < 0.79)] = 0.5
    corners = detect_corners(speed, PCT, lat, lon, pedal)
    kinds = [c.get("kind") for c in corners]
    assert kinds == [None, "lift"], corners
    slow, bend = corners
    assert bend["start_pct"] > slow["end_pct"]
    assert BEND2[0] <= bend["apex_pct"] <= BEND2[1]


def _recovers_in_bend_2(dip_at, back_at):
    """Braked into bend 2 from 70 m/s, apex at `dip_at`, back to 66 by
    `back_at` while the line is still turning: the corner ends there by speed."""
    return _knots([(0.0, 70.0), (0.66, 70.0), (dip_at, 45.0), (back_at, 66.0), (0.83, 70.0), (1.0, 70.0)])


def _brakes_into_bend_2(lift):
    t = np.ones(N, dtype=np.float32)
    t[(PCT > 0.68) & (PCT < 0.715)] = 0.0
    lo, hi = lift
    t[(PCT > lo) & (PCT < hi)] = 0.4
    return t


def test_a_lift_late_in_a_corners_own_bend_extends_that_corner():
    """Speed was back before the bend ended, then a lift before the line
    straightened: Road Atlanta's T1, lifted for the crest. The corner runs on
    to where the line is straight, as one corner."""
    lat, lon, _ = _route(OVAL)
    speed = _recovers_in_bend_2(0.72, 0.765)
    plain = detect_corners(speed, PCT, lat, lon, _brakes_into_bend_2((0.0, 0.0)))
    lifted = detect_corners(speed, PCT, lat, lon, _brakes_into_bend_2((0.775, 0.785)))
    assert len(plain) == len(lifted) == 1
    assert "kind" not in lifted[0]
    assert plain[0]["end_pct"] < BEND2[1] - 0.01
    assert BEND2[1] <= lifted[0]["end_pct"] < BEND2[1] + 0.01
    assert lifted[0]["start_pct"] == plain[0]["start_pct"]
    assert lifted[0]["apex_pct"] == plain[0]["apex_pct"]


def test_a_long_lifted_stretch_after_a_short_corner_is_its_own_corner():
    lat, lon, _ = _route(OVAL)
    speed = _recovers_in_bend_2(0.705, 0.725)
    corners = detect_corners(speed, PCT, lat, lon, _brakes_into_bend_2((0.75, 0.78)))
    assert [c.get("kind") for c in corners] == [None, "lift"], corners
    short, bend = corners
    assert short["end_pct"] < bend["start_pct"]
    assert bend["start_pct"] - short["end_pct"] < 0.002  # it begins where that corner ended
    assert BEND2[1] <= bend["end_pct"] < BEND2[1] + 0.01


def test_the_web_is_told_which_corners_were_lifted_through(monkeypatch):
    """corner_sections is what the web reads corners from: a lift corner keeps
    its kind there, and a corner found by speed carries none."""
    session = parse_ibt(build_ibt(make_core_channels(slow_lap=3, incident_lap=5)))[0]
    found = [
        {"id": 1, "start_pct": 0.1, "apex_pct": 0.15, "end_pct": 0.2, "min_speed_ms": 30.0, "radius_m": 40, "dir": "left"},
        {"id": 2, "start_pct": 0.5, "apex_pct": 0.55, "end_pct": 0.6, "min_speed_ms": 50.0, "radius_m": 110, "dir": "right", "kind": "lift"},
    ]
    monkeypatch.setattr(corner_sections, "detect_corners", lambda *a, **k: found)
    payload = corner_sections.compute(session)
    assert [c.get("kind") for c in payload["corners"]] == [None, "lift"]


def test_a_corner_taken_without_braking_does_not_borrow_the_braking_before_it():
    """The brake-onset search ran back 15% of a lap from the corner's start, so
    a bend lifted through found the previous corner's braking as its own."""
    brake = np.zeros(N)
    brake[(PCT > 0.30) & (PCT < 0.34)] = 1.0  # braking for the corner at 0.35
    braked = {"id": 1, "start_pct": 0.30, "apex_pct": 0.35, "end_pct": 0.40}
    lifted = {"id": 2, "start_pct": 0.42, "apex_pct": 0.45, "end_pct": 0.50}
    assert input_overlay._brake_onset(brake, PCT, braked) == pytest.approx(0.30, abs=0.002)
    assert input_overlay._brake_onset(brake, PCT, lifted, floor=braked["apex_pct"]) is None


# --------------------------------------------------------------------------- #
# Every module asks for the same corners
# --------------------------------------------------------------------------- #

def _corner_readers():
    """Every analysis module that imports detect_corners, found by looking, so a
    new reader cannot be left out of the check below (input_overlay was, once)."""
    import importlib
    import pkgutil

    import proctor_parser.analysis as pkg

    found = []
    for info in pkgutil.iter_modules(pkg.__path__):
        if info.name == "corners":
            continue
        module = importlib.import_module(f"{pkg.__name__}.{info.name}")
        if getattr(module, "detect_corners", None) is detect_corners:
            found.append(module)
    return found


def test_every_module_asks_for_corners_with_the_lap_line_and_throttle(monkeypatch):
    """Corners are where the card, the ledger, grip, balance, the contact patch
    and the brake-onset comparison all read; given different channels they would
    disagree on where a corner is."""
    session = parse_ibt(build_ibt(make_core_channels(slow_lap=3, incident_lap=5)))[0]
    readers = _corner_readers()
    names = sorted(m.__name__.rsplit(".", 1)[-1] for m in readers)
    # The six known today; a new one joins the check without being listed.
    assert {"balance", "contact_patch", "corner_context", "corner_sections", "grip", "input_overlay"} <= set(names), names
    calls = {}
    for module in readers:
        def spy(*args, _name=module.__name__, **kwargs):
            calls[_name] = (args, kwargs)
            return []
        monkeypatch.setattr(module, "detect_corners", spy)
        try:
            module.compute(session)
        except Exception:
            pass
    # Balance reads corners only once its own read has found divergences,
    # which this synthetic session has none of: ask its corner step directly.
    off = np.zeros(1, dtype=bool)
    balance._by_corner(session, np.zeros(1), off, off, off)
    assert len(calls) == len(readers), (sorted(calls), names)
    for name, (args, kwargs) in calls.items():
        assert not kwargs, name
        assert len(args) == 5, name
    # The same lap's channels, every time.
    shapes = {name: tuple(None if a is None else np.asarray(a).shape for a in args) for name, (args, _) in calls.items()}
    assert len(set(shapes.values())) == 1, shapes
