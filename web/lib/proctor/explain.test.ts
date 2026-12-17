import { describe, expect, it } from "vitest";

import { explainRoad } from "./explain";
import type { TrackEdges } from "./types";

describe("the road's sentences", () => {
  it("a session that never left the track says so as a sentence", () => {
    // The parser stores this finding as a lowercase fragment; it was shown as
    // the headline as it stood ("the sim never recorded the car off…").
    const te = {
      surface: { measured: true, excursion_count: 0, finding: "the sim never recorded the car off the racing surface" },
    } as unknown as TrackEdges;
    const [line] = explainRoad(null, null, te);
    expect(line.headline).toMatch(/^[A-Z]/);
    expect(line.headline).toMatch(/\.$/);
    expect(line.headline).toMatch(/never off the racing surface/i);
  });

  it("counts trips off the track", () => {
    const te = { surface: { measured: true, excursion_count: 2, off_track_pct: 0.4 } } as unknown as TrackEdges;
    expect(explainRoad(null, null, te)[0].headline).toMatch(/^Off the racing surface 2 times/);
  });
});
