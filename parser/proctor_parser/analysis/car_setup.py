"""Car setup: the garage settings the file recorded, as a flat list.

iRacing writes the car's setup into the session info (CarSetup) in the
garage's own words and units ('152 kPa', '52.0%', '3 clicks'). This module
flattens it to one row per setting, path and value, so two sessions in the
same car can be laid side by side and the settings that changed found.

Left out: the readings the sim adds to the setup screen after running
(LastHotPressure, LastTempsOMI/IMO, TreadRemaining) and its own counter
(UpdateCount). They change every session without the setup changing, and a
list of "changes" full of them would hide the real ones.

The setup is the one the file LAST recorded. A change made in the pits during
the session shows only as its final state; the payload says so. Values are
the garage's text, unconverted: no physics, no judgement of a setting.
"""

from __future__ import annotations

from proctor_parser.session import ParsedSession

METRIC_KEY = "car_setup"

BASIS = "the setup recorded in this session's file; compared only with your own sessions in the same car"

# Readings and counters, not settings: see the module docstring.
_SKIP_PREFIXES = ("Last",)
_SKIP_KEYS = {"TreadRemaining", "UpdateCount"}


def _skipped(key: str) -> bool:
    return key in _SKIP_KEYS or key.startswith(_SKIP_PREFIXES)


def _text(value) -> str:
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, (list, tuple)):
        return ", ".join(_text(v) for v in value)
    if isinstance(value, float):
        return f"{value:g}"
    return str(value).strip()


def flatten(setup: dict, path: tuple[str, ...] = ()) -> tuple[list[dict], list[str]]:
    """(rows, skipped keys): one row per setting in the file's own order."""
    rows: list[dict] = []
    skipped: list[str] = []
    for key, value in setup.items():
        name = str(key)
        if _skipped(name):
            if name not in skipped:
                skipped.append(name)
            continue
        if isinstance(value, dict):
            sub_rows, sub_skipped = flatten(value, path + (name,))
            rows += sub_rows
            skipped += [s for s in sub_skipped if s not in skipped]
        elif value is not None and _text(value) != "":
            rows.append({"path": list(path + (name,)), "value": _text(value)})
    return rows, skipped


def compute(session: ParsedSession) -> dict:
    meta = session.meta
    if not meta.car_setup:
        return {
            "available": False,
            "insufficient_data": True,
            "reason": "The file carries no car setup (CarSetup in its session info).",
            "basis": BASIS,
        }
    rows, skipped = flatten(meta.car_setup)
    if not rows:
        return {
            "available": False,
            "insufficient_data": True,
            "reason": "The file's car setup holds no settings, only readings the sim adds after running.",
            "basis": BASIS,
        }
    return {
        "available": True,
        "setup_name": meta.setup_name,
        "modified": meta.setup_modified,
        "car_id": meta.car_id,
        "car_path": meta.car_path,
        "items": rows,
        "count": len(rows),
        "left_out": skipped,
        "basis": BASIS,
        "caveat": (
            "The setup as the file last recorded it: a change made in the pits during the session "
            "shows only as its final state. Values are the garage's own text, unconverted."
        ),
    }
