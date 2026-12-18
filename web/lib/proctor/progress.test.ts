import { describe, expect, it } from "vitest";

import { fmtLapTick } from "@/lib/proctor/format";
import {
  progressFrom,
  progressPick,
  progressSentence,
  progressSpreads,
  summarizeProgress,
  type ProgressRowIn,
} from "@/lib/proctor/progress";

/* Made-up sessions with known lap times: what each rule must say is worked
   out by hand from them. Rows come as the query sends them: the open session
   first, then the newest first. */
const row = (id: string, day: string, times: number[], type: string | null = "Practice"): ProgressRowIn => ({
  session_id: id,
  recorded_at: `2026-12-${day}T20:00:00.000Z`,
  session_type: type,
  laps: times.map((_, k) => k + 1),
  times,
});

describe("progressFrom", () => {
  it("keeps each session's quickest clean lap, its laps in order of time, sessions oldest first", () => {
    const p = progressFrom(
      [row("12", "14", [85.1, 84.2, 84.9]), row("13", "15", [84.6, 84.4]), row("11", "12", [86.0])],
      "12",
      10,
    );
    expect(p.sessions.map((s) => s.session_id)).toEqual(["11", "12", "13"]);
    expect(p.sessions[1]).toMatchObject({ open: true, best: { lap_number: 2, lap_time_s: 84.2 }, times: [84.2, 84.9, 85.1] });
    expect(p.sessions.filter((s) => s.open)).toHaveLength(1);
    expect(p.capped).toBe(false);
  });

  it("takes the earlier lap when two laps tie", () => {
    const p = progressFrom([row("5", "10", [84.5, 84.2, 84.2])], "5", 10);
    expect(p.sessions[0].best).toEqual({ lap_number: 2, lap_time_s: 84.2 });
  });

  it("drops a time that is not a time, and a session left with none", () => {
    const p = progressFrom([row("5", "10", [Number.NaN, 0, 84.2]), row("6", "11", [Number.NaN])], "5", 10);
    expect(p.sessions.map((s) => s.session_id)).toEqual(["5"]);
    expect(p.sessions[0].times).toEqual([84.2]);
    expect(p.sessions[0].best.lap_number).toBe(3);
  });

  it("past the limit keeps the open session and the newest, and says more matched", () => {
    // The open session (old) first, then newest first: the last row is the oldest.
    const rows = [row("1", "01", [90]), row("4", "04", [88]), row("3", "03", [89]), row("2", "02", [89.5])];
    const p = progressFrom(rows, "1", 3);
    expect(p.capped).toBe(true);
    expect(p.sessions.map((s) => s.session_id)).toEqual(["1", "3", "4"]);
  });

  it("orders sessions recorded at the same moment by id", () => {
    const p = progressFrom([row("9", "10", [84]), row("8", "10", [85])], "9", 10);
    expect(p.sessions.map((s) => s.session_id)).toEqual(["8", "9"]);
  });
});

describe("summarizeProgress and progressSentence", () => {
  const sentence = (rows: ProgressRowIn[], open: string) => progressSentence(summarizeProgress(progressFrom(rows, open, 10)));

  it("says when nothing has been read", () => {
    expect(sentence([], "1")).toBe("No clean lap in this car here has been read yet.");
  });

  it("says when the open session has no clean lap, and names the quickest", () => {
    expect(sentence([row("2", "11", [84.25])], "1")).toBe("This session has no clean lap. Your quickest here is 1:24.250, on 11 Dec.");
  });

  it("says when the open session is the only one", () => {
    expect(sentence([row("1", "11", [84.25, 85])], "1")).toBe(
      "No other session of yours in this car here has a clean lap. This one's quickest is 1:24.250.",
    );
  });

  it("names the margin when the open session is quickest", () => {
    // Next quickest: session 2's 84.600; the open one 84.250, 0.350 under.
    expect(sentence([row("3", "14", [84.25]), row("2", "12", [84.6]), row("1", "10", [85.0])], "3")).toBe(
      "This session's 1:24.250 is your quickest here, 0.350 s under your next quickest (12 Dec).",
    );
  });

  it("says a tie to the thousandth is a match", () => {
    expect(sentence([row("3", "14", [84.2504]), row("2", "12", [84.2501])], "3")).toBe(
      "This session's 1:24.250 matches your quickest here (12 Dec).",
    );
  });

  it("names the quickest and the margin when the open session is slower, and the session before", () => {
    // Quickest: session 1 (84.100). Open: session 3 (84.511), 0.411 slower.
    // Before the open one: session 2 (84.900), not the one already named.
    expect(sentence([row("3", "14", [84.511]), row("2", "12", [84.9]), row("1", "10", [84.1])], "3")).toBe(
      "Your quickest here is 1:24.100, on 10 Dec; this session's is 0.411 s slower. " +
        "The session before this one (12 Dec): 1:24.900.",
    );
  });

  it("tells two sessions on one day apart by their time", () => {
    const at = (id: string, iso: string, t: number): ProgressRowIn => ({ ...row(id, "12", [t]), recorded_at: iso });
    const local = (iso: string) => {
      const d = new Date(iso);
      const two = (n: number) => String(n).padStart(2, "0");
      return `${two(d.getHours())}:${two(d.getMinutes())}`;
    };
    const quick = "2026-12-12T12:05:00.000Z";
    const prior = "2026-12-12T14:40:00.000Z";
    expect(sentence([row("3", "14", [84.511]), at("2", prior, 84.9), at("1", quick, 84.1)], "3")).toBe(
      `Your quickest here is 1:24.100, on 12 Dec ${local(quick)}; this session's is 0.411 s slower. ` +
        `The session before this one (12 Dec ${local(prior)}): 1:24.900.`,
    );
  });

  it("does not name the session before twice", () => {
    expect(sentence([row("3", "14", [84.511]), row("2", "12", [84.1])], "3")).toBe(
      "Your quickest here is 1:24.100, on 12 Dec; this session's is 0.411 s slower.",
    );
  });

  it("names the oldest of two equal quickest sessions", () => {
    const s = summarizeProgress(progressFrom([row("3", "14", [85]), row("2", "12", [84]), row("1", "10", [84])], "3", 10));
    expect(s.quickest?.session_id).toBe("1");
    expect(s.next?.session_id).toBe("1");
    expect(s.before?.session_id).toBe("2");
  });
});

describe("progressSpreads", () => {
  it("gives a middle half from five clean laps, and none below", () => {
    const p = progressFrom([row("1", "10", [84, 85, 86, 87, 88]), row("2", "11", [84, 85, 86, 87])], "1", 10);
    const [a, b] = progressSpreads(p);
    expect(a).toMatchObject({ n: 5, q1: 85, median: 86, q3: 87, mid: 2 });
    expect(b).toBeNull();
  });
});

describe("progressPick", () => {
  it("sets the open session's quickest lap as A, or another session's as the lap to compare against", () => {
    const p = progressFrom([row("2", "12", [85, 84]), row("1", "10", [86, 84.5, 85])], "2", 10);
    const [older, open] = p.sessions;
    expect(progressPick(open)).toEqual([{ t: "lapA", lap: 2 }]);
    expect(progressPick(older)).toEqual([{ t: "against", pick: { session: "1", lap: 2 } }]);
  });
});

describe("fmtLapTick", () => {
  it("writes minutes and seconds to the decimals asked", () => {
    expect(fmtLapTick(84.25, 1)).toBe("1:24.3");
    expect(fmtLapTick(84.25, 2)).toBe("1:24.25");
    expect(fmtLapTick(65, 0)).toBe("1:05");
    expect(fmtLapTick(59.4, 0)).toBe("0:59");
    expect(fmtLapTick(61.05, 1)).toBe("1:01.1");
  });

  it("rounds before it splits, so a minute never reads 60 seconds", () => {
    expect(fmtLapTick(119.96, 1)).toBe("2:00.0");
    expect(fmtLapTick(59.999, 2)).toBe("1:00.00");
  });
});
