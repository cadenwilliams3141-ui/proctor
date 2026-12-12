"use client";

/* Caveats are kept in full but DEMOTED.
 *
 * Every panel that had an honesty note in the old UI still has it. Since
 * 2026-12-12 ("I want less words") a note sits behind an (i), one click away,
 * instead of in small print under the panel: a panel's own note goes in its
 * title row (Panel puts it there), anywhere else it is an (i) on its own.
 * Nothing was deleted — that distinction is the whole design move.
 *
 * `inline` keeps the old small print for a note that IS the finding, such as
 * why a panel has nothing to draw: missing is not zero, and the reason it is
 * missing is not fine print. */

import { Info } from "lucide-react";

import Fine from "@/components/proctor/lap/Fine";
import { dim } from "@/lib/proctor/channels";

export default function Caveat({
  children,
  icon = true,
  maxWidth,
  style,
  inline = false,
  label = "About this",
}: {
  children: React.ReactNode;
  icon?: boolean;
  maxWidth?: number;
  style?: React.CSSProperties;
  inline?: boolean;
  label?: string;
}) {
  if (!inline) {
    return (
      <span
        style={{
          display: "inline-flex",
          alignSelf: "flex-start",
          margin: style?.margin ?? 0,
          padding: style?.padding,
        }}
      >
        <Fine label={label} align="left" width={360}>
          {children}
        </Fine>
      </span>
    );
  }
  return (
    <p
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 6,
        margin: "var(--space-3) 0 0",
        fontSize: 10.5,
        lineHeight: 1.5,
        color: dim(36),
        maxWidth,
        textWrap: "pretty",
        ...style,
      }}
    >
      {icon && (
        <Info size={12} strokeWidth={1.7} style={{ flex: "none", marginTop: 2 }} aria-hidden />
      )}
      <span>{children}</span>
    </p>
  );
}

/** An eyebrow: 9.5-10px, uppercase, wide tracking. */
export function Eyebrow({
  children,
  size = 10,
  color,
  style,
}: {
  children: React.ReactNode;
  size?: number;
  color?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={{
        font: `500 ${size}px var(--font-heading)`,
        letterSpacing: ".1em",
        textTransform: "uppercase",
        color: color ?? dim(42),
        ...style,
      }}
    >
      {children}
    </div>
  );
}
