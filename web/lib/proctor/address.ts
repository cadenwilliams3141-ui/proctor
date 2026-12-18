/* What the address bar says (2026-12-17).
 *
 * Until now the app read ?screen= and ?tab= once and never wrote anything
 * back, so the browser's back button left the app instead of going back a
 * screen, a reload lost the laps being compared, and a link could not point
 * at a session. The address now carries where the driver is:
 *
 *   ?screen=sessions                 the screen (left out for the Lap screen)
 *   &page=braking                    the Lap screen's page (left out for the
 *                                    overview; 2026-12-18)
 *   &tab=grip                        the Corner by corner panel's tab (left
 *                                    out for Braking)
 *   &session=48                      the session, once one has been chosen
 *   &a=3&b=7                         the two laps, once they are not the ones
 *                                    the session opens on
 *   &vs=ideal | &vs=41-5             lap A from outside the session: the
 *                                    ideal lap, or lap 5 of session 41
 *
 * A plain visit with none of these still opens the newest session on its
 * opening laps. The address names a session whenever it names laps, so a
 * link to "lap 3 against lap 7" can never land on a different session's
 * laps 3 and 7 after a new file arrives.
 *
 * Pure: the store (store.tsx) writes and reads it, the server page reads it
 * for the first render. Nothing here touches the window. */

import { LAP_PAGES, LAP_TABS, SCREENS, type LapPage, type LapTab, type Screen } from "@/lib/proctor/screens";

/** Lap A from outside the open session. */
export type AddressVs = { kind: "ideal" } | { kind: "lap"; session: string; lap: number };

export interface Address {
  screen: Screen;
  page: LapPage;
  tab: LapTab;
  /** null: the newest session. */
  session: string | null;
  a: number | null;
  b: number | null;
  vs: AddressVs | null;
}

export const DEFAULT_SCREEN: Screen = "lap";
export const DEFAULT_PAGE: LapPage = "overview";
export const DEFAULT_TAB: LapTab = "braking";

const SESSION = /^\d{1,12}$/;
const LAP = /^\d{1,4}$/;

/* Links kept from before the 2026-12 redesign still land somewhere sensible:
   the old analysis and physics screens are the Lap screen now, the old
   `hardware` id is the Rig. `rig` was the Physics screen's id and is the Rig's
   now, which is the one place an old link changes meaning — to the screen its
   label always said. */
const OLD_SCREENS: Record<string, Screen> = {
  analyze: "lap",
  live: "lap",
  report: "sessions",
  upload: "sessions",
  hardware: "rig",
};

type Params = { get(key: string): string | null };

/** The address, read leniently: anything malformed is left out (and so falls
 *  back to its default) rather than refused. A lap without a session is
 *  dropped, for the reason at the top. */
export function readAddress(q: Params): Address {
  const asked = q.get("screen") ?? "";
  const screen = SCREENS.includes(asked as Screen) ? (asked as Screen) : OLD_SCREENS[asked] ?? DEFAULT_SCREEN;
  const pg = q.get("page") ?? "";
  const page = LAP_PAGES.includes(pg as LapPage) ? (pg as LapPage) : DEFAULT_PAGE;
  const t = q.get("tab") ?? "";
  const tab = LAP_TABS.includes(t as LapTab) ? (t as LapTab) : DEFAULT_TAB;
  const s = q.get("session");
  const session = s != null && SESSION.test(s) ? s : null;
  const lap = (v: string | null) => (session != null && v != null && LAP.test(v) ? Number(v) : null);
  return { screen, page, tab, session, a: lap(q.get("a")), b: lap(q.get("b")), vs: session != null ? readVs(q.get("vs")) : null };
}

function readVs(raw: string | null): AddressVs | null {
  if (raw === "ideal") return { kind: "ideal" };
  const m = raw?.match(/^(\d{1,12})-(\d{1,4})$/);
  return m ? { kind: "lap", session: m[1], lap: Number(m[2]) } : null;
}

/** The query string for `addr`, defaults left out; "" when everything is a
 *  default. `keep` carries other parameters through unchanged (the setup's
 *  own ?setup=1, which it removes itself when it ends). */
export function writeAddress(addr: Address, keep: [string, string][] = []): string {
  const q = new URLSearchParams();
  if (addr.screen !== DEFAULT_SCREEN) q.set("screen", addr.screen);
  if (addr.page !== DEFAULT_PAGE) q.set("page", addr.page);
  if (addr.tab !== DEFAULT_TAB) q.set("tab", addr.tab);
  if (addr.session != null) {
    q.set("session", addr.session);
    if (addr.a != null) q.set("a", String(addr.a));
    if (addr.b != null) q.set("b", String(addr.b));
    if (addr.vs) q.set("vs", addr.vs.kind === "ideal" ? "ideal" : `${addr.vs.session}-${addr.vs.lap}`);
  }
  for (const [k, v] of keep) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Whether going from `from` to `to` is a move the back button should undo:
 *  another screen, page or session. A new tab or a new lap replaces the
 *  entry instead, or back would step through every lap clicked. A page is a
 *  place, like a screen: back from the Braking page is the overview. */
export function isNavigation(from: Address, to: Address): boolean {
  return from.screen !== to.screen || from.page !== to.page || from.session !== to.session;
}

/** Whether the address names anything beyond the plain front door. A visit
 *  that does is following a link, and the first-run setup leaves it be. */
export function isLinked(addr: Address): boolean {
  return addr.screen !== DEFAULT_SCREEN || addr.page !== DEFAULT_PAGE || addr.tab !== DEFAULT_TAB || addr.session != null;
}
