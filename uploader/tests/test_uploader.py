"""Tests for the rig uploader's Phase 3 behaviour.

What has to hold:
  - a file is sent only once it has stopped growing, however long the stint
    (until Phase 3 a stint over 30 minutes was skipped until a restart);
  - the ingest service is pinged while the file grows, at most every few
    minutes, and never blocks the watching;
  - the file is gzip-compressed only when the service says it can take that,
    and what is sent inflates to the same bytes;
  - every step is timed and reported, on this machine's clock.

No network: requests is replaced by a recorder.
"""

import gzip
import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import uploader  # noqa: E402
from uploader import Service, WriteFinished, base_url, follow, send, timing_line, wait_for_write_finish  # noqa: E402


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def sleep(self, s):
        self.t += s


class GrowingFile:
    """A path whose size follows a script: one size per poll."""

    def __init__(self, sizes):
        self.sizes = list(sizes)
        self.i = 0

    def stat(self):
        if self.i >= len(self.sizes):
            size = self.sizes[-1]
        else:
            size = self.sizes[self.i]
        self.i += 1
        if size is None:
            raise OSError("gone")

        class S:
            st_size = size

        return S()


class TestWaitForWriteFinish:
    def test_waits_until_the_size_holds_still(self):
        clock = FakeClock()
        f = GrowingFile([10, 20, 30] + [30] * 20)
        done = wait_for_write_finish(f, clock=clock, sleep=clock.sleep)
        assert isinstance(done, WriteFinished)
        assert done.last_change == 2.0  # the poll that saw 30
        assert clock.t >= 2.0 + uploader.STABLE_SECONDS

    def test_a_stint_longer_than_half_an_hour_is_still_sent(self):
        clock = FakeClock()
        growing = list(range(1, 3 * 3600))  # three hours of growth, one poll a second
        f = GrowingFile(growing + [growing[-1]] * 20)
        done = wait_for_write_finish(f, clock=clock, sleep=clock.sleep)
        assert done is not None and done.last_change > 30 * 60

    def test_a_file_already_finished_has_no_known_close_time(self):
        clock = FakeClock()
        done = wait_for_write_finish(GrowingFile([500] * 20), clock=clock, sleep=clock.sleep)
        assert done is not None and done.last_change is None

    def test_a_vanished_file_is_given_up(self):
        clock = FakeClock()
        assert wait_for_write_finish(GrowingFile([10, 20, None]), clock=clock, sleep=clock.sleep) is None

    def test_an_empty_file_is_given_up_after_a_while(self):
        clock = FakeClock()
        assert wait_for_write_finish(GrowingFile([0]), clock=clock, sleep=clock.sleep) is None
        assert clock.t >= uploader.EMPTY_TIMEOUT

    def test_the_keep_awake_hook_runs_only_while_it_grows(self):
        clock = FakeClock()
        calls = []
        f = GrowingFile([10, 20, 30, 40] + [40] * 20)
        wait_for_write_finish(f, on_growing=lambda: calls.append(clock.t), clock=clock, sleep=clock.sleep)
        assert calls == [1.0, 2.0, 3.0]


class Resp:
    def __init__(self, body, status=200):
        self.body = body
        self.status_code = status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise uploader.requests.HTTPError(f"{self.status_code}")

    def json(self):
        return self.body


class FakeHttp:
    def __init__(self, health=None, statuses=("parsing", "done")):
        self.health = health if health is not None else {"ok": True, "gzip": True, "timing": True}
        self.statuses = list(statuses)
        self.gets = []
        self.posts = []
        self.lock = threading.Lock()

    def get(self, url, params=None, timeout=None):
        with self.lock:
            self.gets.append((url, params))
        if url.endswith("/health"):
            return Resp(self.health)
        status = self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]
        return Resp({"status": status})

    def post(self, url, files=None, data=None, json=None, timeout=None):
        if files is not None:
            name, body, _ = files["file"]
            body = body if isinstance(body, bytes) else body.read()
            self.posts.append({"url": url, "name": name, "body": body, "data": data})
            return Resp({"ingest_file_id": 41, "status": "pending", "duplicate": False})
        self.posts.append({"url": url, "json": json})
        return Resp({"ok": True})


class TestService:
    def test_base_url(self):
        assert base_url("https://h.example/ingest") == "https://h.example"
        assert base_url("https://h.example/ingest/") == "https://h.example"
        assert base_url("http://localhost:8000") == "http://localhost:8000"

    def test_a_ping_says_it_is_the_rig_and_learns_what_the_service_takes(self):
        http = FakeHttp()
        s = Service("https://h.example/ingest", http=http)
        assert s.ping()["gzip"] is True and s.can("gzip")
        assert http.gets == [("https://h.example/health", {"rig": 1})]

    def test_keep_awake_is_rate_limited(self):
        clock = FakeClock()
        http = FakeHttp()
        s = Service("https://h.example/ingest", http=http, clock=clock, every=300)
        for _ in range(10):
            s.keep_awake()
            clock.t += 30  # ten calls over five minutes
        for t in threading.enumerate():
            if t is not threading.current_thread() and t.daemon:
                t.join(timeout=2)
        assert len(http.gets) == 1
        clock.t += 300
        s.keep_awake()
        for t in threading.enumerate():
            if t is not threading.current_thread() and t.daemon:
                t.join(timeout=2)
        assert len(http.gets) == 2


@pytest.fixture
def ibt(tmp_path):
    p = tmp_path / "porsche992rgt3_roadatlanta full 2026-12-12 20-00-00.ibt"
    p.write_bytes(b"IRSDK" + bytes(range(256)) * 4000)
    return p


CONFIG = {"ingest_url": "https://h.example/ingest", "user_id": "caden", "compress": True, "gzip_level": 6}


class TestSend:
    def test_compressed_when_the_service_takes_gzip(self, ibt):
        http = FakeHttp()
        s = Service(CONFIG["ingest_url"], http=http)
        s.ping()
        reply, timing = send(ibt, CONFIG, s)
        (post,) = http.posts
        assert post["data"]["encoding"] == "gzip"
        assert gzip.decompress(post["body"]) == ibt.read_bytes()
        assert reply["bytes_file"] == ibt.stat().st_size and reply["bytes_sent"] == len(post["body"])
        assert "compress_s" in timing and "send_s" in timing

    def test_sent_as_is_to_a_service_that_does_not_say_gzip(self, ibt):
        http = FakeHttp(health={"ok": True})
        s = Service(CONFIG["ingest_url"], http=http)
        s.ping()
        _, timing = send(ibt, CONFIG, s)
        (post,) = http.posts
        assert "encoding" not in post["data"] and post["body"] == ibt.read_bytes()
        assert "compress_s" not in timing

    def test_compression_can_be_turned_off(self, ibt):
        http = FakeHttp()
        s = Service(CONFIG["ingest_url"], http=http)
        s.ping()
        send(ibt, {**CONFIG, "compress": False}, s)
        assert "encoding" not in http.posts[0]["data"]


class TestFollow:
    def test_waits_for_the_parse_then_reports_every_step(self):
        clock = FakeClock()
        http = FakeHttp(statuses=("pending", "parsing", "parsing", "done"))
        s = Service(CONFIG["ingest_url"], http=http)
        s.ping()
        timing = {"settle_s": 5.4, "compress_s": 2.0, "send_s": 20.0}
        clock.t = 100.0
        out = follow(s, 41, "x.ibt", last_change=70.0, timing=timing,
                     reply={"bytes_file": 100_000_000, "bytes_sent": 25_000_000}, clock=clock, sleep=clock.sleep)
        assert out["ready_s"] == pytest.approx(30.0 + 3 * uploader.FOLLOW_POLL_S)
        (report,) = [p for p in http.posts if "json" in p]
        assert report["url"] == "https://h.example/ingest/41/timing"
        assert set(report["json"]) == {"settle_s", "compress_s", "send_s", "ready_s"}

    def test_no_close_time_means_no_ready_time(self):
        clock = FakeClock()
        http = FakeHttp(statuses=("done",))
        s = Service(CONFIG["ingest_url"], http=http)
        s.ping()
        out = follow(s, 41, "x.ibt", last_change=None, timing={"send_s": 3.0}, reply={}, clock=clock, sleep=clock.sleep)
        assert "ready_s" not in out

    def test_a_service_without_timing_is_not_sent_it(self):
        clock = FakeClock()
        http = FakeHttp(health={"ok": True}, statuses=("done",))
        s = Service(CONFIG["ingest_url"], http=http)
        s.ping()
        follow(s, 41, "x.ibt", last_change=None, timing={}, reply={}, clock=clock, sleep=clock.sleep)
        assert not [p for p in http.posts if "json" in p]


def test_the_log_line_names_every_step():
    line = timing_line(
        "x.ibt",
        {"settle_s": 5.2, "compress_s": 2.1, "send_s": 21.4, "wait_s": 44.7, "ready_s": 73.4},
        112_400_000,
        28_100_000,
        "ready",
    )
    assert line == (
        "x.ibt: ready 73 s after the file closed — settle 5.2 s, "
        "compress 2.1 s (112.4 MB -> 28.1 MB, 4.0x), send 21.4 s, queue+parse 44.7 s"
    )


def test_the_log_line_says_when_there_is_no_close_time():
    # A file finished before the watcher saw it grow: nothing to count from.
    line = timing_line("x.ibt", {"compress_s": 0.1, "send_s": 0.2, "wait_s": 2.0}, None, None, "ready")
    assert line.startswith("x.ibt: ready (file closed before the uploader saw it, so no time since close) — ")
    assert "after the file closed" not in line
