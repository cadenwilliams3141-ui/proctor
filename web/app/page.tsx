import AppShell from "@/components/proctor/AppShell";
import { LookProvider } from "@/components/proctor/shell/Look";
import { readAddress } from "@/lib/proctor/address";
import { ProctorProvider } from "@/lib/proctor/store";
import { openingStep, SETUP_PARAM } from "@/lib/setup";
import { readSetupDone } from "@/lib/setup-server";

/* Read cookies, so render per request. */
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  // Screen, tab, session and laps (lib/proctor/address.ts): what a link or a
  // reload asks to open on.
  const address = readAddress({ get: (k) => one(q[k]) ?? null });

  // The guided setup runs only when asked (lib/setup.ts); whether it has been
  // through decides only whether the Rig screen invites the driver to it.
  const setup = openingStep({ asked: one(q[SETUP_PARAM]) === "1" });
  const setupDone = await readSetupDone();

  return (
    <LookProvider>
      <ProctorProvider address={address} initialSetup={setup} initialSetupDone={setupDone}>
        <AppShell />
      </ProctorProvider>
    </LookProvider>
  );
}
