/* Which loaded session bundle the views may see (lib/proctor/store.tsx).
 * Pure, so it is tested. */

import type { SessionBundle } from "@/lib/proctor/types";

/** A loaded bundle and the session id it was asked for ("latest" included). */
export interface Loaded {
  id: string;
  bundle: SessionBundle;
}

/** The bundle, only while it belongs to the session the state names. On a
 *  switch of session the state moves first and the new bundle lands later;
 *  in between, the old bundle must read as nothing. It did not, once: the
 *  effect that seats the opening laps ran in the render that cleared them,
 *  still holding the old bundle, and seated the old session's best lap
 *  number in the new session (lap 22 of an 11-lap stint). */
export function loadedFor(loaded: Loaded | null, sessionId: string): SessionBundle | null {
  return loaded && loaded.id === sessionId ? loaded.bundle : null;
}
