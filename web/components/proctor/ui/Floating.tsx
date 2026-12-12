"use client";

/* A popover drawn on top of the page rather than inside the thing it opens
 * from.
 *
 * Inside a workspace panel an absolutely placed popover is cut off at the
 * panel's edge, and `position: fixed` does not help either: the grid moves
 * panels with CSS transforms, and a transformed ancestor becomes what "fixed"
 * is measured from. So the popover is portalled to <body> and placed against
 * its anchor's on-screen box, below it, or above when there is no room below,
 * and kept inside the window. It follows the anchor when anything scrolls. */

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
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const p = own.current;
      if (!a || !p) return;
      const w = p.offsetWidth;
      const h = p.offsetHeight;
      let left = (align === "right" ? a.right - w : a.left) + shift;
      left = Math.min(Math.max(EDGE, left), window.innerWidth - w - EDGE);
      let top = a.bottom + gap;
      if (top + h > window.innerHeight - EDGE && a.top - gap - h >= EDGE) top = a.top - gap - h;
      setAt((o) => (o && o.left === left && o.top === top ? o : { left, top }));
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

export default Floating;
