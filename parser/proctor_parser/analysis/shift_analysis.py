"""Upshift points: the RPM you actually shift at, per gear (module 9).

Observes every upshift the driver made this session — a gear incrementing by one
between consecutive moving ticks, both gears in a forward ratio — and records the
engine RPM on the tick just before the change. Grouped by the gear being left.

What the shifts are measured against (2026-12-18). The file's own redline
(DriverCarRedLine) is not always the rev limit: the Cayman GT4's files say 6,500
rpm while its engine turns to 7,800, which read as shifting at 118% of redline.
So the reference is measured, not taken on trust:
  - the rev ceiling: the most the engine turned under power this session
    (throttle at 90% or more, moving; the top 0.1% of those ticks left out, so
    one noisy tick does not set it). On the throttle the rev limiter caps the
    engine; off it, a missed downshift can spin it past the limiter, so those
    ticks are not counted.
  - the file's redline, used as one only when the engine never ran more than 5%
    past it under power. Otherwise the payload keeps the figure and says why it
    was not used.
  - the car's shift lights (DriverCarSLShiftRPM, DriverCarSLBlinkRPM), when the
    file gives them: each gear's typical shift is reported against them too.

This is descriptive only. The optimal shift point depends on the car's power and
torque curves, which the contract does not carry, so the payload reports where
shifts clustered and never advises shifting earlier or later.
"""

from __future__ import annotations

import numpy as np

from proctor_parser.laps import moving_mask
from proctor_parser.session import ParsedSession

METRIC_KEY = "shift_analysis"

_BASIS = "your own shift points this session vs the most the engine turned under power"
_CEILING_BASIS = (
    "the most the engine turned this session with the throttle at 90% or more, "
    "moving; the top 0.1% of those ticks left out"
)
# How far past the file's redline the engine may run before that figure is
# taken not to be the rev limit. A limiter a little above the redline is
# ordinary; 19% above it (the GT4) is not.
_REDLINE_SLACK = 1.05
_POWER = 0.9
_MIN_POWER_TICKS = 60
_CAVEAT = (
    "descriptive only; optimal shift points depend on the car's power curve, "
    "which is not modeled"
)
_MIN_UPSHIFTS = 3


def _rev_ceiling(session: ParsedSession) -> float | None:
    """The most the engine turned under power: see the module docstring."""
    under_power: list[np.ndarray] = []
    for lap in session.laps:
        raw = lap.raw
        if "rpm" not in raw or "throttle" not in raw or "speed" not in raw:
            continue
        rpm = raw["rpm"].astype(np.float64)
        on = moving_mask(raw["speed"]) & (raw["throttle"] >= _POWER) & np.isfinite(rpm)
        under_power.append(rpm[on])
    if not under_power:
        return None
    rpms = np.concatenate(under_power)
    if rpms.size < _MIN_POWER_TICKS:
        return None
    return float(np.percentile(rpms, 99.9))


def _figure(v) -> float | None:
    """A file figure, or None for missing, zero or not a number."""
    if v is None:
        return None
    f = float(v)
    return f if np.isfinite(f) and f > 0 else None


def compute(session: ParsedSession) -> dict:
    file_redline = _figure(session.meta.car_redline_rpm)
    shift_light = _figure(getattr(session.meta, "car_shift_light_rpm", None))
    shift_blink = _figure(getattr(session.meta, "car_shift_blink_rpm", None))
    tick_rate = session.meta.tick_rate or 60
    ceiling = _rev_ceiling(session)
    # The file's redline stands as the rev limit only if the engine did not run
    # well past it; with no ceiling to check it against, it is not trusted.
    redline_f = (
        file_redline
        if file_redline and ceiling is not None and ceiling <= file_redline * _REDLINE_SLACK
        else None
    )
    redline_note = None
    if file_redline and redline_f is None:
        if ceiling is None:
            redline_note = (
                f"the file gives {round(file_redline)} rpm as the redline; with too little "
                "time under power to check it, it is not used"
            )
        else:
            redline_note = (
                f"the file gives {round(file_redline)} rpm as the redline, but the engine "
                f"turned to {round(ceiling)} under power here "
                f"({round(100.0 * (ceiling / file_redline - 1))}% past it), so that "
                "figure is not the rev limit and is not used"
            )
    references = {
        "rev_ceiling_rpm": round(ceiling) if ceiling is not None else None,
        "rev_ceiling_basis": _CEILING_BASIS,
        "redline_rpm": redline_f,
        "file_redline_rpm": file_redline,
        "redline_note": redline_note,
        "shift_light_rpm": shift_light,
        "shift_light_blink_rpm": shift_blink,
    }

    from_gears: list[int] = []
    rpms: list[float] = []
    for lap in session.laps:
        if "gear" not in lap.raw or len(lap.raw["gear"]) < 2:
            continue
        gear = lap.raw["gear"].astype(np.int64)
        rpm = lap.raw["rpm"].astype(np.float64)
        moving = moving_mask(lap.raw["speed"])
        # iRacing's gearbox passes through neutral (0) for a few ticks
        # mid-shift (3 -> 0 -> 4), so a consecutive-tick comparison never sees
        # +1 on real data. Compare the sequence of forward-gear ticks instead,
        # capping the neutral gap so a long coast in neutral is not a "shift".
        nz = np.flatnonzero(gear >= 1)
        if nz.size < 2:
            continue
        gseq = gear[nz]
        gap_ok = np.diff(nz) <= 2 * tick_rate
        up = (gseq[1:] == gseq[:-1] + 1) & gap_ok & moving[nz[:-1]]
        pre = nz[:-1][up]  # last tick in the gear being left
        from_gears.extend(int(v) for v in gear[pre])
        rpms.extend(float(v) for v in rpm[pre])

    total = len(rpms)
    if total < _MIN_UPSHIFTS:
        return {
            "basis": _BASIS,
            "insufficient_data": True,
            "reason": f"need >={_MIN_UPSHIFTS} upshifts; found {total}",
            **references,
            "caveat": _CAVEAT,
        }

    gears_arr = np.array(from_gears, dtype=np.int64)
    rpm_arr = np.array(rpms, dtype=np.float64)

    by_gear: dict[str, dict] = {}
    for g in sorted(set(from_gears)):
        sel = rpm_arr[gears_arr == g]
        median = float(np.median(sel))
        entry: dict = {
            "count": int(sel.size),
            "median_rpm": round(median),
        }
        if ceiling is not None:
            entry["pct_of_ceiling"] = round(100.0 * median / ceiling, 1)
        if redline_f:
            entry["pct_of_redline"] = round(100.0 * median / redline_f, 1)
        if shift_light:
            # Signed: + is after the light asked for the shift, − before it.
            entry["vs_shift_light_rpm"] = round(median - shift_light)
        by_gear[str(g)] = entry

    overall_median = float(np.median(rpm_arr))
    if ceiling is not None:
        pct = round(100.0 * overall_median / ceiling, 1)
        observation = (
            f"upshifts cluster around {round(overall_median)} rpm, {pct}% of the most "
            f"the engine turned under power ({round(ceiling)} rpm)"
        )
    else:
        observation = f"upshifts cluster around {round(overall_median)} rpm"

    return {
        "basis": _BASIS,
        **references,
        "upshifts_total": total,
        "by_gear": by_gear,
        "observation": observation,
        "caveat": _CAVEAT,
    }
