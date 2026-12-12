/* Watching for the stint the driver just drove (Phase 3,
 * docs/coaching/delta-teardown.md). Pure, so it is tested; the hook and the
 * chip live in components/proctor/shell/StintWatch.tsx.
 *
 * WHERE IT ASKS. The ingest service's GET /activity, which answers from memory
 * (render-service/app/activity.py). Not this app's API: every route here reads
 * Neon, and a question every 15 seconds would keep the database awake for as
 * long as the rig monitor is on. Neon's free compute is counted by the hour.
 *
 * WHEN IT STOPS. Asking also keeps the ingest service awake, and its free hours
 * are shared with another service in the same Render workspace. So the page
 * asks only while it is on screen, and stops after IDLE_STOP_MS with no sign of
 * anyone at the rig: no file being written, no stint arriving, no hand on this
 * page. Any of those starts it again. Stopping is said on screen, never silent.
 */

export const WATCH_EVERY_MS = 15_000;
/** While a file is being read, ask more often: that is the wait being timed. */
export const READING_EVERY_MS = 4_000;
export const IDLE_STOP_MS = 90 * 60_000;
/** The uploader pings every 5 minutes while iRacing writes a file. */
export const RIG_ACTIVE_S = 20 * 60;

export interface ActivityIngest {
  id: number;
  role: "own" | "reference";
  status: "pending" | "parsing" | "done" | "failed";
  received_s_ago: number | null;
  finished_s_ago: number | null;
  session_ids: number[];
  /** Server: queue_s, parse_s. Rig (once it reports): settle_s, compress_s, send_s, ready_s. */
  timing: Record<string, number>;
}

export interface Activity {
  rig_seen_s_ago: number | null;
  ingests: ActivityIngest[];
}

export interface Arrived {
  ingestId: number;
  /** The session to open: the file's last one (a file can hold several). */
  sessionId: string;
  timing: Record<string, number>;
}

export interface ActivityRead {
  /** Every file seen finished so far, this one included. */
  seen: Set<number>;
  /** The newest of the driver's own files still being read, if any. */
  reading: ActivityIngest | null;
  /** A stint that finished since the last answer. Never one that was already
   *  finished on the first answer: that is old news, and the page opened on
   *  the latest session anyway. */
  arrived: Arrived | null;
  /** A stint of the driver's that could not be read, since the last answer. */
  failed: ActivityIngest | null;
  /** The rig is writing a file, or one is on its way through. */
  rigActive: boolean;
}

export function readActivity(seen: Set<number> | null, a: Activity): ActivityRead {
  const first = seen == null;
  const next = new Set(seen ?? []);
  let arrived: Arrived | null = null;
  let failed: ActivityIngest | null = null;
  let reading: ActivityIngest | null = null;
  // Newest first, as the service lists them.
  for (const it of a.ingests) {
    const own = it.role === "own";
    if (it.status === "pending" || it.status === "parsing") {
      if (own && !reading) reading = it;
      continue;
    }
    const isNew = !first && !next.has(it.id);
    next.add(it.id);
    if (!own || !isNew) continue;
    if (it.status === "done" && it.session_ids.length > 0 && !arrived) {
      arrived = { ingestId: it.id, sessionId: String(Math.max(...it.session_ids)), timing: it.timing };
    } else if (it.status === "failed" && !failed) {
      failed = it;
    }
  }
  const rigActive = reading != null || (a.rig_seen_s_ago != null && a.rig_seen_s_ago < RIG_ACTIVE_S);
  return { seen: next, reading, arrived, failed, rigActive };
}

export function nextDelay(read: ActivityRead | null): number {
  if (read?.reading) return READING_EVERY_MS;
  // Just read, but the rig has not said its part yet. It does within seconds
  // of the server finishing (uploader.follow), so ask again soon for it.
  if (read?.arrived && !Number.isFinite(read.arrived.timing.ready_s)) return READING_EVERY_MS;
  return WATCH_EVERY_MS;
}

/** A later answer's timing for a file already announced: the rig's part
 *  (settle, compress, send, ready) lands a moment after the server's. null
 *  when the file has dropped out of the service's memory. */
export function laterTiming(a: Activity, ingestId: number): Record<string, number> | null {
  return a.ingests.find((i) => i.id === ingestId)?.timing ?? null;
}

/** Whether to keep asking, given the last sign of anyone at the rig. */
export function stillWatching(lastSignMs: number, nowMs: number): boolean {
  return nowMs - lastSignMs < IDLE_STOP_MS;
}

/** The driver is following the newest stint (so a new one may replace it on
 *  screen) only when the page opened on "the latest", or on a stint this
 *  watcher opened. A session they picked themselves is never swapped out
 *  from under them; they get a button instead. */
export function followsLatest(sessionId: string, autoOpened: string | null): boolean {
  return sessionId === "latest" || (autoOpened != null && sessionId === autoOpened);
}

const s = (v: number) => `${Math.round(v)} s`;

/** How long this stint took, in what has been measured so far. */
export function readyWords(t: Record<string, number>): string {
  if (Number.isFinite(t.ready_s)) return `ready ${s(t.ready_s)} after you got out of the car`;
  const server = (t.queue_s ?? 0) + (t.parse_s ?? 0);
  if (Number.isFinite(t.parse_s)) return `read in ${s(server)} once it arrived`;
  return "ready";
}

/** "0:23" */
export function clock(seconds: number): string {
  const v = Math.max(0, Math.round(seconds));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
}

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

/** Every step measured for one file, for the upload list: what took how long.
 *  null when nothing was measured (a file from before Phase 3). */
export function stepWords(
  t: Partial<Record<string, number>> | undefined,
  bytesFile?: number | null,
  bytesSent?: number | null,
): string | null {
  if (!t) return null;
  const parts: string[] = [];
  if (Number.isFinite(t.ready_s)) parts.push(`ready ${s(t.ready_s!)} after the file closed`);
  if (Number.isFinite(t.compress_s)) parts.push(`compressed in ${s(t.compress_s!)}`);
  if (Number.isFinite(t.send_s)) {
    const size =
      bytesFile && bytesSent && bytesSent < bytesFile
        ? ` (${mb(bytesFile)} sent as ${mb(bytesSent)})`
        : bytesFile
          ? ` (${mb(bytesFile)})`
          : "";
    parts.push(`sent in ${s(t.send_s!)}${size}`);
  }
  const read = (t.queue_s ?? 0) + (t.parse_s ?? 0);
  if (Number.isFinite(t.parse_s)) parts.push(`read in ${s(read)}`);
  return parts.length ? parts.join(" · ") : null;
}
