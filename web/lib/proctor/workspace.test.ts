import { describe, expect, it } from "vitest";

import {
  COLS,
  DEFAULT_PRESET,
  PANELS,
  PANEL_IDS,
  PRESETS,
  PRESET_IDS,
  ROWS,
  addPanel,
  anyOverlap,
  cleanItems,
  dropPanel,
  presetItems,
  presetOf,
  readSaved,
  removePanel,
  resizePanel,
  rowHeightFor,
  toSaved,
  type Item,
} from "./workspace";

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

  it("leaves the 3D car out of both, since it took room on every visit", () => {
    for (const id of PRESET_IDS) expect(PRESETS[id].items.some((it) => it.i === "car")).toBe(false);
  });

  it("hands out copies, so a grid that moves a panel cannot move the preset", () => {
    const a = presetItems("track");
    a[0].x = 5;
    expect(PRESETS.track.items[0].x).toBe(0);
  });

  it("knows a preset by its cells, in any order, and a moved panel as the driver's own", () => {
    expect(presetOf([...presetItems("traces")].reverse())).toBe("traces");
    const moved = presetItems("track");
    moved[3] = { ...moved[3], h: moved[3].h - 1 };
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
    const items = removePanel(presetItems("track"), "laps");
    const got = addPanel(items, "car");
    const car = got.find((it) => it.i === "car")!;
    expect(car).toEqual({ i: "car", x: 8, y: 15, w: PANELS.car.w, h: PANELS.car.h });
    for (const it of got) if (it !== car) expect(overlap(it, car)).toBe(false);
  });

  it("shrinks a panel to its smallest to fit a gap too small for its own size", () => {
    const items = removePanel(presetItems("traces"), "laps");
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
    expect(got.map((it) => it.i)).toEqual(["traces", "card", "tabs", "laps"]);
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
    // Track first: Laps (8,15 4x9) dragged left so its middle is over the tabs.
    const got = dropPanel(presetItems("track"), "laps", 2, 15);
    expect(at(got, "laps")).toEqual({ i: "laps", x: 0, y: 13, w: 8, h: 11 });
    expect(at(got, "tabs")).toEqual({ i: "tabs", x: 8, y: 15, w: 4, h: 9 });
    expect(at(got, "map")).toEqual(at(presetItems("track"), "map"));
    tiled(got);
  });

  it("never swaps on a nudge that lands mostly on itself", () => {
    const items = presetItems("track");
    // The map one cell right would cover the card: nothing moves.
    expect(dropPanel(items, "map", 1, 0)).toBe(items);
    // Let go where it started: nothing changes.
    expect(dropPanel(items, "map", 0, 0)).toEqual(items);
  });

  it("moves into empty cells at its own size", () => {
    const items = removePanel(presetItems("track"), "laps");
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
    // Track first: widen the map by one; the card, beside it, narrows by one.
    const got = resizePanel(presetItems("track"), "map", 9, 13);
    expect(at(got, "map")).toEqual({ i: "map", x: 0, y: 0, w: 9, h: 13 });
    expect(at(got, "card")).toEqual({ i: "card", x: 9, y: 0, w: 3, h: 15 });
    tiled(got);
  });

  it("and takes the room back when it shrinks", () => {
    const got = resizePanel(presetItems("track"), "map", 8, 10);
    expect(at(got, "map").h).toBe(10);
    expect(at(got, "tabs")).toEqual({ i: "tabs", x: 0, y: 10, w: 8, h: 14 });
    tiled(got);
  });

  it("stops at a neighbour's smallest size rather than refuse the whole resize", () => {
    // The card narrows no further than 3, so the map widens by one, not four.
    const got = resizePanel(presetItems("track"), "map", 12, 13);
    expect(at(got, "map").w).toBe(9);
    expect(at(got, "card").w).toBe(PANELS.card.minW);
    tiled(got);
  });

  it("does not grow past the bottom of the screen", () => {
    const got = resizePanel(presetItems("track"), "tabs", 8, 30);
    expect(at(got, "tabs")).toEqual(at(presetItems("track"), "tabs"));
  });

  it("stops before a panel it does not share an edge with", () => {
    // Traces first: the card grows right into the tabs, which it shares an
    // edge with, and they narrow; the laps past them are not touched.
    const got = resizePanel(presetItems("traces"), "card", 6, 10);
    expect(at(got, "card").w).toBe(5);
    expect(at(got, "tabs")).toEqual({ i: "tabs", x: 5, y: 14, w: 4, h: 10 });
    expect(at(got, "laps")).toEqual(at(presetItems("traces"), "laps"));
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
