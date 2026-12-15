import { describe, expect, it } from "vitest";

import {
  dayLabel,
  gridProblem,
  labelProblem,
  optionKey,
  optionWhere,
  pickAfterUpload,
  pickedOffList,
  whoForAgainst,
  whoForLap,
} from "@/lib/proctor/against";
import type { AgainstOption, Trace } from "@/lib/proctor/types";

describe("whoForLap", () => {
  it("names the best lap as the driver's best", () => {
    expect(whoForLap(6, 6)).toMatchObject({ kind: "best", short: "lap 6", sentence: "Your best lap", line: "your best line" });
  });
  it("names any other lap by number", () => {
    expect(whoForLap(7, 6)).toMatchObject({ kind: "lap", sentence: "Lap 7", mid: "lap 7", line: "lap 7's line" });
  });
});

describe("whoForAgainst", () => {
  it("names a reference by the typed label, never as the driver's", () => {
    const w = whoForAgainst({ kind: "reference", label: "Alex", recorded_at: null });
    expect(w).toMatchObject({ kind: "reference", short: "Alex", sentence: "Alex's lap", mid: "Alex's lap", line: "Alex's line" });
    expect(JSON.stringify(w)).not.toMatch(/your/i);
  });
  it("falls back to a neutral name when the label is blank", () => {
    expect(whoForAgainst({ kind: "reference", label: "  ", recorded_at: null }).sentence).toBe("Reference's lap");
  });
  it("names the driver's own best elsewhere by its day", () => {
    const w = whoForAgainst({ kind: "own", label: null, recorded_at: "2026-07-16T21:19:03.000Z" });
    expect(w).toMatchObject({ kind: "own-elsewhere", short: "your best, 16 Jul", sentence: "Your best lap on 16 Jul" });
  });
  it("says 'another session' when the day is unknown", () => {
    expect(whoForAgainst({ kind: "own", label: null, recorded_at: null }).mid).toBe("your best lap from another session");
  });
});

describe("dayLabel", () => {
  it("reads the rig's clock in UTC so the day never shifts", () => {
    expect(dayLabel("2026-01-26T23:42:30.000Z")).toBe("26 Jan");
    expect(dayLabel("not a date")).toBeNull();
    expect(dayLabel(null)).toBeNull();
  });
});

describe("gridProblem / optionKey", () => {
  const t = (n: number) => ({ speed: new Array(n).fill(1), lat_gps: new Array(n).fill(1) }) as unknown as Trace;
  it("accepts a lap on the same grid", () => expect(gridProblem(t(1000), 1000)).toBeNull());
  it("refuses a lap on another grid, saying why", () => expect(gridProblem(t(500), 1000)).toMatch(/500-sample grid/));
  it("keys an option by session and lap", () => expect(optionKey({ session_id: "43", lap_number: 22 })).toBe("43:22"));
});

describe("pickAfterUpload", () => {
  const o = (session_id: string, lap_time_s: number, ingest_file_id: number | null): AgainstOption => ({
    kind: "reference",
    session_id,
    lap_number: 3,
    lap_time_s,
    label: "Alex",
    recorded_at: null,
    session_type: null,
    ingest_file_id,
  });
  it("picks the quickest lap that upload produced, not a quicker one from elsewhere", () => {
    const opts = [o("1", 90.1, 7), o("2", 89.0, 8), o("3", 89.5, 8), o("4", 88.0, 9)];
    expect(pickAfterUpload(opts, 8)?.session_id).toBe("2");
  });
  it("is null when the upload left nothing comparable", () => expect(pickAfterUpload([o("1", 90, 7)], 8)).toBeNull());
});

describe("labelProblem / optionWhere", () => {
  it("refuses a blank name before the upload starts", () => expect(labelProblem("   ")).toMatch(/whose lap/));
  it("accepts a name with stray spaces", () => expect(labelProblem("  Alex  ")).toBeNull());
  it("refuses a name past the limit", () => expect(labelProblem("x".repeat(25))).toMatch(/24 characters/));
  it("says where a lap came from, leaving out what the file did not record", () => {
    expect(optionWhere({ session_type: "Race", recorded_at: "2026-07-16T21:19:03Z" })).toBe("Race, 16 Jul");
    expect(optionWhere({ session_type: null, recorded_at: null })).toBe("");
  });
});

describe("pickedOffList", () => {
  const own = (session_id: string, lap_number: number): AgainstOption => ({
    kind: "own",
    session_id,
    lap_number,
    lap_time_s: 88,
    label: null,
    recorded_at: "2026-07-16T21:19:03Z",
    session_type: "Practice",
    ingest_file_id: null,
  });
  // The list offers only the quickest of the driver's other sessions; the
  // corner history can pick any of them.
  const list = [own("32", 7)];

  it("returns a lap in slot A that the list does not hold, so the list never hides it", () => {
    expect(pickedOffList(own("41", 9), list)?.session_id).toBe("41");
  });
  it("is null for a lap the list already shows", () => expect(pickedOffList(own("32", 7), list)).toBeNull());
  it("is null with nothing picked from outside the session", () => expect(pickedOffList(null, list)).toBeNull());
  it("is null for the ideal lap, which the list shows on its own row", () => {
    expect(pickedOffList({ ...own("ideal", 0), kind: "ideal" }, list)).toBeNull();
  });
  it("waits for the list rather than show a lap twice", () => expect(pickedOffList(own("41", 9), null)).toBeNull());
});
