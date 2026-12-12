"""What the ingest service has done lately, held in memory only (Phase 3).

The Lap screen on the rig monitor asks this, every few seconds while it is on
screen, whether a new stint has been read, so it can open it the moment it is
(docs/coaching/delta-teardown.md, Phase 3). It asks HERE rather than the
database on purpose: a question every 15 seconds against Neon would keep the
database awake for as long as the monitor is on, and Neon's free compute is
counted by the hour. This answers from memory and wakes nothing.

What memory cannot do, it does not pretend to: after a restart the list is
empty, so a stint read before the restart is not announced. The database still
has it, and the Sessions screen lists it as before.

Durations, never clock times: every field is "seconds ago" on this process's
monotonic clock, so a browser whose clock is off by minutes still reads them
right.

One process serves this service (render: numInstances 1, one uvicorn worker),
so one copy of this state is the whole truth. The parse runs on a worker
thread, hence the lock.
"""

from __future__ import annotations

import math
import threading
import time
from typing import Callable

# How many recent files to remember. The rig produces one per stint.
KEEP = 20

# The rig's own durations, as the uploader reports them (migration 007).
RIG_TIMING_KEYS = ("settle_s", "compress_s", "send_s", "ready_s")
_MAX_S = 86_400.0


def clean_timing(raw: object) -> dict[str, float]:
    """The rig timing fields worth keeping: known keys, finite, 0 s to a day,
    to the hundredth. Anything else is dropped rather than refused — a rig
    with a slightly different uploader must not lose its upload over it."""
    if not isinstance(raw, dict):
        return {}
    out: dict[str, float] = {}
    for k in RIG_TIMING_KEYS:
        v = raw.get(k)
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            continue
        v = float(v)
        if math.isfinite(v) and 0.0 <= v <= _MAX_S:
            out[k] = round(v, 2)
    return out


class Activity:
    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._rig_seen: float | None = None
        self._items: dict[int, dict] = {}

    def rig_seen(self) -> None:
        """The uploader on the rig is watching a file being written."""
        with self._lock:
            self._rig_seen = self._clock()

    def received(self, ingest_id: int, role: str) -> None:
        with self._lock:
            self._items.pop(ingest_id, None)
            self._items[ingest_id] = {
                "id": ingest_id,
                "role": role,
                "status": "pending",
                "received": self._clock(),
                "started": None,
                "finished": None,
                "session_ids": [],
                "timing": {},
            }
            while len(self._items) > KEEP:
                self._items.pop(next(iter(self._items)))

    def parsing(self, ingest_id: int) -> None:
        with self._lock:
            it = self._items.get(ingest_id)
            if it is None:
                return
            it["status"] = "parsing"
            it["started"] = self._clock()
            it["timing"]["queue_s"] = round(it["started"] - it["received"], 2)

    def finished(self, ingest_id: int, status: str, session_ids: list[int]) -> None:
        with self._lock:
            it = self._items.get(ingest_id)
            if it is None:
                return
            it["status"] = status
            it["finished"] = self._clock()
            it["session_ids"] = list(session_ids)
            if it["started"] is not None:
                it["timing"]["parse_s"] = round(it["finished"] - it["started"], 2)

    def rig_timing(self, ingest_id: int, timing: dict[str, float]) -> None:
        with self._lock:
            it = self._items.get(ingest_id)
            if it is not None:
                it["timing"].update(timing)

    def snapshot(self) -> dict:
        with self._lock:
            now = self._clock()

            def ago(t: float | None) -> float | None:
                return None if t is None else round(now - t, 1)

            return {
                "rig_seen_s_ago": ago(self._rig_seen),
                "ingests": [
                    {
                        "id": it["id"],
                        "role": it["role"],
                        "status": it["status"],
                        "received_s_ago": ago(it["received"]),
                        "finished_s_ago": ago(it["finished"]),
                        "session_ids": list(it["session_ids"]),
                        "timing": dict(it["timing"]),
                    }
                    for it in reversed(self._items.values())
                ],
            }


# The one this process serves.
ACTIVITY = Activity()
