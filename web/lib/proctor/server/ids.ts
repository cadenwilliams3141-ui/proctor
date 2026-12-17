/* What a route accepts as a session or lap number, checked before it reaches
 * Postgres.
 *
 * A session id is a bigint and a lap number an integer column. A string of
 * digits too long for either used to go through to the cast and come back as
 * a 500 ("value … is out of range for type bigint"), which reads as the
 * database being broken; it is the request that is wrong, and it is answered
 * with a 400 that says so (2026-12-17). Twelve digits is far beyond any id the
 * sessions table will reach, and four beyond any lap count. */

const SESSION_ID = /^\d{1,12}$/;
const LAP_NUMBER = /^\d{1,4}$/;

export function isSessionId(raw: string | null | undefined): raw is string {
  return raw != null && SESSION_ID.test(raw);
}

export function isLapNumber(raw: string | null | undefined): raw is string {
  return raw != null && LAP_NUMBER.test(raw);
}

/** "3,7" → [3, 7]. Null when any entry is not a lap number, or when there are
 *  none or more than `max`: a list with one bad entry is refused whole rather
 *  than quietly read as the entries that parsed. */
export function lapList(raw: string | null | undefined, max: number): number[] | null {
  if (!raw) return null;
  const parts = raw.split(",").map((p) => p.trim());
  if (parts.length === 0 || parts.length > max || !parts.every(isLapNumber)) return null;
  return parts.map(Number);
}
