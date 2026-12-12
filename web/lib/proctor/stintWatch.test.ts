import { describe, expect, it } from "vitest";

import {
  IDLE_STOP_MS,
  READING_EVERY_MS,
  WATCH_EVERY_MS,
  clock,
  followsLatest,
  laterTiming,
  nextDelay,
  readActivity,
  readyWords,
  stepWords,
  stillWatching,
  type Activity,
  type ActivityIngest,
} from "@/lib/proctor/stintWatch";

const ing = (id: number, status: ActivityIngest["status"], extra: Partial<ActivityIngest> = {}): ActivityIngest => ({
  id,
  role: "own",
  status,
  received_s_ago: 10,
  finished_s_ago: status === "done" || status === "failed" ? 1 : null,
  session_ids: status === "done" ? [id * 10] : [],
  timing: {},
  ...extra,
});
const act = (ingests: ActivityIngest[], rig: number | null = null): Activity => ({ rig_seen_s_ago: rig, ingests });

describe("readActivity", () => {
  it("never announces what was already finished on the first answer", () => {
    const r = readActivity(null, act([ing(2, "done"), ing(1, "done")]));
    expect(r.arrived).toBeNull();
    expect([...r.seen].sort()).toEqual([1, 2]);
  });

  it("announces a stint that finished since the last answer, opening its last session", () => {
    const first = readActivity(null, act([ing(1, "done")]));
    const r = readActivity(first.seen, act([ing(2, "done", { session_ids: [21, 23, 22], timing: { parse_s: 40 } }), ing(1, "done")]));
    expect(r.arrived).toEqual({ ingestId: 2, sessionId: "23", timing: { parse_s: 40 } });
    // and only once
    expect(readActivity(r.seen, act([ing(2, "done"), ing(1, "done")])).arrived).toBeNull();
  });

  it("follows a file through pending and parsing to done", () => {
    let r = readActivity(null, act([]));
    r = readActivity(r.seen, act([ing(5, "pending")]));
    expect(r.reading?.id).toBe(5);
    expect(r.rigActive).toBe(true);
    r = readActivity(r.seen, act([ing(5, "parsing")]));
    expect(r.reading?.status).toBe("parsing");
    r = readActivity(r.seen, act([ing(5, "done")]));
    expect(r.reading).toBeNull();
    expect(r.arrived?.ingestId).toBe(5);
  });

  it("leaves another driver's lap to the form that added it", () => {
    const first = readActivity(null, act([]));
    const r = readActivity(first.seen, act([ing(9, "done", { role: "reference" }), ing(8, "parsing", { role: "reference" })]));
    expect(r.arrived).toBeNull();
    expect(r.reading).toBeNull();
  });

  it("says when the driver's stint could not be read", () => {
    const first = readActivity(null, act([]));
    const r = readActivity(first.seen, act([ing(4, "failed")]));
    expect(r.failed?.id).toBe(4);
    expect(r.arrived).toBeNull();
  });

  it("a finished file with no sessions in it is not a stint to open", () => {
    const first = readActivity(null, act([]));
    expect(readActivity(first.seen, act([ing(3, "done", { session_ids: [] })])).arrived).toBeNull();
  });

  it("counts the rig as active while it pings, and not after", () => {
    expect(readActivity(null, act([], 60)).rigActive).toBe(true);
    expect(readActivity(null, act([], 30 * 60)).rigActive).toBe(false);
    expect(readActivity(null, act([], null)).rigActive).toBe(false);
  });
});

describe("pace and stopping", () => {
  it("asks more often while a file is being read", () => {
    expect(nextDelay(readActivity(null, act([ing(1, "parsing")])))).toBe(READING_EVERY_MS);
    expect(nextDelay(readActivity(null, act([])))).toBe(WATCH_EVERY_MS);
    expect(nextDelay(null)).toBe(WATCH_EVERY_MS);
  });
  it("asks again soon after a stint arrives without the rig's part of the timing", () => {
    const first = readActivity(null, act([]));
    const bare = readActivity(first.seen, act([ing(2, "done", { timing: { queue_s: 1, parse_s: 40 } })]));
    expect(nextDelay(bare)).toBe(READING_EVERY_MS);
    const full = readActivity(first.seen, act([ing(2, "done", { timing: { parse_s: 40, ready_s: 74 } })]));
    expect(nextDelay(full)).toBe(WATCH_EVERY_MS);
  });
  it("finds a later answer's timing for a file already announced", () => {
    const a = act([ing(3, "parsing"), ing(2, "done", { timing: { parse_s: 40, ready_s: 74 } })]);
    expect(laterTiming(a, 2)).toEqual({ parse_s: 40, ready_s: 74 });
    expect(laterTiming(a, 9)).toBeNull();
  });
  it("stops after a long quiet spell", () => {
    expect(stillWatching(0, IDLE_STOP_MS - 1)).toBe(true);
    expect(stillWatching(0, IDLE_STOP_MS)).toBe(false);
  });
});

describe("followsLatest", () => {
  it("follows when the page opened on the latest", () => expect(followsLatest("latest", null)).toBe(true));
  it("follows a stint it opened itself", () => expect(followsLatest("46", "46")).toBe(true));
  it("never swaps out a session the driver picked", () => expect(followsLatest("32", "46")).toBe(false));
});

describe("words", () => {
  it("uses the rig's measure when it has arrived", () => expect(readyWords({ ready_s: 73.6, parse_s: 40 })).toBe("ready 74 s after you got out of the car"));
  it("falls back to the server's own", () => expect(readyWords({ queue_s: 0.4, parse_s: 41.2 })).toBe("read in 42 s once it arrived"));
  it("says only 'ready' with nothing measured", () => expect(readyWords({})).toBe("ready"));
  it("formats a clock", () => expect(clock(83.4)).toBe("1:23"));
});

describe("stepWords", () => {
  it("names every step that was measured", () =>
    expect(stepWords({ ready_s: 73.6, compress_s: 2.1, send_s: 21.4, queue_s: 0.3, parse_s: 44.6 }, 112_400_000, 28_100_000)).toBe(
      "ready 74 s after the file closed · compressed in 2 s · sent in 21 s (112.4 MB sent as 28.1 MB) · read in 45 s",
    ));
  it("says only what the server saw for a file sent from the browser", () =>
    expect(stepWords({ queue_s: 0.2, parse_s: 30 })).toBe("read in 30 s"));
  it("is nothing for a file from before the timing existed", () => {
    expect(stepWords({})).toBeNull();
    expect(stepWords(undefined)).toBeNull();
  });
});
