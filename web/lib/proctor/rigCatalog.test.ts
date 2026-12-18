import { describe, expect, it } from "vitest";

import { RIG_LAYOUTS, RIG_NONE, RIG_SLOTS, parseRigPrefs } from "@/lib/proctor/rig";
import { RIG_CATALOG, RIG_SOURCES, productName, productsFor, rigChoice, searchProducts, specLine } from "@/lib/proctor/rigCatalog";

const optional = RIG_SLOTS.filter((s) => s.optional).map((s) => s.key);
const required = RIG_SLOTS.filter((s) => !s.optional).map((s) => s.key);

// Every id a saved rig could hold before the catalogue grew (2026-12-18).
const FIRST_IDS = [
  "lg-27gp850", "aoc-cu34g2x", "dell-aw3423dw", "samsung-g9", "logitech-g923", "thrustmaster-t300",
  "fanatec-csl-dd", "moza-r5", "simagic-alpha-mini", "moza-r12", "fanatec-cs-dd-plus", "simucube-2-pro",
  "asetek-invicta", "rim-with-wheelbase", "moza-es", "simagic-gt-neo", "fanatec-bmw-m4-gt3",
  "cube-formula-pro", "ascher-f28-sc", "logitech-g923-pedals", "thrustmaster-t-lcm", "fanatec-cs-v3",
  "moza-crp", "heusinkveld-sprint", "asetek-forte", "simucube-activepedal", "logitech-df-shifter",
  "thrustmaster-th8a", "fanatec-sq-v15", "simagic-ds-8x", "heusinkveld-sequential", "thrustmaster-tss",
  "fanatec-cs-handbrake", "moza-hbp", "heusinkveld-handbrake", "own-desk", "nlr-wheel-stand-2",
  "gt-omega-apex", "trak-racer-fs3", "playseat-trophy", "nlr-gttrack", "trak-racer-tr160", "sim-lab-p1x",
];

describe("the catalogue's figures", () => {
  it("keeps every id a saved rig could already hold, in the same slot", () => {
    const first = new Map([
      ["lg-27gp850", "monitors"], ["simucube-2-pro", "wheelbase"], ["moza-es", "rim"], ["moza-crp", "pedals"],
    ]);
    const ids = new Set(RIG_CATALOG.map((p) => p.id));
    for (const id of FIRST_IDS) expect(ids.has(id), id).toBe(true);
    for (const [id, slot] of first) expect(RIG_CATALOG.find((p) => p.id === id)?.slot, id).toBe(slot);
  });

  it("is a real list now: dozens of bases, rims, pedals and screens", () => {
    const count = (slot: string) => RIG_CATALOG.filter((p) => p.slot === slot).length;
    expect(count("wheelbase")).toBeGreaterThanOrEqual(45);
    expect(count("rim")).toBeGreaterThanOrEqual(50);
    expect(count("pedals")).toBeGreaterThanOrEqual(30);
    expect(count("monitors")).toBeGreaterThanOrEqual(30);
  });

  it("gives each product the figures its slot is drawn and worked out from", () => {
    for (const p of RIG_CATALOG) {
      if (p.slot === "wheelbase") expect(p.base, p.id).toBeDefined();
      if (p.slot === "rim" && p.id !== "rim-with-wheelbase") expect(p.rim, p.id).toBeDefined();
      if (p.slot === "pedals") expect(p.pedals, p.id).toBeDefined();
      if (p.slot === "monitors") expect(p.monitor, p.id).toBeDefined();
    }
  });

  it("names a source for every figure, or marks the product unchecked", () => {
    for (const p of RIG_CATALOG) {
      const figures = p.base || p.rim || p.pedals || p.monitor;
      if (!figures || p.generic) continue;
      expect((p.src?.length ?? 0) > 0 || p.unchecked === true, p.id).toBe(true);
      for (const s of p.src ?? []) expect(RIG_SOURCES[s], `${p.id} ${s}`).toBeTruthy();
    }
  });

  it("holds figures in a range real hardware has, or none at all", () => {
    for (const p of RIG_CATALOG) {
      const t = p.base?.torqueNm;
      if (t != null) expect(t >= 1 && t <= 60, `${p.id} ${t} Nm`).toBe(true);
      const d = p.rim?.diameterMm;
      if (d != null) expect(d >= 250 && d <= 380, `${p.id} ${d} mm`).toBe(true);
      const kg = p.pedals?.brakeKg;
      if (kg != null) expect(kg >= 20 && kg <= 250, `${p.id} ${kg} kg`).toBe(true);
      const m = p.monitor;
      if (m) {
        expect(m.diagonalIn >= 20 && m.diagonalIn <= 80, p.id).toBe(true);
        expect(m.aspect[0] > m.aspect[1], p.id).toBe(true);
        if (m.refreshHz != null) expect(m.refreshHz >= 60 && m.refreshHz <= 500, p.id).toBe(true);
        if (m.curveR != null) expect(m.curveR >= 700 && m.curveR <= 4000, p.id).toBe(true);
        if (m.res) expect(Math.abs(m.res[0] / m.res[1] - m.aspect[0] / m.aspect[1]) < 0.12, p.id).toBe(true);
      }
    }
  });

  it("writes each product's line from its figures, leaving out what is not known", () => {
    const line = specLine({
      id: "x", slot: "pedals", make: "M", model: "P",
      pedals: { count: 3, brake: "load cell", brakeKg: 90, brakeKgAt: "sensor" },
    });
    expect(line).toBe("3 pedals · load cell brake · 90 kg sensor");
    expect(specLine({ id: "y", slot: "rim", make: "M", model: "R", rim: { shape: null, diameterMm: 300, display: null } })).toBe("300 mm");
    expect(specLine({
      id: "z", slot: "monitors", make: "M", model: "S",
      monitor: { diagonalIn: 34, aspect: [21, 9], res: null, refreshHz: null, curveR: 1800, panel: null },
    })).toBe("34″ 21:9 · 1800R");
  });

  it("finds a product by every word of a search, in any order", () => {
    const bases = productsFor("wheelbase", "cockpit");
    const hits = searchProducts(bases, "moza ultra");
    expect(hits.length).toBeGreaterThan(0);
    for (const p of hits) expect(`${p.make} ${p.model}`.toLowerCase()).toMatch(/moza.*ultra/);
    expect(searchProducts(bases, "").length).toBe(bases.length);
    expect(searchProducts(bases, "nm direct 25").every((p) => p.base?.torqueNm === 25)).toBe(true);
  });
});

describe("the catalogue", () => {
  it("gives every product an id of its own", () => {
    const ids = RIG_CATALOG.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never uses the word that means an empty slot as an id", () => {
    expect(RIG_CATALOG.map((p) => p.id)).not.toContain(RIG_NONE);
  });

  it("puts every product in a slot that exists, with a name and a line about it", () => {
    const slots = new Set<string>(RIG_SLOTS.map((s) => s.key));
    for (const p of RIG_CATALOG) {
      expect(slots.has(p.slot), p.id).toBe(true);
      expect(p.model.trim(), p.id).not.toBe("");
      expect(p.kind.trim(), p.id).not.toBe("");
    }
  });

  it("has something to pick for every slot in every layout", () => {
    for (const l of RIG_LAYOUTS) {
      for (const s of RIG_SLOTS) {
        expect(productsFor(s.key, l.key).length, `${s.label} on ${l.label}`).toBeGreaterThan(0);
      }
    }
  });

  it("ties every frame to a layout, and nothing else", () => {
    const layouts = new Set<string>(RIG_LAYOUTS.map((l) => l.key));
    for (const p of RIG_CATALOG) {
      if (p.slot === "frame") {
        expect(p.layouts?.length, p.id).toBeGreaterThan(0);
        for (const l of p.layouts ?? []) expect(layouts.has(l), p.id).toBe(true);
      } else {
        expect(p.layouts, p.id).toBeUndefined();
      }
    }
  });

  it("uses ids a saved rig will keep", () => {
    // parseRigPrefs drops an id that is too long, so one of those could be
    // picked and then be gone after a reload.
    for (const p of RIG_CATALOG) {
      const saved = parseRigPrefs(JSON.stringify({ parts: { [p.slot]: p.id } }));
      expect(saved.parts[p.slot], p.id).toBe(p.id);
    }
  });

  it("names a product with its make when it has one", () => {
    expect(productName({ id: "a", slot: "rim", make: "Maker", model: "Model", kind: "k" })).toBe("Maker Model");
    expect(productName({ id: "b", slot: "rim", make: "", model: "Just this", kind: "k" })).toBe("Just this");
  });
});

describe("rigChoice", () => {
  const wheelbase = productsFor("wheelbase", "desk")[0];
  const cockpitFrame = productsFor("frame", "cockpit")[0];

  it("is unset while nothing has been said", () => {
    for (const s of RIG_SLOTS) expect(rigChoice(s.key, "cockpit", null).state, s.label).toBe("unset");
  });

  it("finds a product that was picked for the slot", () => {
    expect(rigChoice("wheelbase", "desk", wheelbase.id)).toEqual({ state: "product", product: wheelbase });
  });

  it("takes an empty slot at its word only where a rig can do without the part", () => {
    for (const key of optional) expect(rigChoice(key, "desk", RIG_NONE).state, key).toBe("none");
    for (const key of required) expect(rigChoice(key, "desk", RIG_NONE).state, key).toBe("unset");
  });

  it("reads an id it does not know as nothing said, not as a product", () => {
    expect(rigChoice("pedals", "stand", "left-over-from-another-catalogue").state).toBe("unset");
  });

  it("does not put one slot's product in another", () => {
    expect(rigChoice("pedals", "desk", wheelbase.id).state).toBe("unset");
  });

  it("does not show a cockpit as the frame of a desk rig", () => {
    expect(rigChoice("frame", "cockpit", cockpitFrame.id).state).toBe("product");
    expect(rigChoice("frame", "desk", cockpitFrame.id).state).toBe("unset");
  });
});
