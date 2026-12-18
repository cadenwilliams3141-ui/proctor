"use client";

/* The panel workspace: the Lap screen's panels on a grid the driver arranges.
 *
 * The arithmetic (panels, presets, saved layouts, what a drop or a resize
 * does) is lib/proctor/workspace.ts. This file holds the layout in state,
 * keeps it in the browser, and draws the grid: each panel is dragged by its
 * header, resized from its right and bottom edges, and has two buttons, one to
 * fill the workspace and one to close it. Closed panels come back from the
 * Panels menu in the top bar.
 *
 * react-grid-layout's own rule for a drop pushes the panel underneath down,
 * which on a screen the panels fill means off the bottom of it. So the grid
 * is given a compactor of our own: while a panel is moved or resized it lays
 * out the panels as dropPanel or resizePanel would from where they were when
 * the move began. The preview the driver sees while dragging is therefore the
 * layout they get on letting go.
 *
 * The layout is per browser, not per driver: it lives in localStorage, so the
 * rig monitor and a laptop can each keep the arrangement that suits them. So
 * do the layouts the driver names (2026-12-14), which sit beside the presets
 * in the top bar; another tab of the same browser picks a change to them up. */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import ReactGridLayout, { type Compactor, type Layout } from "react-grid-layout";
import { ChevronRight, GripVertical, Maximize2, Minimize2, X } from "lucide-react";

import { dim } from "@/lib/proctor/channels";
import {
  COLS,
  LAYOUTS_KEY,
  PANELS,
  ROWS,
  STORAGE_KEY,
  addPanel,
  cleanItems,
  deleteLayout,
  dropPanel,
  presetItems,
  presetOf,
  readLayouts,
  readSaved,
  removePanel,
  renameLayout,
  resizePanel,
  rowHeightFor,
  saveLayout,
  STACK_BELOW,
  stackLayout,
  savedItems,
  savedOf,
  toLayouts,
  toSaved,
  type Item,
  type PanelId,
  type PresetId,
  type SavedLayout,
} from "@/lib/proctor/workspace";

/** Gap between panels, and round the edge of the grid, in pixels. */
const MARGIN = 10;
/** The shortest a grid row gets before the workspace scrolls instead. */
const ROW_FLOOR = 16;

interface WorkspaceState {
  items: Item[];
  /** Which preset the layout still is, or null once the driver has moved it. */
  preset: PresetId | null;
  shown: (id: PanelId) => boolean;
  applyPreset: (id: PresetId) => void;
  /** The layouts the driver has named, in the order they were first saved. */
  saved: SavedLayout[];
  /** Which named layout the arrangement is, or null. */
  savedName: string | null;
  /** The named layout last put on screen or saved, so saving again after a
   *  change can offer to replace it. */
  lastSaved: string | null;
  applySaved: (name: string) => void;
  /** Keep the arrangement under `name`; false when that is refused. */
  saveAs: (name: string) => boolean;
  renameSaved: (from: string, to: string) => void;
  deleteSaved: (name: string) => void;
  toggle: (id: PanelId) => void;
  /** Show a panel if it is closed, and bring it to the front if one fills the
   *  workspace. Used when something on screen points at a panel. */
  reveal: (id: PanelId) => void;
  setItems: (items: Item[]) => void;
  maximized: PanelId | null;
  setMaximized: (id: PanelId | null) => void;
  /** On a phone, which panels the driver has opened or shut by their header.
   *  A panel not named here is open only if it is first in the stack. */
  folds: Partial<Record<PanelId, boolean>>;
  setFold: (id: PanelId, open: boolean) => void;
}

const Ctx = createContext<WorkspaceState | null>(null);

export function useWorkspace(): WorkspaceState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWorkspace outside WorkspaceProvider");
  return v;
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  /* The server has no localStorage, so the first render is the default preset
     and the saved layout replaces it once mounted. The grid itself waits for a
     measured width, so it never draws the default first. */
  const [items, setItemsRaw] = useState<Item[]>(() => readSaved(null));
  const [loaded, setLoaded] = useState(false);
  const [maximized, setMaximized] = useState<PanelId | null>(null);
  const [saved, setSaved] = useState<SavedLayout[]>([]);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  /* On a phone the stack opens on its first panel and the rest are shut to
     their headers: a quick look between stints is the card, and the map and
     the traces are a tap away (2026-12-18). What the driver opens or shuts
     holds while the app is open, across pages and sessions; it is not kept
     in the browser, so the next visit is a quick look again. */
  const [folds, setFolds] = useState<Partial<Record<PanelId, boolean>>>({});
  const setFold = useCallback((id: PanelId, open: boolean) => setFolds((f) => ({ ...f, [id]: open })), []);

  useEffect(() => {
    try {
      setItemsRaw(readSaved(window.localStorage.getItem(STORAGE_KEY)));
      setSaved(readLayouts(window.localStorage.getItem(LAYOUTS_KEY)));
    } catch {
      // Storage blocked (private window, a policy): the preset stands.
    }
    setLoaded(true);
    // Another tab of this browser saved, renamed or deleted one. (The layout
    // in use is left alone: each tab keeps the one on its own screen.)
    const other = (e: StorageEvent) => {
      if (e.key === LAYOUTS_KEY) setSaved(readLayouts(e.newValue));
    };
    window.addEventListener("storage", other);
    return () => window.removeEventListener("storage", other);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, toSaved(items));
    } catch {
      // Not kept this time; the layout still works for this visit.
    }
  }, [items, loaded]);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(LAYOUTS_KEY, toLayouts(saved));
    } catch {
      // As above: kept for this visit only.
    }
  }, [saved, loaded]);

  const setItems = useCallback((next: Item[]) => {
    // Only a real change is a new state: the grid reports its layout on every
    // render, and echoing that back would loop.
    setItemsRaw((prev) => (toSaved(prev) === toSaved(next) ? prev : next));
  }, []);

  const value = useMemo<WorkspaceState>(() => {
    const shown = (id: PanelId) => items.some((it) => it.i === id);
    return {
      items,
      preset: presetOf(items),
      shown,
      applyPreset: (id) => {
        setMaximized(null);
        setItemsRaw(presetItems(id));
      },
      saved,
      savedName: savedOf(saved, items),
      lastSaved: lastSaved && saved.some((l) => l.name === lastSaved) ? lastSaved : null,
      applySaved: (name) => {
        const next = savedItems(saved, name);
        if (!next) return;
        setMaximized(null);
        setItemsRaw(next);
        setLastSaved(name);
      },
      saveAs: (name) => {
        const next = saveLayout(saved, name, items);
        if (next === saved) return false;
        setSaved(next);
        setLastSaved(savedOf(next, items));
        return true;
      },
      renameSaved: (from, to) => {
        const next = renameLayout(saved, from, to);
        if (next === saved) return;
        setSaved(next);
        if (lastSaved === from) setLastSaved(next[saved.findIndex((l) => l.name === from)]?.name ?? null);
      },
      deleteSaved: (name) => setSaved(deleteLayout(saved, name)),
      toggle: (id) => {
        if (shown(id)) {
          if (maximized === id) setMaximized(null);
          setItemsRaw(removePanel(items, id));
        } else {
          setItemsRaw(addPanel(items, id));
          setFold(id, true);
        }
      },
      reveal: (id) => {
        if (!shown(id)) setItemsRaw(addPanel(items, id));
        if (maximized && maximized !== id) setMaximized(null);
        setFold(id, true);
      },
      setItems,
      maximized: maximized && shown(maximized) ? maximized : null,
      setMaximized,
      folds,
      setFold,
    };
  }, [items, maximized, setItems, saved, lastSaved, folds, setFold]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Width and height of an element, kept current. */
function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.floor(e.contentRect.width);
      const h = Math.floor(e.contentRect.height);
      setBox((b) => (b && b.w === w && b.h === h ? b : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, box };
}

/** A move or resize in progress, and the layout as it was when it began. */
type Gesture = { kind: "drag" | "resize"; id: PanelId; origin: Item[] };

export default function Workspace({ render }: { render: (id: PanelId) => React.ReactNode }) {
  const { items, setItems, maximized, setMaximized, toggle, folds, setFold } = useWorkspace();
  const { ref, box } = useBox<HTMLDivElement>();

  const gesture = useRef<Gesture | null>(null);
  /* One object for the grid's lifetime: the grid re-lays itself out when its
     compactor changes, so a new one per render would be a layout per render. */
  const compactor = useMemo<Compactor>(
    () => ({
      type: null,
      allowOverlap: true,
      compact(layout) {
        const g = gesture.current;
        const me = g && layout.find((l) => l.i === g.id);
        if (!g || !me) return layout;
        const next = g.kind === "drag" ? dropPanel(g.origin, g.id, me.x, me.y) : resizePanel(g.origin, g.id, me.w, me.h);
        return layout.map((l) => {
          const it = next.find((n) => n.i === l.i);
          return it ? { ...l, x: it.x, y: it.y, w: it.w, h: it.h } : l;
        });
      },
    }),
    [],
  );
  /* A panel opened from the menu onto a full screen goes under the others,
     below the bottom edge, so it is scrolled to: otherwise ticking it in the
     menu would look like nothing happened. */
  const seen = useRef<Set<PanelId> | null>(null);
  useEffect(() => {
    const now = new Set(items.map((it) => it.i));
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    const added = items.find((it) => !before.has(it.i));
    if (!added) return;
    const t = window.setTimeout(() => {
      ref.current?.querySelector(`[data-panel="${added.i}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 250);
    return () => window.clearTimeout(t);
  }, [items, ref]);

  const begin = (kind: Gesture["kind"]) => (_l: Layout, item: { i: string } | null) => {
    if (item) gesture.current = { kind, id: item.i as PanelId, origin: items };
  };
  const end = (finalLayout: Layout) => {
    gesture.current = null;
    const clean = cleanItems(finalLayout as unknown);
    if (clean) setItems(clean);
  };

  const rowHeight = box ? rowHeightFor(box.h, MARGIN, ROW_FLOOR) : 0;
  // A maximised panel is the only one drawn, across the whole grid. The
  // others are left out rather than hidden, so nothing behind it keeps working.
  const visible: Item[] = maximized ? [{ i: maximized, x: 0, y: 0, w: COLS, h: ROWS }] : items;
  const layout: Layout = visible.map((it) => ({
    ...it,
    minW: PANELS[it.i].minW,
    minH: PANELS[it.i].minH,
    static: maximized != null,
  }));

  // On a phone the grid is a single column instead: same panels, same order,
  // full width, no dragging (lib/proctor/workspace.ts, STACK_BELOW).
  const stacked = box != null && box.w > 0 && box.w < STACK_BELOW;
  const fold = (id: PanelId, open: boolean) => {
    setFold(id, !open);
    if (!open)
      window.setTimeout(() => {
        ref.current?.querySelector(`[data-panel="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 60);
  };
  const head = (it: Item, open?: boolean) => (
    <header
      className={stacked ? "ws-head ws-stack" : "ws-head ws-drag"}
      title={stacked ? undefined : "Drag to move. Drag an edge or the corner to resize."}
    >
      {!stacked && <GripVertical size={13} strokeWidth={2} style={{ flex: "none", color: dim(32) }} />}
      {open == null ? (
        <>
          <span className="ws-title">{PANELS[it.i].title}</span>
          <span style={{ flex: 1 }} />
        </>
      ) : (
        <button type="button" className="ws-fold" aria-expanded={open} onClick={() => fold(it.i, open)}>
          <ChevronRight size={14} className="ws-chev" aria-hidden />
          <span className="ws-title">{PANELS[it.i].title}</span>
        </button>
      )}
      <button
        type="button"
        className="ws-btn ws-nodrag pk"
        aria-label={maximized === it.i ? `Put ${PANELS[it.i].title} back` : `Fill the screen with ${PANELS[it.i].title}`}
        title={maximized === it.i ? "Put it back" : "Fill the screen"}
        onClick={() => setMaximized(maximized === it.i ? null : it.i)}
      >
        {maximized === it.i ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
      </button>
      {maximized == null && (
        <button
          type="button"
          className="ws-btn ws-nodrag pk"
          aria-label={`Close ${PANELS[it.i].title}`}
          title="Close (bring it back from Panels, top right)"
          onClick={() => toggle(it.i)}
        >
          <X size={13} />
        </button>
      )}
    </header>
  );

  return (
    <div ref={ref} className="scrollpane ws" style={{ flex: 1, minHeight: 0, position: "relative" }}>
      {stacked ? (
        <div style={{ display: "flex", flexDirection: "column", gap: MARGIN, padding: MARGIN }}>
          {(maximized ? [{ id: maximized, height: box.h - 2 * MARGIN }] : stackLayout(items, box.h)).map(({ id, height }, k) => {
            const it = visible.find((v) => v.i === id)!;
            // A shut panel is its header alone: what it would draw is not
            // drawn at all, so a phone does not pay for a map nobody opened.
            const open = maximized != null || (folds[id] ?? k === 0);
            return (
              <div key={id} className="ws-panel" data-panel={id} data-open={open} style={{ height: open ? height : "auto", flex: "none" }}>
                {head(it, maximized ? undefined : open)}
                {open && <div className="ws-body">{render(id)}</div>}
              </div>
            );
          })}
        </div>
      ) : (
        box &&
        box.w > 0 && (
          <ReactGridLayout
            width={box.w}
            layout={layout}
            gridConfig={{ cols: COLS, rowHeight, margin: [MARGIN, MARGIN], containerPadding: [MARGIN, MARGIN] }}
            dragConfig={{ enabled: maximized == null, handle: ".ws-drag", cancel: ".ws-nodrag", enableUserSelectHack: false }}
            resizeConfig={{ enabled: maximized == null, handles: ["s", "e", "se"] }}
            compactor={compactor}
            onDragStart={begin("drag")}
            onResizeStart={begin("resize")}
            onDragStop={end}
            onResizeStop={end}
          >
            {visible.map((it) => (
              <div key={it.i} className="ws-panel" data-panel={it.i}>
                {head(it)}
                <div className="ws-body">{render(it.i)}</div>
              </div>
            ))}
          </ReactGridLayout>
        )
      )}
      {box && items.length === 0 && (
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", fontSize: 12.5, color: dim(50) }}>
          Every panel is closed. Open one from Panels, top right, or pick a layout there.
        </div>
      )}
    </div>
  );
}
