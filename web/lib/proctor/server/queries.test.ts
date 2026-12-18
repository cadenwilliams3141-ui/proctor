import { describe, expect, it } from "vitest";

import { gapped, surfaceCodes } from "./queries";

describe("what was under the car, as read from the database", () => {
  it("keeps one known code per grid point", () => {
    expect(surfaceCodes([1, 1, 2, 3, 4, 0], 6)).toEqual([1, 1, 2, 3, 4, 0]);
    // The driver hands SMALLINT[] over as numbers; strings are read the same.
    expect(surfaceCodes(["1", "3"], 2)).toEqual([1, 3]);
  });

  it("reads nothing at all from a column that is absent, short, long or holds an unknown code", () => {
    expect(surfaceCodes(null, 3)).toBeNull();
    expect(surfaceCodes(undefined, 3)).toBeNull();
    expect(surfaceCodes([1, 1], 3)).toBeNull();
    expect(surfaceCodes([1, 1, 1, 1], 3)).toBeNull();
    expect(surfaceCodes([1, 5, 1], 3)).toBeNull();
    expect(surfaceCodes([1, -1, 1], 3)).toBeNull();
    expect(surfaceCodes([1, 1.5, 1], 3)).toBeNull();
    expect(surfaceCodes([1, null, 1], 3)).toBeNull();
    expect(surfaceCodes([1, "", 1], 3)).toBeNull();
    expect(surfaceCodes([], 0)).toBeNull();
  });
});

describe("gapped", () => {
  it("keeps a missing point missing, never 0", () => {
    expect(gapped([0.1, null, "-0.58000004", "NaN"], 4, 4)).toEqual([0.1, null, -0.58, null]);
  });
  it("reads nothing from a column of the wrong length or no column", () => {
    expect(gapped([0.1, 0.2], 3, 4)).toBeNull();
    expect(gapped(null, 3, 4)).toBeNull();
    expect(gapped([], 0, 4)).toBeNull();
  });
});
