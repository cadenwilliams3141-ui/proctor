/* The screens and Lap tabs, in a plain module: the server page reads these to
   validate ?screen= and ?tab=, and a constant exported from a "use client"
   module reaches a server component as a client reference, not as the array.
   Four screens since the 2026-12 redesign (docs/redesign/round-1-answers.md):
   the session list, one lap, the rig, and the exploded car. */

export type Screen = "sessions" | "lap" | "rig" | "anatomy";
export const SCREENS: Screen[] = ["sessions", "lap", "rig", "anatomy"];

/** The Lap screen's five tabs: the five pillars the report card is built on. */
export type LapTab = "braking" | "steering" | "throttle" | "line" | "grip";
export const LAP_TABS: LapTab[] = ["braking", "steering", "throttle", "line", "grip"];

/** The Lap screen's pages (2026-12-18): the overview (the card, the map, the
 *  laps and whatever panels the driver arranged), then one page per pillar,
 *  MoTeC-style traces built on that pillar's own input
 *  (components/proctor/lap/TracePage.tsx), then Analysis (the map coloured by
 *  any channel and the driver's own math channels, AnalysisPage.tsx). */
export type LapPage = "overview" | LapTab | "analysis";
export const LAP_PAGES: LapPage[] = ["overview", ...LAP_TABS, "analysis"];

/** A page that is one of the five pillars (not the overview or Analysis). */
export const isLapTab = (p: LapPage): p is LapTab => (LAP_TABS as LapPage[]).includes(p);

/** The Throttle tab's three views: the pedal, the engine's revs, the gear. */
export type ThrottleView = "throttle" | "rpm" | "gears";
export const THROTTLE_VIEWS: ThrottleView[] = ["throttle", "rpm", "gears"];
