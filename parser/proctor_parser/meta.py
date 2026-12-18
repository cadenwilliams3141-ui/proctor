"""Session-info YAML → metadata.

iRacing's embedded YAML occasionally contains values PyYAML chokes on
(unquoted strings with special characters), so every field also has a regex
fallback. Missing fields stay None — missing ≠ zero.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

import yaml


@dataclass
class YamlMeta:
    track_name: str | None = None
    track_length_km: float | None = None
    event_type: str | None = None
    car_name: str | None = None
    car_redline_rpm: float | None = None
    # The shift lights' points (DriverCarSLShiftRPM, DriverCarSLBlinkRPM): where
    # the car's own lights ask for the shift, and where they flash. None, or 0
    # in the file: no figure.
    car_shift_light_rpm: float | None = None
    car_shift_blink_rpm: float | None = None
    driver_car_idx: int | None = None
    # Identity. The display name alone cannot tell two layouts of one circuit
    # apart, and a reference lap must be the same car on the same layout, so
    # these are what comparisons and per-track assets are keyed on.
    track_id: int | None = None        # iRacing's id: one per layout
    track_config: str | None = None    # 'Full Course', 'Grand Prix'… None for single-layout tracks
    track_code: str | None = None      # internal name, e.g. 'roadatlanta full'
    car_id: int | None = None
    car_path: str | None = None        # internal name, e.g. 'porsche992rgt3'
    driver_name: str | None = None     # whoever was driving the recorded car
    driver_user_id: int | None = None
    # SessionNum -> SessionType ('Practice'/'Qualify'/'Race'/'Testing'…)
    session_types: dict[int, str] = field(default_factory=dict)
    # iRacing's own sector split points (SplitTimeInfo): where each sector
    # starts, as a fraction of the lap, ascending from 0. Empty: not in the file.
    sector_starts: list[float] = field(default_factory=list)
    # The car's setup as the file last recorded it (CarSetup): nested dicts of
    # the garage's own display text ('152 kPa', '52.0%'). None: not in the file.
    car_setup: dict | None = None
    setup_name: str | None = None      # DriverSetupName, e.g. 'baseline.sto'
    setup_modified: bool | None = None  # DriverSetupIsModified


def _rx(key: str, text: str) -> str | None:
    # [ \t], never \s: with MULTILINE, \s also matches the newline, so a key
    # left blank ('TrackConfigName: ' on a single-layout track) would capture
    # the NEXT line's text as its value.
    m = re.search(rf"^[ \t]*{key}:[ \t]*(.+?)[ \t]*$", text, re.MULTILINE)
    return m.group(1) if m else None


def _to_float(val) -> float | None:
    if val is None:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", str(val))
    return float(m.group(0)) if m else None


def _to_int(val) -> int | None:
    f = _to_float(val)
    return int(f) if f is not None else None


def _text(val) -> str | None:
    """A YAML scalar as text; blank stays None (missing ≠ empty string)."""
    if val is None:
        return None
    t = str(val).strip()
    return t or None


def _driver_block(text: str, car_idx: int | None) -> str | None:
    """The Drivers entry for one CarIdx, as raw text, for the regex fallback."""
    if car_idx is None:
        return None
    m = re.search(
        rf"^\s*-\s*CarIdx:\s*{car_idx}\s*$(.*?)(?=^\s*-\s*CarIdx:|^\S|\Z)",
        text,
        re.MULTILINE | re.DOTALL,
    )
    return m.group(1) if m else None


def clean_sector_starts(values) -> list[float]:
    """Sector start points as fractions of the lap: finite, in [0, 1),
    ascending, no two within 1e-4, and starting at the line. Fewer than two
    sectors is no split at all, so empty."""
    out: list[float] = []
    for v in sorted(f for f in (_to_float(x) for x in values or []) if f is not None and 0 <= f < 1):
        if not out or v - out[-1] > 1e-4:
            out.append(round(v, 6))
    if out and out[0] > 1e-4:
        out.insert(0, 0.0)
    return out if len(out) >= 2 else []


def _top_block(key: str, text: str) -> str | None:
    """One top-level section of the YAML, as its own document. The whole
    string can fail to load (an unquoted team name) when this part would not."""
    m = re.search(rf"^{key}:[ \t]*\n((?:[ \t]+.*(?:\n|$)|[ \t]*\n)*)", text, re.MULTILINE)
    return f"{key}:\n{m.group(1)}" if m else None


def _load_block(key: str, text: str):
    block = _top_block(key, text)
    if block is None:
        return None
    try:
        data = yaml.safe_load(block)
    except yaml.YAMLError:
        return None
    return data.get(key) if isinstance(data, dict) else None


def _to_bool(val) -> bool | None:
    if val is None:
        return None
    if isinstance(val, bool):
        return val
    f = _to_float(val)
    return None if f is None else f != 0


def parse_yaml_meta(yaml_text: str) -> YamlMeta:
    meta = YamlMeta()
    data = None
    try:
        data = yaml.safe_load(yaml_text)
    except yaml.YAMLError:
        data = None
    if not isinstance(data, dict):
        data = None

    if data is not None:
        weekend = data.get("WeekendInfo") or {}
        meta.track_name = weekend.get("TrackDisplayName")
        meta.track_length_km = _to_float(weekend.get("TrackLength"))
        meta.event_type = weekend.get("EventType")
        meta.track_id = _to_int(weekend.get("TrackID"))
        meta.track_config = _text(weekend.get("TrackConfigName"))
        meta.track_code = _text(weekend.get("TrackName"))

        driver_info = data.get("DriverInfo") or {}
        meta.driver_car_idx = driver_info.get("DriverCarIdx")
        meta.car_redline_rpm = _to_float(driver_info.get("DriverCarRedLine"))
        meta.car_shift_light_rpm = _to_float(driver_info.get("DriverCarSLShiftRPM"))
        meta.car_shift_blink_rpm = _to_float(driver_info.get("DriverCarSLBlinkRPM"))
        meta.driver_user_id = _to_int(driver_info.get("DriverUserID"))
        for d in driver_info.get("Drivers") or []:
            if isinstance(d, dict) and d.get("CarIdx") == meta.driver_car_idx:
                meta.car_name = d.get("CarScreenName")
                meta.car_id = _to_int(d.get("CarID"))
                meta.car_path = _text(d.get("CarPath"))
                meta.driver_name = _text(d.get("UserName"))
                if meta.driver_user_id is None:
                    meta.driver_user_id = _to_int(d.get("UserID"))
                break

        for s in (data.get("SessionInfo") or {}).get("Sessions") or []:
            if isinstance(s, dict) and s.get("SessionNum") is not None:
                meta.session_types[int(s["SessionNum"])] = s.get("SessionType")

        split = data.get("SplitTimeInfo")
        if isinstance(split, dict):
            meta.sector_starts = clean_sector_starts(
                s.get("SectorStartPct") for s in split.get("Sectors") or [] if isinstance(s, dict)
            )
        setup = data.get("CarSetup")
        if isinstance(setup, dict) and setup:
            meta.car_setup = setup
        meta.setup_name = _text(driver_info.get("DriverSetupName"))
        meta.setup_modified = _to_bool(driver_info.get("DriverSetupIsModified"))

    # Regex fallbacks for anything the YAML pass didn't fill.
    if meta.track_name is None:
        meta.track_name = _rx("TrackDisplayName", yaml_text)
    if meta.track_length_km is None:
        meta.track_length_km = _to_float(_rx("TrackLength", yaml_text))
    if meta.event_type is None:
        meta.event_type = _rx("EventType", yaml_text)
    if meta.car_redline_rpm is None:
        meta.car_redline_rpm = _to_float(_rx("DriverCarRedLine", yaml_text))
    if meta.car_shift_light_rpm is None:
        meta.car_shift_light_rpm = _to_float(_rx("DriverCarSLShiftRPM", yaml_text))
    if meta.car_shift_blink_rpm is None:
        meta.car_shift_blink_rpm = _to_float(_rx("DriverCarSLBlinkRPM", yaml_text))
    if meta.driver_car_idx is None:
        idx = _to_float(_rx("DriverCarIdx", yaml_text))
        meta.driver_car_idx = int(idx) if idx is not None else None
    if meta.track_id is None:
        meta.track_id = _to_int(_rx("TrackID", yaml_text))
    if meta.track_config is None:
        meta.track_config = _text(_rx("TrackConfigName", yaml_text))
    if meta.track_code is None:
        meta.track_code = _text(_rx("TrackName", yaml_text))
    if meta.driver_user_id is None:
        meta.driver_user_id = _to_int(_rx("DriverUserID", yaml_text))
    # Per-driver fields only from the recorded car's own entry: the first
    # UserName in the file is usually the pace car's.
    block = _driver_block(yaml_text, meta.driver_car_idx)
    if block is not None:
        if meta.car_name is None:
            meta.car_name = _text(_rx("CarScreenName", block))
        if meta.car_id is None:
            meta.car_id = _to_int(_rx("CarID", block))
        if meta.car_path is None:
            meta.car_path = _text(_rx("CarPath", block))
        if meta.driver_name is None:
            meta.driver_name = _text(_rx("UserName", block))
    if meta.car_name is None:
        meta.car_name = _rx("CarScreenName", yaml_text)
    if not meta.session_types:
        nums = re.findall(r"^\s*SessionNum:\s*(\d+)", yaml_text, re.MULTILINE)
        types = re.findall(r"^\s*SessionType:\s*(.+?)\s*$", yaml_text, re.MULTILINE)
        meta.session_types = {int(n): t for n, t in zip(nums, types)}
    if not meta.sector_starts:
        block = _top_block("SplitTimeInfo", yaml_text)
        if block is not None:
            meta.sector_starts = clean_sector_starts(
                re.findall(r"SectorStartPct:[ \t]*(\S+)", block)
            )
    if meta.car_setup is None:
        setup = _load_block("CarSetup", yaml_text)
        if isinstance(setup, dict) and setup:
            meta.car_setup = setup
    if meta.setup_name is None:
        meta.setup_name = _text(_rx("DriverSetupName", yaml_text))
    if meta.setup_modified is None:
        meta.setup_modified = _to_bool(_rx("DriverSetupIsModified", yaml_text))

    return meta
