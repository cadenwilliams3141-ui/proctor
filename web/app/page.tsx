import AppShell from "@/components/proctor/AppShell";
import { LAP_TABS, SCREENS, type LapTab, type Screen } from "@/lib/proctor/screens";
import { ProctorProvider } from "@/lib/proctor/store";
import { openingStep, SETUP_PARAM } from "@/lib/setup";
import { readSetupDone } from "@/lib/setup-server";

/* Read cookies, so render per request. */
export const dynamic = "force-dynamic";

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

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

  const asked = one(q.screen) ?? "";
  const screen = SCREENS.includes(asked as Screen) ? (asked as Screen) : OLD_SCREENS[asked] ?? "lap";
  const tab = LAP_TABS.includes(one(q.tab) as LapTab) ? (one(q.tab) as LapTab) : "braking";

  const linked = q.screen != null || q.tab != null;
  const setup = openingStep({
    done: await readSetupDone(),
    linked,
    asked: one(q[SETUP_PARAM]) === "1",
  });

  return (
    <ProctorProvider initialScreen={screen} initialTab={tab} initialSetup={setup}>
      <AppShell />
    </ProctorProvider>
  );
}
