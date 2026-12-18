"use client";

/* Adding a session, from anywhere in the app (2026-12-18).
 *
 * The upload used to live only in "Add a session" at the foot of the Sessions
 * screen, under every session row: a driver with twenty sessions scrolled past
 * all of them to find it, and a file dropped anywhere else in the window was
 * opened by the browser as a download. Now:
 *
 *   - this provider holds the uploads of this visit and sends them, so every
 *     way in shares one list and one sender;
 *   - a .ibt dragged over any screen can be dropped there; a drop away from
 *     Sessions switches to it, so the upload is in view while it runs;
 *   - `AddBar` sits at the top of Sessions: a button and this visit's uploads.
 *
 * The file still goes from the browser STRAIGHT to the ingest service, never
 * through this app (lib/proctor/upload.ts, CLAUDE.md). */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, FileUp, Loader2, Upload as UploadIcon } from "lucide-react";

import { CH, TEXT, dim } from "@/lib/proctor/channels";
import { useProctor } from "@/lib/proctor/store";
import { ingestCaps, postFile } from "@/lib/proctor/upload";

export type Job = {
  name: string;
  size: number;
  state: "uploading" | "queued" | "duplicate" | "failed";
  detail?: string;
  ingestId?: number;
  /** 0..1 of bytes sent. A 136 MB file over a home connection is minutes of
   *  silence otherwise, and silence is indistinguishable from a hang. */
  progress?: number;
};

export function fmtBytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} kB`;
  return `${n} B`;
}

/** iRacing's telemetry files, by name: the only thing this app can read. */
export const isIbt = (name: string) => /\.ibt$/i.test(name);

const NOT_IBT =
  "Not a .ibt telemetry file. iRacing writes those into your telemetry folder at the end of a session.";

interface Uploads {
  /** This visit's uploads, newest first. */
  jobs: Job[];
  /** Send files. Anything that is not a .ibt is refused with the reason.
   *  Resolves once every file has been sent or has failed. */
  add: (files: File[]) => Promise<void>;
  /** Open the file chooser. */
  choose: () => void;
  /** A file is being dragged over the window. */
  dragging: boolean;
  /** Counts files the ingest service has accepted, so a list of what it holds
   *  can read itself again when one lands. */
  sent: number;
}

const Ctx = createContext<Uploads | null>(null);

export function useUploads(): Uploads {
  const c = useContext(Ctx);
  if (!c) throw new Error("useUploads outside UploadsProvider");
  return c;
}

/** Whether a drag carries files (not text or a link dragged out of the page). */
const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

export function UploadsProvider({ children }: { children: ReactNode }) {
  const { state, dispatch } = useProctor();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [dragging, setDragging] = useState(false);
  const [sent, setSent] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const send = useCallback(async (files: File[]) => {
    /* The address comes from the server so PROCTOR_INGEST_URL still works,
       but the FILE never travels through this app — see app/api/ingest-url. */
    let target: string;
    try {
      const res = await fetch("/api/ingest-url");
      target = ((await res.json()) as { url: string }).url;
    } catch (e) {
      setJobs((j) => [
        {
          name: files[0]?.name ?? "that file",
          size: files[0]?.size ?? 0,
          state: "failed",
          detail: `Could not work out where to send it: ${String((e as Error)?.message ?? e)}`,
        },
        ...j,
      ]);
      return;
    }

    // Asked once per batch: compress only if this service inflates gzip.
    const caps = await ingestCaps(target);

    for (const file of files) {
      const key = `${file.name}:${file.size}`;
      setJobs((j) => [{ name: file.name, size: file.size, state: "uploading", progress: 0 }, ...j]);
      const patch = (fn: (job: Job) => Job) =>
        setJobs((j) => j.map((job) => (`${job.name}:${job.size}` === key && job.state === "uploading" ? fn(job) : job)));

      try {
        const body = await postFile(
          target,
          file,
          (p) => patch((job) => ({ ...job, progress: p })),
          { role: "own" },
          { gzip: caps.gzip === true },
        );
        patch((job) => ({
          ...job,
          state: body.duplicate ? "duplicate" : "queued",
          progress: 1,
          ingestId: body.ingest_file_id,
          detail: body.duplicate
            ? "These exact bytes are already in the database — nothing was re-parsed."
            : "Sent. The parser picks it up from here; the queue at the foot of this screen follows it.",
        }));
        setSent((n) => n + 1);
      } catch (e) {
        patch((job) => ({ ...job, state: "failed", detail: String((e as Error)?.message ?? e) }));
      }
    }
  }, []);

  const add = useCallback(
    (files: File[]) => {
      const ibt = files.filter((f) => isIbt(f.name));
      const refused = files.filter((f) => !isIbt(f.name));
      if (refused.length) {
        setJobs((j) => [...refused.map((f) => ({ name: f.name, size: 0, state: "failed" as const, detail: NOT_IBT })), ...j]);
      }
      return ibt.length ? send(ibt) : Promise.resolve();
    },
    [send],
  );

  const choose = useCallback(() => input.current?.click(), []);

  /* Drops anywhere in the window. dragenter and dragleave fire for every
     element the pointer crosses, so a depth count says when the drag has left
     the window rather than one child. dragover has to be cancelled for a drop
     to be allowed at all; without it the browser opens the file itself. */
  const screen = useRef(state.screen);
  screen.current = state.screen;
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth += 1;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      void add(files);
      // Away from Sessions the upload would run out of sight.
      if (screen.current !== "sessions") dispatch({ t: "screen", screen: "sessions" });
    };
    const end = () => {
      depth = 0;
      setDragging(false);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragend", end);
    };
  }, [add, dispatch]);

  const value = useMemo<Uploads>(() => ({ jobs, add, choose, dragging, sent }), [jobs, add, choose, dragging, sent]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <input
        ref={input}
        type="file"
        accept=".ibt"
        multiple
        hidden
        aria-label="Choose a .ibt file"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) void add(files);
          // Cleared so choosing the same file twice fires again.
          e.target.value = "";
        }}
      />
      {dragging && (
        <div className="drop-veil" aria-hidden="true">
          <div className="drop-veil-card">
            <FileUp size={26} strokeWidth={1.4} color={CH.a} />
            <div style={{ font: "500 15px var(--font-heading)" }}>Let go to add this session</div>
            <div style={{ fontSize: 12, color: dim(55) }}>.ibt files from your iRacing telemetry folder</div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}

/** The top of the Sessions screen: add a file, and this visit's uploads. */
export function AddBar() {
  const { jobs, choose } = useUploads();
  return (
    <section className="add-bar" aria-label="Add a session">
      <div className="add-bar-row">
        <button type="button" className="btn btn-primary" onClick={choose}>
          <UploadIcon size={14} />
          Add a session
        </button>
        <span className="add-bar-hint">or drop a .ibt file anywhere in this window</span>
      </div>
      {jobs.length > 0 && <JobList jobs={jobs} />}
    </section>
  );
}

export function JobList({ jobs }: { jobs: Job[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: "var(--space-3)" }}>
      {jobs.map((job, i) => (
        <div key={`${job.name}-${i}`} style={{ display: "flex", gap: 9, alignItems: "flex-start" }}>
          <JobIcon state={job.state} />
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
              <span className="mono" style={{ fontSize: 11.5, overflowWrap: "anywhere" }}>{job.name}</span>
              {job.size > 0 && <span style={{ fontSize: 10.5, color: dim(38) }}>{fmtBytes(job.size)}</span>}
              {job.state === "uploading" && job.progress != null && (
                <span className="num" style={{ fontSize: 10.5, color: CH.a }}>
                  {Math.round(job.progress * 100)}%
                  {job.size > 0 && <span style={{ color: dim(38) }}> · {fmtBytes(job.progress * job.size)} sent</span>}
                </span>
              )}
            </div>

            {/* These files are tens of megabytes. Without a bar the screen sits
                silent for minutes, which is exactly what "it will not take my
                file" looked like. */}
            {job.state === "uploading" && (
              <div
                style={{
                  height: 4,
                  borderRadius: 2,
                  background: dim(9),
                  overflow: "hidden",
                  marginTop: 5,
                  width: 260,
                  maxWidth: "100%",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    borderRadius: 2,
                    background: CH.a,
                    width: `${Math.round((job.progress ?? 0) * 100)}%`,
                    transition: "width .2s linear",
                  }}
                />
              </div>
            )}

            {job.detail && (
              <div style={{ fontSize: 11.5, color: job.state === "failed" ? TEXT.loss : dim(55), lineHeight: 1.5, marginTop: 2 }}>
                {job.detail}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function JobIcon({ state }: { state: Job["state"] }) {
  const common = { size: 14, strokeWidth: 1.8, style: { flex: "none", marginTop: 1 } } as const;
  if (state === "uploading") return <Loader2 {...common} color={CH.a} className="spin" />;
  if (state === "failed") return <CircleAlert {...common} color={CH.loss} />;
  if (state === "duplicate") return <CheckCircle2 {...common} color={dim(45)} />;
  return <CheckCircle2 {...common} color={CH.gain} />;
}
