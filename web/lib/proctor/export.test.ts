/* Export to send: the CSV holds the card's own readings in plain units, an
 * absent reading is an empty field (never zero), fields are quoted and kept
 * from being read as formulas, and the file is named for what is in it. */

import { describe, expect, it } from "vitest";

import { buildCard } from "./card";
import { cornerExport, cornersCsv, csvField, exportFileName, sectorsCsv, toCsv } from "./export";
import { sectorTable } from "./sectors";
import type { Corner, Lap, Trace } from "./types";

const N = 1000;
const LAT0 = 45;
const SX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
const corner: Corner = { id: 1, start_pct: 0.42, apex_pct: 0.5, end_pct: 0.6, radius_m: 40, dir: "left", name: "Hairpin" };

function lap(n: number, brakeOn: number, vMin: number): Trace {
  const speed: number[] = [];
  const throttle: number[] = [];
  const brake: number[] = [];
  for (let i = 0; i < N; i++) {
    const p = i / N;
    let v = 60;
    if (p >= brakeOn && p <= 0.5) v = 60 - ((60 - vMin) * (p - brakeOn)) / (0.5 - brakeOn);
    else if (p > 0.5 && p <= 0.56) v = vMin + ((60 - vMin) * (p - 0.5)) / 0.06;
    speed.push(v);
    brake.push(p >= brakeOn && p < 0.48 ? 1 : 0);
    throttle.push(p < brakeOn ? 1 : p < 0.51 ? 0 : p < 0.56 ? 0.6 : 1);
  }
  const zeros = new Array(N).fill(0);
  return {
    lap_number: n,
    lap_time_s: speed.reduce((t, v) => t + 3 / v, 0),
    grid_pct: speed.map((_, i) => (i + 0.5) / N),
    speed,
    throttle,
    brake,
    brake_raw: brake,
    steer: zeros,
    gear: new Array(N).fill(3),
    rpm: new Array(N).fill(7000),
    lat_accel: zeros,
    long_accel: zeros,
    lat_gps: new Array(N).fill(LAT0),
    lon_gps: speed.map((_, i) => 140 + (i * 3) / SX),
    abs_active: null,
  } as unknown as Trace;
}

const a = lap(1, 0.44, 30);
const b = lap(2, 0.43, 27);
const card = buildCard({
  corners: [corner],
  a,
  b,
  clean: [a, b],
  events: [],
  trackLengthKm: 3,
  who: { sentence: "Your best lap", mid: "your best lap", short: "best" } as never,
});

describe("cornerExport", () => {
  it("carries the card's own readings, in km/h and metres", () => {
    const [r] = cornerExport(card);
    const read = card.corners[0];
    expect(r.corner).toBe("Hairpin");
    expect(r.total).toBeCloseTo(read.braking + read.mid + read.exit, 12);
    expect(r.slowA).toBeCloseTo(read.minSpeedA * 3.6, 9);
    expect(r.brakeB).toBe(read.brakeAtB);
    expect(r.total).toBeGreaterThan(0);
  });
});

describe("cornersCsv", () => {
  it("has a header with units and one row per corner", () => {
    const lines = cornersCsv(cornerExport(card)).trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0].split(",")[0]).toBe("Corner");
    expect(lines[0]).toContain("Time B vs A (s)");
    expect(lines[0]).toContain("Slowest A (km/h)");
    expect(lines[1].startsWith("Hairpin,")).toBe(true);
  });

  it("leaves a reading a lap does not have empty, never zero", () => {
    const [r] = cornerExport(card);
    // Both laps braked, so neither lifted: the lift columns are empty.
    expect(r.liftA).toBeNull();
    const cells = cornersCsv([r]).trim().split("\r\n")[1].split(",");
    const head = cornersCsv([r]).split("\r\n")[0].split(",");
    expect(cells[head.indexOf("Lifts at A (m)")]).toBe("");
  });
});

describe("csvField", () => {
  it("quotes what needs quoting and keeps text from running as a formula", () => {
    expect(csvField("T1, the hairpin")).toBe('"T1, the hairpin"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvField("-x")).toBe("'-x");
    expect(csvField("-0.125")).toBe("-0.125");
    expect(csvField(null)).toBe("");
    expect(toCsv([["a", 1], [null, "b"]])).toBe("a,1\r\n,b\r\n");
  });
});

describe("sectorsCsv", () => {
  it("lists each lap's sectors, marks clean laps, and ends with the clean bests", () => {
    const laps: Lap[] = [a, b].map((t) => ({
      lap_number: t.lap_number,
      lap_time_s: t.lap_time_s,
      is_valid: true,
      is_out_lap: false,
      incident_delta: 0,
      is_anomalous: false,
    }));
    const t = sectorTable(laps, { 1: a, 2: b }, { starts: [0, 0.5], source: "iracing" });
    const lines = sectorsCsv(t).trim().split("\r\n");
    expect(lines[0]).toBe("Lap,Clean,S1 (s),S2 (s),Lap time (s)");
    expect(lines[1].startsWith("1,yes,")).toBe(true);
    expect(lines[3].startsWith("Best clean,,")).toBe(true);
  });
});

describe("exportFileName", () => {
  it("names the track, the day and the two laps", () => {
    expect(
      exportFileName({
        track: "Long Beach Street Circuit",
        recordedAt: "2026-01-26T13:42:30Z",
        lapA: "your best lap",
        lapB: 12,
        what: "corners",
        ext: "csv",
      }),
    ).toBe("proctor_long-beach-street-circuit_2026-01-26_your-best-lap-vs-lap-12_corners.csv");
    expect(exportFileName({ track: null, recordedAt: null, lapA: "lap 4", lapB: 9, what: "sectors", ext: "csv" })).toBe(
      "proctor_lap-4-vs-lap-9_sectors.csv",
    );
  });
});
