"""Reference laps: another driver's file, kept only to compare against.

The rule (docs/coaching/delta-teardown.md, Phase 2; CLAUDE.md honesty rules):
a reference must be the same car on the same layout as one of the driver's own
sessions, or there is nothing honest to compare it with. That is checked here,
after the file is parsed (the car and layout are read from the file itself),
and a file that does not match is refused with a sentence that says why. It is
not stored at all: a reference nobody can compare against would only be
someone else's telemetry sitting in the database.

Matching:
  - layout: iRacing's track id where both sessions have one (one id per
    layout). Sessions ingested before layouts were recorded have none, and
    then the display name AND the lap length (within 1%) must agree, because
    one name covers several layouts of some circuits.
  - car: iRacing's car id where both have one, else the car's display name.
"""

from __future__ import annotations

import re
import unicodedata

LABEL_MAX = 24

# Control characters, zero-width characters and bidi overrides: a label is shown
# inline in sentences, and none of these belong in a name.
_INVISIBLE = re.compile(
    "[\u0000-\u001f\u007f-\u009f​-‏ -‮⁦-⁩﻿]"
)


class ReferenceRefused(Exception):
    """The file is not one the driver can compare against. str() is the reason,
    written for the driver: it lands verbatim in ingest_files.error_detail."""


def clean_label(raw: object) -> str:
    """The driver's name for whose lap this is: one tidy line, at most
    LABEL_MAX characters. Empty means none was given."""
    if not isinstance(raw, str):
        return ""
    text = unicodedata.normalize("NFC", raw)
    text = _INVISIBLE.sub(" ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:LABEL_MAX].strip()


def matching_own_session(conn, user_id: str, meta, ingest_id: int | None = None) -> int | None:
    """One of the driver's own sessions in the same car on the same layout, or
    None. See the module docstring for what "same" means. Sessions from the
    file being added (`ingest_id`) never count: a file cannot vouch for itself."""
    row = conn.execute(
        """
        SELECT id FROM sessions
        WHERE user_id = %(user)s AND role = 'own'
          AND ingest_file_id IS DISTINCT FROM %(ingest)s::bigint
          AND (
            (%(track_id)s::int IS NOT NULL AND track_id = %(track_id)s::int)
            OR (
              (%(track_id)s::int IS NULL OR track_id IS NULL)
              AND track_name = %(track_name)s::text
              AND %(length)s::float8 IS NOT NULL AND track_length_km IS NOT NULL
              AND abs(track_length_km - %(length)s::float8) <= 0.01 * %(length)s::float8
            )
          )
          AND (
            (%(car_id)s::int IS NOT NULL AND car_id = %(car_id)s::int)
            OR (
              (%(car_id)s::int IS NULL OR car_id IS NULL)
              AND car_name = %(car_name)s::text
            )
          )
        ORDER BY recorded_at DESC NULLS LAST, id DESC
        LIMIT 1
        """,
        {
            "user": user_id,
            "ingest": ingest_id,
            "track_id": meta.track_id,
            "track_name": meta.track_name,
            "length": meta.track_length_km,
            "car_id": meta.car_id,
            "car_name": meta.car_name,
        },
    ).fetchone()
    return None if row is None else int(row[0])


def describe(meta) -> str:
    """'the Porsche 911 GT3 R (992) at Road Atlanta, Full Course'."""
    car = meta.car_name or "an unnamed car"
    track = meta.track_name or "an unnamed track"
    if getattr(meta, "track_config", None):
        track = f"{track}, {meta.track_config}"
    return f"the {car} at {track}"


def refusal(metas: list) -> str:
    """Why a reference file was not kept, for the driver."""
    if not metas:
        return "This file holds no session Proctor could read, so there is no lap in it to compare against."
    seen = []
    for m in metas:
        d = describe(m)
        if d not in seen:
            seen.append(d)
    what = seen[0] if len(seen) == 1 else ", ".join(seen[:-1]) + " and " + seen[-1]
    return (
        f"Not added: this file is {what}, and none of your own sessions is. "
        "A reference lap is only kept when it matches one of your sessions, same car and same layout, "
        "because only then can the two be compared. Upload a session of your own in that car there first."
    )
