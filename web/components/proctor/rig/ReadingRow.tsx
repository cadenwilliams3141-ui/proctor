"use client";

/* One line of the Rig page's readings: a name, a value, a few words, and the
   longer story behind an (i). A value the session or the hardware could not
   give is an em dash with its reason beside it, never a zero. */

import type { ReactNode } from "react";

import Fine from "@/components/proctor/lap/Fine";
import { dim } from "@/lib/proctor/channels";

export default function ReadingRow({
  name,
  value,
  say,
  missing,
  fine,
  children,
}: {
  name: string;
  value: string | null;
  say: string;
  missing?: string;
  fine?: string;
  /** Anything that belongs under the line, such as a small table. */
  children?: ReactNode;
}) {
  const absent = value == null;
  return (
    <div className="rh-row" style={{ boxShadow: `inset 0 -1px 0 ${dim(6)}` }}>
      <span className="rh-name" style={{ color: dim(72) }}>{name}</span>
      <span className="num rh-value" style={{ color: absent ? dim(40) : "var(--color-text)" }}>{absent ? "—" : value}</span>
      <span className="rh-say" style={{ color: dim(absent ? 45 : 62), lineHeight: 1.5 }}>
        {absent ? missing ?? "Not measured this session." : say}
      </span>
      <span className="rh-fine">{fine ? <Fine>{fine}</Fine> : null}</span>
      {children && !absent && <div className="rh-more">{children}</div>}
    </div>
  );
}
