"""Proctor ingest service: receives .ibt uploads, parses, writes Neon.

POST /ingest       — multipart file + user_id → 202 + ingest_file_id, async parse.
                     role=reference + label adds another driver's lap to compare
                     against (app/reference.py); role is otherwise "own".
                     encoding=gzip: the file part is gzip-compressed (Phase 3).
GET  /ingest/{id}  — status polling (pending|parsing|done|failed), with timing
POST /ingest/{id}/timing — the rig's own durations for that file (Phase 3)
GET  /activity     — recent files and the rig's last sign of life, from memory
GET  /health       — uptime check, and what this service can do
"""

from __future__ import annotations

import hashlib
import json
import logging
import zlib
from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, Body, FastAPI, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from app.activity import ACTIVITY, RIG_TIMING_KEYS, clean_timing
from app.db import apply_migrations, connect
from app.ingest import process_file
from app.reference import clean_label


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Bring the schema up to date before the first request.

    Idempotent: every migration is CREATE ... IF NOT EXISTS. A failure is logged
    and the service still starts — see db.apply_migrations for why.

    lifespan rather than @app.on_event("startup"): on_event is deprecated as of
    FastAPI 0.109 and this is the hook that keeps the schema in step with the
    code, so it should not be resting on an API scheduled for removal.
    """
    logging.basicConfig(level=logging.INFO)
    apply_migrations()
    yield


app = FastAPI(title="proctor-ingest", lifespan=lifespan)

# Single-user product, no auth yet; the UI runs on localhost + vercel.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


log = logging.getLogger("proctor.ingest")

# Bigger than any telemetry file (a long race is 54-136 MB); a gzip upload that
# would inflate past this is refused before it can fill the memory.
MAX_IBT_BYTES = 512 * 1024 * 1024


def gunzip_capped(data: bytes, cap: int = MAX_IBT_BYTES) -> bytes:
    """Inflate one gzip stream, refusing anything that would pass `cap` or that
    stops short. Raises ValueError with a sentence."""
    d = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        out = d.decompress(data, cap + 1)
    except zlib.error as exc:
        raise ValueError(f"it was marked gzip but is not ({exc})") from exc
    if len(out) > cap or d.unconsumed_tail:
        raise ValueError("it inflates past the size of any telemetry file")
    if not d.eof:
        raise ValueError("the compressed file is cut short")
    return out


@app.get("/health")
def health(rig: int = 0) -> dict:
    """What this service can do, so a client never sends what an older one
    would mishandle (Vercel and Render deploy in either order):
      reference_laps  role=reference is kept apart (a service without it would
                      store another driver's file as one of the driver's own);
      gzip            encoding=gzip is inflated (one without it would try to
                      parse the compressed bytes and fail);
      timing          POST /ingest/{id}/timing is stored;
      activity        GET /activity answers.
    ?rig=1 is the uploader on the rig, pinging while iRacing writes a file."""
    if rig:
        ACTIVITY.rig_seen()
    return {
        "ok": True,
        "service": "proctor-ingest",
        "reference_laps": True,
        "gzip": True,
        "timing": True,
        "activity": True,
    }


@app.get("/activity")
def activity() -> dict:
    """Recent files and when the rig last said it was writing one. From memory
    only, so asking wakes no database (app/activity.py)."""
    return ACTIVITY.snapshot()


@app.post("/ingest", status_code=202)
async def ingest(
    background: BackgroundTasks,
    file: UploadFile,
    user_id: str = Form("caden"),
    force: bool = Form(False),
    role: str | None = Form(None),
    label: str = Form(""),
    encoding: str = Form(""),
) -> dict:
    # Checked before the file is read: a malformed reference request should not
    # cost a 100 MB read to refuse.
    if role not in (None, "own", "reference"):
        raise HTTPException(status_code=400, detail="role must be 'own' or 'reference'")
    name = clean_label(label)
    if role == "reference" and not name:
        raise HTTPException(
            status_code=400,
            detail="A reference lap needs a name for whose lap it is, e.g. 'Alex'.",
        )

    if encoding not in ("", "identity", "gzip"):
        raise HTTPException(status_code=400, detail="encoding must be 'gzip' or left out")

    raw = await file.read()
    bytes_sent = len(raw)
    if encoding == "gzip":
        try:
            data = gunzip_capped(raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"The upload could not be read: {exc}.") from exc
        # The free instance has 512 MB; the compressed copy is not needed once
        # inflated, and the parse that follows wants the room.
        del raw
    else:
        data = raw
    # The SHA is of the .ibt itself, so the same file is the same file however
    # it travelled.
    sha = hashlib.sha256(data).hexdigest()
    filename = file.filename or "unknown.ibt"

    with connect() as conn:
        row = conn.execute(
            "SELECT id, status, role, label FROM ingest_files WHERE sha256=%s", (sha,)
        ).fetchone()
        if row is not None and row[1] != "failed" and not force:
            # Dedupe: same bytes already ingested (or in flight). force=true
            # reprocesses known bytes (e.g. after new analysis modules land).
            # The role it is already stored as is returned, so a file added as
            # a reference that is already one of the driver's sessions says so.
            return {
                "ingest_file_id": row[0],
                "status": row[1],
                "duplicate": True,
                "role": row[2],
                "label": row[3],
            }
        # A file that already has sessions keeps the role it has: one of the
        # driver's own sessions cannot be turned into a reference by uploading
        # it again (that would take it out of their grades and progress), nor a
        # reference into one of theirs.
        stored = (
            conn.execute("SELECT count(*) FROM sessions WHERE ingest_file_id=%s", (row[0],)).fetchone()[0]
            if row is not None
            else 0
        )
        if row is not None and role is not None and role != row[2] and stored:
            held = "one of your own sessions" if row[2] == "own" else f"a reference lap ({row[3]})"
            raise HTTPException(status_code=409, detail=f"This file is already in Proctor as {held}.")
        # A request that names no role keeps the one the file is STORED as: the
        # rig's re-ingest sends none, and must not turn a reference into one of
        # the driver's own sessions. A file with nothing stored (a reference
        # that was refused) has no role to keep, and is the driver's own.
        use_role = role or (row[2] if row is not None and stored else "own")
        use_label = (name or (row[3] if row is not None else None)) if use_role == "reference" else None
        if row is not None:
            ingest_id = row[0]
            conn.execute(
                """UPDATE ingest_files SET status='pending', error_detail=NULL, role=%s, label=%s,
                       received_at=now(), parse_started_at=NULL, parsed_at=NULL,
                       bytes_file=%s, bytes_sent=%s, rig_timing=NULL
                   WHERE id=%s""",
                (use_role, use_label, len(data), bytes_sent, ingest_id),
            )
        else:
            ingest_id = conn.execute(
                """INSERT INTO ingest_files (user_id, filename, sha256, role, label, received_at, bytes_file, bytes_sent)
                   VALUES (%s,%s,%s,%s,%s,now(),%s,%s) RETURNING id""",
                (user_id, filename, sha, use_role, use_label, len(data), bytes_sent),
            ).fetchone()[0]

    ACTIVITY.received(ingest_id, use_role)
    background.add_task(process_file, ingest_id, filename, data, user_id, use_role, use_label)
    return {
        "ingest_file_id": ingest_id,
        "status": "pending",
        "duplicate": False,
        "role": use_role,
        "label": use_label,
        "bytes_file": len(data),
        "bytes_sent": bytes_sent,
    }


@app.get("/ingest/{ingest_id}")
def ingest_status(ingest_id: int) -> dict:
    with connect() as conn:
        row = conn.execute(
            """
            SELECT id, filename, status, error_detail, uploaded_at, parsed_at, role, label,
                   received_at, parse_started_at, bytes_file, bytes_sent, rig_timing
            FROM ingest_files WHERE id=%s
            """,
            (ingest_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="unknown ingest id")
    return {
        "ingest_file_id": row[0],
        "filename": row[1],
        "status": row[2],
        "error_detail": row[3],
        "uploaded_at": row[4].isoformat() if row[4] else None,
        "parsed_at": row[5].isoformat() if row[5] else None,
        "role": row[6],
        "label": row[7],
        "received_at": row[8].isoformat() if row[8] else None,
        "parse_started_at": row[9].isoformat() if row[9] else None,
        "bytes_file": row[10],
        "bytes_sent": row[11],
        "rig_timing": row[12],
    }


@app.post("/ingest/{ingest_id}/timing")
def ingest_timing(ingest_id: int, body: dict = Body(...)) -> dict:
    """The rig's own durations for one file (migration 007), so the slow step
    from "got out of the car" to "card on screen" is known rather than guessed.
    Only known keys and plausible numbers are kept (activity.clean_timing)."""
    timing = clean_timing(body)
    if not timing:
        raise HTTPException(status_code=400, detail=f"no timing fields; expected some of {', '.join(RIG_TIMING_KEYS)}")
    with connect() as conn:
        row = conn.execute(
            """UPDATE ingest_files SET rig_timing = coalesce(rig_timing, '{}'::jsonb) || %s::jsonb
               WHERE id=%s RETURNING id, bytes_file, bytes_sent, received_at, parse_started_at, parsed_at""",
            (json.dumps(timing), ingest_id),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="unknown ingest id")
    ACTIVITY.rig_timing(ingest_id, timing)
    queue = (row[4] - row[3]).total_seconds() if row[3] and row[4] else None
    parse = (row[5] - row[4]).total_seconds() if row[4] and row[5] else None
    # One line per stint in the service log, every step in it.
    log.info(
        "stint timing ingest=%s rig=%s server_queue_s=%s server_parse_s=%s bytes_file=%s bytes_sent=%s",
        ingest_id, json.dumps(timing),
        None if queue is None else round(queue, 2), None if parse is None else round(parse, 2),
        row[1], row[2],
    )
    return {"ingest_file_id": ingest_id, "rig_timing": timing}
