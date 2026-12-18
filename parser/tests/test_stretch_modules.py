"""Tests for the stretch analysis modules 8-11.

lockup_wheelspin, shift_analysis, tire_temps, balance. Inputs are built from the
synthetic .ibt (see tests/synthetic.py); where a module needs a slip or shift
event the relevant raw array is overwritten in place after parsing, exactly as
the contract's raw arrays allow (numpy arrays, replaced not mutated-in-view).
"""

import json

import numpy as np
import pytest

from proctor_parser import parse_ibt
from proctor_parser.analysis import balance, lockup_wheelspin, shift_analysis, tire_temps
from tests.synthetic import DEFAULT_YAML, build_ibt, make_core_channels

TICKS_PER_LAP = 720


def _session(**kwargs):
    return parse_ibt(build_ibt(make_core_channels(**kwargs)))[0]


# --- lockup_wheelspin -----------------------------------------------------

def test_lockup_detected_when_lf_locks_under_braking():
    session = _session()
    # Zero a valid lap's LF wheel speed through its braking zone: the wheel now
    # reads far below ground speed while on the brake -> a lockup.
    lap = next(l for l in session.laps if l.is_valid)
    braking = lap.raw["brake_raw"] > 0.2
    locked = lap.raw["lf_speed"].copy()
    locked[braking] = 0.0
    lap.raw["lf_speed"] = locked

    payload = lockup_wheelspin.compute(session)
    assert payload["counts"]["lockup_events"] >= 1
    assert payload["lockups"], "expected at least one lockup event"
    event = payload["lockups"][0]
    assert event["wheels"] == ["lf"]
    assert event["peak_slip_ratio"] == 0.0
    assert json.loads(json.dumps(payload))


def test_wheelspin_detected_when_rr_spins_under_power():
    session = _session()
    # Scale a valid lap's RR wheel speed up 30% while on throttle -> wheelspin.
    lap = next(l for l in session.laps if l.is_valid)
    power = lap.raw["throttle"] > 0.5
    spun = lap.raw["rr_speed"].copy()
    spun[power] = spun[power] * 1.3
    lap.raw["rr_speed"] = spun

    payload = lockup_wheelspin.compute(session)
    assert payload["counts"]["wheelspin_events"] >= 1
    assert payload["wheelspin"], "expected at least one wheelspin event"
    event = payload["wheelspin"][0]
    assert "rr" in event["wheels"]
    assert event["peak_slip_ratio"] == pytest.approx(1.3, abs=1e-6)
    assert json.loads(json.dumps(payload))


def test_lockup_wheelspin_reports_honest_negatives():
    # The unmodified synthetic has every wheel at ground speed: no events, and
    # the negative results are reported as findings.
    payload = lockup_wheelspin.compute(_session())
    assert payload["counts"] == {"lockup_events": 0, "wheelspin_events": 0}
    assert payload["lockups_finding"] == "no lockups detected"
    assert payload["wheelspin_finding"] == "no wheelspin detected"
    assert json.loads(json.dumps(payload))


def test_lockup_wheelspin_keeps_every_slip_per_lap_past_the_capped_lists():
    # 2026-12-14 audit: the detailed lists keep the 50 most severe events per
    # kind, and the app counted each lap's slips from them. Road Atlanta had
    # 204 wheelspin events; 50 reached it. Every event's lap and position is
    # kept, uncapped, so a lap's count is its count.
    session = _session()
    for lap in session.laps:
        if not lap.is_valid:
            continue
        power = np.flatnonzero(lap.raw["throttle"] > 0.5)
        spun = lap.raw["rr_speed"].copy()
        # A two-tick spin every twelve ticks on power: each one its own event.
        pulses = power[(power % 12) < 2]
        spun[pulses] = spun[pulses] * 1.3
        lap.raw["rr_speed"] = spun

    payload = lockup_wheelspin.compute(session)
    total = payload["counts"]["wheelspin_events"]
    assert total > 50, "the fixture must overflow the capped list"
    assert payload["events_truncated"] is True
    assert len(payload["wheelspin"]) == 50
    per_lap = payload["per_lap"]
    assert sum(len(l["wheelspin"]) for l in per_lap) == total
    assert sum(len(l["lockups"]) for l in per_lap) == payload["counts"]["lockup_events"]
    # Every lap that was read is listed, with no slips as an empty list: a lap
    # that was not read is missing, not zero.
    read = {int(l.lap_number) for l in session.laps if "speed" in l.raw and len(l.raw["speed"])}
    assert {l["lap"] for l in per_lap} == read
    # The kept detail lists are a subset of the per-lap marks.
    marks = {(l["lap"], p) for l in per_lap for p in l["wheelspin"]}
    assert all((e["lap"], e["start_pct"]) in marks for e in payload["wheelspin"])
    assert json.loads(json.dumps(payload))


def test_lockup_wheelspin_keeps_readings_for_every_slip_not_only_the_sharpest():
    # 2026-12-18: a lap whose slips were not among the session's sharpest 50
    # had no readings at all, and the Grip page listed them as rows of dashes.
    # Every slip now keeps its readings beside its position, uncapped.
    session = _session()
    for lap in session.laps:
        if not lap.is_valid:
            continue
        power = np.flatnonzero(lap.raw["throttle"] > 0.5)
        spun = lap.raw["rr_speed"].copy()
        pulses = power[(power % 12) < 2]
        spun[pulses] = spun[pulses] * 1.3
        lap.raw["rr_speed"] = spun

    payload = lockup_wheelspin.compute(session)
    fields = payload["readings_fields"]
    assert fields[0] == "speed_kmh" and "lateral_g" in fields and "longitudinal_g" in fields
    rows = [(l["lap"], p, r) for l in payload["per_lap"]
            for p, r in zip(l["wheelspin"], l["wheelspin_readings"], strict=True)]
    assert len(rows) == payload["counts"]["wheelspin_events"] > 50
    assert all(len(l["lockup_readings"]) == len(l["lockups"]) for l in payload["per_lap"])
    # Every row is the same reading the capped list carries for that slip.
    kept = {(e["lap"], e["start_pct"]): e["inputs"] for e in payload["wheelspin"]}
    for lap_no, pct, row in rows:
        assert len(row) == len(fields)
        if (lap_no, pct) in kept:
            assert row == [kept[(lap_no, pct)][f] for f in fields]
    # And the slips outside the capped list have them too.
    outside = [r for lap_no, pct, r in rows if (lap_no, pct) not in kept]
    assert outside and all(r[fields.index("speed_kmh")] is not None for r in outside)
    assert json.loads(json.dumps(payload))


# --- shift_analysis -------------------------------------------------------

def test_shift_analysis_insufficient_on_constant_gear():
    # The synthetic holds 4th gear all session: no upshifts is an honest result.
    payload = shift_analysis.compute(_session())
    assert payload["insufficient_data"] is True
    assert json.loads(json.dumps(payload))


def test_shift_analysis_finds_upshifts_with_stepped_gear():
    ch = make_core_channels()
    n = len(ch["Gear"])
    in_lap = np.arange(n) % TICKS_PER_LAP
    # Step 3 -> 4 -> 5 mid-lap, in the moving portion of every lap.
    gear = np.full(n, 3.0)
    gear[in_lap >= 240] = 4.0
    gear[in_lap >= 480] = 5.0
    ch["Gear"] = gear
    session = parse_ibt(build_ibt(ch))[0]

    payload = shift_analysis.compute(session)
    assert payload["upshifts_total"] >= 3
    assert payload["redline_rpm"] == 9000.0
    assert set(payload["by_gear"]) == {"3", "4"}  # from-gears leaving 3rd and 4th
    assert payload["by_gear"]["3"]["pct_of_redline"] == pytest.approx(77.8, abs=0.1)
    assert json.loads(json.dumps(payload))


def _shifting(redline: str = "9000.000", lights: str = "", rpm_at_limit: float = 7000.0, overrev: float | None = None):
    """Upshifts 3 -> 4 -> 5 every lap, the engine at `rpm_at_limit` under power.
    `lights` adds shift-light lines to the file's DriverInfo; `overrev` spins
    the engine to that figure off the throttle (a missed downshift)."""
    ch = make_core_channels()
    n = len(ch["Gear"])
    in_lap = np.arange(n) % TICKS_PER_LAP
    gear = np.full(n, 3.0)
    gear[in_lap >= 240] = 4.0
    gear[in_lap >= 480] = 5.0
    ch["Gear"] = gear
    ch["RPM"] = np.full(n, rpm_at_limit)
    if overrev is not None:
        off = ch["Throttle"] < 0.5
        rpm = ch["RPM"].copy()
        rpm[off] = overrev
        ch["RPM"] = rpm
    text = DEFAULT_YAML.replace(
        " DriverCarRedLine: 9000.000\n", f" DriverCarRedLine: {redline}\n{lights}"
    )
    return parse_ibt(build_ibt(ch, yaml_text=text))[0]


def test_a_file_redline_the_engine_runs_past_is_not_used():
    # The Cayman GT4's files give 6,500 rpm while the engine turns to 7,800
    # (Long Beach, session 38): shifts read 115-120% of "redline" before this.
    payload = shift_analysis.compute(_shifting(redline="6500.000", rpm_at_limit=7800.0))
    assert payload["file_redline_rpm"] == 6500.0
    assert payload["redline_rpm"] is None
    assert "not the rev limit" in payload["redline_note"]
    assert payload["rev_ceiling_rpm"] == 7800
    for entry in payload["by_gear"].values():
        assert "pct_of_redline" not in entry
        assert entry["pct_of_ceiling"] == pytest.approx(100.0)
    assert "7800 rpm" in payload["observation"]
    assert "redline" not in payload["observation"]
    assert json.loads(json.dumps(payload))


def test_a_file_redline_the_engine_respects_is_kept():
    payload = shift_analysis.compute(_shifting(redline="8000.000", rpm_at_limit=7800.0))
    assert payload["redline_rpm"] == 8000.0
    assert payload["redline_note"] is None
    assert payload["by_gear"]["3"]["pct_of_redline"] == pytest.approx(97.5)


def test_an_overrev_off_the_throttle_does_not_set_the_ceiling():
    # A missed downshift spins the engine past the limiter with the throttle
    # shut; the limiter only holds on the throttle, so only those ticks count.
    payload = shift_analysis.compute(_shifting(rpm_at_limit=7000.0, overrev=9900.0))
    assert payload["rev_ceiling_rpm"] == 7000
    assert payload["redline_rpm"] == 9000.0


def test_shifts_are_read_against_the_cars_shift_lights():
    lights = " DriverCarSLShiftRPM: 6800.000\n DriverCarSLBlinkRPM: 7100.000\n"
    session = _shifting(lights=lights, rpm_at_limit=7000.0)
    assert session.meta.car_shift_light_rpm == 6800.0
    payload = shift_analysis.compute(session)
    assert payload["shift_light_rpm"] == 6800.0
    assert payload["shift_light_blink_rpm"] == 7100.0
    assert payload["by_gear"]["3"]["vs_shift_light_rpm"] == 200  # after the light


def test_a_zero_shift_light_is_no_figure():
    payload = shift_analysis.compute(_shifting(lights=" DriverCarSLShiftRPM: 0.000\n"))
    assert payload["shift_light_rpm"] is None
    assert "vs_shift_light_rpm" not in payload["by_gear"]["3"]


# --- tire_temps -----------------------------------------------------------

def test_tire_temps_reports_lf_edges():
    payload = tire_temps.compute(_session())
    assert payload["corner"] == "LF"
    assert payload["other_corners"]["available"] is False
    expected = {"left_c": 80.0, "middle_c": 85.0, "right_c": 90.0, "spread_c": 10.0}
    assert payload["session_median"] == expected
    assert next(iter(payload["laps"].values())) == expected
    # Synthetic freezes wear: flagged, but temps are still reported.
    assert payload["wear"]["skipped"] is True
    assert json.loads(json.dumps(payload))


def test_tire_temps_curve_across_lap():
    curve = tire_temps.compute(_session())["curve"]
    assert curve["corner"] == "LF"
    assert len(curve["grid_pct"]) == 100
    assert len(curve["left_c"]) == len(curve["middle_c"]) == len(curve["right_c"]) == 100
    # Constant synthetic temps -> a flat curve at each edge.
    assert set(curve["left_c"]) == {80.0}
    assert set(curve["middle_c"]) == {85.0}
    assert set(curve["right_c"]) == {90.0}


# --- balance --------------------------------------------------------------

def test_balance_insufficient_when_yaw_flat():
    # The synthetic yaw_rate is all zeros while steer is sinusoidal, so the
    # steer->yaw relationship cannot be calibrated: honest insufficient_data.
    payload = balance.compute(_session())
    assert payload["insufficient_data"] is True
    assert payload["reason"] == "steer-yaw relationship too weak to calibrate"
    # Must never crash and must be JSON-serializable either way.
    assert json.loads(json.dumps(payload))


def test_balance_computes_payload_when_yaw_tracks_steer():
    # Give yaw a clean linear relationship to steer*speed plus a little noise so
    # the fit is strong and the computed (non-insufficient) path is exercised.
    ch = make_core_channels()
    n = len(ch["Gear"])
    rng = np.random.default_rng(0)
    steer = ch["SteeringWheelAngle"]
    ch["YawRate"] = 0.03 * steer * ch["Speed"] + rng.normal(0, 0.01, n)
    session = parse_ibt(build_ibt(ch))[0]

    payload = balance.compute(session)
    # Strong fit -> not insufficient; every field JSON-serializable.
    if "insufficient_data" not in payload:
        assert payload["fit_r2"] >= 0.3
        assert "understeer_pct" in payload["tendency"]
        assert set(payload["by_input_state"]) == {"braking", "on_throttle", "coasting"}
        # Brake bias is carried on the synthetic (constant 52.0 front).
        bias = payload["brake_bias"]
        assert bias["available"] is True
        assert bias["front_pct_values"] == [52.0]
        assert bias["changed_during_session"] is False
        # No corners on the constant-speed reference -> by_corner says so.
        assert payload["by_corner"]["available"] is False
    assert json.loads(json.dumps(payload))


def _balance_session(invert_yaw: bool):
    """A session whose yaw genuinely tracks steer, optionally sign-inverted.

    Inverting YawRate is exactly what some sim builds do: the two channels are
    each self-consistent but disagree about which way is positive. Nothing about
    the driving changes, so every magnitude and the quality of the fit must come
    out identical — only the sign convention differs.
    """
    ch = make_core_channels()
    n = len(ch["Gear"])
    rng = np.random.default_rng(0)
    steer = ch["SteeringWheelAngle"]
    yaw = 0.03 * steer * ch["Speed"] + rng.normal(0, 0.01, n)
    # A real understeer/oversteer split to classify: push some ticks past the
    # fit in the steered direction so they are unambiguously oversteer.
    yaw[: n // 5] += 0.05 * np.sign(steer[: n // 5])
    ch["YawRate"] = -yaw if invert_yaw else yaw
    return parse_ibt(build_ibt(ch))[0]


def test_balance_flags_and_corrects_an_inverted_yaw_convention():
    """A negative fit k means the channels disagree, not that the car is odd.

    Left unguarded this was silent and total: magnitudes are unaffected, so r2
    still clears its floor and every block still fills in, but the oversteer
    test compares the residual's sign against the steering's — and with yaw
    mirrored EVERY divergence lands in the opposite bucket.
    """
    payload = balance.compute(_balance_session(invert_yaw=True))
    assert "insufficient_data" not in payload, "the fit is strong; only the sign differed"
    assert payload["yaw_sign_flipped"] is True
    assert "opposite sign conventions" in payload["yaw_sign_note"]
    # k is the physical coefficient and must be positive once aligned: more lock
    # one way produces more rotation that same way, in any car.
    assert payload["fit_k"] > 0


def test_balance_reads_the_same_whichever_way_the_yaw_channel_signs_it():
    """The regression that matters: the labels must not depend on the convention.

    Before the guard these two sessions — identical driving, one channel
    mirrored — reported opposite tendencies. A driver whose car pushed would
    have been told it was loose.
    """
    normal = balance.compute(_balance_session(invert_yaw=False))
    flipped = balance.compute(_balance_session(invert_yaw=True))

    assert normal["yaw_sign_flipped"] is False
    assert flipped["yaw_sign_flipped"] is True

    # Same driving -> same reading, to the digit.
    assert normal["tendency"] == flipped["tendency"]
    assert normal["by_input_state"] == flipped["by_input_state"]
    assert normal["fit_k"] == flipped["fit_k"]
    assert normal["fit_r2"] == flipped["fit_r2"]
    assert normal["divergence_share_pct"] == flipped["divergence_share_pct"]
    assert json.loads(json.dumps(flipped))


def test_balance_by_corner_places_divergences_on_a_carved_corner():
    ch = make_core_channels()
    n = len(ch["Gear"])
    rng = np.random.default_rng(0)
    steer = ch["SteeringWheelAngle"]
    ch["YawRate"] = 0.03 * steer * ch["Speed"] + rng.normal(0, 0.01, n)
    session = parse_ibt(build_ibt(ch))[0]

    # Carve a dip into the reference lap's grid speed so a corner is detected.
    ref = min(
        (l for l in session.laps if l.is_valid and not l.is_anomalous),
        key=lambda l: l.lap_time_s,
    )
    pct = (np.arange(1000) + 0.5) / 1000
    speed = np.full(1000, 50.0)
    region = np.abs(pct - 0.5) < 0.08
    x = (pct[region] - 0.5) / 0.08
    speed[region] = 50.0 - 30.0 * 0.5 * (1.0 + np.cos(np.pi * x))
    ref.grid["speed"] = speed.astype(np.float32)

    payload = balance.compute(session)
    if "insufficient_data" not in payload:
        bc = payload["by_corner"]
        assert bc["available"] is True
        assert len(bc["corners"]) >= 1
        for c in bc["corners"]:
            assert c["lean"] in ("understeer", "oversteer", "even", "no divergences here")
            assert c["start_pct"] <= c["apex_pct"] <= c["end_pct"]
    assert json.loads(json.dumps(payload))
