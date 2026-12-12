"use client";

/* The (i). One short sentence goes on screen; the fine print — how it was
 * measured, what it leaves out, the grade scale — sits behind this, one click
 * away and never in the way. Round 1 of the redesign: "one short sentence per
 * number; (i) for the fine print". */

import { useEffect, useId, useRef, useState } from "react";

import Floating from "@/components/proctor/ui/Floating";
import { dim } from "@/lib/proctor/channels";

export default function Fine({
  children,
  label = "How this is measured",
  align = "right",
  width = 300,
}: {
  children: React.ReactNode;
  label?: string;
  align?: "left" | "right";
  /** The popover's width; a long note reads better wider than tall. */
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || pop.current?.contains(t)) return;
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
    <span ref={box} style={{ position: "relative", display: "inline-flex", flex: "none" }}>
      <button
        type="button"
        className="pk"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        title={label}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        style={{
          width: 17,
          height: 17,
          borderRadius: "50%",
          border: 0,
          padding: 0,
          display: "grid",
          placeItems: "center",
          font: "italic 600 10px Georgia, serif",
          color: open ? "var(--color-bg)" : dim(55),
          background: open ? dim(80) : "transparent",
          boxShadow: `inset 0 0 0 1px ${dim(open ? 80 : 26)}`,
        }}
      >
        i
      </button>
      {open && (
        <Floating
          ref={pop}
          anchor={box}
          align={align}
          gap={5}
          id={id}
          role="note"
          onClick={(e) => e.stopPropagation()}
          style={{
            zIndex: 60,
            width,
            maxHeight: "min(420px, 70vh)",
            overflowY: "auto",
            padding: "9px 11px",
            borderRadius: "var(--radius-md)",
            background: "var(--color-surface)",
            boxShadow: "var(--shadow-md)",
            fontSize: 11.5,
            lineHeight: 1.55,
            color: dim(72),
            textAlign: "left",
            whiteSpace: "normal",
            fontStyle: "normal",
            fontWeight: 400,
          }}
        >
          {children}
        </Floating>
      )}
    </span>
  );
}

/** The More fold-out. One level deep, per round 2: no fold inside a fold. */
export function More({
  children,
  hint,
  label = "More",
}: {
  children: React.ReactNode;
  /** What is under the fold, e.g. "ABS, left-foot braking, hills". */
  hint?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section style={{ marginTop: 14 }}>
      <button
        type="button"
        className="pk"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 8,
          padding: "6px 0",
          border: 0,
          background: "transparent",
          color: dim(70),
          font: "500 12px var(--font-heading)",
        }}
      >
        <span style={{ display: "inline-block", width: 10, transform: open ? "rotate(90deg)" : "none", transition: "transform .15s" }}>
          ›
        </span>
        {label}
        {hint && !open && <span style={{ fontWeight: 400, fontSize: 11.5, color: dim(42) }}>{hint}</span>}
      </button>
      {open && <div style={{ paddingTop: 8, animation: "fadeIn .2s both" }}>{children}</div>}
    </section>
  );
}
