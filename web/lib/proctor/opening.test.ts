import { describe, expect, it } from "vitest";

import { isComplete, leftOutNotes, openingLaps, typicalLap } from "./opening";
import type { Lap } from "./types";

const lap = (n: number, t: number | null, o: Partial<Lap> = {}): Lap => ({
  lap_number: n,
  lap_time_s: t,
  is_valid: true,
  is_out_lap: false,
  incident_delta: 0,
  is_anomalous: false,
  ...o,
});
const flagged = (n: number, t: number, incidents = 1) => lap(n, t, { is_anomalous: true, incident_delta: incidents });
const all = () => true;

describe("a session with clean laps opens on its quickest against its typical clean lap", () => {
  it("the quickest clean lap against the middle clean lap in time order", () => {
    const laps = [lap(0, null, { is_out_lap: true, is_valid: false }), lap(1, 90), lap(2, 88), lap(3, 92), flagged(4, 80)];
    expect(openingLaps(laps, all)).toEqual({ a: 2, b: 1, basis: "clean" });
  });

  it("does not open on a slow outlier: Road Atlanta's lap 3 was 8.4 s off", () => {
    // Session 43's shape (2026-12-18): a slow early clean lap, then a pack of
    // laps within a couple of seconds of the best. It opened on lap 3.
    const laps = [
      lap(3, 88.03),
      lap(4, 84.13),
      lap(5, 82.97),
      lap(6, 80.33),
      lap(17, 79.7),
      lap(21, 80.25),
      lap(22, 79.6),
      lap(24, 79.97),
      lap(25, 80.13),
    ];
    // In time order: 22, 17, 24, 25, 21, 6, 5, 4, 3. The middle of nine is the fifth.
    expect(openingLaps(laps, all)).toEqual({ a: 22, b: 21, basis: "clean" });
  });

  it("with two clean laps, the other one", () => {
    expect(openingLaps([lap(1, 91), lap(2, 89)], all)).toEqual({ a: 2, b: 1, basis: "clean" });
  });

  it("with an even number, the slower of the two middle laps", () => {
    const laps = [lap(1, 90), lap(2, 91), lap(3, 92), lap(4, 93)];
    expect(openingLaps(laps, all)).toEqual({ a: 1, b: 3, basis: "clean" });
  });

  it("a tie in time goes to the earlier lap, whatever order the rows arrive in", () => {
    const laps = [lap(5, 90), lap(2, 90), lap(9, 91)];
    expect(openingLaps(laps, all)).toEqual({ a: 2, b: 5, basis: "clean" });
    expect(typicalLap([lap(9, 91), lap(5, 90), lap(2, 90)])?.lap_number).toBe(5);
  });

  it("typicalLap has nothing to say about no laps, and one lap is its own middle", () => {
    expect(typicalLap([])).toBeNull();
    expect(typicalLap([lap(4, 90)])?.lap_number).toBe(4);
  });
});

describe("a session short of clean laps still opens on its laps", () => {
  // Road America, session 33 (2026-12-17): five complete laps, every one
  // flagged for an off-track. It used to open on "No lap to measure against".
  const roadAmerica = [
    flagged(0, 164.25, 3),
    flagged(1, 116.7),
    flagged(2, 113.27),
    flagged(3, 115.55, 3),
    flagged(4, 112.18, 2),
    flagged(5, 112.47, 2),
    lap(6, 132.6, { is_out_lap: true, is_valid: false }),
    lap(7, 0.017, { is_valid: false }),
    lap(8, null, { is_out_lap: true, is_valid: false }),
  ];
  roadAmerica[0].is_out_lap = true;
  roadAmerica[0].is_valid = false;

  it("with none clean: the two quickest complete laps", () => {
    expect(openingLaps(roadAmerica, all)).toEqual({ a: 4, b: 5, basis: "no-clean" });
  });

  it("with one clean: that lap against the quickest other complete lap, even a quicker one", () => {
    // Navarra, session 45: lap 3 is the one clean lap; lap 2 was quicker but flagged.
    const navarra = [
      lap(0, 0.017, { is_valid: false }),
      flagged(1, 103.4, 2),
      flagged(2, 102.3),
      lap(3, 103.05),
      flagged(4, 110.08, 3),
      lap(5, 97.23, { is_valid: false, is_anomalous: true, incident_delta: 2 }),
    ];
    navarra[1].is_out_lap = true;
    navarra[1].is_valid = false;
    expect(openingLaps(navarra, all)).toEqual({ a: 3, b: 2, basis: "one-clean" });
  });

  it("never opens on a lap whose trace was not stored", () => {
    expect(openingLaps(roadAmerica, (n) => n !== 4)).toEqual({ a: 5, b: 2, basis: "no-clean" });
  });

  it("with one complete lap: that lap, and nothing to compare it with", () => {
    expect(openingLaps([flagged(1, 100), lap(2, null, { is_valid: false })], all)).toEqual({
      a: 1,
      b: null,
      basis: "no-clean",
    });
  });

  it("with no complete lap: nothing to open on", () => {
    // Lime Rock, session 46: one out lap with no time.
    expect(openingLaps([lap(1, null, { is_out_lap: true, is_valid: false })], all)).toEqual({
      a: null,
      b: null,
      basis: "no-clean",
    });
  });
});

describe("complete", () => {
  it("is timed, valid and not an out lap; flagged laps count", () => {
    expect(isComplete(flagged(1, 100))).toBe(true);
    expect(isComplete(lap(1, null))).toBe(false);
    expect(isComplete(lap(1, 100, { is_out_lap: true }))).toBe(false);
    expect(isComplete(lap(1, 100, { is_valid: false }))).toBe(false);
  });
});

describe("the note above a left-out lap says why it is there", () => {
  const one = (n: number, opening: Parameters<typeof leftOutNotes>[1]) => {
    const notes = leftOutNotes([{ number: n, reason: "flagged" }], opening);
    expect(notes).toHaveLength(1);
    return `${notes[0].lead}: ${notes[0].text}`;
  };
  it("picked by the driver", () => {
    expect(one(4, { a: 1, b: 2, basis: "clean" })).toMatch(/because you picked it/);
  });
  it("seated because no lap is clean", () => {
    const note = one(4, { a: 4, b: null, basis: "no-clean" });
    expect(note).toMatch(/no clean lap/);
    expect(note).not.toMatch(/you picked/);
  });
  it("seated against the one clean lap", () => {
    expect(one(2, { a: 3, b: 2, basis: "one-clean" })).toMatch(/one clean lap/);
  });
  it("picked by hand in a session short of clean laps", () => {
    expect(one(1, { a: 4, b: 5, basis: "no-clean" })).toMatch(/you picked it/);
  });
  it("two laps seated because none is clean share one line, each named with its reason", () => {
    const notes = leftOutNotes(
      [
        { number: 4, reason: "flagged: 2 incidents were logged on it" },
        { number: 5, reason: "flagged: 1 incident was logged on it" },
      ],
      { a: 4, b: 5, basis: "no-clean" },
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].lead).toBe("No clean lap in this session");
    expect(notes[0].text).toContain("lap 4 flagged: 2 incidents");
    expect(notes[0].text).toContain("lap 5 flagged: 1 incident was");
  });
  it("a picked lap beside a seated one keeps a line each", () => {
    const notes = leftOutNotes(
      [
        { number: 4, reason: "flagged" },
        { number: 1, reason: "an out lap" },
      ],
      { a: 4, b: 5, basis: "no-clean" },
    );
    expect(notes).toHaveLength(2);
    expect(notes[1].text).toMatch(/you picked it/);
  });
});
