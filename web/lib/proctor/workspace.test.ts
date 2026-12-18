import { describe, expect, it } from "vitest";

import {
  COLS,
  DEFAULT_PRESET,
  PANELS,
  PANEL_IDS,
  PRESETS,
  PRESET_IDS,
  MAX_NAME,
  MAX_SAVED,
  OLD_PRESETS,
  ROWS,
  addPanel,
  anyOverlap,
  checkSave,
  cleanItems,
  cleanName,
  deleteLayout,
  dropPanel,
  presetItems,
  presetOf,
  readLayouts,
  readSaved,
  removePanel,
  renewed,
  renameLayout,
  renameProblem,
  resizePanel,
  rowHeightFor,
  saveLayout,
  savedItems,
  savedOf,
  toLayouts,
  toSaved,
  type Item,
  type PresetId,
  type SavedLayout,
  STACK_MIN_PX,
  stackLayout,
} from "./workspace";

/* The presets as they were with the Corner by corner tabs in them (until
   2026-12-18): the moving and resizing tests below were written against these
   five-panel arrangements, and still read them. */
const old = (id: PresetId): Item[] => OLD_PRESETS[id]![0].map((it) => ({ ...it }));
/** Lap review with the map first (until 2026-12-18): the tests that move and
 *  resize panels by cell below were worked out on it. */
const mapFirst = (): Item[] => OLD_PRESETS.track![1].map((it) => ({ ...it }));
/** The presets that had an older arrangement to renew. */
const OLD_IDS = PRESET_IDS.filter((id) => OLD_PRESETS[id] != null);

const overlap = (a: Item, b: Item) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("presets", () => {
  it.each(PRESET_IDS)("%s fills the screen exactly, with no panel over another", (id) => {
    const items = PRESETS[id].items;
    for (const it of items) {
      expect(it.x + it.w).toBeLessThanOrEqual(COLS);
      expect(it.y + it.h).toBeLessThanOrEqual(ROWS);
      expect(it.w).toBeGreaterThanOrEqual(PANELS[it.i].minW);
      expect(it.h).toBeGreaterThanOrEqual(PANELS[it.i].minH);
    }
    for (let a = 0; a < items.length; a++)
      for (let b = a + 1; b < items.length; b++) expect(overlap(items[a], items[b])).toBe(false);
    // Every cell covered: no hole for the grid to collapse into.
    expect(items.reduce((s, it) => s + it.w * it.h, 0)).toBe(COLS * ROWS);
  });

  it("leaves the 3D car out of every preset, since it took room on every visit", () => {
    for (const id of PRESET_IDS) expect(PRESETS[id].items.some((it) => it.i === "car")).toBe(false);
  });

  it("leaves the Corner by corner tabs out of every preset, now each pillar has a page", () => {
    for (const id of PRESET_IDS) expect(PRESETS[id].items.some((it) => it.i === "tabs")).toBe(false);
  });

  it("opens an untouched old preset kept in the browser as the preset it was", () => {
    expect(OLD_IDS).toEqual(["track", "traces", "road", "progress"]);
    for (const id of OLD_IDS) {
      for (const version of OLD_PRESETS[id]!) {
        expect(renewed(version.map((it) => ({ ...it })))).toEqual(PRESETS[id].items);
        expect(readSaved(toSaved([...version].reverse()))).toEqual(PRESETS[id].items);
      }
    }
  });

  it("opens Lap review on the report card at full height, the map and laps beside it", () => {
    // The map-first Lap review cut the card off after three of its five rows
    // (2026-12-18); the driver chose the card first.
    const items = PRESETS.track.items;
    const card = items.find((it) => it.i === "card")!;
    expect(card).toMatchObject({ x: 0, y: 0, h: ROWS });
    for (const it of items.filter((it) => it.i !== "card")) expect(card.w).toBeGreaterThan(it.w);
    // The map-first version kept in a browser opens as the card-first one.
    expect(readSaved(toSaved(OLD_PRESETS.track![1]))).toEqual(items);
  });

  it("keeps a layout the driver changed, tabs and all", () => {
    const mine = old("track");
    mine[3] = { ...mine[3], h: mine[3].h - 1 };
    expect(renewed(mine)).toBe(mine);
    expect(readSaved(toSaved(mine))).toEqual(mine);
  });

  it("hands out copies, so a grid that moves a panel cannot move the preset", () => {
    const a = presetItems("track");
    a[0].x = 5;
    expect(PRESETS.track.items[0].x).toBe(0);
  });

  it("knows a preset by its cells, in any order, and a moved panel as the driver's own", () => {
    expect(presetOf([...presetItems("traces")].reverse())).toBe("traces");
    const moved = presetItems("track");
    moved[2] = { ...moved[2], h: moved[2].h - 1 };
    expect(presetOf(moved)).toBeNull();
  });
});

describe("saved layouts", () => {
  it("round-trips", () => {
    const items = addPanel(presetItems("traces"), "car");
    expect(readSaved(toSaved(items))).toEqual(items);
  });

  it("falls back to the default preset when there is nothing, or nothing readable", () => {
    for (const raw of [null, "", "not json", "{}", '{"items":[]}', '{"items":[{"i":"radar","x":0,"y":0,"w":4,"h":4}]}'])
      expect(readSaved(raw)).toEqual(PRESETS[DEFAULT_PRESET].items);
  });

  it("falls back to the default preset when two stored panels sit on each other", () => {
    const raw = toSaved([
      { i: "map", x: 0, y: 0, w: 6, h: 10 },
      { i: "card", x: 4, y: 4, w: 6, h: 10 },
    ]);
    expect(readSaved(raw)).toEqual(PRESETS[DEFAULT_PRESET].items);
  });

  it("drops unknown panels, repeats and non-whole cells, and keeps the rest", () => {
    const got = cleanItems([
      { i: "map", x: 0, y: 0, w: 6, h: 10 },
      { i: "map", x: 6, y: 0, w: 6, h: 10 },
      { i: "radar", x: 0, y: 10, w: 4, h: 4 },
      { i: "card", x: 1.5, y: 0, w: 4, h: 8 },
      { i: "laps", x: "0", y: 0, w: 3, h: 8 },
      { i: "tabs", x: 0, y: 10, w: 8, h: 10, moved: true, static: false },
    ]);
    expect(got).toEqual([
      { i: "map", x: 0, y: 0, w: 6, h: 10 },
      { i: "tabs", x: 0, y: 10, w: 8, h: 10 },
    ]);
  });

  it("pulls a panel back inside the grid and up to its minimum size", () => {
    expect(cleanItems([{ i: "map", x: 10, y: -3, w: 1, h: 1 }])).toEqual([
      { i: "map", x: COLS - PANELS.map.minW, y: 0, w: PANELS.map.minW, h: PANELS.map.minH },
    ]);
    expect(cleanItems([{ i: "traces", x: 0, y: 0, w: 40, h: 8 }])).toEqual([{ i: "traces", x: 0, y: 0, w: COLS, h: 8 }]);
  });
});

describe("adding and removing panels", () => {
  it("puts a panel in the gap another left, at its own size when that fits", () => {
    const items = removePanel(mapFirst(), "laps");
    const got = addPanel(items, "car");
    const car = got.find((it) => it.i === "car")!;
    expect(car).toEqual({ i: "car", x: 8, y: 15, w: PANELS.car.w, h: PANELS.car.h });
    for (const it of got) if (it !== car) expect(overlap(it, car)).toBe(false);
  });

  it("shrinks a panel to its smallest to fit a gap too small for its own size", () => {
    const items = removePanel(old("traces"), "laps");
    const got = addPanel(items, "car");
    expect(got.at(-1)).toEqual({ i: "car", x: 9, y: 14, w: PANELS.car.minW, h: PANELS.car.minH });
  });

  it("uses the panel's own size when there is room for it", () => {
    const got = addPanel([], "traces");
    expect(got).toEqual([{ i: "traces", x: 0, y: 0, w: PANELS.traces.w, h: PANELS.traces.h }]);
  });

  it("puts a panel under everything when the screen is full", () => {
    const got = addPanel(presetItems("track"), "traces");
    expect(got.at(-1)).toEqual({ i: "traces", x: 0, y: ROWS, w: PANELS.traces.w, h: PANELS.traces.h });
  });

  it("leaves a panel that is already shown where it is", () => {
    const items = presetItems("track");
    expect(addPanel(items, "map")).toBe(items);
  });

  it("removes only the panel asked for", () => {
    const got = removePanel(presetItems("traces"), "map");
    expect(got.map((it) => it.i)).toEqual(["traces", "card", "laps"]);
  });

  it("can add every panel to an empty screen", () => {
    const all = PANEL_IDS.reduce<Item[]>((acc, id) => addPanel(acc, id), []);
    expect(all.map((it) => it.i)).toEqual([...PANEL_IDS]);
    for (let a = 0; a < all.length; a++)
      for (let b = a + 1; b < all.length; b++) expect(overlap(all[a], all[b])).toBe(false);
  });
});

const at = (items: Item[], id: string) => items.find((it) => it.i === id)!;
const tiled = (items: Item[]) => {
  expect(anyOverlap(items)).toBe(false);
  for (const it of items) {
    expect(it.w).toBeGreaterThanOrEqual(PANELS[it.i].minW);
    expect(it.h).toBeGreaterThanOrEqual(PANELS[it.i].minH);
    expect(it.x + it.w).toBeLessThanOrEqual(COLS);
  }
};

describe("dropping a panel", () => {
  it("swaps places and sizes with the panel it is dropped on", () => {
    // Lap review: Laps (8,15 4x9) dragged left so its middle is over the tabs.
    const got = dropPanel(old("track"), "laps", 2, 15);
    expect(at(got, "laps")).toEqual({ i: "laps", x: 0, y: 13, w: 8, h: 11 });
    expect(at(got, "tabs")).toEqual({ i: "tabs", x: 8, y: 15, w: 4, h: 9 });
    expect(at(got, "map")).toEqual(at(old("track"), "map"));
    tiled(got);
  });

  it("never swaps on a nudge that lands mostly on itself", () => {
    const items = mapFirst();
    // The map one cell right would cover the card: nothing moves.
    expect(dropPanel(items, "map", 1, 0)).toBe(items);
    // Let go where it started: nothing changes.
    expect(dropPanel(items, "map", 0, 0)).toEqual(items);
  });

  it("moves into empty cells at its own size", () => {
    const items = removePanel(mapFirst(), "laps");
    const got = dropPanel(items, "card", 8, 9);
    expect(at(got, "card")).toEqual({ i: "card", x: 8, y: 9, w: 4, h: 15 });
    tiled(got);
  });

  it("refuses a swap that would squeeze either panel below its smallest size", () => {
    const items: Item[] = [
      { i: "traces", x: 0, y: 0, w: 10, h: 24 },
      { i: "laps", x: 10, y: 0, w: 2, h: 24 },
    ];
    // Traces cannot be 2 cells wide.
    expect(dropPanel(items, "laps", 4, 0)).toBe(items);
  });
});

describe("resizing a panel", () => {
  it("moves the edge it shares, and the panel beside it gives the room", () => {
    // Lap review: widen the map by one; the card, beside it, narrows by one.
    const got = resizePanel(old("track"), "map", 9, 13);
    expect(at(got, "map")).toEqual({ i: "map", x: 0, y: 0, w: 9, h: 13 });
    expect(at(got, "card")).toEqual({ i: "card", x: 9, y: 0, w: 3, h: 15 });
    tiled(got);
  });

  it("and takes the room back when it shrinks", () => {
    const got = resizePanel(old("track"), "map", 8, 10);
    expect(at(got, "map").h).toBe(10);
    expect(at(got, "tabs")).toEqual({ i: "tabs", x: 0, y: 10, w: 8, h: 14 });
    tiled(got);
  });

  it("stops at a neighbour's smallest size rather than refuse the whole resize", () => {
    // The card narrows no further than 3, so the map widens by one, not four.
    const got = resizePanel(old("track"), "map", 12, 13);
    expect(at(got, "map").w).toBe(9);
    expect(at(got, "card").w).toBe(PANELS.card.minW);
    tiled(got);
  });

  it("does not grow past the bottom of the screen", () => {
    const got = resizePanel(old("track"), "tabs", 8, 30);
    expect(at(got, "tabs")).toEqual(at(old("track"), "tabs"));
    const now = resizePanel(mapFirst(), "laps", 4, 30);
    expect(at(now, "laps")).toEqual(at(mapFirst(), "laps"));
    const card = resizePanel(presetItems("track"), "card", 7, 30);
    expect(at(card, "card")).toEqual(at(presetItems("track"), "card"));
  });

  it("stops before a panel it does not share an edge with", () => {
    // Inputs: the card grows right into the tabs, which it shares an
    // edge with, and they narrow; the laps past them are not touched.
    const got = resizePanel(old("traces"), "card", 6, 10);
    expect(at(got, "card").w).toBe(5);
    expect(at(got, "tabs")).toEqual({ i: "tabs", x: 5, y: 14, w: 4, h: 10 });
    expect(at(got, "laps")).toEqual(at(old("traces"), "laps"));
    tiled(got);
  });
});

describe("row height", () => {
  it("fills the height it is given", () => {
    const margin = 10;
    const h = rowHeightFor(854, margin, 14);
    expect(ROWS * h + (ROWS + 1) * margin).toBeLessThanOrEqual(854);
    expect(ROWS * (h + 1) + (ROWS + 1) * margin).toBeGreaterThan(854);
  });

  it("stops at its floor on a short window rather than squash the panels", () => {
    expect(rowHeightFor(300, 10, 14)).toBe(14);
  });
});

describe("named layouts", () => {
  // Three arrangements that are no preset: the car added to each preset, and
  // Lap review without its laps.
  const rig = addPanel(presetItems("track"), "car");
  const laptop = addPanel(presetItems("traces"), "car");
  const bare = removePanel(presetItems("track"), "laps");
  const two: SavedLayout[] = [
    { name: "Rig", items: rig },
    { name: "Laptop", items: laptop },
  ];

  it("round-trip through the browser, in order", () => {
    expect(readLayouts(toLayouts(two))).toEqual(two);
  });

  it("read as none when there is nothing, or nothing readable", () => {
    for (const raw of [null, "", "not json", "{}", "[]", '{"layouts":{}}', "null"]) expect(readLayouts(raw)).toEqual([]);
  });

  it("are named for what each is for, and Progress gathers the panels that look across sessions", () => {
    expect(PRESET_IDS.map((id) => PRESETS[id].label)).toEqual(["Lap review", "Inputs", "Road and line", "Progress"]);
    expect(PRESETS.progress.items.map((it) => it.i).sort()).toEqual(["consistency", "history", "progress", "setup", "since"]);
  });

  it("drop entries without a name, with a repeated name, or with no usable cells", () => {
    const raw = JSON.stringify({
      v: 1,
      layouts: [
        { name: "Rig", items: rig },
        { name: "  ", items: laptop },
        { name: 7, items: laptop },
        { name: "RIG", items: laptop },
        { name: "Radar", items: [{ i: "radar", x: 0, y: 0, w: 4, h: 4 }] },
        {
          name: "Stacked",
          items: [
            { i: "map", x: 0, y: 0, w: 6, h: 10 },
            { i: "card", x: 4, y: 4, w: 6, h: 10 },
          ],
        },
        null,
        { name: "Laptop", items: laptop },
      ],
    });
    expect(readLayouts(raw)).toEqual(two);
  });

  it("keep one saved under what is now a preset's name, as the driver's", () => {
    // The presets were renamed on 2026-12-18; "Progress" was free before then.
    const raw = toLayouts([{ name: "progress", items: rig }, { name: "Laptop", items: laptop }]);
    expect(readLayouts(raw)).toEqual([
      { name: "progress (yours)", items: rig },
      { name: "Laptop", items: laptop },
    ]);
  });

  it(`keep at most ${MAX_SAVED} when more were stored`, () => {
    const many = Array.from({ length: MAX_SAVED + 2 }, (_, k) => ({
      name: `L${k}`,
      items: [{ i: "map" as const, x: 0, y: 0, w: 6, h: 6 + k }],
    }));
    expect(readLayouts(toLayouts(many)).map((l) => l.name)).toEqual(many.slice(0, MAX_SAVED).map((l) => l.name));
  });

  it("tidy a name: spaces trimmed and run together, cut to the limit", () => {
    expect(cleanName("  Rig \t monitor ")).toBe("Rig monitor");
    expect(cleanName("x".repeat(40))).toHaveLength(MAX_NAME);
    expect(cleanName("a".repeat(MAX_NAME - 1) + " b")).toBe("a".repeat(MAX_NAME - 1));
  });

  it("are known by their cells, in any order", () => {
    expect(savedOf(two, [...laptop].reverse())).toBe("Laptop");
    expect(savedOf(two, bare)).toBeNull();
    expect(savedOf([], rig)).toBeNull();
  });

  it("save a new arrangement under a new name at the end", () => {
    expect(checkSave(two, " Bare ", bare)).toEqual({ ok: true, name: "Bare", replaces: null });
    const got = saveLayout(two, " Bare ", bare);
    expect(got.map((l) => l.name)).toEqual(["Rig", "Laptop", "Bare"]);
    expect(savedOf(got, bare)).toBe("Bare");
  });

  it("replace a layout of the same name, in any case, where it stands", () => {
    expect(checkSave(two, "rig", bare)).toEqual({ ok: true, name: "rig", replaces: "Rig" });
    const got = saveLayout(two, "rig", bare);
    expect(got).toEqual([
      { name: "rig", items: bare },
      { name: "Laptop", items: laptop },
    ]);
  });

  it("keep their own copy of the cells, so moving a panel later cannot change one", () => {
    const items = removePanel(presetItems("track"), "laps");
    const got = saveLayout([], "Bare", items);
    items[0].x = 5;
    expect(got[0].items[0].x).toBe(0);
    const out = savedItems(got, "Bare")!;
    out[0].x = 7;
    expect(got[0].items[0].x).toBe(0);
    expect(savedItems(got, "Nope")).toBeNull();
  });

  it("refuse to save what is already a preset or another named layout, by its name", () => {
    expect(checkSave(two, "Mine", presetItems("traces"))).toEqual({ ok: false, why: "This is Inputs already." });
    expect(checkSave(two, "Mine", laptop)).toEqual({ ok: false, why: "This is Laptop already." });
    expect(checkSave(two, "", laptop)).toEqual({ ok: false, why: "This is Laptop already." });
    expect(checkSave(two, "Rig", rig)).toEqual({ ok: false, why: "Saved as Rig." });
    expect(saveLayout(two, "Mine", laptop)).toBe(two);
  });

  it("refuse an empty name quietly, a preset's name, and an empty workspace", () => {
    expect(checkSave(two, "   ", bare)).toEqual({ ok: false, why: null });
    expect(checkSave(two, "LAP REVIEW", bare)).toEqual({ ok: false, why: "Lap review is a preset’s name." });
    expect(checkSave(two, "Empty", [])).toEqual({ ok: false, why: "Every panel is closed." });
  });

  it(`refuse a ${MAX_SAVED + 1}th name, but still replace one of the ${MAX_SAVED}`, () => {
    let full: SavedLayout[] = [];
    for (let k = 0; k < MAX_SAVED; k++) full = saveLayout(full, `L${k}`, [{ i: "map", x: 0, y: 0, w: 6, h: 6 + k }]);
    expect(full).toHaveLength(MAX_SAVED);
    expect(checkSave(full, "One more", bare)).toEqual({ ok: false, why: `${MAX_SAVED} are kept. Delete one to save another.` });
    expect(checkSave(full, "L0", bare)).toEqual({ ok: true, name: "L0", replaces: "L0" });
  });

  it("rename, refusing a blank, a preset's name or another layout's name, allowing a change of case", () => {
    expect(renameProblem(two, "Rig", " ")).toBe("Give it a name.");
    expect(renameProblem(two, "Rig", "progress")).toBe("Progress is a preset’s name.");
    expect(renameProblem(two, "Rig", "laptop")).toBe("Laptop is taken.");
    expect(renameProblem(two, "Rig", "RIG")).toBeNull();
    expect(renameLayout(two, "Rig", "  Sim  rig ").map((l) => l.name)).toEqual(["Sim rig", "Laptop"]);
    expect(renameLayout(two, "Rig", "Laptop")).toBe(two);
  });

  it("delete by name, leaving the rest in order", () => {
    expect(deleteLayout(two, "Rig")).toEqual([{ name: "Laptop", items: laptop }]);
    expect(deleteLayout(two, "Nope")).toEqual(two);
  });
});

describe("stackLayout (a phone's single column)", () => {
  const items = PRESETS.track.items;

  it("keeps the grid's reading order: top to bottom, then left to right", () => {
    // Lap review on a phone reads the card first, then the map and laps.
    expect(stackLayout(items, 700).map((p) => p.id)).toEqual(["card", "map", "laps"]);
    expect(stackLayout(mapFirst(), 700).map((p) => p.id)).toEqual(["map", "card", "laps"]);
  });

  it("keeps every panel between the floor and most of the screen", () => {
    for (const viewH of [300, 700, 2000]) {
      for (const p of stackLayout(items, viewH)) {
        expect(p.height).toBeGreaterThanOrEqual(STACK_MIN_PX);
        expect(p.height).toBeLessThanOrEqual(Math.max(STACK_MIN_PX, Math.round(viewH * 0.9)));
      }
    }
  });

  it("gives a taller grid panel a taller stacked panel", () => {
    const h = Object.fromEntries(stackLayout(items, 700).map((p) => [p.id, p.height]));
    expect(h.card).toBeGreaterThan(h.laps);
  });
});
