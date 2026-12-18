/* The car setup (2026-12-18): the garage settings the session's file
 * recorded (the parser's `car_setup` module), and what changed since an
 * earlier session in the same car.
 *
 * Values are the garage's own text ('152 kPa', '52.0%'), compared as text:
 * a setting changed when its text did. Nothing is converted and nothing is
 * judged; a change is listed, never called better or worse, and never tied to
 * a lap time here. The setup is the one the file LAST recorded: a change made
 * in the pits during a session shows only as its final state. */

export interface SetupItem {
  path: string[];
  value: string;
}

export type Setup =
  | {
      available: true;
      name: string | null;
      modified: boolean | null;
      items: SetupItem[];
      caveat: string;
    }
  | { available: false; reason: string };

/** The session's setup from the `car_setup` payload. A session read before
 *  Proctor kept setups has no payload at all, and says how to get one. */
export function readSetup(payload: unknown): Setup {
  const p = payload as Record<string, unknown> | null | undefined;
  if (!p) {
    return {
      available: false,
      reason: "This session was read before Proctor kept car setups. Reading its file again brings the setup.",
    };
  }
  if (p.available !== true || !Array.isArray(p.items)) {
    return { available: false, reason: typeof p.reason === "string" ? p.reason : "The file carries no car setup." };
  }
  const items: SetupItem[] = [];
  for (const it of p.items as unknown[]) {
    const r = it as { path?: unknown; value?: unknown };
    if (!Array.isArray(r.path) || r.path.length === 0 || r.value == null) continue;
    items.push({ path: r.path.map(String), value: String(r.value) });
  }
  if (items.length === 0) return { available: false, reason: "The file's car setup holds no settings." };
  return {
    available: true,
    name: typeof p.setup_name === "string" ? p.setup_name : null,
    modified: typeof p.modified === "boolean" ? p.modified : null,
    items,
    caveat: typeof p.caveat === "string" ? p.caveat : "The setup as the file last recorded it.",
  };
}

export interface SetupRow {
  /** The section the setting sits in ("Tires aero · Left front") and its name. */
  section: string;
  name: string;
  path: string[];
  now: string | null;
  before: string | null;
  changed: boolean;
}

const key = (path: string[]) => path.join("\u0000");

/** Every setting of `now`, in the garage's order, beside its value in
 *  `before`; then any setting only `before` had. A setting either side lacks
 *  is shown missing there, not blank, and counts as changed. */
export function compareSetups(now: SetupItem[], before: SetupItem[] | null): SetupRow[] {
  const then = new Map((before ?? []).map((i) => [key(i.path), i.value]));
  const seen = new Set<string>();
  const row = (path: string[], a: string | null, b: string | null): SetupRow => ({
    section: path.slice(0, -1).map(words).join(" · "),
    name: words(path[path.length - 1]),
    path,
    now: a,
    before: b,
    changed: before != null && norm(a) !== norm(b),
  });
  const rows = now.map((i) => {
    seen.add(key(i.path));
    return row(i.path, i.value, before ? (then.get(key(i.path)) ?? null) : null);
  });
  for (const i of before ?? []) if (!seen.has(key(i.path))) rows.push(row(i.path, null, i.value));
  return rows;
}

const norm = (v: string | null) => (v == null ? null : v.replace(/\s+/g, " ").trim());

/** A garage key in words: "StartingPressure" → "Starting pressure",
 *  "LeftFront" → "Left front"; a run of capitals stays one word ("ARB"). */
export function words(k: string): string {
  const spaced = k
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim();
  return spaced
    .split(/\s+/)
    .map((w, i) => (i === 0 || /^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}

/** Group rows by their section, keeping the garage's order. */
export function bySection(rows: SetupRow[]): { section: string; rows: SetupRow[] }[] {
  const out: { section: string; rows: SetupRow[] }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.section === r.section) last.rows.push(r);
    else out.push({ section: r.section, rows: [r] });
  }
  return out;
}

/** The earlier session a setup is compared with (GET /api/session/{id}/setup). */
export interface SetupBefore {
  session_id: string;
  track_name: string | null;
  track_config: string | null;
  recorded_at: string | null;
  session_type: string | null;
  /** The same layout as this session; otherwise the same car elsewhere. */
  same_layout: boolean;
  payload: unknown;
}

export interface SetupResponse {
  before: SetupBefore | null;
}
