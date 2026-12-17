import { describe, expect, it } from "vitest";

import { isLapNumber, isSessionId, lapList } from "./ids";

describe("isSessionId", () => {
  it("takes a session number", () => {
    expect(isSessionId("48")).toBe(true);
  });
  it("refuses one too long for a bigint, which Postgres answered with a 500", () => {
    expect(isSessionId("99999999999999999999")).toBe(false);
  });
  it("refuses anything that is not digits", () => {
    for (const s of ["", "abc", "-1", "4.5", " 48", "latest", null, undefined]) expect(isSessionId(s)).toBe(false);
  });
});

describe("isLapNumber", () => {
  it("takes a lap number and refuses one too long for an integer column", () => {
    expect(isLapNumber("12")).toBe(true);
    expect(isLapNumber("99999999999")).toBe(false);
    expect(isLapNumber("-1")).toBe(false);
  });
});

describe("lapList", () => {
  it("reads a comma list", () => {
    expect(lapList("3,7", 4)).toEqual([3, 7]);
    expect(lapList("3, 7", 4)).toEqual([3, 7]);
  });
  it("refuses the whole list when one entry is bad, rather than reading the rest", () => {
    expect(lapList("3,7abc", 4)).toBeNull();
    expect(lapList("3,-1", 4)).toBeNull();
    expect(lapList("3,99999999999", 4)).toBeNull();
  });
  it("refuses none and too many", () => {
    expect(lapList("", 4)).toBeNull();
    expect(lapList(null, 4)).toBeNull();
    expect(lapList("1,2,3,4,5", 4)).toBeNull();
  });
});
