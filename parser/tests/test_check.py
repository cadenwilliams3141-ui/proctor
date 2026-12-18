"""The file check (proctor_parser/check.py): what it passes, what it fails.

The real files are on the rig; these build .ibt bytes with tests.synthetic so
every path the check reads is exercised against the real parser and modules,
not against hand-written payloads.
"""

from pathlib import Path

import numpy as np

from proctor_parser.analysis import compute_all
from proctor_parser.check import (
    GOLDEN_HEADERS,
    KNOWN_GOOD,
    check,
    compare_known_good,
    golden_readings,
    json_problem,
    _nonfinite_path,
)
from proctor_parser import parse_ibt
from tests.synthetic import build_ibt, make_core_channels

# 40 s laps at 60 Hz: inside the check's plausible lap-time range.
TICKS = 2400


def _write(tmp_path: Path, channels: dict, name: str = "synthetic.ibt") -> Path:
    p = tmp_path / name
    p.write_bytes(build_ibt(channels))
    return p


def test_a_clean_synthetic_file_is_ready(tmp_path):
    ch = make_core_channels(n_laps=12, ticks_per_lap=TICKS, slow_lap=None, incident_lap=None)
    rep = check(_write(tmp_path, ch))
    assert not rep.failed, rep.text()
    texts = [f.text for f in rep.findings]
    assert any("valid laps timed at the line" in t for t in texts)
    assert any(t.startswith("grid: every lap carries every column") for t in texts)
    # The synthetic circuit has constant speed and no surface channels: both
    # are said, as warnings, never passed over.
    assert any("no corners found" in t for t in texts)
    assert any("PlayerTrackSurface absent" in t for t in texts)
    # No suspension channels: one warning for all twelve, not twelve.
    assert sum("suspension channels" in t for t in texts) == 1


def test_suspension_channels_are_reported_as_one(tmp_path):
    ch = make_core_channels(n_laps=12, ticks_per_lap=TICKS, slow_lap=None, incident_lap=None)
    n = len(ch["Lap"])
    for c in ("LF", "RF", "LR", "RR"):
        ch[f"{c}shockVel"] = np.sin(np.arange(n) / 9.0) * 0.03
        ch[f"{c}shockDefl"] = np.full(n, 0.05)
        ch[f"{c}rideHeight"] = np.full(n, 0.06)
    texts = [f.text for f in check(_write(tmp_path, ch)).findings]
    assert any(t.startswith("all 12 suspension channels present") for t in texts)
    del ch["RRrideHeight"]
    texts = [f.text for f in check(_write(tmp_path, ch, "partial.ibt")).findings]
    assert any("suspension channels: 11 of 12" in t and "RRrideHeight" in t for t in texts)


def test_rig_channels_and_readings_are_reported(tmp_path):
    """The rig and PC channels are their own line, never counted as suspension,
    and each rig reading prints a figure or the reason it has none."""
    ch = make_core_channels(n_laps=12, ticks_per_lap=TICKS, slow_lap=None, incident_lap=None)
    ch["ThrottleRaw"] = ch["Throttle"].copy()
    texts = [f.text for f in check(_write(tmp_path, ch)).findings]
    assert any(t.startswith("rig and PC channels: 1 of 9") for t in texts)
    assert not any("suspension channels:" in t and "ThrottleRaw" in t for t in texts)
    assert any(t.startswith("rig: frame rate median 120.0 fps") for t in texts)
    assert any(t.startswith("rig: one-tick jumps: brake 0, throttle 0, steering 0") for t in texts)
    assert any(t == "rig: record: SessionTime is not in this file" for t in texts)


def test_every_known_good_reading_is_found_where_the_modules_write_it():
    """A key path that drifts from the module's payload would read None on
    the rig and fail the golden test for the wrong reason."""
    ch = make_core_channels(n_laps=12, ticks_per_lap=TICKS, slow_lap=None, incident_lap=None)
    sessions = parse_ibt(build_ibt(ch))
    readings = golden_readings(compute_all(sessions[0]))
    expected_keys = set(next(iter(KNOWN_GOOD.values()))) | {"left_foot_braking"}
    assert expected_keys <= set(readings)
    missing = [k for k in expected_keys if readings[k] is None]
    assert missing == [], f"not measured on a session that has them: {missing}"
    # Brake and throttle change on the same tick every lap: overlap, the
    # left-foot signature.
    assert readings["left_foot_braking"] is True


def test_a_missing_core_channel_fails_and_stops(tmp_path):
    ch = make_core_channels(n_laps=4, ticks_per_lap=TICKS)
    del ch["Speed"]
    rep = check(_write(tmp_path, ch))
    assert rep.failed
    assert any("core channels missing" in f.text and "Speed" in f.text for f in rep.findings)
    assert not any(f.section.startswith("session") for f in rep.findings)


def test_implausible_lap_times_fail(tmp_path):
    ch = make_core_channels(n_laps=6, ticks_per_lap=720)  # 12 s laps
    rep = check(_write(tmp_path, ch))
    assert any(f.level == "FAIL" and "implausible time" in f.text for f in rep.findings)


def test_nan_in_a_payload_is_what_postgres_refuses():
    payload = {"a": {"b": [1.0, float("nan")]}, "c": 2}
    assert json_problem(payload) is not None
    assert _nonfinite_path(payload) == "a.b[1]"
    assert json_problem({"a": [1.0, 2.0], "b": None}) is None
    assert _nonfinite_path({"x": float("inf")}) == "x"


def test_known_good_comparison():
    out = compare_known_good(
        {"x": 1.03, "y": None, "z": 5},
        {"x": (1.0, 0.05), "y": (1.0, 0.0), "z": (4, 0)},
    )
    assert [lvl for lvl, _ in out] == ["OK", "FAIL", "FAIL"]
    assert "not measured" in out[1][1]


def test_every_known_good_file_is_a_golden_file():
    assert set(KNOWN_GOOD) <= set(GOLDEN_HEADERS)
