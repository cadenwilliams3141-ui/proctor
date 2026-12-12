"""Proctor telemetry uploader.

v1 of the eventual live watcher. Same folder-watching skeleton; a later
version adds live iRacing SDK polling to capture CarIdx gap arrays the disk
.ibt does not contain.

Watches the iRacing telemetry folder and POSTs each finished .ibt to the
Proctor ingest service. Designed for the sim rig: double-click run.bat once.

Phase 3 (docs/coaching/delta-teardown.md), "fast after each stint":
  - while iRacing is writing a file, the ingest service is pinged every few
    minutes, so the free Render plan is awake when the stint ends instead of
    taking a minute to start;
  - the file is gzip-compressed before it is sent, when the service says it
    can take that;
  - every step is timed on this machine's clock (waiting for the file to
    settle, compressing, sending, waiting for the parse) and the times go to
    uploader.log and to the service, so the slow step is known.
"""

from __future__ import annotations

import gzip
import json
import logging
import os
import sys
import threading
import time
from pathlib import Path
from typing import Callable

import requests
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

DEFAULT_INGEST_URL = "https://proctor-ingest.onrender.com/ingest"
DEFAULT_USER_ID = "caden"

HERE = Path(__file__).resolve().parent
CONFIG_PATH = HERE / "config.json"
LEDGER_PATH = HERE / ".processed.json"
LOG_PATH = HERE / "uploader.log"

# iRacing writes .ibt files progressively during the session; uploading a
# half-written file is the single most likely early bug. A file counts as
# finished only after its size has been stable this long.
STABLE_SECONDS = 5
STABLE_POLL_INTERVAL = 1.0
# There is deliberately no limit on how long a file may keep GROWING: a stint
# is as long as the driver stays in the car. (Until Phase 3 there was a 30
# minute limit, and any stint longer than that was skipped until the next
# restart.) A file that exists but never gets a single byte is given up on.
EMPTY_TIMEOUT = 10 * 60

RETRY_BACKOFF_S = [5, 15, 60, 300, 600]

# Render's free plan sleeps after 15 minutes without a request and takes about
# a minute to wake. Pinging every 5 minutes while a file is being written
# keeps it awake through the stint and no longer.
RIG_PING_EVERY_S = 5 * 60
PING_TIMEOUT_S = 90

# After a send: how often, and how long, to ask whether the parse is done.
FOLLOW_POLL_S = 2.0
FOLLOW_TIMEOUT_S = 20 * 60

DEFAULT_GZIP_LEVEL = 6

log = logging.getLogger("proctor.uploader")


def setup_logging() -> None:
    log.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(message)s")
    for handler in (logging.StreamHandler(sys.stdout),
                    logging.FileHandler(LOG_PATH, encoding="utf-8")):
        handler.setFormatter(fmt)
        log.addHandler(handler)


def documents_from_registry() -> Path | None:
    """Windows 'Personal' shell folder — handles Documents relocated into
    OneDrive, which plain USERPROFILE\\Documents misses."""
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        ) as key:
            value, _ = winreg.QueryValueEx(key, "Personal")
        return Path(os.path.expandvars(value))
    except OSError:
        return None


def discover_telemetry_dir() -> Path | None:
    candidates = []
    reg_docs = documents_from_registry()
    if reg_docs is not None:
        candidates.append(reg_docs / "iRacing" / "telemetry")
    profile = os.environ.get("USERPROFILE")
    if profile:
        candidates.append(Path(profile) / "Documents" / "iRacing" / "telemetry")
        candidates.append(Path(profile) / "OneDrive" / "Documents" / "iRacing" / "telemetry")
    for c in candidates:
        if c.is_dir():  # case-insensitive on Windows, matches 'Telemetry' too
            return c
    return None


def load_json(path: Path, default: dict) -> dict:
    # utf-8-sig: Windows editors (and PowerShell) often write a BOM; plain
    # utf-8 would reject the file and silently discard the user's config.
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as exc:
        print(f"WARNING: {path.name} exists but is not valid JSON ({exc}); ignoring it")
        return default
    except OSError:
        return default


def save_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def load_config() -> dict:
    config = load_json(CONFIG_PATH, {})
    changed = False
    if not config.get("telemetry_dir") or not Path(config["telemetry_dir"]).is_dir():
        found = discover_telemetry_dir()
        if found is None:
            # Auto-discovery failed: ask exactly once, then never again.
            print("Could not find the iRacing telemetry folder automatically.")
            entered = input("Path to your iRacing telemetry folder: ").strip('" ')
            found = Path(entered)
            if not found.is_dir():
                print(f"'{found}' is not a folder — fix config.json and rerun.")
                sys.exit(1)
        config["telemetry_dir"] = str(found)
        changed = True
    config.setdefault("ingest_url", DEFAULT_INGEST_URL)
    config.setdefault("user_id", DEFAULT_USER_ID)
    for key, value in (("compress", True), ("gzip_level", DEFAULT_GZIP_LEVEL)):
        if key not in config:
            config[key] = value
            changed = True
    if changed or not CONFIG_PATH.exists():
        save_json(CONFIG_PATH, config)
    return config


class WriteFinished:
    """How a file's writing ended, as far as this machine saw it."""

    def __init__(self, last_change: float | None):
        # monotonic time the size last changed, or None if it never changed
        # while watched (a file that was already finished, e.g. at startup)
        self.last_change = last_change


def wait_for_write_finish(
    path: Path,
    on_growing: Callable[[], None] | None = None,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
) -> WriteFinished | None:
    """Poll the file's size until it has been stable for STABLE_SECONDS.

    None when the file vanishes or stays empty for EMPTY_TIMEOUT. There is no
    limit while it keeps growing. `on_growing` is called on every poll while
    the file is still being written (the keep-awake ping, rate-limited by its
    owner)."""
    last_size = -1
    stable_since = None
    last_change: float | None = None
    first_seen = clock()
    while True:
        try:
            size = path.stat().st_size
        except OSError:
            return None
        now = clock()
        if size == last_size and size > 0:
            if stable_since is None:
                stable_since = now
            elif now - stable_since >= STABLE_SECONDS:
                return WriteFinished(last_change)
        else:
            if last_size >= 0 and size != last_size:
                last_change = now
            stable_since = None
            last_size = size
            if size == 0 and now - first_seen >= EMPTY_TIMEOUT:
                return None
            if last_change is not None and on_growing is not None:
                on_growing()
        sleep(STABLE_POLL_INTERVAL)


def base_url(ingest_url: str) -> str:
    """https://host/ingest -> https://host"""
    url = ingest_url.rstrip("/")
    return url[: -len("/ingest")] if url.endswith("/ingest") else url


class Service:
    """The ingest service as this rig sees it: awake or not, and what it can
    take (GET /health names its capabilities)."""

    def __init__(self, ingest_url: str, http=requests, clock: Callable[[], float] = time.monotonic,
                 every: float = RIG_PING_EVERY_S):
        self.base = base_url(ingest_url)
        self.http = http
        self.clock = clock
        self.every = every
        self.caps: dict = {}
        self._last_ping: float | None = None
        self._lock = threading.Lock()
        self._in_flight = False

    def ping(self) -> dict:
        """Ask now, and wait for the answer (up to a cold start)."""
        with self._lock:
            self._last_ping = self.clock()
        try:
            resp = self.http.get(f"{self.base}/health", params={"rig": 1}, timeout=PING_TIMEOUT_S)
            resp.raise_for_status()
            self.caps = resp.json()
        except requests.RequestException as exc:
            log.warning("could not reach the ingest service: %s", exc)
        return self.caps

    def keep_awake(self) -> None:
        """Ping in the background if the last one is older than `every`.
        Never blocks the caller: it is called from the loop that watches the
        file grow."""
        with self._lock:
            due = self._last_ping is None or self.clock() - self._last_ping >= self.every
            if not due or self._in_flight:
                return
            self._in_flight = True
            self._last_ping = self.clock()

        def run():
            try:
                self.ping()
            finally:
                with self._lock:
                    self._in_flight = False

        threading.Thread(target=run, daemon=True).start()

    def can(self, capability: str) -> bool:
        return bool(self.caps.get(capability))


def fmt_bytes(n: int | None) -> str:
    if n is None:
        return "?"
    return f"{n / 1e6:.1f} MB"


def timing_line(name: str, t: dict, bytes_file: int | None, bytes_sent: int | None, status: str) -> str:
    """One line for uploader.log: every step of one stint, measured here."""
    parts = []
    if "ready_s" in t:
        parts.append(f"{status} {t['ready_s']:.0f} s after the file closed")
    else:
        # Finished before this watcher saw it grow (a restart, a copied file):
        # there is no close time to count from, so none is given.
        parts.append(f"{status} (file closed before the uploader saw it, so no time since close)")
    steps = []
    if "settle_s" in t:
        steps.append(f"settle {t['settle_s']:.1f} s")
    if "compress_s" in t:
        ratio = f", {bytes_file / bytes_sent:.1f}x" if bytes_file and bytes_sent else ""
        steps.append(f"compress {t['compress_s']:.1f} s ({fmt_bytes(bytes_file)} -> {fmt_bytes(bytes_sent)}{ratio})")
    if "send_s" in t:
        steps.append(f"send {t['send_s']:.1f} s")
    if "wait_s" in t:
        steps.append(f"queue+parse {t['wait_s']:.1f} s")
    return f"{name}: {parts[0]}" + (f" — {', '.join(steps)}" if steps else "")


class Ledger:
    """Local record of uploaded files so a restart doesn't re-upload
    everything. Server-side SHA-256 dedupe is the backstop, not the plan."""

    def __init__(self, path: Path):
        self.path = path
        self.entries: dict = load_json(path, {})

    def key(self, path: Path) -> str:
        return path.name

    def is_done(self, path: Path) -> bool:
        entry = self.entries.get(self.key(path))
        if not entry:
            return False
        try:
            return entry.get("size") == path.stat().st_size
        except OSError:
            return False

    def mark(self, path: Path, ingest_file_id) -> None:
        try:
            size = path.stat().st_size
        except OSError:
            size = None
        self.entries[self.key(path)] = {
            "size": size,
            "ingest_file_id": ingest_file_id,
            "uploaded_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }
        save_json(self.path, self.entries)


def send(path: Path, config: dict, service: Service) -> tuple[dict | None, dict]:
    """POST one finished file, retrying. Returns (reply, timing); reply is None
    when every attempt failed. Compressed when the config allows it and the
    service says it can take it (an older service would try to parse the
    compressed bytes)."""
    timing: dict = {}
    payload: bytes | None = None
    bytes_file = bytes_sent = None
    if config.get("compress", True) and service.can("gzip"):
        t0 = time.monotonic()
        raw = path.read_bytes()
        payload = gzip.compress(raw, compresslevel=int(config.get("gzip_level", DEFAULT_GZIP_LEVEL)), mtime=0)
        timing["compress_s"] = time.monotonic() - t0
        bytes_file, bytes_sent = len(raw), len(payload)
        del raw

    for attempt, backoff in enumerate([0] + RETRY_BACKOFF_S):
        if backoff:
            log.info("retry %d for %s in %ds", attempt, path.name, backoff)
            time.sleep(backoff)
        t0 = time.monotonic()
        try:
            data = {"user_id": config["user_id"]}
            if payload is not None:
                data["encoding"] = "gzip"
                resp = service.http.post(
                    config["ingest_url"],
                    files={"file": (path.name, payload, "application/octet-stream")},
                    data=data,
                    timeout=600,
                )
            else:
                with path.open("rb") as fh:
                    resp = service.http.post(
                        config["ingest_url"],
                        files={"file": (path.name, fh, "application/octet-stream")},
                        data=data,
                        timeout=600,
                    )
            resp.raise_for_status()
            timing["send_s"] = time.monotonic() - t0
            reply = resp.json()
            reply.setdefault("bytes_file", bytes_file)
            reply.setdefault("bytes_sent", bytes_sent)
            return reply, timing
        except requests.RequestException as exc:
            log.error("upload failed for %s: %s", path.name, exc)
    return None, timing


def follow(
    service: Service,
    ingest_id: int,
    name: str,
    last_change: float | None,
    timing: dict,
    reply: dict,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
) -> dict:
    """Wait for the parse, then log every step of this stint and hand the
    rig's durations to the service (POST /ingest/{id}/timing). Runs on its own
    thread so the folder watcher is never held up by it."""
    t0 = clock()
    status = "pending"
    while clock() - t0 < FOLLOW_TIMEOUT_S:
        try:
            resp = service.http.get(f"{service.base}/ingest/{ingest_id}", timeout=30)
            resp.raise_for_status()
            status = resp.json().get("status", status)
        except requests.RequestException as exc:
            log.warning("could not ask how %s is getting on: %s", name, exc)
        if status in ("done", "failed"):
            break
        sleep(FOLLOW_POLL_S)
    now = clock()
    timing["wait_s"] = now - t0
    if last_change is not None and status in ("done", "failed"):
        timing["ready_s"] = now - last_change
    word = {"done": "ready", "failed": "failed"}.get(status, f"still {status} after {FOLLOW_TIMEOUT_S // 60} min")
    log.info(timing_line(name, timing, reply.get("bytes_file"), reply.get("bytes_sent"), word))
    if service.can("timing"):
        payload = {k: round(v, 2) for k, v in timing.items() if k in ("settle_s", "compress_s", "send_s", "ready_s")}
        try:
            service.http.post(f"{service.base}/ingest/{ingest_id}/timing", json=payload, timeout=30)
        except requests.RequestException as exc:
            log.warning("could not report the timing for %s: %s", name, exc)
    return timing


def upload(path: Path, config: dict, ledger: Ledger, service: Service | None = None) -> None:
    service = service or Service(config["ingest_url"])
    if ledger.is_done(path):
        log.info("skip (already uploaded): %s", path.name)
        return
    log.info("waiting for write to finish: %s", path.name)
    # A file has just appeared: the driver is in the car. Wake the service now,
    # not when they get out.
    service.keep_awake()
    finished = wait_for_write_finish(path, on_growing=service.keep_awake)
    if finished is None:
        log.error("file vanished or stayed empty, skipped: %s", path.name)
        return
    timing: dict = {}
    if finished.last_change is not None:
        timing["settle_s"] = time.monotonic() - finished.last_change

    service.ping()  # what it can take now, and awake for the send
    reply, sent = send(path, config, service)
    timing.update(sent)
    if reply is None:
        log.error("giving up on %s for now; it stays un-ledgered and will be "
                  "retried on next startup sweep", path.name)
        return
    ledger.mark(path, reply.get("ingest_file_id"))
    log.info("uploaded %s -> ingest_file_id=%s duplicate=%s%s",
             path.name, reply.get("ingest_file_id"), reply.get("duplicate"),
             " (gzip)" if "compress_s" in timing else "")
    if reply.get("duplicate") or reply.get("ingest_file_id") is None:
        return
    threading.Thread(
        target=follow,
        args=(service, reply["ingest_file_id"], path.name, finished.last_change, timing, reply),
        daemon=True,
    ).start()


class IbtHandler(FileSystemEventHandler):
    def __init__(self, config: dict, ledger: Ledger, service: Service):
        self.config = config
        self.ledger = ledger
        self.service = service

    def _maybe_upload(self, raw_path: str) -> None:
        path = Path(raw_path)
        if path.suffix.lower() == ".ibt":
            upload(path, self.config, self.ledger, self.service)

    def on_created(self, event):
        if not event.is_directory:
            self._maybe_upload(event.src_path)

    def on_moved(self, event):
        if not event.is_directory:
            self._maybe_upload(event.dest_path)


def startup_sweep(folder: Path, config: dict, ledger: Ledger, service: Service) -> None:
    pending = [p for p in sorted(folder.glob("*.ibt")) if not ledger.is_done(p)]
    if pending:
        log.info("startup sweep: %d file(s) not yet uploaded", len(pending))
    for path in pending:
        upload(path, config, ledger, service)


def main() -> None:
    setup_logging()
    config = load_config()
    folder = Path(config["telemetry_dir"])
    ledger = Ledger(LEDGER_PATH)
    service = Service(config["ingest_url"])
    log.info("watching %s -> %s", folder, config["ingest_url"])

    startup_sweep(folder, config, ledger, service)

    observer = Observer()
    observer.schedule(IbtHandler(config, ledger, service), str(folder), recursive=False)
    observer.start()
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        observer.stop()
    observer.join()


if __name__ == "__main__":
    main()
