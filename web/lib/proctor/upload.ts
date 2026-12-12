/* Sending a telemetry file to the ingest service, and following it there.
 *
 * The file goes from the browser STRAIGHT to Render, never through this app: a
 * Vercel function may receive at most 4.5 MB of body and a session .ibt is
 * 54-136 MB (CLAUDE.md; app/api/ingest-url explains the history). The address
 * comes from /api/ingest-url so PROCTOR_INGEST_URL still works.
 *
 * Shared by "Add a session" and "Add a reference lap": the only difference is
 * the `role` and, for a reference, the `label` (render-service/app/main.py). */

export interface IngestAccepted {
  ingest_file_id?: number;
  duplicate?: boolean;
  /** What the file is stored as. On a duplicate, what it ALREADY is. */
  role?: "own" | "reference";
  label?: string | null;
  status?: string;
}

export interface IngestStatus {
  ingest_file_id: number;
  status: "pending" | "parsing" | "done" | "failed";
  error_detail: string | null;
  role?: "own" | "reference";
  label?: string | null;
}

/** Where to send files. Throws with a sentence. */
export async function ingestUrl(): Promise<string> {
  const res = await fetch("/api/ingest-url");
  if (!res.ok) throw new Error(`Could not work out where to send it (${res.status}).`);
  return ((await res.json()) as { url: string }).url;
}


/* Send one file.
 *
 * XHR rather than fetch, for the one thing fetch still cannot do: report upload
 * progress. These files are tens of megabytes and nothing can show until the
 * bytes have landed, so without this the screen is blank for minutes and looks
 * broken — which is how this path was described when it was reported. */
export async function postFile(
  url: string,
  file: File,
  onProgress: (fraction: number) => void,
  fields: Record<string, string> = {},
  { gzip = false }: { gzip?: boolean } = {},
): Promise<IngestAccepted> {
  // Compressed only when the service said it inflates gzip (ingestCaps). The
  // progress below is then of the compressed bytes, which are what travel.
  const packed = gzip ? await gzipped(file) : null;
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.set("file", packed ?? file, file.name);
    form.set("user_id", "caden");
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    if (packed) form.set("encoding", "gzip");

    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onerror = () =>
      reject(
        new Error(
          "The ingest service could not be reached. Nothing was uploaded, so nothing was lost — it may be asleep; try again in a moment.",
        ),
      );
    xhr.ontimeout = () => reject(new Error("The upload timed out before it finished."));
    xhr.onload = () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        // Falls through to the status check, which produces a better message
        // than a parse error ever did.
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as IngestAccepted);
        return;
      }
      const detail =
        typeof body.detail === "string" ? body.detail : xhr.responseText.slice(0, 300) || `${xhr.status}`;
      reject(new Error(`The ingest service rejected ${file.name}: ${detail}`));
    };
    xhr.send(form);
  });
}

/** The ingest service's address without the /ingest path. */
export const ingestBase = (url: string) => url.replace(/\/ingest\/?$/, "");

/** What the ingest service says it can do (GET /health). The web app and the
 *  service deploy separately, so a capability is asked for, never assumed:
 *    reference_laps  a service from before Phase 2 would store another
 *                    driver's file as one of the driver's own sessions;
 *    gzip            one from before Phase 3 would try to parse the
 *                    compressed bytes;
 *    activity        GET /activity, what the stint watcher asks.
 *  Empty when it cannot be reached. */
export interface IngestCaps {
  reference_laps?: boolean;
  gzip?: boolean;
  timing?: boolean;
  activity?: boolean;
}
export async function ingestCaps(url: string): Promise<IngestCaps> {
  try {
    const res = await fetch(`${ingestBase(url)}/health`);
    if (!res.ok) return {};
    return (await res.json()) as IngestCaps;
  } catch {
    return {};
  }
}

/** Whether the ingest service can keep a file as a reference lap. */
export async function ingestTakesReferences(url: string): Promise<boolean> {
  return (await ingestCaps(url)).reference_laps === true;
}

/** The file, gzip-compressed by the browser, or null where the browser
 *  cannot (CompressionStream is in every current browser; the upload then
 *  simply goes as it is). */
export async function gzipped(file: Blob): Promise<Blob | null> {
  if (typeof CompressionStream === "undefined" || typeof file.stream !== "function") return null;
  try {
    return await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  } catch {
    return null;
  }
}

/** Ask the ingest service how a file is getting on. */
export async function ingestStatus(url: string, id: number): Promise<IngestStatus> {
  const res = await fetch(`${ingestBase(url)}/ingest/${id}`);
  if (!res.ok) throw new Error(`The ingest service did not say how file ${id} is getting on (${res.status}).`);
  return (await res.json()) as IngestStatus;
}

/** Poll until the file is parsed or has failed. Resolves with the last status;
 *  gives up after `timeoutMs` with what it last heard. */
export async function waitForIngest(
  url: string,
  id: number,
  { everyMs = 2500, timeoutMs = 300_000, onStatus }: { everyMs?: number; timeoutMs?: number; onStatus?: (s: IngestStatus) => void } = {},
): Promise<IngestStatus> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const s = await ingestStatus(url, id);
    onStatus?.(s);
    if (s.status === "done" || s.status === "failed") return s;
    if (Date.now() > until) return s;
    await new Promise((r) => setTimeout(r, everyMs));
  }
}
