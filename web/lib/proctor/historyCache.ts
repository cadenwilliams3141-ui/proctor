/* One read of a session's corner history for every panel that shows it.
 *
 * Corner history and "Since last session" read the same answer; each used to
 * be able to ask for it on its own. A read is kept for a minute, so two panels
 * opened together share one request, and a session that lands later (the rig
 * opens a new stint) is in the next read rather than hidden by an old one. A
 * failed read is not kept. */

import { data } from "@/lib/proctor/data-source";
import type { CornerHistory } from "@/lib/proctor/history";

export const HISTORY_KEEP_MS = 60_000;

const kept = new Map<string, { at: number; read: Promise<CornerHistory> }>();

export function loadHistoryShared(sessionId: string, now: number = Date.now()): Promise<CornerHistory> {
  const hit = kept.get(sessionId);
  if (hit && now - hit.at < HISTORY_KEEP_MS) return hit.read;
  const read = data.loadHistory(sessionId);
  kept.set(sessionId, { at: now, read });
  read.catch(() => {
    if (kept.get(sessionId)?.read === read) kept.delete(sessionId);
  });
  return read;
}

/** For tests. */
export function forgetHistory(): void {
  kept.clear();
}
