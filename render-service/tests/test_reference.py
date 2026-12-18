"""Tests for reference laps (app/reference.py and the ingest path that uses it).

What has to hold:
  - a reference that matches none of the driver's own sessions is refused with
    a sentence, and nothing of it is stored;
  - a matching one is stored as role='reference' with the driver's label, and
    never widens the track boundary (someone else's driving must not change the
    driver's own picture of the track);
  - the driver's own uploads are untouched by any of this.
"""

import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "render-service"))
sys.path.insert(0, str(ROOT / "parser"))

import app.ingest as ingest  # noqa: E402
from app.reference import (  # noqa: E402
    LABEL_MAX,
    ReferenceRefused,
    clean_label,
    describe,
    refusal,
)
from tests.synthetic import build_ibt, make_core_channels  # noqa: E402  (parser/tests)


class TestCleanLabel:
    def test_keeps_a_plain_name(self):
        assert clean_label("Alex") == "Alex"

    def test_one_tidy_line(self):
        assert clean_label("  Coach\n  Dave\t") == "Coach Dave"

    def test_drops_invisible_and_bidi_characters(self):
        assert clean_label("Al‮ex​") == "Al ex"

    def test_caps_the_length(self):
        assert len(clean_label("x" * 100)) == LABEL_MAX

    @pytest.mark.parametrize("raw", [None, 42, "", "   ", "​"])
    def test_nothing_usable_is_empty(self, raw):
        assert clean_label(raw) == ""


def _meta(**kw):
    base = dict(car_name="Porsche 911 GT3 R (992)", track_name="Road Atlanta", track_config="Full Course")
    base.update(kw)
    return SimpleNamespace(**base)


class TestRefusal:
    def test_names_the_car_and_layout_and_the_rule(self):
        text = refusal([_meta()])
        assert "the Porsche 911 GT3 R (992) at Road Atlanta, Full Course" in text
        assert "same car and same layout" in text

    def test_a_file_of_several_sessions_names_each_combination_once(self):
        text = refusal([_meta(), _meta(), _meta(car_name="BMW M4 GT3")])
        assert text.count("Porsche") == 1 and "BMW M4 GT3" in text

    def test_an_empty_file_says_so(self):
        assert "no session" in refusal([])

    def test_describe_without_a_layout_name(self):
        assert describe(_meta(track_config=None)) == "the Porsche 911 GT3 R (992) at Road Atlanta"


# ─────────────────────────────────────────────────────────────────────────────
# The ingest path, against a connection that records what it is asked to do.
# ─────────────────────────────────────────────────────────────────────────────


class RecordingConn:
    def __init__(self):
        self.sql: list[tuple[str, tuple | dict | None]] = []
        self.copied_rows = 0
        self.rows: list[list] = []
        self._next_id = 100

    def execute(self, sql, params=None):
        self.sql.append((" ".join(sql.split()), params))
        conn = self

        class Result:
            def fetchone(self_inner):
                conn._next_id += 1
                return (conn._next_id,)

        return Result()

    @contextmanager
    def transaction(self):
        yield

    def cursor(self):
        conn = self

        class Copy:
            def write_row(self_inner, row):
                conn.copied_rows += 1
                conn.rows.append(row)

        class Cur:
            def __enter__(self_inner):
                return self_inner

            def __exit__(self_inner, *a):
                return False

            @contextmanager
            def copy(self_inner, _sql):
                yield Copy()

        return Cur()

    def close(self):
        pass

    def statements(self, start: str) -> list[tuple[str, object]]:
        return [(s, p) for s, p in self.sql if s.startswith(start)]


@pytest.fixture
def ibt_bytes():
    return build_ibt(make_core_channels(slow_lap=None, incident_lap=None))


@pytest.fixture
def wired(monkeypatch):
    conn = RecordingConn()
    merges: list = []
    monkeypatch.setattr(ingest, "connect", lambda: conn)
    monkeypatch.setattr(ingest, "merge_session", lambda *a, **k: merges.append((a, k)))
    return conn, merges


def _final_status(conn):
    updates = [p for s, p in conn.sql if s.startswith("UPDATE ingest_files SET status='done'") or s.startswith("UPDATE ingest_files SET status='failed'")]
    done = conn.statements("UPDATE ingest_files SET status='done'")
    failed = conn.statements("UPDATE ingest_files SET status='failed'")
    assert len(updates) == 1, conn.sql
    return ("done", None) if done else ("failed", failed[0][1][0])


class TestIngestRoles:
    def test_own_upload_is_stored_as_own_and_merges_the_boundary(self, wired, ibt_bytes):
        conn, merges = wired
        ingest.process_file(1, "t 2026-12-11 10-00-00.ibt", ibt_bytes, "caden")
        assert _final_status(conn)[0] == "done"
        inserts = conn.statements("INSERT INTO sessions")
        assert inserts and all(p[-2:] == ("own", None) for _, p in inserts)
        assert len(merges) == len(inserts)

    def test_the_log_says_which_valid_laps_were_timed_at_the_line(self, wired, ibt_bytes, caplog):
        conn, _ = wired
        with caplog.at_level("INFO", logger="proctor.ingest"):
            ingest.process_file(6, "t 2026-12-15 10-00-00.ibt", ibt_bytes, "caden")
        assert _final_status(conn)[0] == "done"
        assert "5 of 5 valid laps timed at the line" in caplog.text

        # Around lap 3's first tick (2160) the car sits mid-track: no line there.
        ch = make_core_channels(slow_lap=None, incident_lap=None)
        ch["LapDistPct"][2150:2170] = 0.5
        caplog.clear()
        with caplog.at_level("INFO", logger="proctor.ingest"):
            ingest.process_file(7, "t 2026-12-15 11-00-00.ibt", build_ibt(ch), "caden")
        assert "3 of 5 valid laps timed at the line; by ticks: [2, 3]" in caplog.text

    def test_every_trace_row_carries_the_laps_own_clock(self, wired, ibt_bytes):
        conn, _ = wired
        ingest.process_file(5, "t 2026-12-14 10-00-00.ibt", ibt_bytes, "caden")
        assert _final_status(conn)[0] == "done"
        at = 1 + ingest.TRACE_COLUMNS.index("elapsed_s")  # after lap_id
        assert conn.rows and all(len(r) == 1 + len(ingest.TRACE_COLUMNS) for r in conn.rows)
        for row in conn.rows:
            clock = row[at]
            assert len(clock) == 1000 and clock[0] == 0.0
            assert all(b >= a for a, b in zip(clock, clock[1:]))

    def test_trace_rows_carry_what_was_under_the_car_as_whole_numbers(self, wired, monkeypatch):
        conn, _ = wired
        ch = make_core_channels(slow_lap=None, incident_lap=None)
        n = len(ch["Lap"])
        ch["PlayerTrackSurface"] = np.full(n, 3.0)
        ch["PlayerTrackSurfaceMaterial"] = np.full(n, 1.0)
        ch["PlayerTrackSurfaceMaterial"][n // 2 : n // 2 + 3] = 12.0  # a kerb
        ingest.process_file(8, "t 2026-12-15 12-00-00.ibt", build_ibt(ch), "caden")
        assert _final_status(conn)[0] == "done"
        at = 1 + ingest.TRACE_COLUMNS.index("surface")
        surfaces = [row[at] for row in conn.rows]
        assert surfaces and all(len(s) == 1000 for s in surfaces)
        # Whole numbers, which a SMALLINT[] column reads; floats it does not.
        assert all(type(v) is int for s in surfaces for v in s)
        assert any(3 in s for s in surfaces)

    def test_a_file_without_the_surface_channel_writes_null_not_road(self, wired, ibt_bytes):
        conn, _ = wired
        ingest.process_file(9, "t 2026-12-15 13-00-00.ibt", ibt_bytes, "caden")
        at = 1 + ingest.TRACE_COLUMNS.index("surface")
        assert conn.rows and all(row[at] is None for row in conn.rows)

    def test_wheel_slip_rows_write_a_stopped_car_as_null_not_a_number(self, wired, ibt_bytes):
        conn, _ = wired
        ingest.process_file(10, "t 2026-12-18 10-00-00.ibt", ibt_bytes, "caden")
        assert _final_status(conn)[0] == "done"
        at = 1 + ingest.TRACE_COLUMNS.index("slip_front")
        slips = [row[at] for row in conn.rows]
        assert slips and all(len(s) == 1000 for s in slips)
        values = [v for s in slips for v in s]
        # The out lap's stationary start: NULL elements, never NaN or 0.
        assert None in values
        assert not any(isinstance(v, float) and v != v for v in values)
        # No ride-height channel in this file: the column is NULL, not zeros.
        ride = 1 + ingest.TRACE_COLUMNS.index("ride_front")
        assert all(row[ride] is None for row in conn.rows)

    def test_unmatched_reference_is_refused_and_stores_nothing(self, wired, ibt_bytes, monkeypatch):
        conn, merges = wired
        monkeypatch.setattr(ingest, "matching_own_session", lambda *a: None)
        ingest.process_file(2, "r 2026-12-11 10-00-00.ibt", ibt_bytes, "caden", "reference", "Alex")
        status, detail = _final_status(conn)
        assert status == "failed"
        # The driver's sentence, not an exception dump.
        assert detail.startswith("Not added: this file is the Test Car GT3 at Testland")
        assert "ReferenceRefused" not in detail
        assert not conn.statements("INSERT INTO sessions")
        assert conn.copied_rows == 0 and merges == []
        # Only an earlier run's REFERENCE rows are ever cleared, never own ones.
        cleared = conn.statements("DELETE FROM sessions")
        assert cleared and all("role='reference'" in s for s, _ in cleared)

    def test_matched_reference_is_stored_labelled_and_never_merges(self, wired, ibt_bytes, monkeypatch):
        conn, merges = wired
        asked = []
        monkeypatch.setattr(
            ingest, "matching_own_session", lambda c, user, meta, ingest_id: asked.append(ingest_id) or 7
        )
        ingest.process_file(3, "r 2026-12-11 10-00-00.ibt", ibt_bytes, "caden", "reference", "Alex")
        assert _final_status(conn)[0] == "done"
        inserts = conn.statements("INSERT INTO sessions")
        assert inserts and all(p[-2:] == ("reference", "Alex") for _, p in inserts)
        assert conn.copied_rows > 0
        assert merges == []
        # The file being added is excluded from its own match.
        assert set(asked) == {3}

    def test_reference_keeps_only_the_sessions_that_match(self, wired, monkeypatch):
        conn, _ = wired
        ch = make_core_channels(slow_lap=None, incident_lap=None, session_break_at_lap=4)
        data = build_ibt(ch)
        calls = {"n": 0}

        def first_only(*a):
            calls["n"] += 1
            return 7 if calls["n"] == 1 else None

        monkeypatch.setattr(ingest, "matching_own_session", first_only)
        ingest.process_file(4, "r 2026-12-11 10-00-00.ibt", data, "caden", "reference", "Alex")
        assert _final_status(conn)[0] == "done"
        assert calls["n"] >= 2
        assert len(conn.statements("INSERT INTO sessions")) == 1


def test_refused_is_a_plain_exception_with_the_reason():
    assert str(ReferenceRefused("why")) == "why"


def test_health_says_the_service_keeps_reference_laps():
    # The web app asks this before sending another driver's file: a service
    # without it would store that file as one of the driver's own sessions.
    from app.main import health

    assert health()["reference_laps"] is True


def test_the_file_check_knows_the_columns_the_ingest_writes():
    """parser/check_ibt.py checks each lap's grid against the columns this
    service writes; the two lists must not drift apart."""
    from proctor_parser.check import NULLABLE_TRACE_COLUMNS, TRACE_COLUMNS

    assert TRACE_COLUMNS == ingest.TRACE_COLUMNS
    # The nullable ones are the ones 001/008/009/010 left nullable; the rest are NOT NULL.
    assert NULLABLE_TRACE_COLUMNS == {
        "abs_active", "elapsed_s", "surface", "slip_front", "slip_rear", "ride_front", "ride_rear",
    }
