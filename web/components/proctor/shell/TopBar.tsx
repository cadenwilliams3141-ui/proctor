"use client";

import StintWatch from "@/components/proctor/shell/StintWatch";
import { dim } from "@/lib/proctor/channels";
import { useProctor, type Screen } from "@/lib/proctor/store";

const TITLE: Record<Screen, { title: string; sub: string }> = {
  sessions: { title: "Sessions", sub: "every session the rig watcher has sent, and a way to add one" },
  lap: { title: "Lap", sub: "one lap against your best, corner by corner" },
  rig: { title: "Rig", sub: "the layout you drive from, and how its hardware read this session" },
  anatomy: { title: "Anatomy", sub: "a GT3 racer taken apart, and the rig hardware that stands in for each system" },
};

export default function TopBar() {
  const { state } = useProctor();
  const meta = TITLE[state.screen];

  return (
    <header
      style={{
        height: 46,
        flex: "none",
        display: "flex",
        alignItems: "center",
        gap: "var(--space-4)",
        padding: "0 var(--space-6)",
        minWidth: 0,
        boxShadow: `inset 0 -1px 0 ${dim(8)}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--space-3)", minWidth: 0 }}>
        <span style={{ font: "500 14px var(--font-heading)" }}>{meta.title}</span>
        <span
          style={{ fontSize: 11.5, color: dim(45), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
        >
          {meta.sub}
        </span>
      </div>
      <StintWatch />
    </header>
  );
}
