"""Rig and PC health, read from the file (2026-12-18, the Rig page).

Helpers for the hardware module, not a module of their own: each function
takes the session's ticks and returns one block of the `hardware` payload.
Every block says what it read and, where it could not read something, why.
A channel the file lacks is a reason, never a zero.

What a 60 Hz file can and cannot say about hardware
- It CAN see what lasts a tick (16.7 ms) or more: a pedal or steering reading
  that jumps for one tick and comes straight back, which no foot or hand can
  do; a frame rate that sags, and whether it sags at the same place every
  lap; a gap in the record; a force-feedback signal pinned at full.
- It CANNOT see input lag of a few milliseconds (USB polling, a wheelbase's
  own filtering): that is finer than one tick. The payload says so rather
  than reporting a lag of zero.

Everything here is an observation about the equipment and the PC, measured
against the session's own readings. None of it is about the driving.
"""

from __future__ import annotations

import numpy as np

from proctor_parser.laps import moving_mask
from proctor_parser.session import ParsedSession

# Common monitor refresh rates. The share of driving below each is reported so
# the screen can set the frame rate against the monitor the driver picked.
REFRESH_STEPS = (30, 60, 75, 90, 100, 120, 144, 165, 170, 175, 180, 200, 240, 280, 360)

# A frame-rate dip: below 80% of the session's own median, and at least 5 fps
# under it (so a capped 60 fps that wobbles by one frame is not a dip).
_DIP_SHARE = 0.8
_DIP_MIN_FPS = 5.0
# Dips this close together on the lap (in % of the lap) count as one place.
_PLACE_PCT = 2.0
# A place is a repeat when dips happen there on at least this many laps.
_REPEAT_LAPS = 3

# One-tick jumps. Out to here and straight back in 33 ms, with the ticks either
# side agreeing: a foot cannot do it (a stab of the brake takes 5-10 ticks) and
# a wheel with any inertia cannot either (it would mean a 30 Hz shake).
_PEDAL_JUMP = 0.10      # of the pedal's travel
_PEDAL_AGREE = 0.02
_STEER_JUMP = np.radians(3.0)
_STEER_AGREE = np.radians(0.5)

# Force feedback: ticks used to read the max-force setting are those with the
# force-feedback share comfortably between the floor and full, and the ratio of
# column torque to share must hold within this spread to call it a setting.
_FFB_LO, _FFB_HI = 0.15, 0.90
_FFB_SPREAD = 0.05
_FFB_MIN_TICKS = 200
_FFB_ALTERNATIVES = (5.0, 2.0, 1.0, 0.5, 0.1)

# Network: a spike is a run above twice the median latency and 50 ms past it.
_NET_SPIKE_MULT = 2.0
_NET_SPIKE_ADD_S = 0.050


def ticks(session: ParsedSession) -> dict[str, np.ndarray]:
    """Every raw channel across the session, in order, plus the lap of each tick.

    A session's laps are consecutive slices of the record, so joining them
    gives the record back; runs (a dip, a gap) can then cross a lap line.
    """
    keys: set[str] = set()
    for lap in session.laps:
        keys.update(lap.raw)
    out: dict[str, np.ndarray] = {}
    for key in keys:
        if all(key in lap.raw for lap in session.laps):
            out[key] = np.concatenate([lap.raw[key] for lap in session.laps])
        elif any(key in lap.raw for lap in session.laps):
            # Present on some laps only: pad the others with NaN (missing).
            out[key] = np.concatenate([
                lap.raw[key].astype(np.float64) if key in lap.raw
                else np.full(len(lap.raw["speed"]), np.nan)
                for lap in session.laps
            ])
    out["lap"] = np.concatenate([
        np.full(len(lap.raw["speed"]), lap.lap_number, dtype=np.int64) for lap in session.laps
    ])
    return out


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    """[start, end) of each run of True."""
    if not mask.any():
        return []
    m = np.concatenate(([False], mask, [False])).astype(np.int8)
    d = np.diff(m)
    return list(zip(np.flatnonzero(d == 1).tolist(), np.flatnonzero(d == -1).tolist()))


def _tick_ms(tick_rate: int) -> float:
    return 1000.0 / tick_rate


def lag_note(tick_rate: int) -> str:
    return (
        "input lag of a few milliseconds (USB polling, the wheelbase's own "
        f"filtering) is finer than the file's tick of {_tick_ms(tick_rate):.1f} ms, "
        "so it cannot be measured from the file"
    )


# --- frame rate ---------------------------------------------------------------

def dip_mask(T: dict[str, np.ndarray]) -> np.ndarray | None:
    """Moving ticks where the frame rate sat in a dip, or None without FrameRate."""
    if "frame_rate" not in T:
        return None
    fps = T["frame_rate"].astype(np.float64)
    moving = moving_mask(T["speed"]) & np.isfinite(fps)
    if not moving.any():
        return None
    med = float(np.median(fps[moving]))
    threshold = min(med * _DIP_SHARE, med - _DIP_MIN_FPS)
    return moving & (fps < threshold)


def frame_rate(T: dict[str, np.ndarray], tick_rate: int) -> dict:
    if "frame_rate" not in T:
        return {"available": False, "reason": "FrameRate is not in this file"}
    fps = T["frame_rate"].astype(np.float64)
    moving = moving_mask(T["speed"]) & np.isfinite(fps)
    driving = fps[moving]
    if driving.size < tick_rate * 10:
        return {"available": False, "reason": "under ten seconds of driving to read"}

    med = float(np.median(driving))
    threshold = min(med * _DIP_SHARE, med - _DIP_MIN_FPS)
    below = moving & (fps < threshold)
    dist = T["dist"].astype(np.float64)
    dips = []
    for s, e in _runs(below):
        dips.append({
            "lap": int(T["lap"][s]),
            "at_pct": round(100.0 * float(dist[s]), 1),
            "seconds": round((e - s) / tick_rate, 2),
            "low_fps": round(float(fps[s:e].min()), 1),
        })

    places = _repeat_places(dips)
    at_repeats = sum(p["dips"] for p in places)
    share_below = {
        str(hz): round(100.0 * float((driving < hz).mean()), 1) for hz in REFRESH_STEPS
    }
    out = {
        "available": True,
        "median_fps": round(med, 1),
        "low_1pct_fps": round(float(np.percentile(driving, 1)), 1),
        "min_fps": round(float(driving.min()), 1),
        "dip_threshold_fps": round(threshold, 1),
        "dips": len(dips),
        "dip_seconds": round(sum(d["seconds"] for d in dips), 2),
        "longest_dip_s": round(max((d["seconds"] for d in dips), default=0.0), 2),
        "worst_dips": sorted(dips, key=lambda d: d["low_fps"])[:5],
        "repeat_places": places,
        "dips_at_repeat_places": at_repeats,
        "moving_seconds": round(driving.size / tick_rate, 1),
        "share_below_pct": share_below,
        "basis": "the frame rate while moving, against this session's own median",
        "note": (
            "iRacing's FrameRate is an average over a short window, so one long "
            "frame shows as a shallow dip rather than a stall of its true length"
        ),
    }
    if not dips:
        out["finding"] = (
            f"the frame rate held steady: never below {threshold:.0f} fps while moving"
        )
    return out


def _repeat_places(dips: list[dict]) -> list[dict]:
    """Groups of dips within _PLACE_PCT of each other on the lap, on 3+ laps."""
    if not dips:
        return []
    order = sorted(dips, key=lambda d: d["at_pct"])
    groups: list[list[dict]] = [[order[0]]]
    for d in order[1:]:
        if d["at_pct"] - groups[-1][-1]["at_pct"] <= _PLACE_PCT:
            groups[-1].append(d)
        else:
            groups.append([d])
    # The lap wraps: a group at 99% and one at 1% are the same place.
    if len(groups) > 1 and groups[0][0]["at_pct"] + 100.0 - groups[-1][-1]["at_pct"] <= _PLACE_PCT:
        groups[0] = groups.pop() + groups[0]
    places = []
    for g in groups:
        laps = {d["lap"] for d in g}
        if len(laps) >= _REPEAT_LAPS:
            places.append({
                "at_pct": round(float(np.median([d["at_pct"] for d in g])), 1),
                "laps": len(laps),
                "dips": len(g),
                "low_fps": round(min(d["low_fps"] for d in g), 1),
            })
    return places


# --- one-tick jumps -------------------------------------------------------------

def _jumps(x: np.ndarray, jump: float, agree: float) -> tuple[np.ndarray, np.ndarray]:
    """Indices of one-tick out-and-back jumps, and the size of each."""
    x = x.astype(np.float64)
    if x.size < 3:
        return np.zeros(0, dtype=np.int64), np.zeros(0)
    a, b, c = x[:-2], x[1:-1], x[2:]
    up = (b - a > jump) & (b - c > jump)
    down = (a - b > jump) & (c - b > jump)
    hit = (up | down) & (np.abs(a - c) <= agree) & np.isfinite(a + b + c)
    idx = np.flatnonzero(hit) + 1
    size = np.minimum(np.abs(b - a), np.abs(b - c))[hit]
    return idx, size


def _jump_block(T, key: str, jump: float, agree: float, scale: float, unit: str) -> dict:
    x = T[key]
    idx, size = _jumps(x, jump, agree)
    dist = T["dist"].astype(np.float64)
    out = {
        "checked": True,
        "ticks": int(x.size),
        "jumps": int(idx.size),
        f"largest_{unit}": round(float(size.max()) * scale, 1) if idx.size else None,
        "where": [
            {"lap": int(T["lap"][i]), "at_pct": round(100.0 * float(dist[i]), 1)}
            for i in idx[:5]
        ],
    }
    return out


def input_glitches(T: dict[str, np.ndarray], tick_rate: int) -> dict:
    brake = _jump_block(T, "brake_raw", _PEDAL_JUMP, _PEDAL_AGREE, 100.0, "pct")
    steering = _jump_block(T, "steer", _STEER_JUMP, _STEER_AGREE, float(np.degrees(1.0)), "deg")
    if "throttle_raw" in T:
        throttle = _jump_block(T, "throttle_raw", _PEDAL_JUMP, _PEDAL_AGREE, 100.0, "pct")
    else:
        throttle = {
            "checked": False,
            "reason": (
                "the file has no ThrottleRaw, and the throttle it does have carries "
                "the car's own blips and cuts, so a jump on it is not the pedal's"
            ),
        }
    return {
        "brake": brake,
        "throttle": throttle,
        "steering": steering,
        "basis": (
            "a reading that jumps for one tick and comes straight back, with the "
            "ticks either side agreeing: faster than a foot or a wheel can move"
        ),
        "lag_note": lag_note(tick_rate),
    }


# --- pedal range ------------------------------------------------------------------

def pedal_range(T: dict[str, np.ndarray]) -> dict:
    moving = moving_mask(T["speed"])
    if not moving.any():
        return {"insufficient_data": True, "reason": "no moving ticks"}
    def finite(key: str) -> np.ndarray:
        v = T[key].astype(np.float64)[moving] if key in T else np.zeros(0)
        return v[np.isfinite(v)]

    # ThrottleRaw when it read anything; a raw channel present but empty all
    # session (NaN throughout) falls back to the processed throttle, said so.
    source, thr = "ThrottleRaw", finite("throttle_raw")
    if not thr.size:
        source, thr = "Throttle", finite("throttle")
    out: dict = {"basis": "the most and least each pedal read while moving"}
    if thr.size:
        out["throttle"] = {
            "source": source,
            "ceiling_pct": round(100.0 * float(thr.max()), 1),
            "floor_pct": round(100.0 * float(thr.min()), 1),
            "reaches_full": bool(thr.max() >= 0.995),
            "returns_to_zero": bool(thr.min() <= 0.005),
            "full_share_pct": round(100.0 * float((thr >= 0.995).mean()), 1),
        }
        if source == "Throttle":
            out["throttle"]["note"] = (
                "the processed throttle: the car's own blips and cuts can move it"
            )
    else:
        out["throttle"] = None
        out["throttle_reason"] = "the throttle read nothing while moving"
    brake = finite("brake_raw")
    if brake.size:
        out["brake"] = {
            "floor_pct": round(100.0 * float(brake.min()), 1),
            "returns_to_zero": bool(brake.min() <= 0.005),
        }
    else:
        out["brake"] = None
        out["brake_reason"] = "the brake read nothing while moving"
    return out


# --- force feedback setting ----------------------------------------------------

def ffb_setting(T: dict[str, np.ndarray]) -> dict:
    if "steer_torque" not in T:
        return {"available": False, "reason": "SteeringWheelTorque not carried into lap objects"}
    moving = moving_mask(T["speed"])
    torque = np.abs(T["steer_torque"].astype(np.float64))
    ok = moving & np.isfinite(torque)
    if not ok.any():
        return {"available": False, "reason": "no moving ticks with a column torque"}
    col = torque[ok]
    peak = float(col.max())

    alternatives = [
        {"at_full_pct": q, "max_force_nm": round(float(np.percentile(col, 100.0 - q)), 1)}
        for q in _FFB_ALTERNATIVES
    ] + [{"at_full_pct": 0.0, "max_force_nm": round(peak, 1)}]

    out: dict = {
        "available": True,
        "column_median_nm": round(float(np.median(col)), 1),
        "column_peak_nm": round(peak, 1),
        "alternatives": alternatives,
        "basis": (
            "column torque in Nm, the car's own steering force; a max-force "
            "setting of X Nm puts the wheel at full wherever the column passes X"
        ),
    }

    explicit = None
    if "ffb_max_nm" in T:
        vals = T["ffb_max_nm"].astype(np.float64)
        vals = vals[np.isfinite(vals) & (vals > 0)]
        if vals.size:
            explicit = float(np.median(vals))

    inferred = None
    spread = None
    if "ffb_pct" in T:
        pct = T["ffb_pct"].astype(np.float64)
        sel = ok & np.isfinite(pct) & (pct >= _FFB_LO) & (pct <= _FFB_HI) & (torque > 0.5)
        n = int(np.count_nonzero(sel))
        if n >= _FFB_MIN_TICKS:
            r = torque[sel] / pct[sel]
            med = float(np.median(r))
            q25, q75 = np.percentile(r, [25, 75])
            spread = float((q75 - q25) / med) if med > 0 else None
            if spread is not None and spread <= _FFB_SPREAD:
                inferred = med
            out["ratio_ticks"] = n

    if explicit is not None:
        setting, source = explicit, "SteeringWheelMaxForceNm"
        if inferred is not None:
            out["worked_out_nm"] = round(inferred, 1)
    elif inferred is not None:
        setting = inferred
        source = (
            "worked out from the file: the column torque divided by the "
            f"force-feedback share held steady on {out['ratio_ticks']} moments"
        )
    else:
        setting, source = None, None

    out["max_force_nm"] = round(setting, 1) if setting is not None else None
    if setting is not None:
        out["source"] = source
        out["at_full_pct"] = round(100.0 * float((col >= setting).mean()), 2)
    else:
        out["reason"] = (
            "the force-feedback share does not follow the column torque in a "
            "straight line here (iRacing's non-linear mode or a minimum force "
            "bends it), so the max-force setting cannot be read from the file"
            if spread is not None
            else "too few moments with the force feedback between 15% and 90% to read the setting"
        )
    return out


# --- the record ---------------------------------------------------------------

def record_gaps(T: dict[str, np.ndarray], tick_rate: int) -> dict:
    if "session_time" not in T:
        return {"available": False, "reason": "SessionTime is not in this file"}
    t = T["session_time"].astype(np.float64)
    moving = moving_mask(T["speed"])
    dt = np.diff(t)
    pair = moving[1:] & moving[:-1] & np.isfinite(dt)
    expected = 1.0 / tick_rate
    gap = pair & (dt > 1.5 * expected)
    repeat = pair & (dt <= 0.25 * expected)
    if not pair.any():
        # SessionTime there but never a reading on two moving ticks in a row:
        # nothing was examined, which is not "no gaps".
        return {"available": False, "reason": "SessionTime has no readings while moving"}
    missing = int(np.round(dt[gap] / expected).sum() - np.count_nonzero(gap)) if gap.any() else 0
    out = {
        "available": True,
        "examined": int(np.count_nonzero(pair)),
        "gaps": int(np.count_nonzero(gap)),
        "missing_ticks": missing,
        "longest_gap_ms": round(float(dt[gap].max()) * 1000.0, 1) if gap.any() else None,
        "repeated_ticks": int(np.count_nonzero(repeat)),
        "basis": f"the sim's clock between ticks while moving, against {_tick_ms(tick_rate):.1f} ms",
    }
    if not gap.any() and not repeat.any():
        out["finding"] = "no gaps: every tick of the driving was recorded"
    return out


# --- network --------------------------------------------------------------------

def network(T: dict[str, np.ndarray], tick_rate: int) -> dict:
    key = "net_latency" if "net_latency" in T else ("net_avg_latency" if "net_avg_latency" in T else None)
    if key is None:
        return {"available": False, "reason": "the file has no network latency channel"}
    lat = T[key].astype(np.float64)
    live = np.isfinite(lat) & (lat > 0)
    if not live.any():
        return {
            "available": False,
            "reason": (
                "latency read zero all session: an offline session has no server "
                "link to measure, so this is missing, not zero"
            ),
        }
    vals = lat[live]
    med = float(np.median(vals))
    limit = max(med * _NET_SPIKE_MULT, med + _NET_SPIKE_ADD_S)
    runs = _runs(live & (lat > limit))
    out = {
        "available": True,
        "channel": "ChanLatency" if key == "net_latency" else "ChanAvgLatency",
        "median_ms": round(med * 1000.0, 1),
        "p99_ms": round(float(np.percentile(vals, 99)) * 1000.0, 1),
        "max_ms": round(float(vals.max()) * 1000.0, 1),
        "spikes": len(runs),
        "spike_threshold_ms": round(limit * 1000.0, 1),
        "longest_spike_s": round(max(((e - s) / tick_rate for s, e in runs), default=0.0), 2),
        "basis": "iRacing's own measure of the link to the server, against this session's median",
    }
    if "net_quality" in T:
        q = T["net_quality"].astype(np.float64)
        q = q[np.isfinite(q) & (q > 0)]
        if q.size:
            scale = 100.0 if q.max() <= 1.5 else 1.0
            out["quality_median_pct"] = round(float(np.median(q)) * scale, 1)
            out["quality_min_pct"] = round(float(q.min()) * scale, 1)
    if not runs:
        out["finding"] = "no latency spikes"
    return out


# --- PC load --------------------------------------------------------------------

_LOAD_NAMES = {
    "cpu_fg": ("cpu_main_thread", "CpuUsageFG"),
    "cpu_bg": ("cpu_background", "CpuUsageBG"),
    "gpu": ("gpu", "GpuUsage"),
}


def system_load(T: dict[str, np.ndarray], dips: np.ndarray | None) -> dict:
    present = [k for k in _LOAD_NAMES if k in T]
    if not present:
        return {"available": False, "reason": "the file has no CPU or GPU load channels"}
    moving = moving_mask(T["speed"])
    channels: dict[str, dict] = {}
    for key in present:
        v = T[key].astype(np.float64)
        ok = moving & np.isfinite(v)
        if not ok.any() or not np.any(v[ok] > 0):
            continue  # zero all session: not recorded, which is not an idle PC
        scale = 100.0 if v[ok].max() <= 1.5 else 1.0
        name, channel = _LOAD_NAMES[key]
        block = {
            "channel": channel,
            "median_pct": round(float(np.median(v[ok])) * scale, 1),
            "p95_pct": round(float(np.percentile(v[ok], 95)) * scale, 1),
        }
        if dips is not None and (ok & dips).any() and (ok & ~dips).any():
            block["in_dips_pct"] = round(float(np.median(v[ok & dips])) * scale, 1)
            block["elsewhere_pct"] = round(float(np.median(v[ok & ~dips])) * scale, 1)
        channels[name] = block
    if not channels:
        return {
            "available": False,
            "reason": "the load channels read zero all session: not recorded, which is not an idle PC",
        }
    return {
        "available": True,
        "channels": channels,
        "basis": "iRacing's own one-second average of how busy each part of the PC was, while moving",
    }
