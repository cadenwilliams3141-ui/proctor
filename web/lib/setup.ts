/* The guided setup: build your rig. Pure logic, no telemetry.

   Whether it has been through lives in a cookie: the page is rendered on the
   server, and a flag only the browser can read would paint the app first and
   cover it a moment later. */

/* One step since the 2026-12 redesign: the detail tiers went (every screen now
   shows one level, with a More fold-out under it), so there is nothing to ask
   before the rig. */
export const SETUP_STEPS = ["rig"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export const SETUP_COOKIE = "proctor-setup";
export const SETUP_DONE = "done";
/** ?setup=1 runs it again, whatever the cookie says. */
export const SETUP_PARAM = "setup";

export function isSetupDone(cookie: string | undefined | null): boolean {
  return cookie === SETUP_DONE;
}

/* Which step a visit opens on, or null for straight into the app.
 *
 * Only when asked: the address says ?setup=1, or a button on the Rig screen
 * starts it. Until 2026-12-18 a plain first visit opened on it, so a driver's
 * first sight of Proctor (and of it on every new browser or phone) was a
 * questionnaire about their rig, not their laps. A first visit now opens on the
 * newest session, and the Rig screen invites the driver to describe their rig
 * until they have been through it once (`done`, from the cookie). */
export function openingStep({ asked }: { asked: boolean }): SetupStep | null {
  return asked ? SETUP_STEPS[0] : null;
}

/** "1 of 2", for the step's eyebrow. */
export function stepOf(step: SetupStep): string {
  return `${SETUP_STEPS.indexOf(step) + 1} of ${SETUP_STEPS.length}`;
}
