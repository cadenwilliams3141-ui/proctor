/* The Lap screen as panels the driver arranges (2026-12-12).
 *
 * The screen used to be one fixed page: card beside the map, five tabs below,
 * the 3D car on top of the tabs, a lap column down the left. It scrolled, the
 * map was a third of the width, and the car took 300 px of every visit. The
 * driver asked to arrange it themselves, with "track first" and "traces first"
 * as starting points (docs/redesign/build-log.md, "Panels").
 *
 * This file is the arithmetic: which panels exist, the two presets, and how a
 * saved layout is checked when it comes back out of the browser. The grid
 * itself is react-grid-layout; nothing here imports it, so it is tested here.
 *
 * The grid is COLS wide and ROWS tall, and a row's height is worked out from
 * the screen (rowHeightFor), so a preset fills the screen without a scrollbar.
 * A panel added to a full screen goes underneath, and then the workspace
 * scrolls: that is the driver's choice, made visibly.
 *
 * Moving and resizing keep the screen tiled rather than letting the grid push
 * panels down out of sight, which is what its own rule did to a dropped panel:
 *  - a panel dropped onto another swaps places and sizes with it (dropPanel);
 *  - a panel dropped onto empty cells moves there;
 *  - dragging a panel's edge moves the edge it shares with the panels beside
 *    it, which give or take the room, like a splitter (resizePanel). */

export const PANEL_IDS = [
  "map",
  "road",
  "card",
  "tabs",
  "traces",
  "laps",
  "car",
  "progress",
  "history",
  "consistency",
  "since",
  "setup",
] as const;
export type PanelId = (typeof PANEL_IDS)[number];

export const COLS = 12;
export const ROWS = 24;

export interface PanelSpec {
  title: string;
  /** One line for the panels menu. */
  blurb: string;
  /** Size when added from the menu, in grid cells. */
  w: number;
  h: number;
  minW: number;
  minH: number;
}

export const PANELS: Record<PanelId, PanelSpec> = {
  map: {
    title: "Where time went",
    blurb: "the circuit coloured by where lap B lost and gained",
    w: 6,
    h: 12,
    minW: 3,
    minH: 6,
  },
  road: {
    title: "Road",
    blurb: "the road at true scale: its edges, where your laps ran, laps A and B",
    w: 6,
    h: 12,
    minW: 3,
    minH: 7,
  },
  card: {
    title: "Report card",
    blurb: "the gap, where it went, a line per pillar",
    w: 4,
    h: 12,
    minW: 3,
    minH: 6,
  },
  tabs: {
    title: "Corner by corner",
    blurb: "braking, steering, throttle, line and grip, one corner at a time",
    w: 6,
    h: 12,
    minW: 4,
    minH: 6,
  },
  traces: {
    title: "Whole lap",
    blurb: "speed, pedals, steering and the gap, start to finish",
    w: 8,
    h: 12,
    minW: 4,
    minH: 6,
  },
  laps: {
    title: "Laps",
    blurb: "every lap of the session; click one to put it in A or B",
    w: 3,
    h: 12,
    minW: 2,
    minH: 5,
  },
  car: {
    title: "Car",
    blurb: "the 3D car; each system opens its page",
    w: 4,
    h: 9,
    minW: 3,
    minH: 6,
  },
  progress: {
    title: "Progress here",
    blurb: "your quickest clean lap in each session in this car here, and how widely its laps spread",
    w: 5,
    h: 10,
    minW: 3,
    minH: 6,
  },
  history: {
    title: "Corner history",
    blurb: "one corner across your sessions in this car here",
    w: 5,
    h: 11,
    minW: 3,
    minH: 7,
  },
  consistency: {
    title: "Consistency",
    blurb: "how widely your clean laps spread, corner by corner",
    w: 4,
    h: 11,
    minW: 3,
    minH: 6,
  },
  since: {
    title: "Since last session",
    blurb: "the corners that cost most last time here, and what changed at them",
    w: 4,
    h: 8,
    minW: 3,
    minH: 5,
  },
  setup: {
    title: "Car setup",
    blurb: "the setup this session's file recorded, and what changed since your last session in this car",
    w: 4,
    h: 12,
    minW: 3,
    minH: 6,
  },
};

export interface Item {
  i: PanelId;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const PRESET_IDS = ["track", "traces", "road", "progress"] as const;
export type PresetId = (typeof PRESET_IDS)[number];

/** Each preset's name, what it does, and its arrangement. Below 900 px the
 *  top bar lists them in one picker rather than as buttons (globals.css).
 *
 *  Named for what each is for since 2026-12-18 ("Track first", "Traces
 *  first" and "Road first" said where a panel went, not why to pick it). The
 *  ids are unchanged, so a layout kept in the browser still reads. Progress is
 *  new: four panels that look across sessions, which no preset showed, so a
 *  driver found them only by reading the Panels menu. */
export const PRESETS: Record<PresetId, { label: string; blurb: string; items: Item[] }> = {
  track: {
    label: "Lap review",
    blurb: "the report card at full height; where lap B lost and gained, and the laps, down the right",
    items: [
      { i: "card", x: 0, y: 0, w: 7, h: 24 },
      { i: "map", x: 7, y: 0, w: 5, h: 13 },
      { i: "laps", x: 7, y: 13, w: 5, h: 11 },
    ],
  },
  traces: {
    label: "Inputs",
    blurb: "speed, pedals and steering for the whole lap beside the map; the card and laps under them",
    items: [
      { i: "traces", x: 0, y: 0, w: 8, h: 14 },
      { i: "map", x: 8, y: 0, w: 4, h: 14 },
      { i: "card", x: 0, y: 14, w: 8, h: 10 },
      { i: "laps", x: 8, y: 14, w: 4, h: 10 },
    ],
  },
  road: {
    label: "Road and line",
    blurb: "the road at true scale and where your laps ran on it; the card and laps down the right",
    items: [
      { i: "road", x: 0, y: 0, w: 8, h: 24 },
      { i: "card", x: 8, y: 0, w: 4, h: 13 },
      { i: "laps", x: 8, y: 13, w: 4, h: 11 },
    ],
  },
  progress: {
    label: "Progress",
    blurb: "your sessions in this car here: quickest laps, what changed since last time, the car's setup and what changed in it, each corner across sessions, and how consistent each corner is",
    items: [
      { i: "progress", x: 0, y: 0, w: 4, h: 12 },
      { i: "since", x: 4, y: 0, w: 4, h: 12 },
      { i: "setup", x: 8, y: 0, w: 4, h: 24 },
      { i: "history", x: 0, y: 12, w: 4, h: 12 },
      { i: "consistency", x: 4, y: 12, w: 4, h: 12 },
    ],
  },
};

/* Every earlier version of a preset, oldest first. A layout kept in the
   browser that is exactly one of these, untouched, was never the driver's own
   arrangement, and opens as the preset is now; one the driver changed is
   theirs and is kept.
   - Until 2026-12-18 each held the Corner by corner tabs. The pillars have
     pages of their own now (TracePage), so the presets leave the tabs out.
   - Lap review put the map first until 2026-12-18 (second change that day):
     the map took two-thirds of the screen and cut the report card off after
     three of its five rows. The driver chose the card first.
   - Progress held four panels until the Car setup panel joined it (2026-12-18). */
export const OLD_PRESETS: Partial<Record<PresetId, Item[][]>> = {
  track: [
    [
      { i: "map", x: 0, y: 0, w: 8, h: 13 },
      { i: "tabs", x: 0, y: 13, w: 8, h: 11 },
      { i: "card", x: 8, y: 0, w: 4, h: 15 },
      { i: "laps", x: 8, y: 15, w: 4, h: 9 },
    ],
    [
      { i: "map", x: 0, y: 0, w: 8, h: 24 },
      { i: "card", x: 8, y: 0, w: 4, h: 15 },
      { i: "laps", x: 8, y: 15, w: 4, h: 9 },
    ],
  ],
  traces: [
    [
      { i: "traces", x: 0, y: 0, w: 8, h: 14 },
      { i: "map", x: 8, y: 0, w: 4, h: 14 },
      { i: "card", x: 0, y: 14, w: 4, h: 10 },
      { i: "tabs", x: 4, y: 14, w: 5, h: 10 },
      { i: "laps", x: 9, y: 14, w: 3, h: 10 },
    ],
  ],
  progress: [
    [
      { i: "progress", x: 0, y: 0, w: 6, h: 12 },
      { i: "since", x: 6, y: 0, w: 6, h: 12 },
      { i: "history", x: 0, y: 12, w: 6, h: 12 },
      { i: "consistency", x: 6, y: 12, w: 6, h: 12 },
    ],
  ],
  road: [
    [
      { i: "road", x: 0, y: 0, w: 8, h: 15 },
      { i: "tabs", x: 0, y: 15, w: 8, h: 9 },
      { i: "card", x: 8, y: 0, w: 4, h: 13 },
      { i: "laps", x: 8, y: 13, w: 4, h: 11 },
    ],
  ],
};

export const DEFAULT_PRESET: PresetId = "track";

/** Where the layout is kept in the browser. The suffix moves if the shape of
 *  what is stored ever changes, so an old layout is dropped, not misread. */
export const STORAGE_KEY = "proctor-lap-layout-v1";

/** A fresh copy of a preset's items, safe to hand to a grid that mutates. */
export function presetItems(id: PresetId): Item[] {
  return PRESETS[id].items.map((it) => ({ ...it }));
}

const isPanel = (v: unknown): v is PanelId => typeof v === "string" && (PANEL_IDS as readonly string[]).includes(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

/** A layout as the grid or the browser handed it back, reduced to known
 *  panels with whole-cell positions inside the grid's width and each panel at
 *  least its minimum size. Null when nothing usable is left: a stored layout
 *  that names no panel this build knows is not a layout. Overlaps are left to
 *  the grid, which pushes panels apart as it lays them out. */
export function cleanItems(raw: unknown): Item[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<PanelId>();
  const out: Item[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const { i, x, y, w, h } = r as Record<string, unknown>;
    if (!isPanel(i) || seen.has(i)) continue;
    if (![x, y, w, h].every(isInt)) continue;
    const spec = PANELS[i];
    const width = Math.min(COLS, Math.max(spec.minW, w as number));
    const height = Math.max(spec.minH, h as number);
    out.push({
      i,
      x: Math.min(Math.max(0, x as number), COLS - width),
      y: Math.max(0, y as number),
      w: width,
      h: height,
    });
    seen.add(i);
  }
  return out.length > 0 ? out : null;
}

/** The layout stored in the browser, or the default preset when there is none,
 *  it does not read, or two of its panels sit on top of each other. A stored
 *  old preset, untouched, is the preset as it is now (OLD_PRESETS). */
export function readSaved(raw: string | null): Item[] {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      const items = cleanItems((parsed as { items?: unknown } | null)?.items);
      if (items && !anyOverlap(items)) return renewed(items);
    } catch {
      // A layout that is not JSON is no layout; fall through to the preset.
    }
  }
  return presetItems(DEFAULT_PRESET);
}

/** An untouched old preset as the preset is now; anything else as it is. */
export function renewed(items: Item[]): Item[] {
  const old = PRESET_IDS.find((p) => (OLD_PRESETS[p] ?? []).some((v) => sameItems(v, items)));
  return old ? presetItems(old) : items;
}

/** What is written to the browser. */
export function toSaved(items: Item[]): string {
  return JSON.stringify({ v: 1, items: items.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })) });
}

const cellsKey = (list: Item[]) =>
  list
    .map(({ i, x, y, w, h }) => `${i}:${x},${y},${w},${h}`)
    .sort()
    .join("|");

/** The same panels in the same cells, in any order. */
export function sameItems(a: Item[], b: Item[]): boolean {
  return cellsKey(a) === cellsKey(b);
}

/** The preset these items are, panel for panel and cell for cell, or null
 *  when the driver has made it their own. Order does not matter. */
export function presetOf(items: Item[]): PresetId | null {
  return PRESET_IDS.find((p) => sameItems(PRESETS[p].items, items)) ?? null;
}

/* ── Layouts the driver names (2026-12-14) ─────────────────────────────────
 *
 * Beside the two presets the driver can keep arrangements of their own under
 * a name, each one click away in the top bar. Like the layout in use, they are
 * kept in this browser: a rig monitor and a laptop keep their own lists.
 *
 * A name is unique without regard to case, and can't be a preset's label, so
 * the top bar never shows two buttons that read the same. An arrangement is
 * kept once: saving what is already a preset or a named layout is refused
 * with that layout's name, so one click never lights up two buttons. There
 * are at most MAX_SAVED, which is what the top bar has room for. */

export interface SavedLayout {
  name: string;
  items: Item[];
}

export const LAYOUTS_KEY = "proctor-lap-layouts-v1";
export const MAX_SAVED = 4;
export const MAX_NAME = 18;

const fold = (s: string) => s.toLocaleLowerCase();
const presetNamed = (name: string) => PRESET_IDS.find((p) => fold(PRESETS[p].label) === fold(name)) ?? null;
const findNamed = (list: SavedLayout[], name: string) => list.find((l) => fold(l.name) === fold(name)) ?? null;

/** A name as typed, tidied: spaces trimmed and run together, cut to MAX_NAME. */
export function cleanName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
}

/** The named layouts stored in the browser. Entries that don't read, are
 *  empty, overlap or repeat a name are dropped; past MAX_SAVED the rest are
 *  dropped. One with a preset's name keeps its panels under "<name> (yours)":
 *  the presets were renamed on 2026-12-18, and a layout saved before then
 *  under what is now a preset's name was the driver's, not a mistake. Never
 *  throws. */
export function readLayouts(raw: string | null): SavedLayout[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = (parsed as { layouts?: unknown } | null)?.layouts;
  if (!Array.isArray(list)) return [];
  const out: SavedLayout[] = [];
  for (const r of list) {
    if (out.length >= MAX_SAVED) break;
    if (!r || typeof r !== "object") continue;
    const { name, items } = r as Record<string, unknown>;
    if (typeof name !== "string") continue;
    let clean = cleanName(name);
    if (clean && presetNamed(clean)) clean = cleanName(`${clean.slice(0, MAX_NAME - 8)} (yours)`);
    if (!clean || presetNamed(clean) || findNamed(out, clean)) continue;
    const cells = cleanItems(items);
    if (!cells || anyOverlap(cells)) continue;
    out.push({ name: clean, items: cells });
  }
  return out;
}

/** What is written to the browser. */
export function toLayouts(list: SavedLayout[]): string {
  return JSON.stringify({
    v: 1,
    layouts: list.map(({ name, items }) => ({ name, items: items.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })) })),
  });
}

/** The name of the saved layout these items are, or null. */
export function savedOf(list: SavedLayout[], items: Item[]): string | null {
  return list.find((l) => sameItems(l.items, items))?.name ?? null;
}

/** Whether `items` can be saved as `name`, and if so whether that replaces a
 *  layout of the same name. `why` is short enough to sit under the field. */
export type SaveCheck = { ok: true; name: string; replaces: string | null } | { ok: false; why: string | null };

export function checkSave(list: SavedLayout[], rawName: string, items: Item[]): SaveCheck {
  if (items.length === 0) return { ok: false, why: "Every panel is closed." };
  const preset = presetOf(items);
  if (preset) return { ok: false, why: `This is ${PRESETS[preset].label} already.` };
  const name = cleanName(rawName);
  const same = findNamed(list, name);
  const twin = list.find((l) => sameItems(l.items, items));
  if (twin && twin !== same) return { ok: false, why: `This is ${twin.name} already.` };
  if (!name) return { ok: false, why: null };
  const taken = presetNamed(name);
  if (taken) return { ok: false, why: `${PRESETS[taken].label} is a preset’s name.` };
  if (same) {
    if (twin === same && same.name === name) return { ok: false, why: `Saved as ${same.name}.` };
    return { ok: true, name, replaces: same.name };
  }
  if (list.length >= MAX_SAVED) return { ok: false, why: `${MAX_SAVED} are kept. Delete one to save another.` };
  return { ok: true, name, replaces: null };
}

/** The list with `items` saved as `name`: a layout of the same name (any
 *  case) takes the new cells and name where it stands; otherwise it is added
 *  at the end. Unchanged when checkSave refuses it. */
export function saveLayout(list: SavedLayout[], rawName: string, items: Item[]): SavedLayout[] {
  const check = checkSave(list, rawName, items);
  if (!check.ok) return list;
  const entry: SavedLayout = { name: check.name, items: items.map(({ i, x, y, w, h }) => ({ i, x, y, w, h })) };
  return check.replaces
    ? list.map((l) => (fold(l.name) === fold(check.name) ? entry : l))
    : [...list, entry];
}

/** Why `from` can't be renamed `to`, or null when it can. A change of case
 *  alone is allowed. */
export function renameProblem(list: SavedLayout[], from: string, rawTo: string): string | null {
  const to = cleanName(rawTo);
  if (!to) return "Give it a name.";
  const taken = presetNamed(to);
  if (taken) return `${PRESETS[taken].label} is a preset’s name.`;
  const other = findNamed(list, to);
  if (other && fold(other.name) !== fold(from)) return `${other.name} is taken.`;
  return null;
}

export function renameLayout(list: SavedLayout[], from: string, rawTo: string): SavedLayout[] {
  if (renameProblem(list, from, rawTo)) return list;
  const to = cleanName(rawTo);
  return list.map((l) => (l.name === from ? { ...l, name: to } : l));
}

export function deleteLayout(list: SavedLayout[], name: string): SavedLayout[] {
  return list.filter((l) => l.name !== name);
}

/** A fresh copy of a saved layout's items, or null if there is none by that name. */
export function savedItems(list: SavedLayout[], name: string): Item[] | null {
  const l = list.find((s) => s.name === name);
  return l ? l.items.map((it) => ({ ...it })) : null;
}

type Rect = Pick<Item, "x" | "y" | "w" | "h">;

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function anyOverlap(items: Item[]): boolean {
  for (let a = 0; a < items.length; a++)
    for (let b = a + 1; b < items.length; b++) if (overlaps(items[a], items[b])) return true;
  return false;
}

const fits = (id: PanelId, r: Rect) => r.w >= PANELS[id].minW && r.h >= PANELS[id].minH;
const rectOf = ({ x, y, w, h }: Rect): Rect => ({ x, y, w, h });

/** The layout once panel `id` is let go with its top-left at cell (x, y).
 *
 *  Onto another panel (the middle of the dropped panel lands inside it): the
 *  two swap places and sizes, unless either is then below its smallest size.
 *  Onto empty cells: it moves there at its own size, if that covers no other
 *  panel and stays inside the grid. Otherwise nothing moves. A small nudge
 *  that lands mostly on itself is the second case, so it never swaps. */
export function dropPanel(items: Item[], id: PanelId, x: number, y: number): Item[] {
  const me = items.find((it) => it.i === id);
  if (!me) return items;
  const cx = x + me.w / 2;
  const cy = y + me.h / 2;
  const target = items.find(
    (it) => it.i !== id && cx > it.x && cx < it.x + it.w && cy > it.y && cy < it.y + it.h,
  );
  if (target) {
    if (!fits(id, target) || !fits(target.i, me)) return items;
    return items.map((it) =>
      it.i === id ? { ...it, ...rectOf(target) } : it.i === target.i ? { ...it, ...rectOf(me) } : it,
    );
  }
  const moved = { ...me, x: Math.min(Math.max(0, x), COLS - me.w), y: Math.max(0, y) };
  if (items.some((it) => it.i !== id && overlaps(it, moved))) return items;
  return items.map((it) => (it.i === id ? moved : it));
}

/** Try moving panel `id`'s right edge by `dR` cells and its bottom edge by
 *  `dB`, carrying the panels whose left (top) edge sits on that edge with it.
 *  Null when that would squeeze a panel below its smallest size, leave the
 *  grid, or put one panel over another. */
function moveEdges(items: Item[], id: PanelId, dR: number, dB: number, floorRows: number): Item[] | null {
  const me = items.find((it) => it.i === id)!;
  const right = me.x + me.w;
  const bottom = me.y + me.h;
  const next = items.map((it) => ({ ...it }));
  for (const it of next) {
    if (it.i === id) {
      it.w += dR;
      it.h += dB;
      continue;
    }
    const besideRight = dR !== 0 && it.x === right && it.y < bottom && me.y < it.y + it.h;
    const below = dB !== 0 && it.y === bottom && it.x < right && me.x < it.x + it.w;
    if (besideRight) {
      it.x += dR;
      it.w -= dR;
    }
    if (below) {
      it.y += dB;
      it.h -= dB;
    }
  }
  for (const it of next) {
    if (!fits(it.i, it) || it.x < 0 || it.x + it.w > COLS || it.y < 0) return null;
  }
  const grown = next.find((it) => it.i === id)!;
  if (grown.y + grown.h > floorRows) return null;
  return anyOverlap(next) ? null : next;
}

/** The layout once panel `id` is resized to w×h from its right and bottom
 *  edges. The edge it shares with its neighbours moves and they give or take
 *  the room. As far as that can go and no further: past a neighbour's
 *  smallest size, the edge stops there. It does not grow past the bottom of
 *  the screen unless it already ran past it. */
export function resizePanel(items: Item[], id: PanelId, w: number, h: number): Item[] {
  const me = items.find((it) => it.i === id);
  if (!me) return items;
  const floorRows = Math.max(ROWS, me.y + me.h);
  const want = (d: number) => {
    const steps: number[] = [];
    for (let k = d; k !== 0; k -= Math.sign(d)) steps.push(k);
    return [...steps, 0];
  };
  for (const dR of want(w - me.w)) {
    if (!moveEdges(items, id, dR, 0, floorRows)) continue;
    for (const dB of want(h - me.h)) {
      const got = moveEdges(items, id, dR, dB, floorRows);
      if (got) return got;
    }
  }
  return items;
}

/** The first place, reading rows top to bottom and cells left to right, where
 *  a w×h panel fits inside the screen's ROWS without covering another. */
function freeSpot(items: Item[], w: number, h: number): { x: number; y: number } | null {
  for (let y = 0; y + h <= ROWS; y++) {
    for (let x = 0; x + w <= COLS; x++) {
      const probe = { i: "map" as PanelId, x, y, w, h };
      if (!items.some((it) => overlaps(it, probe))) return { x, y };
    }
  }
  return null;
}

/** The layout with a panel added: at its own size where that fits on the
 *  screen, else at its smallest, else under everything (and the workspace
 *  scrolls). A panel already shown is left where it is. */
export function addPanel(items: Item[], id: PanelId): Item[] {
  if (items.some((it) => it.i === id)) return items;
  const spec = PANELS[id];
  for (const [w, h] of [
    [spec.w, spec.h],
    [spec.minW, spec.minH],
  ]) {
    const at = freeSpot(items, w, h);
    if (at) return [...items, { i: id, ...at, w, h }];
  }
  const bottom = items.reduce((m, it) => Math.max(m, it.y + it.h), 0);
  return [...items, { i: id, x: 0, y: bottom, w: Math.min(COLS, spec.w), h: spec.h }];
}

export function removePanel(items: Item[], id: PanelId): Item[] {
  return items.filter((it) => it.i !== id);
}

/** Below this workspace width the panels stack in one column, full width, in
 *  the order the grid has them. Twelve columns of a phone's width gave the
 *  report card a sliver with its numbers printed over each other. */
export const STACK_BELOW = 640;

/** No stacked panel is shorter than this, in pixels. */
export const STACK_MIN_PX = 220;

/** The stacked column: top to bottom, then left to right, as on the grid. Each
 *  panel is as tall as its grid height at a row of `viewH / 20` (at least
 *  32 px), never under its own minimum or STACK_MIN_PX, and never taller than
 *  90% of `viewH`, so the panel after it can always be scrolled to. */
export function stackLayout(items: Item[], viewH: number): { id: PanelId; height: number }[] {
  const rowPx = Math.max(32, viewH / 20);
  const most = Math.max(STACK_MIN_PX, Math.round(viewH * 0.9));
  return [...items]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((it) => {
      const rows = Math.max(it.h, PANELS[it.i].minH);
      return { id: it.i, height: Math.min(most, Math.max(STACK_MIN_PX, Math.round(rows * rowPx))) };
    });
}

/** A row's height in pixels such that ROWS rows and their gaps fill `height`,
 *  never below `floor`: on a short window the grid gets taller than the screen
 *  and scrolls rather than squash every panel. */
export function rowHeightFor(height: number, margin: number, floor: number, rows = ROWS): number {
  const fit = Math.floor((height - margin * (rows + 1)) / rows);
  return Math.max(floor, fit);
}
