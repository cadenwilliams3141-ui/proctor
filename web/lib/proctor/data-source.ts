/* ╔═══════════════════════════════════════════════════════════════════════╗
   ║  THE SWAP POINT — SWAPPED                                             ║
   ║                                                                       ║
   ║  Every screen in the redesign reads its data through this module and  ║
   ║  no other, and nothing else knows where the data came from.           ║
   ║                                                                       ║
   ║  It came from a synthetic generator while the redesign was built away ║
   ║  from the connectors. It now comes from Neon, through the routes      ║
   ║  under app/api. The generator has been deleted: with the connectors   ║
   ║  wired, a code path that can put plausible-but-invented telemetry on  ║
   ║  screen is a liability rather than a convenience.                     ║
   ║                                                                       ║
   ║  The shaping of DB rows into these payloads lives server-side in      ║
   ║  lib/proctor/server/, so the desktop and the phone read one set of    ║
   ║  numbers produced by one piece of code.                               ║
   ╚═══════════════════════════════════════════════════════════════════════╝ */

import type {
  AgainstLap,
  AgainstOption,
  Corner,
  IngestRow,
  SessionBundle,
  SessionRow,
  Trace,
} from "@/lib/proctor/types";
import type { CornerHistory } from "@/lib/proctor/history";
import type { Progress } from "@/lib/proctor/progress";
import type { SetupResponse } from "@/lib/proctor/setup";

export type SourceKind = "neon";

/** The one source the app has. */
export const SOURCE: SourceKind = "neon";

/** True whenever the numbers on screen are synthetic — which is now never,
 *  because nothing synthetic is compiled into the app any more.
 *
 *  The "sample data" marker in the top bar and the phone banner still read
 *  this, and are deliberately left in place: they are the affordance that keeps
 *  a screen full of plausible telemetry from ever being mistaken for a real
 *  session, and they should be here waiting if a second source is ever added. */
export const IS_FIXTURE: boolean = false;

export interface DataSource {
  /** Everything a session's screens need, in one round trip. The corner ledger
   *  rides along rather than costing a second request. */
  loadSession(sessionId: string): Promise<SessionBundle>;
  /** Traces are large; they load lazily by lap number. */
  loadTraces(sessionId: string, lapNumbers: number[]): Promise<Trace[]>;
  /** Newest first. */
  listSessions(): Promise<SessionRow[]>;
  /** Files the watcher has sent that are not yet a readable session. */
  listIngest(): Promise<IngestRow[]>;
  /** Name a corner on this session's layout (empty clears the driver's name).
   *  Answers with the session's corners, named as a reload would name them. */
  saveCornerName(
    sessionId: string | number,
    corner: { apex_pct: number; dir: Corner["dir"] },
    name: string,
  ): Promise<Corner[]>;
  /** Laps from outside this session that lap A can be: other drivers'
   *  reference laps and the driver's own best elsewhere, same car and layout. */
  compareOptions(sessionId: string | number): Promise<AgainstOption[]>;
  /** One of those laps, with what the views need to draw it. */
  loadAgainst(sessionId: string | number, otherId: string, lap: number): Promise<AgainstLap>;
  /** Reference laps the driver has added, for the Sessions screen. */
  listReferences(): Promise<SessionRow[]>;
  /** Each corner of this session across the driver's other sessions in the
   *  same car on the same layout, each by its quickest clean lap. */
  loadHistory(sessionId: string | number): Promise<CornerHistory>;
  /** Each of the driver's sessions in the same car on the same layout, this
   *  one included, by its quickest clean lap, with every clean lap's time. */
  loadProgress(sessionId: string | number): Promise<Progress>;
  /** The setup of the most recent earlier session in the same car, the same
   *  layout first (lib/proctor/setup.ts). */
  loadSetupBefore(sessionId: string | number): Promise<SetupResponse>;
}

/** A failed read has to reach the screen as a sentence, not as an empty panel —
 *  the shell renders it verbatim under "This session could not be read". So the
 *  route's own error text is preferred over the bare status code. */
async function failure(res: Response, what: string): Promise<Error> {
  let detail = `${res.status} ${res.statusText}`.trim();
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) detail = body.error;
  } catch {
    // Not JSON — the status line is all there is to say.
  }
  return new Error(`${what}: ${detail}`);
}

const neonSource: DataSource = {
  async loadSession(sessionId) {
    // "latest" is resolved server-side to the newest ingested session: the
    // shell has to load something before the driver has picked anything.
    const res = await fetch(`/api/session/${sessionId}/data`);
    if (!res.ok) throw await failure(res, `session ${sessionId}`);
    return (await res.json()) as SessionBundle;
  },
  async loadTraces(sessionId, lapNumbers) {
    // The route caps at 4 laps per request, which is enough for the A/B
    // comparison plus a lookahead. Batch if that ever needs to grow.
    const res = await fetch(`/api/session/${sessionId}/traces?laps=${lapNumbers.join(",")}`);
    if (!res.ok) throw await failure(res, `traces ${lapNumbers.join(",")}`);
    const body = (await res.json()) as { traces: Trace[] };
    return body.traces ?? [];
  },
  async listSessions() {
    const res = await fetch(`/api/sessions`);
    if (!res.ok) throw await failure(res, "sessions");
    return (await res.json()) as SessionRow[];
  },
  async listIngest() {
    const res = await fetch(`/api/ingest`);
    if (!res.ok) throw await failure(res, "ingest queue");
    return (await res.json()) as IngestRow[];
  },
  async saveCornerName(sessionId, corner, name) {
    const res = await fetch(`/api/corner-names`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, apex_pct: corner.apex_pct, dir: corner.dir, name }),
    });
    if (!res.ok) throw await failure(res, "corner name");
    return ((await res.json()) as { corners: Corner[] }).corners ?? [];
  },
  async compareOptions(sessionId) {
    const res = await fetch(`/api/session/${sessionId}/against`);
    if (!res.ok) throw await failure(res, "laps to compare against");
    return ((await res.json()) as { options: AgainstOption[] }).options ?? [];
  },
  async loadAgainst(sessionId, otherId, lap) {
    const res = await fetch(`/api/session/${sessionId}/against?session=${encodeURIComponent(otherId)}&lap=${lap}`);
    if (!res.ok) throw await failure(res, "that lap");
    return (await res.json()) as AgainstLap;
  },
  async listReferences() {
    const res = await fetch(`/api/references`);
    if (!res.ok) throw await failure(res, "reference laps");
    return (await res.json()) as SessionRow[];
  },
  async loadHistory(sessionId) {
    const res = await fetch(`/api/session/${sessionId}/history`);
    if (!res.ok) throw await failure(res, "corner history");
    return (await res.json()) as CornerHistory;
  },
  async loadProgress(sessionId) {
    const res = await fetch(`/api/session/${sessionId}/progress`);
    if (!res.ok) throw await failure(res, "your sessions here");
    return (await res.json()) as Progress;
  },
  async loadSetupBefore(sessionId) {
    const res = await fetch(`/api/session/${sessionId}/setup`);
    if (!res.ok) throw await failure(res, "your earlier setup");
    return (await res.json()) as SetupResponse;
  },
};

export const data: DataSource = neonSource;
