"use client";

/* A popover drawn on top of the page rather than inside the thing it opens
 * from.
 *
 * Inside a workspace panel an absolutely placed popover is cut off at the
 * panel's edge, and `position: fixed` does not help either: the grid moves
 * panels with CSS transforms, and a transformed ancestor becomes what "fixed"
 * is measured from. So the popover is portalled to <body> and placed against
 * its anchor's on-screen box, below it, or above when there is no room below,
 * and kept inside the window. It follows the anchor when anything scrolls.
 *
 * When it fits on neither side (a long menu on a phone), it goes on the side
 * with more room and scrolls inside itself; without that, its last items sat
 * below the bottom of the screen with no way to reach them. */

import { forwardRef, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const EDGE = 8;

type Props = {
  anchor: React.RefObject<HTMLElement | null>;
  /** Line the popover's left edge up with the anchor's, or its right edges. */
  align?: "left" | "right";
  /** Pixels between the anchor and the popover. */
  gap?: number;
  /** Nudge sideways from the aligned edge, in pixels. */
  shift?: number;
} & React.HTMLAttributes<HTMLDivElement>;

const Floating = forwardRef<HTMLDivElement, Props>(function Floating(
  { anchor, align = "left", gap = 6, shift = 0, style, children, ...rest },
  outer,
) {
  const own = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState<{ left: number; top: number; room: number | null } | null>(null);
  // The height cap this placement set, if any (see below).
  const capped = useRef<number | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const p = own.current;
      if (!a || !p) return;
      const w = p.offsetWidth;
      // Its height as drawn, under any cap of its own; once this placement
      // has capped it, its full height, so the cap does not undo itself.
      const h = capped.current != null ? p.scrollHeight : p.offsetHeight;
      let left = (align === "right" ? a.right - w : a.left) + shift;
      left = Math.min(Math.max(EDGE, left), window.innerWidth - w - EDGE);
      const below = window.innerHeight - EDGE - (a.bottom + gap);
      const above = a.top - gap - EDGE;
      let top: number;
      let room: number | null = null;
      if (h <= below) top = a.bottom + gap;
      else if (h <= above) top = a.top - gap - h;
      else if (below >= above) {
        room = Math.max(80, Math.floor(below));
        top = a.bottom + gap;
      } else {
        room = Math.max(80, Math.floor(above));
        top = a.top - gap - room;
      }
      capped.current = room;
      setAt((o) => (o && o.left === left && o.top === top && o.room === room ? o : { left, top, room }));
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    const ro = new ResizeObserver(place);
    if (own.current) ro.observe(own.current);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      ro.disconnect();
    };
  }, [anchor, align, gap, shift]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      {...rest}
      ref={(el) => {
        own.current = el;
        if (typeof outer === "function") outer(el);
        else if (outer) outer.current = el;
      }}
      style={{
        ...style,
        ...(at?.room != null && {
          maxHeight: style?.maxHeight == null ? at.room : `min(${cssLength(style.maxHeight)}, ${at.room}px)`,
          overflowY: style?.overflowY ?? "auto",
        }),
        position: "fixed",
        left: at?.left ?? 0,
        top: at?.top ?? 0,
        // Measured before it is seen, so it never flashes at the corner.
        visibility: at ? "visible" : "hidden",
      }}
    >
      {children}
    </div>,
    document.body,
  );
});

function cssLength(v: string | number): string {
  return typeof v === "number" ? `${v}px` : v;
}

export default Floating;
