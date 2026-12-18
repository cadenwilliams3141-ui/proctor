import { describe, expect, it } from "vitest";

import { isLinked, isNavigation, readAddress, writeAddress, type Address } from "./address";

const read = (s: string) => readAddress(new URLSearchParams(s));
const PLAIN: Address = { screen: "lap", page: "overview", tab: "braking", session: null, a: null, b: null, vs: null };

describe("readAddress", () => {
  it("reads a plain visit as the newest session's Lap screen", () => {
    expect(read("")).toEqual(PLAIN);
  });
  it("reads every part of a full link", () => {
    expect(read("screen=lap&page=throttle&tab=grip&session=48&a=3&b=7&vs=41-5")).toEqual({
      screen: "lap",
      page: "throttle",
      tab: "grip",
      session: "48",
      a: 3,
      b: 7,
      vs: { kind: "lap", session: "41", lap: 5 },
    });
    expect(read("session=48&vs=ideal").vs).toEqual({ kind: "ideal" });
  });
  it("drops laps that name no session, so they never land on another session's laps", () => {
    expect(read("a=3&b=7&vs=ideal")).toEqual(PLAIN);
  });
  it("leaves out what is malformed rather than refusing the link", () => {
    expect(read("screen=nope&page=nope&tab=nope&session=99999999999999999999&a=x")).toEqual(PLAIN);
    expect(read("session=48&a=-1&b=99999&vs=41").a).toBeNull();
    expect(read("session=48&b=99999").b).toBeNull();
    expect(read("session=48&vs=41").vs).toBeNull();
  });
  it("keeps old screen names landing somewhere sensible", () => {
    expect(read("screen=hardware").screen).toBe("rig");
    expect(read("screen=upload").screen).toBe("sessions");
  });
});

describe("writeAddress", () => {
  it("writes nothing for a plain visit", () => {
    expect(writeAddress(PLAIN)).toBe("");
  });
  it("writes the page, leaving the overview out", () => {
    expect(writeAddress({ ...PLAIN, page: "braking" })).toBe("?page=braking");
  });
  it("keeps the Analysis page, which has no tab of its own", () => {
    const at: Address = { ...PLAIN, page: "analysis", tab: "grip" };
    expect(writeAddress(at)).toBe("?page=analysis&tab=grip");
    expect(read(writeAddress(at).slice(1))).toEqual(at);
  });
  it("round-trips a full address", () => {
    const full: Address = { screen: "sessions", page: "grip", tab: "line", session: "48", a: 3, b: 7, vs: { kind: "lap", session: "41", lap: 5 } };
    expect(read(writeAddress(full).slice(1))).toEqual(full);
    const ideal: Address = { ...PLAIN, session: "48", vs: { kind: "ideal" } };
    expect(read(writeAddress(ideal).slice(1))).toEqual(ideal);
  });
  it("never writes laps without the session they belong to", () => {
    expect(writeAddress({ ...PLAIN, a: 3, b: 7 })).toBe("");
  });
  it("carries other parameters through", () => {
    expect(writeAddress(PLAIN, [["setup", "1"]])).toBe("?setup=1");
  });
});

describe("isNavigation", () => {
  it("counts a new screen or session as a step back can undo", () => {
    expect(isNavigation(PLAIN, { ...PLAIN, screen: "sessions" })).toBe(true);
    expect(isNavigation(PLAIN, { ...PLAIN, session: "48" })).toBe(true);
  });
  it("counts a new page as a step back can undo, so back returns to the overview", () => {
    expect(isNavigation(PLAIN, { ...PLAIN, page: "braking" })).toBe(true);
    expect(isNavigation({ ...PLAIN, page: "braking" }, PLAIN)).toBe(true);
  });
  it("does not count a new tab or lap", () => {
    expect(isNavigation(PLAIN, { ...PLAIN, tab: "grip" })).toBe(false);
    expect(isNavigation({ ...PLAIN, session: "48" }, { ...PLAIN, session: "48", a: 3 })).toBe(false);
  });
});

describe("isLinked", () => {
  it("is a link once it names a screen, tab or session", () => {
    expect(isLinked(PLAIN)).toBe(false);
    expect(isLinked(read("session=48"))).toBe(true);
    expect(isLinked(read("tab=grip"))).toBe(true);
    expect(isLinked(read("page=line"))).toBe(true);
  });
});
