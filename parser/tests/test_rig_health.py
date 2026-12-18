"""Rig and PC health in the hardware payload (2026-12-18, the Rig page).

Each test plants a known fault in a synthetic file -- a one-tick pedal jump, a
frame-rate sag at the same place on several laps, a gap in the record, a
force-feedback setting -- and asserts the payload finds exactly that, and that
a clean file says it found nothing rather than going quiet.
"""

import json

import numpy as np

from proctor_parser import parse_ibt
from proctor_parser.analysis import hardware
from tests.synthetic import build_ibt, make_core_channels

TPL = 720  # ticks per synthetic lap


def _hw(ch, var_types=None):
    return hardware.compute(parse_ibt(build_ibt(ch, var_types=var_types))[0])


def _at(lap, tick):
    return lap * TPL + tick


# --- frame rate ------------------------------------------------------------

def test_steady_frame_rate_says_so():
    fr = _hw(make_core_channels())["frame_rate"]
    assert fr["available"] is True
    assert fr["median_fps"] == 120.0
    assert fr["dips"] == 0
    assert "steady" in fr["finding"]
    # The share of driving below each common refresh rate is there for the
    # screen to set against the chosen monitor: none of it is under 120.
    assert fr["share_below_pct"]["120"] == 0.0
    assert fr["share_below_pct"]["144"] == 100.0


def test_frame_dips_at_the_same_place_are_called_repeats():
    ch = make_core_channels()
    fps = ch["FrameRate"].copy()
    # A sag to 70 fps for half a second at 40% of laps 2, 3 and 4 (the same
    # stretch of road), and one stray sag at 80% of lap 6.
    for lap in (2, 3, 4):
        fps[_at(lap, 288):_at(lap, 318)] = 70.0
    fps[_at(6, 576):_at(6, 582)] = 60.0
    ch["FrameRate"] = fps
    fr = _hw(ch)["frame_rate"]
    assert fr["dips"] == 4
    assert fr["min_fps"] == 60.0
    assert len(fr["repeat_places"]) == 1
    place = fr["repeat_places"][0]
    assert place["laps"] == 3
    assert abs(place["at_pct"] - 40.0) < 1.0
    assert fr["dips_at_repeat_places"] == 3


# --- one-tick jumps on the inputs ------------------------------------------

def test_one_tick_pedal_jump_is_a_glitch_but_a_fast_press_is_not():
    ch = make_core_channels()
    br = ch["BrakeRaw"].copy()
    br[_at(3, 400)] = 0.45            # a lone tick at 45% on a straight
    # A fast but real stab: 0 -> 100% in six ticks, held, released.
    br[_at(4, 400):_at(4, 406)] = np.linspace(0.15, 0.9, 6)
    br[_at(4, 406):_at(4, 420)] = 1.0
    ch["BrakeRaw"] = br
    g = _hw(ch)["input_glitches"]
    brake = g["brake"]
    assert brake["checked"] is True
    assert brake["jumps"] == 1
    assert brake["largest_pct"] == 45.0
    assert brake["where"][0]["lap"] == 3


def test_steering_glitch_is_reported_in_degrees():
    ch = make_core_channels()
    st = ch["SteeringWheelAngle"].copy()
    i = _at(2, 180)                    # the top of the sine: the wheel is still
    st[i] = st[i - 1] + np.radians(9.0)
    ch["SteeringWheelAngle"] = st
    g = _hw(ch)["input_glitches"]["steering"]
    assert g["jumps"] == 1
    assert abs(g["largest_deg"] - 9.0) < 0.2


def test_throttle_needs_the_raw_channel():
    # The processed throttle carries the car's own blips on downshifts, so a
    # jump on it is not the pedal's: without ThrottleRaw the check is not run.
    g = _hw(make_core_channels())["input_glitches"]["throttle"]
    assert g["checked"] is False
    assert "ThrottleRaw" in g["reason"]

    ch = make_core_channels()
    raw = ch["Throttle"].copy()
    raw[_at(5, 500)] = 0.6             # a dropout to 60% on a flat-out straight
    ch["ThrottleRaw"] = raw
    g = _hw(ch)["input_glitches"]["throttle"]
    assert g["checked"] is True
    assert g["jumps"] == 1
    assert g["largest_pct"] == 40.0


def test_clean_inputs_say_nothing_jumped():
    g = _hw(make_core_channels())["input_glitches"]
    assert g["brake"]["jumps"] == 0
    assert g["steering"]["jumps"] == 0
    assert "lag" in g["lag_note"]     # what the file cannot see is said


# --- pedal range ------------------------------------------------------------

def test_throttle_that_never_reaches_full_is_noticed():
    ch = make_core_channels()
    ch["ThrottleRaw"] = np.minimum(ch["Throttle"], 0.962)
    payload = _hw(ch)
    thr = payload["pedal_range"]["throttle"]
    assert thr["source"] == "ThrottleRaw"
    assert thr["ceiling_pct"] == 96.2
    assert thr["reaches_full"] is False
    areas = [c["area"] for c in payload["areas_of_concern"]["concerns"]]
    assert "throttle range" in areas


def test_throttle_that_never_returns_to_zero_is_noticed():
    ch = make_core_channels()
    ch["ThrottleRaw"] = np.maximum(ch["Throttle"], 0.03)
    thr = _hw(ch)["pedal_range"]["throttle"]
    assert thr["floor_pct"] == 3.0
    assert thr["returns_to_zero"] is False


# --- force-feedback setting -------------------------------------------------

def _linear_ffb(ch, max_nm):
    torque = np.abs(ch["SteeringWheelTorque"])
    ch["SteeringWheelPctTorque"] = np.minimum(1.0, torque / max_nm)
    return ch


def test_max_force_is_worked_out_when_the_share_follows_the_torque():
    ch = make_core_channels()
    # Column torque spread evenly over 4..20 Nm round the lap (a triangle
    # wave); the rig set to 16 Nm, so it is at full wherever the torque passes
    # 16, a quarter of the time.
    dist = ch["LapDistPct"]
    ch["SteeringWheelTorque"] = 4.0 + 16.0 * (1.0 - np.abs(2.0 * dist - 1.0))
    _linear_ffb(ch, 16.0)
    ffb = _hw(ch)["ffb_setting"]
    assert ffb["max_force_nm"] == 16.0
    assert "worked out" in ffb["source"]
    moving = ch["Speed"] > 5
    expect = 100.0 * float((ch["SteeringWheelTorque"][moving] >= 16.0).mean())
    assert abs(ffb["at_full_pct"] - expect) < 0.5
    # The column torque the setting would need for each share at full.
    alts = {a["at_full_pct"]: a["max_force_nm"] for a in ffb["alternatives"]}
    assert alts[0.0] == round(float(ch["SteeringWheelTorque"][moving].max()), 1)
    # Evenly spread torque: 5% of the time above 19.2 Nm, 1% above 19.84.
    assert abs(alts[5.0] - 19.2) <= 0.15
    assert abs(alts[1.0] - 19.8) <= 0.15
    assert alts[5.0] <= alts[2.0] <= alts[1.0] <= alts[0.5] <= alts[0.1] <= alts[0.0]


def test_max_force_is_not_guessed_when_the_share_bends():
    ch = make_core_channels()
    dist = ch["LapDistPct"]
    ch["SteeringWheelTorque"] = 12.0 + 8.0 * np.sin(dist * 2 * np.pi)
    # A curve, as non-linear mode or a minimum force would make it.
    ch["SteeringWheelPctTorque"] = np.minimum(1.0, np.sqrt(ch["SteeringWheelTorque"] / 30.0))
    ffb = _hw(ch)["ffb_setting"]
    assert ffb["max_force_nm"] is None
    assert "straight line" in ffb["reason"]
    assert ffb["alternatives"]          # the column torque is still measured


def test_max_force_channel_is_read_when_the_file_has_it():
    ch = make_core_channels()
    ch["SteeringWheelMaxForceNm"] = np.full(len(ch["Speed"]), 30.0)
    ffb = _hw(ch)["ffb_setting"]
    assert ffb["max_force_nm"] == 30.0
    assert ffb["source"] == "SteeringWheelMaxForceNm"


# --- the record itself ------------------------------------------------------

def test_gaps_in_the_record_are_counted():
    ch = make_core_channels()
    n = len(ch["Speed"])
    t = np.arange(n) / 60.0
    t[_at(3, 300):] += 3 / 60.0        # three ticks missing mid-lap 3
    ch["SessionTime"] = t
    gaps = _hw(ch, var_types={"SessionTime": 5})["record_gaps"]
    assert gaps["available"] is True
    assert gaps["gaps"] == 1
    assert gaps["missing_ticks"] == 3
    assert abs(gaps["longest_gap_ms"] - 66.7) < 0.2


def test_record_gaps_need_session_time():
    gaps = _hw(make_core_channels())["record_gaps"]
    assert gaps["available"] is False
    assert "SessionTime" in gaps["reason"]


def test_a_whole_record_says_so():
    ch = make_core_channels()
    ch["SessionTime"] = np.arange(len(ch["Speed"])) / 60.0
    gaps = _hw(ch, var_types={"SessionTime": 5})["record_gaps"]
    assert gaps["gaps"] == 0
    assert "finding" in gaps


# --- network and PC load ----------------------------------------------------

def test_offline_latency_of_zero_is_missing_not_zero():
    ch = make_core_channels()
    ch["ChanLatency"] = np.zeros(len(ch["Speed"]))
    net = _hw(ch)["network"]
    assert net["available"] is False
    assert "offline" in net["reason"]


def test_latency_spikes_are_counted():
    ch = make_core_channels()
    lat = np.full(len(ch["Speed"]), 0.040)
    lat[_at(4, 100):_at(4, 160)] = 0.400  # a second at 400 ms
    ch["ChanLatency"] = lat
    net = _hw(ch)["network"]
    assert net["available"] is True
    assert net["median_ms"] == 40.0
    assert net["spikes"] == 1
    assert net["max_ms"] == 400.0


def test_gpu_load_during_frame_dips():
    ch = make_core_channels()
    n = len(ch["Speed"])
    fps = ch["FrameRate"].copy()
    gpu = np.full(n, 0.70)
    for lap in (2, 3, 4):
        fps[_at(lap, 288):_at(lap, 318)] = 70.0
        gpu[_at(lap, 288):_at(lap, 318)] = 0.99
    ch["FrameRate"] = fps
    ch["GpuUsage"] = gpu
    load = _hw(ch)["system_load"]
    assert load["available"] is True
    g = load["channels"]["gpu"]
    assert g["in_dips_pct"] == 99.0
    assert g["elsewhere_pct"] == 70.0


def test_load_of_zero_all_session_is_not_an_idle_pc():
    ch = make_core_channels()
    ch["CpuUsageFG"] = np.zeros(len(ch["Speed"]))
    load = _hw(ch)["system_load"]
    assert load["available"] is False


def test_rig_health_payload_is_json():
    ch = make_core_channels()
    ch["SessionTime"] = np.arange(len(ch["Speed"])) / 60.0
    ch["ThrottleRaw"] = ch["Throttle"].copy()
    payload = _hw(ch, var_types={"SessionTime": 5})
    back = json.loads(json.dumps(payload))
    for key in ("frame_rate", "input_glitches", "pedal_range", "ffb_setting",
                "record_gaps", "network", "system_load"):
        assert key in back


# --- a channel that is there but reads nothing (2026-12-18 bug sweep) ---------

def test_throttle_raw_that_reads_nothing_falls_back_and_does_not_sink_the_payload():
    # Before the fix an all-NaN ThrottleRaw raised inside pedal_range, and the
    # whole hardware payload (brake ceiling, ABS, force feedback) was lost.
    ch = make_core_channels()
    ch["ThrottleRaw"] = np.full(len(ch["Speed"]), np.nan, dtype=np.float32)
    hw = _hw(ch)
    assert hw["brake_vs_raw"]  # the older readings are still there
    thr = hw["pedal_range"]["throttle"]
    assert thr["source"] == "Throttle"
    assert "processed" in thr["note"]


def test_session_time_that_reads_nothing_is_not_called_gap_free():
    ch = make_core_channels()
    ch["SessionTime"] = np.full(len(ch["Speed"]), np.nan)
    rg = _hw(ch, var_types={"SessionTime": 5})["record_gaps"]
    assert rg["available"] is False
    assert "no readings" in rg["reason"]
    assert "finding" not in rg


def test_a_block_that_fails_says_so_and_the_rest_stand(monkeypatch):
    from proctor_parser.analysis import rig_health

    def broken(*_args):
        raise ZeroDivisionError("planted")

    monkeypatch.setattr(rig_health, "network", broken)
    hw = _hw(make_core_channels())
    assert hw["network"]["available"] is False
    assert "ZeroDivisionError" in hw["network"]["reason"]
    assert hw["frame_rate"]["available"] is True
    assert hw["brake_vs_raw"]
    json.dumps(hw)
