"""Golden-fixture tests against real .ibt files.

Each file's test skips cleanly when that file is not on this machine, so the
suite is honest about what it actually verified. Expected values for Long
Beach and Mugello come from prior verified parses; Road Atlanta was measured
in this repo (Section 3 gate).
"""

import os
from pathlib import Path

import pytest

from proctor_parser import IbtFile, parse_ibt
from proctor_parser.analysis import compute_all
from proctor_parser.check import (
    GOLDEN_HEADERS,
    KNOWN_GOOD,
    compare_known_good,
    golden_readings,
    main_session,
)

SEARCH_DIRS = [
    Path(os.environ.get("PROCTOR_FIXTURE_DIR", "")),
    Path.home() / "OneDrive" / "Documents" / "iRacing" / "Telemetry",
    Path.home() / "Documents" / "iRacing" / "telemetry",
    Path.home() / "Downloads",
    Path(__file__).parent / "fixtures",
]

# Keyed by exact filename: track-name tokens are ambiguous (the telemetry
# folder holds many sessions per track) and each golden number belongs to one
# specific verified file. The values live in proctor_parser/check.py, which the
# one-command file check (check_ibt.py) reads too.
GOLDEN = GOLDEN_HEADERS


def find_fixture(filename: str) -> Path | None:
    for d in SEARCH_DIRS:
        if not d or not d.is_dir():
            continue
        candidate = d / filename
        if candidate.is_file():
            return candidate
    return None


@pytest.mark.parametrize("token", list(GOLDEN))
def test_golden_header(token):
    path = find_fixture(token)
    if path is None:
        pytest.skip(f"fixture file for '{token}' not present on this machine")
    ibt = IbtFile.from_path(path)
    exp = GOLDEN[token]
    assert ibt.header.num_vars == exp["num_vars"]
    assert ibt.header.buf_len == exp["buf_len"]
    assert ibt.header.tick_rate == exp["tick_rate"]
    assert ibt.record_count == exp["records"]
    assert ibt.missing_core_channels() == []


@pytest.mark.parametrize("token", list(GOLDEN))
def test_golden_parse(token):
    path = find_fixture(token)
    if path is None:
        pytest.skip(f"fixture file for '{token}' not present on this machine")
    sessions = parse_ibt(IbtFile.from_path(path))
    assert sessions, "at least one session"
    exp = GOLDEN[token]
    if "wear_masked" in exp:
        assert sessions[0].meta.wear_masked is exp["wear_masked"]

    all_laps = [lap for s in sessions for lap in s.laps]
    valid = [lap for lap in all_laps if lap.is_valid]
    assert all_laps, "laps segmented"
    # Real driving: any valid lap has a plausible lap time.
    for lap in valid:
        assert 30.0 < lap.lap_time_s < 600.0
    # Every valid lap is timed from line to line, between ticks
    # (laps.line_to_line). One that is not was cut where the lap counter
    # changed with no line crossing near it, and its time is the counter's.
    for lap in valid:
        assert lap.timed_at_line, f"lap {lap.lap_number}: no line crossing at both ends"
        assert lap.grid["elapsed_s"][-1] < lap.lap_time_s
    # First lap of the file is never valid (out lap by definition).
    assert all_laps[0].is_valid is False


@pytest.mark.parametrize("token", list(KNOWN_GOOD))
def test_golden_module_readings(token):
    """CLAUDE.md's regression tripwire, asserted: brake ceiling, pedal noise
    spikes, left-foot braking and the pace trend on the known-good file.

    These were prose until 2026-12-16, checked only when someone remembered.
    A deliberate change that moves one: re-measure, and update it in
    proctor_parser/check.py KNOWN_GOOD and CLAUDE.md in the same commit."""
    path = find_fixture(token)
    if path is None:
        pytest.skip(f"fixture file for '{token}' not present on this machine")
    sessions = parse_ibt(IbtFile.from_path(path))
    readings = golden_readings(compute_all(sessions[main_session(sessions)]))
    results = compare_known_good(readings, KNOWN_GOOD[token])
    failed = [text for level, text in results if level != "OK"]
    assert failed == [], "; ".join(failed)
    assert readings["left_foot_braking"] is True
