/* What each corner is called. Pure, so it is tested.
 *
 * The parser numbers the corners it detects T1, T2 … in lap order, and those
 * numbers are its own: at Road Atlanta it finds five corners, and its "T3" is
 * not the circuit's Turn 3. This file gives every detected corner two things:
 *
 *   label  short, for drawings: the circuit's own turn number where it is
 *          known ("T7", "T10a"). Otherwise the parser's number: "C4" on a
 *          seeded layout, where a "T4" would read as the circuit's Turn 4,
 *          and "T4" as before on a layout nobody has seeded;
 *   name   for sentences: "Canada Corner", "Turn 7", or whatever the driver
 *          called it. null when nobody has named it, and then sentences use the
 *          label.
 *
 * Names come from two places, and the driver's always wins:
 *   - names the driver saved for this layout (corner_names, via the API);
 *   - seeds from public track guides (cornerSeeds.ts), applied only when the
 *     session's lap is the seeded layout's length and the corner sits where the
 *     seed says, turning the same way.
 *
 * MERGING. Two detected corners given the same name are one named corner with
 * two apexes: they read "Esses a" and "Esses b". That is how the driver merges
 * corners the detector split, without touching the analysis underneath. */

import { SEEDS, type SeedCorner, type SeedTrack } from "@/lib/proctor/cornerSeeds";
import type { Corner } from "@/lib/proctor/types";

export interface SavedName {
  apex_pct: number;
  dir: "left" | "right" | null;
  name: string;
}

/** How far (as a lap fraction) a corner's apex may sit from a stored one and
 *  still be the same corner. About 50-75 m on a 4-6 km circuit: an apex moves
 *  a few metres between sessions with the lap it is measured on, and the
 *  nearest other corner is almost always further away than this. */
export const MATCH_PCT = 0.012;

/** A seeded layout must be within this fraction of the session's lap length. */
export const LENGTH_TOLERANCE = 0.03;

/** The longest name the app will store or show. */
export const MAX_NAME = 40;

const circ = (a: number, b: number) => {
  const d = Math.abs(a - b) % 1;
  return Math.min(d, 1 - d);
};

const dirOk = (a: Corner["dir"], b: Corner["dir"]) => a == null || b == null || a === b;

/** True when two apexes are the same place on the lap, as far as a name goes. */
export const samePlace = (a: number, b: number) => circ(a, b) <= MATCH_PCT;

/** Short label for drawings. */
export function cornerLabel(c: Corner): string {
  return c.label ?? `T${c.id}`;
}

/** The corner as a sentence names it. */
export function cornerName(c: Corner): string {
  return c.name ?? cornerLabel(c);
}

/** Closed-loop length of a centreline in metres. */
export function loopLengthM(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  let len = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const d = Math.hypot(x[j] - x[i], y[j] - y[i]);
    if (Number.isFinite(d)) len += d;
  }
  return len;
}

/** The seeded layout for a session, or null. Both the name and the lap length
 *  have to agree: one name covers several layouts of some circuits. */
export function seedFor(trackName: string | null | undefined, lapLengthM: number | null): SeedTrack | null {
  if (!trackName || lapLengthM == null || !(lapLengthM > 0)) return null;
  const key = trackName.trim().toLowerCase();
  return (
    SEEDS.find(
      (s) => s.names.includes(key) && Math.abs(lapLengthM - s.lengthM) / s.lengthM <= LENGTH_TOLERANCE,
    ) ?? null
  );
}

/** "7", "T7", "Turn 10a" → the turn number; anything else → null. */
export function turnNumberIn(name: string): string | null {
  const m = name.trim().match(/^(?:turn\s*|t\s*)?(\d{1,2}[a-z]?)$/i);
  return m ? m[1].toLowerCase() : null;
}

/** Tidy a name typed by the driver: one line, no control characters, trimmed,
 *  at most MAX_NAME characters. Empty means "no name". */
export function cleanName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

function seedDistance(c: Corner, s: SeedCorner): number | null {
  if (!dirOk(c.dir, s.dir)) return null;
  if (s.span && c.apex_pct >= s.span[0] && c.apex_pct <= s.span[1]) return 0;
  const d = circ(c.apex_pct, s.pct);
  return d <= MATCH_PCT ? d : null;
}

function nearest<T>(items: T[], dist: (t: T) => number | null): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const t of items) {
    const d = dist(t);
    if (d != null && d < bestD) {
      best = t;
      bestD = d;
    }
  }
  return best;
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

export function nameCorners(
  corners: Corner[],
  { seed, saved }: { seed: SeedTrack | null; saved: SavedName[] },
): Corner[] {
  const found = corners.map((c) => {
    const mine = nearest(saved, (s) =>
      dirOk(c.dir, s.dir) && circ(c.apex_pct, s.apex_pct) <= MATCH_PCT ? circ(c.apex_pct, s.apex_pct) : null,
    );
    const fromSeed = seed ? nearest(seed.corners, (s) => seedDistance(c, s)) : null;
    const typed = mine ? cleanName(mine.name) : "";
    const typedNum = typed ? turnNumberIn(typed) : null;
    return { c, fromSeed, typed, typedNum, num: typedNum ?? fromSeed?.num ?? null };
  });
  /* The parser's own number must never pass for the circuit's. Once the
     circuit's numbering is in play (the layout is seeded, or the driver has
     typed a turn number) a corner without one of its numbers is "C" for
     corner, not "T" for turn. */
  const circuitNumbers = seed != null || found.some((f) => f.num != null);

  const named = found.map(({ c, fromSeed, typed, typedNum, num }) => {
    const name = typed
      ? typedNum
        ? `Turn ${typedNum}`
        : typed
      : fromSeed?.name ?? (fromSeed?.num ? `Turn ${fromSeed.num}` : null);
    const label = num ? `T${num}` : circuitNumbers ? `C${c.id}` : `T${c.id}`;
    return {
      corner: {
        ...c,
        label,
        name,
        name_source: typed ? ("driver" as const) : name ? ("seed" as const) : null,
      },
      numbered: num != null,
    };
  });

  /* Corners sharing a name (or, unnamed, a label) are one corner with more
     than one apex: a, b, c in lap order. */
  const groups = new Map<string, number[]>();
  named.forEach(({ corner: c }, i) => {
    const key = (c.name ?? c.label).toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const idx of groups.values()) {
    if (idx.length < 2) continue;
    idx.sort((p, q) => named[p].corner.apex_pct - named[q].corner.apex_pct);
    const labelCount = new Map<string, number>();
    for (const i of idx) labelCount.set(named[i].corner.label, (labelCount.get(named[i].corner.label) ?? 0) + 1);
    idx.forEach((i, k) => {
      const letter = LETTERS[k] ?? String(k + 1);
      const { corner: c, numbered } = named[i];
      named[i] = {
        numbered,
        corner: {
          ...c,
          // A turn number two corners share splits like 10a / 10b. Corners
          // that keep different numbers (T1 and T2 under one name), and the
          // parser's numbers, are unique already and stay as they are.
          label: numbered && (labelCount.get(c.label) ?? 0) > 1 ? `${c.label}${letter}` : c.label,
          // "Turn 7" splits like its label, "Turn 7a"; a word name as "Esses a".
          name: c.name ? (/^Turn \d{1,2}$/.test(c.name) ? `${c.name}${letter}` : `${c.name} ${letter}`) : c.name,
          name_base: c.name,
        },
      };
    });
  }
  return named.map((n) => n.corner);
}
