"use client";

/* Plain English on screen.
 *
 * Every screen in this app can show a number. This component is what turns the
 * number into a sentence a driver can act on: what happened, how big it was,
 * where in the lap it was, and where to go and look at it.
 *
 * `lookAt` is deliberately a POINTER, never an instruction. "Turn 4, on entry"
 * tells the driver where the evidence is; "brake later into Turn 4" would be a
 * guess about a decision the telemetry never recorded. See lib/proctor/explain
 * for the reasoning behind that line and why it sits where it does.
 *
 * On screen it is the headline alone; the detail and the pointer are behind
 * an (i) (2026-12-12, "less words"). */

import { Lightbulb, Crosshair } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import { CH, dim } from "@/lib/proctor/channels";
import type { Explanation } from "@/lib/proctor/explain";

export default function Explain({
  items,
  compact = false,
  max,
}: {
  items: Explanation[];
  /** Headline only — for rails and cards where the detail would not fit. */
  compact?: boolean;
  max?: number;
}) {
  const shown = max != null ? items.slice(0, max) : items;
  if (shown.length === 0) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: compact ? 8 : 6 }}>
      {shown.map((e, i) => (
        <div key={`${e.headline}-${i}`} style={{ display: "flex", gap: 9, alignItems: "flex-start" }}>
          <Lightbulb
            size={13}
            strokeWidth={1.8}
            color={CH.a}
            style={{ flex: "none", marginTop: 3, opacity: 0.85 }}
            aria-hidden
          />
          <div style={{ minWidth: 0, display: "flex", alignItems: "flex-start", gap: 6 }}>
            <p
              style={{
                margin: 0,
                fontSize: compact ? 12 : 12.5,
                lineHeight: 1.55,
                color: "var(--color-text)",
                textWrap: "pretty",
              }}
            >
              {e.headline}
            </p>
            {/* The detail and where to look sit behind the (i): the headline
                is the finding, the rest is how it was read. */}
            {!compact && (e.detail || e.lookAt) && (
              <span style={{ marginTop: 1 }}>
                <Fine label="More about this" align="left" width={360}>
                  {e.detail}
                  {e.lookAt && (
                    <span style={{ display: "flex", alignItems: "center", gap: 6, marginTop: e.detail ? 6 : 0, color: dim(55) }}>
                      <Crosshair size={11} strokeWidth={2} color={CH.b} aria-hidden />
                      <span>
                        <span style={{ color: dim(40) }}>where to look: </span>
                        {e.lookAt}
                      </span>
                    </span>
                  )}
                </Fine>
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The same, as one leading paragraph rather than a list. Used where a screen
 *  needs a single sentence at the top before any chart. */
export function Lede({ item }: { item: Explanation | null }) {
  if (!item) return null;
  return (
    <div style={{ maxWidth: 900 }}>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, textWrap: "pretty" }}>
        {item.headline}
      </p>
      {item.detail && (
        <p
          style={{
            margin: "7px 0 0",
            fontSize: 12,
            lineHeight: 1.65,
            color: dim(58),
            textWrap: "pretty",
          }}
        >
          {item.detail}
        </p>
      )}
    </div>
  );
}
