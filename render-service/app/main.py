"""Proctor ingest service: receives .ibt uploads, parses, writes Neon.

POST /ingest       — multipart file + user_id → 202 + ingest_file_id, async parse.
                     role=reference + label adds another driver's lap to compare
                     against (app/reference.py); role is otherwise "own".
GET  /ingest/{id}  — status polling (pending|parsing|done|failed)
GET  /health       — uptime check
"""

from __future__ import annotations

import hashlib
import logging
from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, FastAPI, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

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


@app.get("/health")
def health() -> dict:
    # `reference_laps`: the web app asks before sending another driver's file.
    # A service from before it would ignore role=reference and store that file
    # as one of the driver's own sessions, and Vercel and Render deploy in
    # either order.
    return {"ok": True, "service": "proctor-ingest", "reference_laps": True}


@app.post("/ingest", status_code=202)
async def ingest(
    background: BackgroundTasks,
    file: UploadFile,
    user_id: str = Form("caden"),
    force: bool = Form(False),
    role: str | None = Form(None),
    label: str = Form(""),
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

    data = await file.read()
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
                "UPDATE ingest_files SET status='pending', error_detail=NULL, role=%s, label=%s WHERE id=%s",
                (use_role, use_label, ingest_id),
            )
        else:
            ingest_id = conn.execute(
                "INSERT INTO ingest_files (user_id, filename, sha256, role, label) VALUES (%s,%s,%s,%s,%s) RETURNING id",
                (user_id, filename, sha, use_role, use_label),
            ).fetchone()[0]

    background.add_task(process_file, ingest_id, filename, data, user_id, use_role, use_label)
    return {"ingest_file_id": ingest_id, "status": "pending", "duplicate": False, "role": use_role, "label": use_label}


@app.get("/ingest/{ingest_id}")
def ingest_status(ingest_id: int) -> dict:
    with connect() as conn:
        row = conn.execute(
            """
            SELECT id, filename, status, error_detail, uploaded_at, parsed_at, role, label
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
    }
