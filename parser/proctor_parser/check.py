"""Is this .ibt ready for the app? One report, everything the app relies on.

Run it on a real file before trusting a parser change, or on a new file before
uploading it:

    python -I parser/check_ibt.py "<file.ibt>"

It parses the file exactly as the ingest service does, runs every analysis
module, and checks what the rest of the system needs from the result:

  - the header and the 42 core channels (a missing one refuses the file);
  - the optional surface channels (kerbs, the white line, trips off the track);
  - each session's identity: track, layout, car and driver, which reference
    laps and corner history match on;
  - laps: valid, clean, timed at the line, plausible times, no repeated numbers;
  - every lap's grid has each column the database write needs, at full length
    and finite;
  - every module's payload, which must be JSON Postgres accepts: NaN or
    Infinity in a payload fails the whole ingest;
  - corners found, and what kind;
  - for the golden files (CLAUDE.md, regression tripwire), the header values
    and the known-good module readings.

Each finding is OK, INFO, WARN or FAIL. A FAIL means the ingest would fail or
an app screen would show something wrong; a WARN means a part of the app will
be empty or unavailable for this file. Nothing here changes the file or the
parse: it reads and reports.
"""

from __future__ import annotations

import json
import math
import time
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from proctor_parser.analysis import compute_all
from proctor_parser.ibt import CORE_CHANNELS, IbtFile
from proctor_parser.laps import (
    GRID_POINTS,
    SURFACE_KERB,
    SURFACE_NONE,
    SURFACE_OFF,
    SURFACE_PAINT,
    SURFACE_ROAD,
)
from proctor_parser.session import OPTIONAL_CHANNEL_MAP, ParsedSession, parse_ibt

# The per-lap columns the ingest service writes (render-service app/ingest.py
# TRACE_COLUMNS; a render-service test keeps the two the same). Only the
# nullable ones may be missing from a lap's grid.
TRACE_COLUMNS = (
    "grid_pct", "speed", "throttle", "brake", "brake_raw", "steer", "gear",
    "rpm", "lat_accel", "long_accel", "lat_gps", "lon_gps", "abs_active",
    "elapsed_s", "surface", "slip_front", "slip_rear", "ride_front", "ride_rear",
)
NULLABLE_TRACE_COLUMNS = frozenset({
    "abs_active", "elapsed_s", "surface", "slip_front", "slip_rear", "ride_front", "ride_rear",
})
# Columns that may hold a missing point even on a valid lap: wheel slip is no
# ratio where the car was all but stopped (laps.axle_slip). Written as NULL.
GAPPED_TRACE_COLUMNS = frozenset({"slip_front", "slip_rear"})
# What each optional channel's absence costs, for the file section.
_OPTIONAL_LOSS = {
    "track_surface": "no kerbs, white line or trips off the track",
    "track_surface_material": "no kerbs or white line (trips off the track still read)",
}

# The rig and PC channels (analysis/rig_health.py), reported as one line: each
# one missing only empties its own Rig reading.
_RIG_KEYS = (
    "session_time", "throttle_raw", "cpu_fg", "cpu_bg", "gpu",
    "net_latency", "net_avg_latency", "net_quality", "ffb_max_nm",
)

# The golden files' headers (CLAUDE.md), keyed by exact filename.
GOLDEN_HEADERS = {
    "porsche992rgt3_roadatlanta full 2026-07-16 21-19-03.ibt":
        dict(num_vars=287, buf_len=1104, tick_rate=60, records=52458),
    "porsche992rgt3_mugello gp 2026-07-09 21-57-07.ibt":
        dict(num_vars=287, buf_len=1104, tick_rate=60, records=48955),
    "porsche718gt4_longbeach 2026-01-26 13-42-30.ibt":
        dict(num_vars=285, buf_len=1099, tick_rate=60, records=124215,
             wear_masked=True),
}

# CLAUDE.md's known-good module readings: (expected, tolerance). The pace
# trend was measured on tick-counted lap times; laps are timed at the line
# since 2026-12-15, which moves it by a few ms, hence its tolerance. If a
# deliberate change moves one of these, re-measure and update it here AND in
# CLAUDE.md, in the same commit.
KNOWN_GOOD = {
    "porsche718gt4_longbeach 2026-01-26 13-42-30.ibt": {
        "brake_ceiling_pct": (89.8, 0.05),
        "pedal_noise_spike_ticks": (69, 0),
        "release_to_brake_median_ms": (-50.0, 0.05),
        "brake_before_lift_pct": (77.0, 0.5),
        "pace_delta_s": (-0.213, 0.03),
        "fuel_drop_l": (31.0, 3.0),  # CLAUDE.md says "~31 L"
    },
}

LEVELS = ("OK", "INFO", "WARN", "FAIL")


@dataclass
class Finding:
    level: str
    section: str
    text: str


@dataclass
class Report:
    path: str
    findings: list[Finding] = field(default_factory=list)
    facts: dict = field(default_factory=dict)

    def add(self, level: str, section: str, text: str) -> None:
        assert level in LEVELS, level
        self.findings.append(Finding(level, section, text))

    @property
    def failed(self) -> bool:
        return any(f.level == "FAIL" for f in self.findings)

    def count(self, level: str) -> int:
        return sum(1 for f in self.findings if f.level == level)

    def text(self) -> str:
        lines = [f"Proctor file check: {self.path}", ""]
        section = None
        for f in self.findings:
            if f.section != section:
                section = f.section
                lines.append(f"[{section}]")
            lines.append(f"  {f.level:<4}  {f.text}")
        lines.append("")
        lines.append(
            f"{self.count('FAIL')} fail, {self.count('WARN')} warn, "
            f"{self.count('INFO')} info, {self.count('OK')} ok"
            + (" -> NOT READY" if self.failed else " -> ready")
        )
        return "\n".join(lines)


def rig_lines(hw: dict) -> list[str]:
    """One line per rig and PC health block, each a reading or why there is none."""
    out = []
    fr = hw.get("frame_rate", {})
    out.append(
        f"rig: frame rate median {fr['median_fps']} fps, slowest 1% {fr['low_1pct_fps']}, "
        f"{fr['dips']} dips ({fr['dips_at_repeat_places']} at repeat places)"
        if fr.get("available") else f"rig: frame rate: {fr.get('reason')}"
    )
    g = hw.get("input_glitches", {})
    parts = []
    for key in ("brake", "throttle", "steering"):
        b = g.get(key, {})
        parts.append(f"{key} {b['jumps']}" if b.get("checked") else f"{key} not checked")
    out.append("rig: one-tick jumps: " + ", ".join(parts))
    pr = hw.get("pedal_range", {}).get("throttle")
    if pr:
        out.append(f"rig: throttle ({pr['source']}) {pr['floor_pct']}% to {pr['ceiling_pct']}%")
    ffb = hw.get("ffb_setting", {})
    out.append(
        f"rig: max force {ffb['max_force_nm']} Nm ({ffb.get('source', '').split(':')[0]}), "
        f"at full {ffb.get('at_full_pct')}% of moving time; column peak {ffb.get('column_peak_nm')} Nm"
        if ffb.get("max_force_nm") is not None
        else f"rig: max force not read: {ffb.get('reason')}; column peak {ffb.get('column_peak_nm')} Nm"
    )
    for key, label in (("record_gaps", "record"), ("network", "network"), ("system_load", "PC load")):
        b = hw.get(key, {})
        if not b.get("available"):
            out.append(f"rig: {label}: {b.get('reason')}")
        elif key == "record_gaps":
            out.append(f"rig: record: {b['gaps']} gaps, {b['missing_ticks']} ticks missing")
        elif key == "network":
            out.append(f"rig: network: median {b['median_ms']} ms, max {b['max_ms']} ms, {b['spikes']} spikes")
        else:
            out.append("rig: PC load: " + ", ".join(
                f"{n} median {c['median_pct']}%" for n, c in b["channels"].items()))
    return out


def golden_readings(metrics: dict) -> dict:
    """The tripwire's readings from one session's compute_all output.

    None wherever a module did not measure it, never a zero.
    """
    def dig(*keys):
        node = metrics
        for k in keys:
            if not isinstance(node, dict) or k not in node:
                return None
            node = node[k]
        return node

    return {
        "brake_ceiling_pct": dig("hardware", "brake_vs_raw", "brake_ceiling_pct"),
        "pedal_noise_spike_ticks": dig("hardware", "pedal_noise_floor", "spike_ticks"),
        "release_to_brake_median_ms": dig("report_card", "driving_style", "median_release_to_brake_ms"),
        "brake_before_lift_pct": dig("report_card", "driving_style", "brake_before_lift_pct"),
        "left_foot_braking": (
            None if dig("report_card", "driving_style", "style_observation") is None
            else "left-foot" in dig("report_card", "driving_style", "style_observation")
        ),
        "pace_delta_s": dig("report_card", "fuel_fade", "pace_delta_s"),
        "fuel_drop_l": dig("report_card", "fuel_fade", "total_fuel_drop_l"),
    }


def compare_known_good(readings: dict, expected: dict) -> list[tuple[str, str]]:
    """(level, text) per expected reading: OK within tolerance, FAIL otherwise."""
    out = []
    for key, (want, tol) in expected.items():
        got = readings.get(key)
        if got is None:
            out.append(("FAIL", f"{key}: not measured (known-good {want})"))
        elif abs(float(got) - want) <= tol + 1e-9:
            out.append(("OK", f"{key}: {got} (known-good {want})"))
        else:
            out.append(("FAIL", f"{key}: {got}, known-good {want} (tolerance {tol})"))
    return out


def json_problem(payload) -> str | None:
    """Why Postgres would refuse this payload as jsonb, or None.

    Python's json writes NaN and Infinity, which are not JSON; jsonb refuses
    them and the ingest transaction fails with them.
    """
    try:
        json.dumps(payload, allow_nan=False)
    except ValueError as exc:
        return f"not valid JSON ({exc}): a NaN or Infinity in the payload"
    except TypeError as exc:
        return f"not JSON-serialisable ({exc})"
    return None


def _nonfinite_path(payload, path="") -> str | None:
    """Where the first NaN or Infinity sits in a payload, for the report."""
    if isinstance(payload, float) and not math.isfinite(payload):
        return path or "(top level)"
    if isinstance(payload, dict):
        for k, v in payload.items():
            p = _nonfinite_path(v, f"{path}.{k}" if path else str(k))
            if p:
                return p
    if isinstance(payload, (list, tuple)):
        for i, v in enumerate(payload):
            p = _nonfinite_path(v, f"{path}[{i}]")
            if p:
                return p
    return None


def main_session(sessions: list[ParsedSession]) -> int:
    """The session with the most valid laps: the one the known-good numbers
    and the card describe."""
    return max(range(len(sessions)), key=lambda i: sum(l.is_valid for l in sessions[i].laps))


def _module_state(payload: dict) -> tuple[str, str]:
    if "error" in payload:
        return "FAIL", payload["error"]
    for flag, value in (("insufficient_data", True), ("measured", False), ("available", False)):
        if payload.get(flag) is value:
            return "INFO", f"not measured: {payload.get('reason', 'no reason given')}"
    return "OK", "measured"


def check(path: str | Path) -> Report:
    path = Path(path)
    rep = Report(str(path))
    t0 = time.monotonic()

    # ── File ──────────────────────────────────────────────────────────────
    try:
        ibt = IbtFile.from_path(path)
    except Exception as exc:  # noqa: BLE001 — the report is the point
        rep.add("FAIL", "file", f"could not read: {type(exc).__name__}: {exc}")
        return rep
    h = ibt.header
    size_mb = path.stat().st_size / 1e6
    rep.facts["header"] = dict(num_vars=h.num_vars, buf_len=h.buf_len,
                               tick_rate=h.tick_rate, records=ibt.record_count)
    rep.add("INFO", "file",
            f"{size_mb:.1f} MB, {h.num_vars} vars, bufLen {h.buf_len}, "
            f"{h.tick_rate} Hz, {ibt.record_count:,} samples "
            f"({ibt.record_count / max(h.tick_rate, 1) / 60:.1f} min)")
    if h.tick_rate != 60:
        rep.add("WARN", "file", f"tick rate {h.tick_rate}, not 60: lap timing and every rate assume the header's")

    missing = ibt.missing_core_channels()
    if missing:
        rep.add("FAIL", "file", f"core channels missing, the ingest refuses the file: {missing}")
        return rep
    rep.add("OK", "file", f"all {len(CORE_CHANNELS)} core channels present")
    for key, loss in _OPTIONAL_LOSS.items():
        ch = OPTIONAL_CHANNEL_MAP[key]
        if ibt.has_channel(ch):
            rep.add("OK", "file", f"optional {ch} present")
        else:
            rep.add("WARN", "file", f"optional {ch} absent: {loss} for this file")
    # The suspension's twelve, read as one: shock speed, travel and ride height
    # at each corner (analysis/suspension.py, the Analysis page).
    susp = [ch for key, ch in OPTIONAL_CHANNEL_MAP.items()
            if key not in _OPTIONAL_LOSS and key not in _RIG_KEYS]
    have = [ch for ch in susp if ibt.has_channel(ch)]
    if len(have) == len(susp):
        rep.add("OK", "file", f"all {len(susp)} suspension channels present (dampers and ride height)")
    elif have:
        rep.add("WARN", "file", f"suspension channels: {len(have)} of {len(susp)}; absent: {[c for c in susp if c not in have]}")
    else:
        rep.add("WARN", "file", "no suspension channels (LFshockVel, LFrideHeight, ...): no dampers or ride height for this file")

    rig = [OPTIONAL_CHANNEL_MAP[k] for k in _RIG_KEYS]
    rig_have = [ch for ch in rig if ibt.has_channel(ch)]
    rep.facts["rig_channels"] = rig_have
    rep.add("INFO", "file",
            f"rig and PC channels: {len(rig_have)} of {len(rig)}"
            + (f"; absent: {[c for c in rig if c not in rig_have]}" if len(rig_have) < len(rig) else ""))

    golden = GOLDEN_HEADERS.get(path.name)
    if golden:
        for key in ("num_vars", "buf_len", "tick_rate", "records"):
            got = rep.facts["header"][key]
            rep.add("OK" if got == golden[key] else "FAIL", "golden",
                    f"{key} {got} (golden {golden[key]})")

    # ── Parse ─────────────────────────────────────────────────────────────
    try:
        t_parse = time.monotonic()
        sessions = parse_ibt(ibt)
        parse_s = time.monotonic() - t_parse
    except Exception as exc:  # noqa: BLE001
        rep.add("FAIL", "parse", f"parse failed: {type(exc).__name__}: {exc}")
        return rep
    if not sessions:
        rep.add("FAIL", "parse", "no sessions parsed")
        return rep
    rep.add("INFO", "parse", f"{len(sessions)} session(s) in {parse_s:.1f} s")
    if golden and "wear_masked" in golden:
        wm = sessions[0].meta.wear_masked
        rep.add("OK" if wm is golden["wear_masked"] else "FAIL", "golden",
                f"wear_masked {wm} (golden {golden['wear_masked']})")

    main = main_session(sessions)
    for si, ps in enumerate(sessions):
        _check_session(rep, si, ps, is_main=si == main, filename=path.name)

    rep.facts["seconds"] = round(time.monotonic() - t0, 1)
    rep.add("INFO", "done", f"checked in {rep.facts['seconds']} s")
    return rep


def _check_session(rep: Report, si: int, ps: ParsedSession, is_main: bool, filename: str) -> None:
    m = ps.meta
    sec = f"session {si} (SessionNum {m.session_num}, {m.session_type or 'type unknown'})" + (" [main]" if is_main else "")
    rep.add("INFO", sec,
            f"{m.track_name or '?'} / {m.track_config or 'no layout name'} · "
            f"{m.car_name or '?'} · driver {m.driver_name or '?'} · "
            f"{m.track_length_km or '?'} km · wear_masked {m.wear_masked}")
    for label, value in (("track id", m.track_id), ("car id", m.car_id), ("layout code", m.track_code)):
        if value in (None, ""):
            rep.add("WARN", sec, f"no {label}: reference laps and corner history match on it")

    # ── Laps ──────────────────────────────────────────────────────────────
    laps = ps.laps
    valid = [l for l in laps if l.is_valid]
    clean = [l for l in valid if not l.is_anomalous]
    numbers = Counter(l.lap_number for l in laps)
    repeated = [n for n, c in numbers.items() if c > 1]
    if repeated:
        rep.add("FAIL", sec, f"lap numbers repeat (the parser should remap them): {sorted(repeated)}")
    rep.add("INFO", sec,
            f"{len(laps)} laps: {len(valid)} valid, {len(clean)} clean, "
            f"{sum(l.is_out_lap for l in laps)} out, {sum(l.lap_time_s is None for l in laps)} untimed")
    times = [l.lap_time_s for l in clean if l.lap_time_s is not None]
    if times:
        rep.add("INFO", sec, f"clean lap times {min(times):.3f} to {max(times):.3f} s")
    bad = [l.lap_number for l in valid if l.lap_time_s is None or not (30.0 < l.lap_time_s < 600.0)]
    if bad:
        rep.add("FAIL", sec, f"valid laps with an implausible time: {bad}")
    by_ticks = [l.lap_number for l in valid if not l.timed_at_line]
    if valid and not by_ticks:
        rep.add("OK", sec, f"all {len(valid)} valid laps timed at the line")
    elif by_ticks:
        rep.add("WARN", sec, f"valid laps timed by the lap counter, not at the line (good to one tick): {by_ticks}")
    for need, what in ((2, "the ideal lap and the limits lap"), (5, "grades on the card")):
        if len(clean) < need:
            rep.add("WARN", sec, f"{len(clean)} clean laps: {what} need {need}")

    # ── Grid: what the database write and the screens read ───────────────
    grid_problems: list[str] = []
    for l in laps:
        for col in TRACE_COLUMNS:
            v = l.grid.get(col)
            if v is None:
                if col not in NULLABLE_TRACE_COLUMNS:
                    grid_problems.append(f"lap {l.lap_number}: no {col}")
                continue
            arr = np.asarray(v, dtype=np.float64)
            if arr.shape != (GRID_POINTS,):
                grid_problems.append(f"lap {l.lap_number}: {col} has {arr.size} points, not {GRID_POINTS}")
            elif l.is_valid and col not in GAPPED_TRACE_COLUMNS and not np.isfinite(arr).all():
                grid_problems.append(f"lap {l.lap_number}: {col} has {int((~np.isfinite(arr)).sum())} non-finite points")
    if grid_problems:
        rep.add("FAIL", sec, f"grid: {len(grid_problems)} problem(s), first: {'; '.join(grid_problems[:4])}")
    else:
        rep.add("OK", sec, f"grid: every lap carries every column at {GRID_POINTS} points")
    no_clock = [l.lap_number for l in valid if l.grid.get("elapsed_s") is None]
    if no_clock:
        rep.add("WARN", sec, f"valid laps with no lap clock (elapsed_s): {no_clock}")
    if valid:
        gps = np.concatenate([np.abs(np.asarray(l.grid["lat_gps"])) + np.abs(np.asarray(l.grid["lon_gps"])) for l in valid])
        if not np.any(gps > 0):
            rep.add("WARN", sec, "no GPS position on any valid lap: no map, no line, no limits lap")

    # ── Surface ───────────────────────────────────────────────────────────
    surf = [np.asarray(l.grid["surface"]) for l in valid if l.grid.get("surface") is not None]
    if surf:
        s = np.concatenate(surf)
        share = {name: float(np.mean(s == code)) * 100 for name, code in (
            ("road", SURFACE_ROAD), ("paint", SURFACE_PAINT), ("kerb", SURFACE_KERB),
            ("off", SURFACE_OFF), ("none", SURFACE_NONE))}
        rep.add("INFO", sec, "surface on valid laps: " + ", ".join(f"{k} {v:.1f}%" for k, v in share.items()))
        if share["none"] > 5:
            rep.add("WARN", sec, f"{share['none']:.0f}% of valid-lap grid points have no surface reading")
    elif valid:
        rep.add("WARN", sec, "no surface codes: the Road panel draws no kerbs or white line for this session")

    # ── Modules ───────────────────────────────────────────────────────────
    t_mod = time.monotonic()
    metrics = compute_all(ps)
    mod_s = time.monotonic() - t_mod
    total_kb = 0.0
    for key, payload in metrics.items():
        level, what = _module_state(payload)
        problem = json_problem(payload)
        if problem:
            level, what = "FAIL", f"{problem} at {_nonfinite_path(payload) or '?'}"
        size_kb = len(json.dumps(payload, default=str)) / 1024
        total_kb += size_kb
        rep.add(level, sec, f"module {key}: {what} ({size_kb:.0f} KB)")
    rep.add("INFO", sec, f"modules: {len(metrics)} in {mod_s:.1f} s, {total_kb:.0f} KB of payload")

    cs = metrics.get("corner_sections", {})
    corners = cs.get("corners") if isinstance(cs, dict) else None
    if corners:
        kinds = Counter(c.get("kind", "brake") for c in corners)
        rep.add("OK", sec, f"{len(corners)} corners ({', '.join(f'{n} {k}' for k, n in kinds.items())})")
    elif valid:
        rep.add("WARN", sec, "no corners found: the card, the tabs and corner history will be empty")

    hw = metrics.get("hardware", {})
    if isinstance(hw, dict) and "frame_rate" in hw:
        for line in rig_lines(hw):
            rep.add("INFO", sec, line)

    # ── Known-good ────────────────────────────────────────────────────────
    expected = KNOWN_GOOD.get(filename)
    readings = golden_readings(metrics)
    if is_main:
        rep.facts["readings"] = readings
        if expected:
            for level, text in compare_known_good(readings, expected):
                rep.add(level, "golden", text)
            lfb = readings.get("left_foot_braking")
            rep.add("OK" if lfb else "FAIL", "golden", f"left-foot braking detected: {lfb}")
        else:
            rep.add("INFO", sec, "readings: " + ", ".join(f"{k} {v}" for k, v in readings.items()))
