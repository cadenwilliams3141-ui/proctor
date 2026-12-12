import { describe, expect, it } from "vitest";

import { loadedFor } from "@/lib/proctor/loaded";
import type { SessionBundle } from "@/lib/proctor/types";

const bundle = { session: { id: "43" } } as unknown as SessionBundle;

describe("loadedFor", () => {
  it("gives the bundle while it belongs to the session the state names", () => {
    expect(loadedFor({ id: "latest", bundle }, "latest")).toBe(bundle);
    expect(loadedFor({ id: "43", bundle }, "43")).toBe(bundle);
  });
  it("gives nothing once the state has moved to another session", () => {
    // The render that switches session: the old bundle must not seat its laps
    // in the new one.
    expect(loadedFor({ id: "latest", bundle }, "320")).toBeNull();
    expect(loadedFor(null, "320")).toBeNull();
  });
});
