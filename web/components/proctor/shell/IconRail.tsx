"use client";

/* 56px icon rail, full height. Four screens since the 2026-12 redesign:
 * Sessions, Lap, Rig, Anatomy. Report, Physics, Live and Upload folded into
 * these or went (docs/redesign/round-1-answers.md).
 *
 * Each icon has its name under it since 2026-12-18. Four bare glyphs asked a
 * newcomer to hover each one to find out where it went, and a phone cannot
 * hover at all. */

import { Armchair, ChartLine, Layers, LayoutGrid } from "lucide-react";

import { dim } from "@/lib/proctor/channels";
import { useProctor, type Screen } from "@/lib/proctor/store";

/* lucide is what is vendored in this app. The Rig's glyph is a seat because the
   rig is the thing you sit in. Anatomy is a stack of layers lifting apart,
   which is what the screen does; a car glyph would promise the driver's own. */
const NAV: { id: Screen; label: string; Icon: typeof LayoutGrid }[] = [
  { id: "sessions", label: "Sessions", Icon: LayoutGrid },
  { id: "lap", label: "Lap", Icon: ChartLine },
  { id: "rig", label: "Rig", Icon: Armchair },
  { id: "anatomy", label: "Anatomy", Icon: Layers },
];

export default function IconRail() {
  const { state, dispatch } = useProctor();

  return (
    <nav
      className="icon-rail"
      aria-label="Screens"
      style={{
        width: 56,
        flex: "none",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 3,
        padding: "14px 0 12px",
        background: "var(--color-bg)",
        boxShadow: `inset -1px 0 0 ${dim(8)}`,
      }}
    >
      <div
        aria-hidden
        style={{
          width: 28,
          height: 28,
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--color-accent)",
          display: "grid",
          placeItems: "center",
          font: "500 13px var(--font-heading)",
          color: "var(--ch-a)",
          marginBottom: 12,
        }}
      >
        P
      </div>

      {NAV.map(({ id, label, Icon }) => {
        const active = state.screen === id;
        return (
          <button
            key={id}
            type="button"
            className="pk rail-btn"
            aria-label={label}
            aria-current={active ? "page" : undefined}
            onClick={() => dispatch({ t: "screen", screen: id })}
            style={{
              width: 50,
              flex: "none",
              padding: "6px 0 5px",
              borderRadius: "var(--radius-md)",
              border: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 3,
              color: active ? "var(--ch-a)" : dim(45),
              background: active
                ? "color-mix(in srgb, var(--color-accent) 14%, transparent)"
                : "transparent",
            }}
          >
            <Icon size={18} strokeWidth={1.6} />
            <span aria-hidden style={{ fontSize: 10, lineHeight: 1, letterSpacing: "0.01em" }}>
              {label}
            </span>
          </button>
        );
      })}

    </nav>
  );
}
