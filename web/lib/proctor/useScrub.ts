"use client";

/* Pointer plumbing for the shared cursor. The arithmetic lives in scrub.ts,
 * where it is tested; this file only turns pointer events into it.
 *
 * Every pointer move would otherwise dispatch into the store, and a store
 * update re-renders every consumer. Pointer events can arrive faster than the
 * screen refreshes, so the latest value is held and written once per frame. */

import { useCallback, useEffect, useRef } from "react";

import { nearestSample } from "@/lib/proctor/scrub";

/** A callback that runs at most once per animation frame, with the latest value. */
export function useFrameCallback<T>(fn: (v: T) => void): (v: T) => void {
  const latest = useRef<{ v: T } | null>(null);
  const frame = useRef<number | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(
    () => () => {
      if (frame.current != null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  return useCallback((v: T) => {
    latest.current = { v };
    if (frame.current != null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const held = latest.current;
      latest.current = null;
      if (held) fnRef.current(held.v);
    });
  }, []);
}

/** A pointer position in the SVG's own viewBox units. */
export function toViewBox(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } | null {
  const m = svg.getScreenCTM();
  if (!m) return null;
  const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
  return { x: p.x, y: p.y };
}

/** Press-and-drag along a drawn path. `xs`/`ys` are the samples' positions in
 *  viewBox units. A press further than `grab` units from the path does nothing,
 *  so a click on empty space round the circuit never moves the cursor. */
export function usePathScrub({
  xs,
  ys,
  onIndex,
  onEnd,
  grab = 36,
}: {
  xs: ArrayLike<number>;
  ys: ArrayLike<number>;
  onIndex: (index: number) => void;
  onEnd?: (index: number) => void;
  grab?: number;
}) {
  const last = useRef<number | null>(null);
  const emit = useFrameCallback(onIndex);

  const at = (e: React.PointerEvent<SVGSVGElement>, around: number | null) => {
    const p = toViewBox(e.currentTarget, e.clientX, e.clientY);
    if (!p) return null;
    return nearestSample(p.x, p.y, xs, ys, around);
  };

  return {
    onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.button !== 0) return;
      const hit = at(e, null);
      if (!hit || hit.dist > grab) return;
      last.current = hit.index;
      e.currentTarget.setPointerCapture(e.pointerId);
      emit(hit.index);
    },
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => {
      if (last.current == null) return;
      const hit = at(e, last.current);
      if (!hit) return;
      last.current = hit.index;
      emit(hit.index);
    },
    onPointerUp: (e: React.PointerEvent<SVGSVGElement>) => {
      if (last.current == null) return;
      const i = last.current;
      last.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      onEnd?.(i);
    },
    onPointerCancel: () => {
      last.current = null;
    },
  };
}
