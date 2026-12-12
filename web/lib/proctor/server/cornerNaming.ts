/* Names a session's detected corners, server-side, for the data route and the
 * rename route alike, so a rename answers with exactly what a reload would. */

import { loopLengthM, nameCorners, samePlace, seedFor } from "@/lib/proctor/cornerNames";
import { savedCornerNames } from "@/lib/proctor/server/queries";
import type { Corner } from "@/lib/proctor/types";

export async function nameSessionCorners(
  sessionId: string,
  trackName: string | null,
  corners: Corner[],
  map: { x_m: number[]; y_m: number[] },
): Promise<Corner[]> {
  const { rows } = await savedCornerNames(sessionId);
  /* A name saved for this layout overrides one saved under the bare track
     name before layouts were recorded, at the same place. */
  const layout = rows.filter((r) => r.track_id != null);
  const legacy = rows.filter(
    (r) => r.track_id == null && !layout.some((l) => samePlace(l.apex_pct, r.apex_pct)),
  );
  const seed = seedFor(trackName, loopLengthM(map.x_m, map.y_m));
  return nameCorners(corners, { seed, saved: [...layout, ...legacy] });
}
