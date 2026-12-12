"use client";

/* The bar across the top of every screen.
 *
 * Since the 2026-12-12 workspace it also carries what the lap column used to:
 * which session is open (circuit, car, session type, lap count, and the tire
 * wear tag that travels with the session onto every view of it). On the Lap
 * screen it holds the layout controls too: the two preset layouts and the
 * Panels menu that shows and hides each panel. */

import { useEffect, useRef, useState } from "react";
import { ChevronDown, LayoutGrid } from "lucide-react";

import StintWatch from "@/components/proctor/shell/StintWatch";
import { useWorkspace } from "@/components/proctor/shell/Workspace";
import Floating from "@/components/proctor/ui/Floating";
import { CH, dim } from "@/lib/proctor/channels";
import { trackLabel } from "@/lib/proctor/format";
import { useProctor, type Screen } from "@/lib/proctor/store";
import { PANELS, PANEL_IDS, PRESETS, PRESET_IDS } from "@/lib/proctor/workspace";

const TITLE: Record<Screen, { title: string; sub: string }> = {
  sessions: { title: "Sessions", sub: "every session the rig watcher has sent, and a way to add one" },
  lap: { title: "Lap", sub: "one lap against your best, corner by corner" },
  rig: { title: "Rig", sub: "the layout you drive from, and how its hardware read this session" },
  anatomy: { title: "Anatomy", sub: "a GT3 racer taken apart, and the rig hardware that stands in for each system" },
};

/** Screens that are a view of the open session, and so name it. */
const NAMES_SESSION = new Set<Screen>(["lap", "rig"]);

export default function TopBar() {
  const { state, bundle } = useProctor();
  const meta = TITLE[state.screen];
  const session = NAMES_SESSION.has(state.screen) ? bundle?.session ?? null : null;

  return (
    <header
      style={{
        height: 46,
        flex: "none",
        display: "flex",
        alignItems: "center",
        gap: "var(--space-4)",
        padding: "0 var(--space-4) 0 var(--space-6)",
        minWidth: 0,
        boxShadow: `inset 0 -1px 0 ${dim(8)}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--space-3)", minWidth: 0, flex: "0 1 auto" }}>
        <span style={{ font: "500 14px var(--font-heading)", flex: "none" }}>{meta.title}</span>
        {session ? (
          <span style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0, fontSize: 12, color: dim(55) }}>
            <span style={{ color: "var(--color-text)", fontWeight: 500, whiteSpace: "nowrap" }}>{trackLabel(session)}</span>
            <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {[session.car_name, session.session_type, `${session.lap_count} ${session.lap_count === 1 ? "lap" : "laps"}`]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {session.wear_masked && (
              <span
                className="tag-warn"
                style={{ flex: "none" }}
                title="iRacing froze tire wear for this session, so nothing about wear is claimed from it."
              >
                tire wear frozen
              </span>
            )}
          </span>
        ) : (
          <span
            style={{ fontSize: 11.5, color: dim(45), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
          >
            {meta.sub}
          </span>
        )}
      </div>
      <span style={{ flex: 1 }} />
      {state.screen === "lap" && bundle && <LayoutControls />}
      <StintWatch />
    </header>
  );
}

/** The two preset layouts, and the menu that shows and hides each panel. */
function LayoutControls() {
  const { preset, applyPreset, shown, toggle } = useWorkspace();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || pop.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
      <div className="seg" role="group" aria-label="Layout">
        {PRESET_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className="seg-opt"
            data-active={preset === id}
            title={`${PRESETS[id].blurb}. Puts every panel back where this layout has it.`}
            onClick={() => applyPreset(id)}
            style={{ fontSize: 11.5, padding: "4px 10px" }}
          >
            {PRESETS[id].label}
          </button>
        ))}
      </div>
      <button
        ref={anchor}
        type="button"
        className="pk"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "4px 8px 4px 9px",
          border: 0,
          borderRadius: "var(--radius-md)",
          fontSize: 11.5,
          color: dim(70),
          background: open ? dim(7) : "transparent",
          boxShadow: `inset 0 0 0 1px ${dim(open ? 18 : 12)}`,
        }}
      >
        <LayoutGrid size={13} strokeWidth={2} />
        Panels
        <ChevronDown size={12} strokeWidth={2} color={dim(50)} />
      </button>
      {open && (
        <Floating
          ref={pop}
          anchor={anchor}
          align="right"
          role="dialog"
          aria-label="Panels"
          style={{
            zIndex: 60,
            width: 300,
            padding: "6px",
            borderRadius: "var(--radius-md)",
            background: "var(--color-surface)",
            boxShadow: "var(--shadow-md)",
            fontSize: 12,
          }}
        >
          {PANEL_IDS.map((id) => {
            const on = shown(id);
            return (
              <label
                key={id}
                className="lrow"
                style={{ display: "flex", gap: 9, alignItems: "flex-start", padding: "6px 8px", borderRadius: 6 }}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(id)}
                  style={{ marginTop: 2, accentColor: CH.a }}
                />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", color: on ? "var(--color-text)" : dim(62), fontWeight: 500 }}>
                    {PANELS[id].title}
                  </span>
                  <span style={{ display: "block", fontSize: 11, color: dim(45), lineHeight: 1.4 }}>{PANELS[id].blurb}</span>
                </span>
              </label>
            );
          })}
          <div style={{ fontSize: 10.5, lineHeight: 1.5, color: dim(42), padding: "6px 8px 4px", boxShadow: `inset 0 1px 0 ${dim(8)}` }}>
            Drag a panel by its header; drag its edge or corner to resize it. Your layout is kept in this browser. Pick{" "}
            {PRESETS.track.label} or {PRESETS.traces.label} to start again from one of those.
          </div>
        </Floating>
      )}
    </div>
  );
}
