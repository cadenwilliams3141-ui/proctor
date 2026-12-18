import { describe, expect, it } from "vitest";

import {
  EXAMPLES,
  FormulaError,
  MAX_CHANNELS,
  evaluate,
  isYesNo,
  parseFormula,
  readStoredChannels,
  variablesIn,
} from "./mathChannels";
import type { Trace } from "./types";

const n = 5;
const z = () => new Array<number>(n).fill(0);

function trace(over: Partial<Trace> = {}): Trace {
  return {
    lap_number: 1,
    lap_time_s: 90,
    grid_pct: Array.from({ length: n }, (_, i) => (i + 0.5) / n),
    speed: [10, 20, 30, 40, 50], // m/s: 36, 72, 108, 144, 180 km/h
    throttle: [0, 0.02, 0.5, 1, 1],
    brake: [0.8, 0.01, 0, 0, 0],
    brake_raw: [0.9, 0.02, 0, 0, 0],
    steer: z(),
    gear: [2, 3, 4, 5, 6],
    rpm: z(),
    lat_accel: [0, 9.80665, -19.6133, 0, 0],
    long_accel: z(),
    lat_gps: z(),
    lon_gps: z(),
    abs_active: null,
    ...over,
  };
}

/** A constant formula's value at one point (no channels read). */
const value = (src: string) => evaluate(parseFormula(src), trace()).values[0];

describe("parseFormula", () => {
  it("follows the usual precedence", () => {
    expect(value("1 + 2 * 3")).toBe(7);
    expect(value("(1 + 2) * 3")).toBe(9);
    expect(value("2 ^ 3 ^ 2")).toBe(512); // right-associative
    expect(value("-2 ^ 2")).toBe(-4); // the power binds tighter than the minus
    expect(value("10 - 4 - 3")).toBe(3); // left-associative
    expect(value("8 / 4 / 2")).toBe(1);
  });

  it("reads comparisons and the words and/or/not", () => {
    expect(value("1 < 2 and 3 > 2")).toBe(1);
    expect(value("1 > 2 or 3 < 2")).toBe(0);
    expect(value("not 0")).toBe(1);
    expect(value("!(2 == 2)")).toBe(0);
    expect(value("1 + 1 == 2 && 3 != 4")).toBe(1);
    // or is looser than and
    expect(value("1 or 0 and 0")).toBe(1);
  });

  it("runs its functions", () => {
    expect(value("abs(-3)")).toBe(3);
    expect(value("sqrt(16)")).toBe(4);
    expect(value("round(2.6)")).toBe(3);
    expect(value("min(4, 2, 9)")).toBe(2);
    expect(value("max(4, 2, 9)")).toBe(9);
    expect(value("clamp(12, 0, 10)")).toBe(10);
    expect(value("if(1 > 0, 5, 6)")).toBe(5);
    expect(value("if(0, 5, 6)")).toBe(6);
  });

  it("says where a formula goes wrong", () => {
    const fails = (src: string) => {
      try {
        parseFormula(src);
      } catch (e) {
        expect(e).toBeInstanceOf(FormulaError);
        return { message: (e as FormulaError).message, at: (e as FormulaError).at };
      }
      throw new Error(`expected ${src} to fail`);
    };
    expect(fails("speed +")).toEqual({ message: "the formula ends too soon", at: 7 });
    expect(fails("sped * 2").message).toBe("no channel called sped");
    expect(fails("sped * 2").at).toBe(0);
    expect(fails("foo(1)").message).toBe("no function called foo");
    expect(fails("min(1)").message).toBe("min takes 2 to 8 values");
    expect(fails("abs(1, 2)").message).toBe("abs takes 1 value");
    expect(fails("(1 + 2").message).toBe("expected a closing bracket");
    expect(fails("1 2").message).toBe('"2" cannot go here');
    expect(fails("speed; 1").message).toBe('";" is not part of a formula');
    expect(fails("x".repeat(401)).message).toMatch(/400/);
    expect(fails("(".repeat(41) + "1" + ")".repeat(41)).message).toMatch(/brackets/);
  });

  it("never evaluates code: names outside the lists are refused", () => {
    for (const name of ["constructor", "__proto__", "valueOf", "hasOwnProperty"]) {
      expect(() => parseFormula(name)).toThrow(`no channel called ${name}`);
    }
    for (const fn of ["toString", "constructor", "alert", "eval"]) {
      expect(() => parseFormula(`${fn}(1)`)).toThrow(`no function called ${fn}`);
    }
  });
});

describe("evaluate", () => {
  it("works in the units the pages show", () => {
    const t = trace();
    expect(evaluate(parseFormula("speed"), t).values).toEqual([36, 72, 108, 144, 180]);
    expect(evaluate(parseFormula("throttle"), t).values).toEqual([0, 2, 50, 100, 100]);
    // pedal is the pre-ABS pressure when the file has it
    expect(evaluate(parseFormula("pedal"), t).values[0]).toBeCloseTo(90, 9);
    expect(evaluate(parseFormula("brake"), t).values[0]).toBeCloseTo(80, 9);
    expect(evaluate(parseFormula("lat_g"), t).values.slice(0, 3)).toEqual([0, 1, -2]);
    expect(evaluate(parseFormula("dist"), t).values[0]).toBeCloseTo(10, 9);
  });

  it("works the examples out point by point", () => {
    const t = trace();
    const coast = evaluate(parseFormula(EXAMPLES[0].formula), t).values;
    expect(coast).toEqual([0, 1, 0, 0, 0]); // only point 1 has both pedals under 5%
    const overlap = evaluate(parseFormula(EXAMPLES[1].formula), t).values;
    expect(overlap[0]).toBe(0);
    expect(overlap[1]).toBeCloseTo(2, 9);
    const trail = evaluate(parseFormula(EXAMPLES[2].formula), t).values;
    expect(trail).toEqual([0, 0, 0, 0, 0]); // no cornering where the pedal is down
  });

  it("reads wheel slip in percent and ride height in millimetres, a gap as missing", () => {
    const t = trace({ slip_front: [0, -0.4, null, 0.1, 0], ride_front: [0.06, 0.055, 0.05, null, 0.06] });
    const slip = evaluate(parseFormula("slip_front"), t).values;
    expect(slip[1]).toBeCloseTo(-40, 9);
    expect(Number.isNaN(slip[2])).toBe(true);
    expect(evaluate(parseFormula("ride_front"), t).values[1]).toBeCloseTo(55, 9);
    // A lap read before slip was kept: missing everywhere, and said so.
    expect(evaluate(parseFormula("slip_rear < -10"), t).missing).toEqual(["slip_rear"]);
  });

  it("keeps a missing channel missing, never 0", () => {
    const t = trace(); // abs_active null: this car has no ABS channel
    const r = evaluate(parseFormula("abs + 1"), t);
    expect(r.missing).toEqual(["abs"]);
    expect(r.values.every(Number.isNaN)).toBe(true);
  });

  it("carries a gap through every operation", () => {
    const t = trace({ speed: [10, NaN, 30, 40, 50] });
    for (const f of ["speed * 0", "speed > 0", "not speed", "min(speed, 1)", "max(speed, 1)", "if(speed, 1, 2)", "speed or 1", "abs(speed)"]) {
      expect(Number.isNaN(evaluate(parseFormula(f), t).values[1])).toBe(true);
    }
    expect(evaluate(parseFormula("speed * 0"), t).values[0]).toBe(0);
  });

  it("answers missing for a division by zero or an impossible root", () => {
    expect(Number.isNaN(value("1 / 0"))).toBe(true);
    expect(Number.isNaN(value("sqrt(-1)"))).toBe(true);
    expect(Number.isNaN(value("10 ^ 999"))).toBe(true);
  });

  it("lists the channels a formula reads", () => {
    expect([...variablesIn(parseFormula("if(pedal > 5, abs(lat_g), speed)"))].sort()).toEqual(["lat_g", "pedal", "speed"]);
  });
});

describe("isYesNo", () => {
  it("is a flag only when the outermost operation answers yes or no", () => {
    expect(isYesNo(parseFormula("throttle < 5 and pedal < 5"))).toBe(true);
    expect(isYesNo(parseFormula("not (speed > 100)"))).toBe(true);
    expect(isYesNo(parseFormula("(speed > 100) * 2"))).toBe(false);
    expect(isYesNo(parseFormula("min(throttle, pedal)"))).toBe(false);
  });
});

describe("readStoredChannels", () => {
  it("keeps what still reads and drops the rest", () => {
    const got = readStoredChannels([
      { id: "a", name: "Coasting", formula: "throttle < 5", unit: "" },
      { id: "b", name: "Broken", formula: "throttle <", unit: "" },
      { id: "c", name: 7, formula: "speed" },
      null,
      "x",
      { id: "d", name: "x".repeat(80), formula: "speed", unit: "km/h-and-more" },
    ]);
    expect(got.map((c) => c.id)).toEqual(["a", "d"]);
    expect(got[1].name).toHaveLength(40);
    expect(got[1].unit).toHaveLength(8);
  });

  it("keeps at most the limit, and nothing from a value that is not a list", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, name: `c${i}`, formula: "speed", unit: "" }));
    expect(readStoredChannels(many)).toHaveLength(MAX_CHANNELS);
    expect(readStoredChannels({ id: "a" })).toEqual([]);
    expect(readStoredChannels(null)).toEqual([]);
  });
});
