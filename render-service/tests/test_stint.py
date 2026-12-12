"""Tests for Phase 3: from the rig to a readable session, fast and measured.

What has to hold:
  - a gzip upload is inflated to the same bytes, and anything that is not a
    whole gzip stream, or would inflate past any telemetry file, is refused;
  - the activity list the rig monitor asks is right, newest first, in seconds
    ago, and forgets old files instead of growing;
  - only plausible rig timings are kept;
  - a parse records when it started and which sessions it wrote.
"""

import gzip
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "render-service"))
sys.path.insert(0, str(ROOT / "parser"))

import app.ingest as ingest  # noqa: E402
from app.activity import KEEP, Activity, clean_timing  # noqa: E402
from app.main import MAX_IBT_BYTES, activity, gunzip_capped, health  # noqa: E402
from test_reference import RecordingConn  # noqa: E402  (same folder)
from tests.synthetic import build_ibt, make_core_channels  # noqa: E402  (parser/tests)


class TestGunzip:
    def test_round_trip(self):
        data = bytes(range(256)) * 1000
        assert gunzip_capped(gzip.compress(data)) == data

    def test_not_gzip_is_refused_with_a_reason(self):
        with pytest.raises(ValueError, match="not"):
            gunzip_capped(b"IRSDK telemetry, not compressed")

    def test_cut_short_is_refused(self):
        whole = gzip.compress(b"x" * 100_000)
        with pytest.raises(ValueError, match="cut short"):
            gunzip_capped(whole[: len(whole) // 2])

    def test_a_bomb_stops_at_the_cap(self):
        bomb = gzip.compress(b"\0" * 2_000_000)
        with pytest.raises(ValueError, match="inflates past"):
            gunzip_capped(bomb, cap=1_000_000)

    def test_the_cap_is_above_any_telemetry_file(self):
        assert MAX_IBT_BYTES > 136 * 1024 * 1024


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class TestActivity:
    def test_a_file_from_upload_to_done(self):
        c = Clock()
        a = Activity(clock=c)
        a.received(7, "own")
        c.t += 2
        a.parsing(7)
        c.t += 40
        a.finished(7, "done", [55, 56])
        c.t += 3
        (it,) = a.snapshot()["ingests"]
        assert it["status"] == "done" and it["session_ids"] == [55, 56]
        assert it["received_s_ago"] == 45.0 and it["finished_s_ago"] == 3.0
        assert it["timing"] == {"queue_s": 2.0, "parse_s": 40.0}

    def test_newest_first_and_bounded(self):
        a = Activity(clock=Clock())
        for i in range(KEEP + 5):
            a.received(i, "own")
        ids = [it["id"] for it in a.snapshot()["ingests"]]
        assert len(ids) == KEEP and ids[0] == KEEP + 4 and ids[-1] == 5

    def test_a_resend_moves_the_file_to_the_front_and_starts_it_over(self):
        a = Activity(clock=Clock())
        a.received(1, "own")
        a.finished(1, "done", [9])
        a.received(2, "own")
        a.received(1, "own")
        first = a.snapshot()["ingests"][0]
        assert first["id"] == 1 and first["status"] == "pending" and first["session_ids"] == []

    def test_the_rig_is_unknown_until_it_pings(self):
        c = Clock()
        a = Activity(clock=c)
        assert a.snapshot()["rig_seen_s_ago"] is None
        a.rig_seen()
        c.t += 30
        assert a.snapshot()["rig_seen_s_ago"] == 30.0

    def test_rig_timing_joins_the_servers(self):
        a = Activity(clock=Clock())
        a.received(3, "own")
        a.rig_timing(3, {"send_s": 12.5})
        assert a.snapshot()["ingests"][0]["timing"] == {"send_s": 12.5}

    def test_unknown_files_are_ignored_not_invented(self):
        a = Activity(clock=Clock())
        a.parsing(99)
        a.finished(99, "done", [1])
        a.rig_timing(99, {"send_s": 1.0})
        assert a.snapshot()["ingests"] == []


class TestCleanTiming:
    def test_keeps_known_plausible_numbers(self):
        assert clean_timing({"settle_s": 5.123, "send_s": 20, "ready_s": 74.0}) == {
            "settle_s": 5.12,
            "send_s": 20.0,
            "ready_s": 74.0,
        }

    @pytest.mark.parametrize(
        "raw",
        [{"send_s": -1}, {"send_s": 1e9}, {"send_s": float("nan")}, {"send_s": "12"}, {"send_s": True}, {"other": 3}],
    )
    def test_drops_the_rest(self, raw):
        assert clean_timing(raw) == {}

    def test_not_a_dict_is_nothing(self):
        assert clean_timing([1, 2]) == {}


def test_health_names_what_the_service_can_do():
    caps = health()
    assert caps["gzip"] and caps["timing"] and caps["activity"] and caps["reference_laps"]


def test_health_from_the_rig_is_a_sign_of_life():
    before = activity()["rig_seen_s_ago"]
    health(rig=1)
    after = activity()["rig_seen_s_ago"]
    assert after is not None and (before is None or after <= before)


def test_a_parse_records_its_start_and_the_sessions_it_wrote(monkeypatch):
    conn = RecordingConn()
    monkeypatch.setattr(ingest, "connect", lambda: conn)
    monkeypatch.setattr(ingest, "merge_session", lambda *a, **k: None)
    a = Activity(clock=Clock())
    monkeypatch.setattr(ingest, "ACTIVITY", a)
    a.received(5, "own")

    ingest.process_file(5, "car_track 2026-12-12 10-00-00.ibt", build_ibt(make_core_channels()), "caden")

    assert conn.statements("UPDATE ingest_files SET status='parsing', parse_started_at=now()")
    (it,) = a.snapshot()["ingests"]
    assert it["status"] == "done"
    assert len(it["session_ids"]) == len(conn.statements("INSERT INTO sessions")) >= 1
    assert "parse_s" in it["timing"]


def test_a_failed_parse_is_reported_as_failed(monkeypatch):
    conn = RecordingConn()
    monkeypatch.setattr(ingest, "connect", lambda: conn)
    a = Activity(clock=Clock())
    monkeypatch.setattr(ingest, "ACTIVITY", a)
    a.received(6, "own")
    ingest.process_file(6, "broken.ibt", b"not telemetry", "caden")
    (it,) = a.snapshot()["ingests"]
    assert it["status"] == "failed" and it["session_ids"] == []
