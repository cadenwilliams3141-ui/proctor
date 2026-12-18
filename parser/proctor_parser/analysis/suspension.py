"""Dampers and ride height (2026-12-18, the Analysis page).

Observes the suspension channels iRacing writes to disk for most cars, when the
file carries them: each corner's shock velocity (LFshockVel ...), shock
deflection (LFshockDefl ...) and ride height (LFrideHeight ...). All are
optional channels (session.OPTIONAL_CHANNEL_MAP): a file without them parses as
before and this payload says which are absent.

Dampers: per corner, how the shock's speed was spread over the clean laps'
moving ticks, MoTeC's damper histogram: the share of time in each 10 mm/s band
from -200 to +200, and beyond either end; the 5th, 50th and 95th percentiles;
and the share each way.

Which way is bump is not written in the file, so it is worked out from the file
rather than assumed: where the corner's ride height falls as its shock moves
one way, that way is bump (compressing). With no ride height for that corner,
or the two not clearly tied, the sides are named as the file signs them and
the payload says so.

Ride height: per clean lap and axle (the mean of its two corners), the lowest
and the median over moving ticks, in millimetres.

Nothing here judges a setup: a histogram's shape is the car, the track and the
driver together, and there is no right one. Describes, never prescribes.
"""

from __future__ import annotations

import numpy as np

from proctor_parser.laps import moving_mask
from proctor_parser.session import OPTIONAL_CHANNEL_MAP, ParsedLap, ParsedSession

METRIC_KEY = "suspension"

CORNERS = ("lf", "rf", "lr", "rr")
_BIN_MM_S = 10.0
_RANGE_MM_S = 200.0
# How tightly the shock's speed and the ride height's rate must move together
# (Pearson r, opposite signs) before a side is named bump.
_SIGN_R = 0.5

_BASIS = "this session's clean laps, moving ticks only"
_CAVEAT = (
    "one session's spread: the shape belongs to the car, the track and the driving together; "
    "no ideal histogram or ride height is asserted"
)


def _laps(session: ParsedSession) -> tuple[list[ParsedLap], str]:
    clean = [l for l in session.laps if l.is_valid and not l.is_anomalous]
    if clean:
        return clean, "clean laps"
    valid = [l for l in session.laps if l.is_valid]
    return valid, "valid laps (none were clean)"


def _r(a: np.ndarray, b: np.ndarray) -> float | None:
    ok = np.isfinite(a) & np.isfinite(b)
    if ok.sum() < 30:
        return None
    a, b = a[ok], b[ok]
    if a.std() == 0 or b.std() == 0:
        return None
    return float(np.corrcoef(a, b)[0, 1])


def _bump_sign(laps: list[ParsedLap], corner: str, tick_rate: int) -> tuple[int | None, float | None]:
    """+1 when a positive shock velocity is the corner coming down (its ride
    height falling), -1 for the other way, None when the file cannot say."""
    vel_key, ride_key = f"{corner}_shock_vel", f"{corner}_ride"
    vs, rates = [], []
    for lap in laps:
        if vel_key not in lap.raw or ride_key not in lap.raw:
            return None, None
        ride = np.asarray(lap.raw[ride_key], dtype=np.float64)
        if ride.size < 3:
            continue
        rate = np.gradient(ride) * tick_rate
        mask = moving_mask(lap.raw["speed"])
        vs.append(np.asarray(lap.raw[vel_key], dtype=np.float64)[mask])
        rates.append(rate[mask])
    if not vs:
        return None, None
    r = _r(np.concatenate(vs), np.concatenate(rates))
    if r is None:
        return None, None
    if r <= -_SIGN_R:
        return 1, round(r, 3)
    if r >= _SIGN_R:
        return -1, round(r, 3)
    return None, round(r, 3)


def _damper(laps: list[ParsedLap], corner: str, tick_rate: int) -> dict:
    key = f"{corner}_shock_vel"
    parts = [
        np.asarray(l.raw[key], dtype=np.float64)[moving_mask(l.raw["speed"])] * 1000.0
        for l in laps
        if key in l.raw
    ]
    v = np.concatenate(parts) if parts else np.array([])
    v = v[np.isfinite(v)]
    if v.size == 0:
        return {"available": False, "reason": f"no {OPTIONAL_CHANNEL_MAP[key]} in this file"}
    edges = np.arange(-_RANGE_MM_S, _RANGE_MM_S + _BIN_MM_S / 2, _BIN_MM_S)
    counts, _ = np.histogram(np.clip(v, -_RANGE_MM_S, _RANGE_MM_S - 1e-9), bins=edges)
    # Clipping put the beyond-the-ends ticks in the end bins; take them back out.
    below = int((v < -_RANGE_MM_S).sum())
    above = int((v >= _RANGE_MM_S).sum())
    counts[0] -= below
    counts[-1] -= above
    n = v.size
    pct = lambda c: round(100.0 * float(c) / n, 2)  # noqa: E731
    sign, r = _bump_sign(laps, corner, tick_rate)
    pos, neg = pct((v > 0).sum()), pct((v < 0).sum())
    out = {
        "available": True,
        "ticks": int(n),
        "share_pct": [pct(c) for c in counts],
        "below_pct": pct(below),
        "above_pct": pct(above),
        "p5_mm_s": round(float(np.percentile(v, 5)), 1),
        "p50_mm_s": round(float(np.percentile(v, 50)), 1),
        "p95_mm_s": round(float(np.percentile(v, 95)), 1),
        "positive_pct": pos,
        "negative_pct": neg,
        # +1: positive is bump (the corner coming down); -1: negative is; null:
        # the file cannot say, and the sides are only "positive" and "negative".
        "bump_sign": sign,
        "sign_r": r,
    }
    if sign is not None:
        out["bump_pct"] = pos if sign > 0 else neg
        out["rebound_pct"] = neg if sign > 0 else pos
    return out


def _ride(laps: list[ParsedLap]) -> dict:
    out: dict = {}
    for axle, (l, r) in {"front": ("lf_ride", "rf_ride"), "rear": ("lr_ride", "rr_ride")}.items():
        rows = []
        for lap in laps:
            if l not in lap.raw or r not in lap.raw:
                continue
            mean = (np.asarray(lap.raw[l], dtype=np.float64) + np.asarray(lap.raw[r], dtype=np.float64)) / 2
            mean = mean[moving_mask(lap.raw["speed"]) & np.isfinite(mean)]
            if mean.size == 0:
                continue
            rows.append({
                "lap": int(lap.lap_number),
                "lowest_mm": round(float(mean.min()) * 1000.0, 1),
                "median_mm": round(float(np.median(mean)) * 1000.0, 1),
            })
        if rows:
            out[axle] = {"available": True, "per_lap": rows}
        else:
            missing = [OPTIONAL_CHANNEL_MAP[k] for k in (l, r) if not any(k in lap.raw for lap in laps)]
            out[axle] = {
                "available": False,
                "reason": f"no {' or '.join(missing) or 'ride height'} on the laps read",
            }
    return out


def compute(session: ParsedSession) -> dict:
    laps, which = _laps(session)
    tick_rate = session.meta.tick_rate or 60
    wanted = [k for c in CORNERS for k in (f"{c}_shock_vel", f"{c}_shock_defl", f"{c}_ride")]
    have = {k for lap in session.laps for k in wanted if k in lap.raw}
    absent = [OPTIONAL_CHANNEL_MAP[k] for k in wanted if k not in have]

    if not laps:
        return {
            "basis": _BASIS,
            "insufficient_data": True,
            "reason": "no valid laps to read",
            "absent_channels": absent,
        }
    if not any(k.endswith("_shock_vel") or k.endswith("_ride") for k in have):
        return {
            "basis": _BASIS,
            "insufficient_data": True,
            "reason": "this file carries no shock-velocity or ride-height channels",
            "absent_channels": absent,
        }

    dampers = {c: _damper(laps, c, tick_rate) for c in CORNERS}
    return {
        "basis": _BASIS,
        "laps_read": which,
        "laps": [int(l.lap_number) for l in laps],
        "bin_mm_s": _BIN_MM_S,
        "range_mm_s": _RANGE_MM_S,
        "dampers": dampers,
        "dampers_available": any(d["available"] for d in dampers.values()),
        "ride_height": _ride(laps),
        "absent_channels": absent,
        "sign_note": (
            "which way is bump is read from the file: the side the corner's ride height falls with. "
            "Where a corner has no ride height, its sides are named as the file signs them."
        ),
        "caveat": _CAVEAT,
    }
