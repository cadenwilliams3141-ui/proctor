"use client";

/* The shell. One ground, the icon rail and a main column, four screens.
 *
 * What this replaces: web/app/layout.tsx plus the four routes under
 * web/app/session/[id]/. Those were separate pages you navigated between and
 * lost state in — lap selection, cursor position and scroll all reset on every
 * move. Here every screen sits under one state, so switching screen or view
 * keeps your place.
 *
 * There was a third column, the 248px lap rail, on the Lap screen. Since
 * 2026-12-12 the lap list is a panel in that screen's workspace and the open
 * session is named in the top bar, so the main column gets the whole width.
 *
 * Designed for >= 1440x900, and desktop only since the 2026-12 redesign: the
 * phone app went (docs/redesign/round-2-answers.md). */

import { CH, TEXT, dim, tint } from "@/lib/proctor/channels";
import { useProctor } from "@/lib/proctor/store";

import IconRail from "@/components/proctor/shell/IconRail";
import TopBar from "@/components/proctor/shell/TopBar";
import { useLook } from "@/components/proctor/shell/Look";
import { WorkspaceProvider } from "@/components/proctor/shell/Workspace";
import { UploadsProvider } from "@/components/proctor/sessions/Uploads";

import AnatomyScreen from "@/components/proctor/screens/AnatomyScreen";
import HardwareScreen from "@/components/proctor/screens/HardwareScreen";
import LapScreen from "@/components/proctor/screens/LapScreen";
import SessionsScreen from "@/components/proctor/screens/SessionsScreen";

/* Screens that do not read a session bundle.
 *
 * The Lap screen is a view OF a session, so a failed load has to replace it.
 * Sessions is not: it lists what exists, and holds the upload that makes a
 * session exist in the first place. Blanking it on a load failure locked the
 * driver out of the only screen that could fix the failure — and with an empty
 * database it locked them out permanently, because "latest" has nothing to
 * resolve to until something has been uploaded.
 *
 * Rig and Anatomy are here for a plainer reason: one draws the rig, the other
 * an exploded car, and neither reads a session at all, so there is nothing for
 * a failed load to make untrue. */
const SCREENS_WITHOUT_A_SESSION = new Set(["sessions", "rig", "anatomy"]);

export default function AppShell() {
  const { state, error } = useProctor();
  // A new look redraws everything below the providers (shell/Look.tsx).
  const { version } = useLook();

  const needsSession = !SCREENS_WITHOUT_A_SESSION.has(state.screen);

  return (
    <WorkspaceProvider>
    <UploadsProvider>
    <div
      key={version}
      className="app-shell"
      style={{
        /* dvh, not vh: on a mobile browser 100vh is the viewport WITHOUT the
           address bar, so the last centimetre of every screen sat under it.
           The phone app already used dvh; this one never did. */
        height: "100dvh",
        display: "flex",
        overflow: "hidden",
        fontSize: 13,
        background: "var(--color-bg)",
      }}
    >
      <IconRail />

      {/* minHeight 0: on a phone the shell is a column, and a column's flex
          item is as tall as its content unless told otherwise. Without it
          the screen grew past the bottom of the window and the shell's
          overflow: hidden cut it off, with nothing left to scroll. */}
      <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <TopBar />

        {error && needsSession ? (
          /* A failure is a finding. It says what went wrong, in the words the
             system actually produced — never an empty panel. */
          <div style={{ padding: "var(--space-8) var(--space-6)", maxWidth: 620 }}>
            <div style={{ font: "500 15px var(--font-heading)", marginBottom: 6 }}>
              This session could not be read.
            </div>
            <div style={{ fontSize: 13, color: dim(62), lineHeight: 1.6 }}>
              Nothing is being shown in its place, because a blank screen would
              look like a session with nothing in it.
            </div>
            <pre
              className="mono"
              style={{
                marginTop: "var(--space-4)",
                padding: "var(--space-3)",
                borderRadius: "var(--radius-md)",
                background: "var(--color-surface)",
                boxShadow: "var(--shadow-sm)",
                fontSize: 11.5,
                color: "var(--ch-loss-text)",
                whiteSpace: "pre-wrap",
              }}
            >
              {error}
            </pre>
          </div>
        ) : (
          /* Keyed so a view change replays its own entrance once, rather than
             the shell's. */
          <div
            key={state.screen}
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              animation: "fadeIn .25s both",
            }}
          >
            {/* The load still failed even though this screen can render without
                it. Said quietly at the top rather than dropped — a driver on the
                Sessions screen after a failed load should know the app is not
                reading their sessions, and this is the screen they came to in
                order to do something about it. */}
            {error && (
              <div
                style={{
                  flex: "none",
                  margin: "var(--space-3) var(--space-6) 0",
                  padding: "8px 11px",
                  borderRadius: "var(--radius-sm)",
                  background: tint(CH.loss, 0.08),
                  boxShadow: `inset 0 0 0 1px ${tint(CH.loss, 0.22)}`,
                  fontSize: 11.5,
                  lineHeight: 1.55,
                  color: dim(70),
                }}
              >
                <strong style={{ fontWeight: 500, color: TEXT.loss }}>
                  The current session could not be read.
                </strong>{" "}
                This screen does not need one, so it is still here.{" "}
                <span className="mono" style={{ fontSize: 10.5, color: dim(50) }}>
                  {error}
                </span>
              </div>
            )}

            {state.screen === "lap" && <LapScreen />}
            {state.screen === "sessions" && <SessionsScreen />}
            {state.screen === "rig" && <HardwareScreen />}
            {state.screen === "anatomy" && <AnatomyScreen />}
          </div>
        )}
      </main>
    </div>
    </UploadsProvider>
    </WorkspaceProvider>
  );
}
