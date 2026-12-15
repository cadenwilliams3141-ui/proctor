import { describe, expect, it } from "vitest";

import { surfaceCodes } from "./queries";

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
