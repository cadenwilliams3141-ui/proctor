import { afterEach, describe, expect, it, vi } from "vitest";

import { data } from "./data-source";
import type { CornerHistory } from "./history";
import { HISTORY_KEEP_MS, forgetHistory, loadHistoryShared } from "./historyCache";

const answer: CornerHistory = { laps: [], capped: false, metres: true };

afterEach(() => {
  forgetHistory();
  vi.restoreAllMocks();
});

describe("loadHistoryShared", () => {
  it("shares one read between panels, and reads again after a minute", async () => {
    const spy = vi.spyOn(data, "loadHistory").mockResolvedValue(answer);
    await Promise.all([loadHistoryShared("7", 0), loadHistoryShared("7", 10)]);
    expect(spy).toHaveBeenCalledTimes(1);
    await loadHistoryShared("8", 20);
    expect(spy).toHaveBeenCalledTimes(2);
    await loadHistoryShared("7", HISTORY_KEEP_MS + 1);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("does not keep a failed read", async () => {
    const spy = vi.spyOn(data, "loadHistory").mockRejectedValueOnce(new Error("down")).mockResolvedValue(answer);
    await expect(loadHistoryShared("7", 0)).rejects.toThrow("down");
    await expect(loadHistoryShared("7", 1)).resolves.toBe(answer);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
