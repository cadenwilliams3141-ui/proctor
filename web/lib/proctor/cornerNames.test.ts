import { describe, expect, it } from "vitest";

import {
  cleanName,
  cornerLabel,
  cornerName,
  loopLengthM,
  MAX_NAME,
  nameCorners,
  samePlace,
  seedFor,
  turnNumberIn,
} from "@/lib/proctor/cornerNames";
import { SEEDS, type SeedTrack } from "@/lib/proctor/cornerSeeds";
import type { Corner } from "@/lib/proctor/types";

const corner = (id: number, apex_pct: number, dir: Corner["dir"]): Corner =>
  ({ id, apex_pct, dir, radius_m: 50 }) as Corner;

const seed: SeedTrack = {
  names: ["test ring"],
  lengthM: 4000,
  corners: [
    { pct: 0.1, dir: "right", num: "1", name: "Hairpin" },
    { pct: 0.3, dir: "left", num: "3" },
    { pct: 0.6, span: [0.55, 0.65], dir: "right", num: "6", name: "Carousel" },
    { pct: 0.8, dir: "left", name: "Kink" },
  ],
  sources: [],
};

describe("seedFor", () => {
  it("needs the name and the lap length to agree", () => {
    const mugello = SEEDS.find((s) => s.names.includes("mugello circuit"))!;
    expect(mugello).toBeTruthy();
    expect(seedFor("Mugello Circuit", 5245)).toBe(mugello);
    expect(seedFor("  MUGELLO CIRCUIT ", 5100)).toBe(mugello);
    // A different layout under the same name is not seeded.
    expect(seedFor("Mugello Circuit", 4000)).toBeNull();
    expect(seedFor("Nowhere Raceway", 5200)).toBeNull();
    expect(seedFor(null, 5200)).toBeNull();
    expect(seedFor("Mugello Circuit", null)).toBeNull();
  });

  it("every seed corner sits on the lap and turns a known way", () => {
    for (const s of SEEDS) {
      expect(s.sources.length).toBeGreaterThan(0);
      for (const c of s.corners) {
        expect(c.pct).toBeGreaterThanOrEqual(0);
        expect(c.pct).toBeLessThan(1);
        expect(c.num || c.name).toBeTruthy();
        if (c.span) expect(c.span[0]).toBeLessThan(c.span[1]);
      }
    }
  });
});

describe("Road Atlanta", () => {
  it("names both sessions' corners alike, T1 wherever its slowest point falls", () => {
    // Apexes and directions the parser finds on the best laps of sessions 32
    // and 43 since 2026-12-15, when T1 stopped vanishing into T3.
    const ra = seedFor("Road Atlanta", 4057)!;
    expect(ra).toBeTruthy();
    const found = [
      [0.1045, 0.2045, 0.3495, 0.4815, 0.5255, 0.8595],
      [0.1085, 0.2035, 0.3495, 0.4835, 0.5255, 0.8605],
    ];
    const dirs: Corner["dir"][] = ["right", "right", "left", "right", "right", "left"];
    for (const apexes of found) {
      const named = nameCorners(
        apexes.map((a, i) => corner(i + 1, a, dirs[i])),
        { seed: ra, saved: [] },
      );
      expect(named.map(cornerLabel)).toEqual(["T1", "T3", "T6", "C4", "T7", "T10a"]);
    }
  });
});

describe("turnNumberIn / cleanName", () => {
  it("reads typed turn numbers", () => {
    expect(turnNumberIn("7")).toBe("7");
    expect(turnNumberIn("T7")).toBe("7");
    expect(turnNumberIn("turn 10A")).toBe("10a");
    expect(turnNumberIn("Turn 7 hairpin")).toBeNull();
    expect(turnNumberIn("Esses")).toBeNull();
  });

  it("keeps names to one tidy line", () => {
    expect(cleanName("  The\n  Esses\t ")).toBe("The Esses");
    expect(cleanName("A‮B​C")).toBe("A B C");
    expect(cleanName(42)).toBe("");
    expect(cleanName("x".repeat(100))).toHaveLength(MAX_NAME);
  });
});

describe("nameCorners", () => {
  it("names from the seed only where place and direction agree", () => {
    const out = nameCorners(
      [corner(1, 0.105, "right"), corner(2, 0.3, "right"), corner(3, 0.62, "right"), corner(4, 0.95, "left")],
      { seed, saved: [] },
    );
    // Unnumbered corners on a seeded layout are C, so as not to read as turns.
    expect(out.map(cornerLabel)).toEqual(["T1", "C2", "T6", "C4"]);
    expect(out.map((c) => c.name)).toEqual(["Hairpin", null, "Carousel", null]);
    expect(out.map((c) => c.name_source)).toEqual(["seed", null, "seed", null]);
    // Turning the wrong way, the seeded T3 is not this corner.
    expect(cornerName(out[1])).toBe("C2");
  });

  it("never lets the parser's number pass for the circuit's", () => {
    // Detected corner 3 is not the circuit's Turn 3, which sits elsewhere.
    const out = nameCorners([corner(1, 0.1, "right"), corner(2, 0.3, "left"), corner(3, 0.45, "left")], {
      seed,
      saved: [],
    });
    expect(out.map(cornerLabel)).toEqual(["T1", "T3", "C3"]);
    expect(out[1].name).toBe("Turn 3");
  });

  it("the driver's name beats the seed, and a typed number becomes the label", () => {
    const out = nameCorners([corner(1, 0.1, "right"), corner(2, 0.45, "left")], {
      seed,
      saved: [
        { apex_pct: 0.104, dir: "right", name: "La Source" },
        { apex_pct: 0.447, dir: null, name: "t4" },
      ],
    });
    expect(out[0]).toMatchObject({ label: "T1", name: "La Source", name_source: "driver" });
    expect(out[1]).toMatchObject({ label: "T4", name: "Turn 4", name_source: "driver" });
  });

  it("a typed turn number moves the parser's numbers out of its way", () => {
    const out = nameCorners([corner(1, 0.1, "right"), corner(4, 0.4, "left")], {
      seed: null,
      saved: [{ apex_pct: 0.1, dir: "right", name: "4" }],
    });
    expect(out.map(cornerLabel)).toEqual(["T4", "C4"]);
  });

  it("ignores a saved name too far away or for a corner turning the other way", () => {
    const out = nameCorners([corner(1, 0.5, "left")], {
      seed: null,
      saved: [
        { apex_pct: 0.53, dir: "left", name: "Too far" },
        { apex_pct: 0.5, dir: "right", name: "Wrong way" },
      ],
    });
    expect(out[0].name).toBeNull();
    expect(cornerLabel(out[0])).toBe("T1");
  });

  it("merges corners given one name into a and b, in lap order", () => {
    const out = nameCorners([corner(1, 0.2, "left"), corner(2, 0.25, "right"), corner(3, 0.7, "left")], {
      seed: null,
      saved: [
        { apex_pct: 0.25, dir: "right", name: "Esses" },
        { apex_pct: 0.2, dir: "left", name: "esses" },
      ],
    });
    expect(out.map((c) => c.name)).toEqual(["esses a", "Esses b", null]);
    expect(out.map((c) => c.name_base)).toEqual(["esses", "Esses", undefined]);
    // Parser numbers are unique already, so their labels stay as they are.
    expect(out.map(cornerLabel)).toEqual(["T1", "T2", "T3"]);
  });

  it("keeps different turn numbers apart under one name", () => {
    const out = nameCorners([corner(1, 0.105, "right"), corner(2, 0.3, "left")], {
      seed,
      saved: [{ apex_pct: 0.3, dir: "left", name: "Hairpin" }],
    });
    expect(out.map(cornerLabel)).toEqual(["T1", "T3"]);
    expect(out.map((c) => c.name)).toEqual(["Hairpin a", "Hairpin b"]);
  });

  it("splits a shared turn number like the circuit would", () => {
    const out = nameCorners([corner(1, 0.2, "left"), corner(2, 0.25, "right")], {
      seed: null,
      saved: [
        { apex_pct: 0.2, dir: "left", name: "10" },
        { apex_pct: 0.25, dir: "right", name: "Turn 10" },
      ],
    });
    expect(out.map(cornerLabel)).toEqual(["T10a", "T10b"]);
    expect(out.map((c) => c.name)).toEqual(["Turn 10a", "Turn 10b"]);
  });

  it("matches across the start line", () => {
    expect(samePlace(0.998, 0.004)).toBe(true);
    const out = nameCorners([corner(1, 0.998, "right")], {
      seed: null,
      saved: [{ apex_pct: 0.003, dir: "right", name: "Last Corner" }],
    });
    expect(out[0].name).toBe("Last Corner");
  });
});

describe("loopLengthM", () => {
  it("measures a closed loop and skips gaps", () => {
    expect(loopLengthM([0, 3, 3, 0], [0, 0, 4, 4])).toBeCloseTo(14);
    expect(loopLengthM([0, NaN, 3], [0, 0, 0])).toBeCloseTo(3);
  });
});
