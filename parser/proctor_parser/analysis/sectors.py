"""Sectors: where iRacing splits this track's lap, from the file.

The sim times every lap in sectors, at split points the track carries in the
session info (SplitTimeInfo). This module passes those points on; the web
reads each lap's sector times off the lap's own clock (lap_traces.elapsed_s),
the same clock every other time in the app is read from, so the sectors of a
lap add up to its lap time exactly.

Observation only: where the split points are. No sector is called good or
bad; a lap's sectors are only ever set against the driver's own laps.
"""

from __future__ import annotations

from proctor_parser.session import ParsedSession

METRIC_KEY = "sectors"

BASIS = "self-comparison within this session"
SOURCE = "iRacing's own sector split points, from the file's session info (SplitTimeInfo)"


def compute(session: ParsedSession) -> dict:
    starts = [float(s) for s in session.meta.sector_starts]
    if len(starts) < 2:
        return {
            "available": False,
            "insufficient_data": True,
            "reason": "The file carries no sector split points (SplitTimeInfo), so the lap is not split into iRacing's sectors.",
            "basis": BASIS,
        }
    return {
        "available": True,
        "starts_pct": [round(s, 6) for s in starts],
        "count": len(starts),
        "source": SOURCE,
        "basis": BASIS,
        "caveat": (
            "Each sector is timed off the lap's own clock where it crosses these points, "
            "read between ticks. The sim's own split times can differ by a few thousandths."
        ),
    }
