"use client";

/* The bar across the top of every screen.
 *
 * Since the 2026-12-12 workspace it also carries what the lap column used to:
 * which session is open (circuit, car, session type, lap count, and the tire
 * wear tag that travels with the session onto every view of it). On the Lap
 * screen's overview it holds the layout controls too: the two preset layouts, the
 * layouts the driver has named (2026-12-14) with the Save menu that keeps,
 * renames and deletes them, and the Panels menu that shows and hides each
 * panel. */

import { useCallback, useEffect, useRef, useState } from "react";
import { Bookmark, ChevronDown, LayoutGrid, Pencil, X } from "lucide-react";

import { LookButton } from "@/components/proctor/shell/Look";
import StintWatch from "@/components/proctor/shell/StintWatch";
import { useWorkspace } from "@/components/proctor/shell/Workspace";
import Floating from "@/components/proctor/ui/Floating";
import { CH, dim } from "@/lib/proctor/channels";
import { trackLabel } from "@/lib/proctor/format";
import { useProctor, type Screen } from "@/lib/proctor/store";
import {
  MAX_NAME,
  MAX_SAVED,
  PANELS,
  PANEL_IDS,
  PRESETS,
  PRESET_IDS,
  checkSave,
  renameProblem,
  type PresetId,
} from "@/lib/proctor/workspace";

/* Titles only: the screens say what they are (2026-12-12, "less words"). */
const TITLE: Record<Screen, { title: string; sub: string }> = {
  sessions: { title: "Sessions", sub: "" },
  lap: { title: "Lap", sub: "" },
  rig: { title: "Rig", sub: "" },
  anatomy: { title: "Anatomy", sub: "" },
};

/** Screens that are a view of the open session, and so name it. */
const NAMES_SESSION = new Set<Screen>(["lap", "rig"]);

export default function TopBar() {
  const { state, bundle } = useProctor();
  const meta = TITLE[state.screen];
  const session = NAMES_SESSION.has(state.screen) ? bundle?.session ?? null : null;
  // The layout controls arrange the overview's panels; a pillar's page has
  // none to arrange.
  const layout = state.screen === "lap" && state.page === "overview" && bundle != null;

  return (
    <header
      className="topbar"
      data-controls={layout ? "layout" : "none"}
      style={{
        height: 46,
        flex: "none",
        display: "flex",
        alignItems: "center",
        gap: "var(--space-4)",
        padding: "0 var(--space-4) 0 var(--space-6)",
        minWidth: 0,
        boxShadow: `inset 0 -1px 0 ${dim(8)}`,
      }}
    >
      <div className="tb-title" style={{ display: "flex", alignItems: "baseline", gap: "var(--space-3)", minWidth: 0, flex: "0 1 auto" }}>
        <span style={{ font: "500 14px var(--font-heading)", flex: "none" }}>{meta.title}</span>
        {session ? (
          <span style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0, fontSize: 12, color: dim(55) }}>
            <span
              style={{
                color: "var(--color-text)",
                fontWeight: 500,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                minWidth: 0,
                flex: "0 1 auto",
              }}
            >
              {trackLabel(session)}
            </span>
            <span className="tb-sub" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flex: "0 1000 auto" }}>
              {[session.car_name, session.session_type, `${session.lap_count} ${session.lap_count === 1 ? "lap" : "laps"}`]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {session.wear_masked && (
              <span
                className="tag-warn"
                style={{ flex: "none" }}
                title="iRacing froze tire wear for this session, so nothing about wear is claimed from it."
              >
                tire wear frozen
              </span>
            )}
          </span>
        ) : (
          <span
            style={{ fontSize: 11.5, color: dim(45), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
          >
            {meta.sub}
          </span>
        )}
      </div>
      <span className="tb-spacer" style={{ flex: 1 }} />
      {layout && <LayoutControls />}
      <LookButton />
      <StintWatch />
    </header>
  );
}

/** Close a popover on a click outside it or its button, or on Escape. */
function useDismiss(
  open: boolean,
  close: () => void,
  anchor: React.RefObject<HTMLElement | null>,
  pop: React.RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || pop.current?.contains(t)) return;
      close();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, close, anchor, pop]);
}

const POP: React.CSSProperties = {
  zIndex: 60,
  padding: "6px",
  borderRadius: "var(--radius-md)",
  background: "var(--color-surface)",
  boxShadow: "var(--shadow-md)",
  fontSize: 12,
};

const FIELD: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  font: "inherit",
  fontSize: 12.5,
  color: "var(--color-text)",
  background: "var(--color-bg)",
  border: 0,
  borderRadius: "var(--radius-sm)",
  boxShadow: `inset 0 0 0 1px ${dim(16)}`,
  padding: "5px 8px",
};

const pill = (on: boolean): React.CSSProperties => ({
  flex: "none",
  border: 0,
  borderRadius: "var(--radius-sm)",
  padding: "5px 10px",
  fontSize: 11.5,
  fontWeight: 500,
  color: on ? "var(--color-on-accent)" : dim(40),
  background: on ? "var(--ch-a)" : dim(8),
  cursor: on ? "pointer" : "default",
});

/** The preset and named layouts, one click each; the Save menu; and the menu
 *  that shows and hides each panel. */
function LayoutControls() {
  const { preset, applyPreset, shown, toggle, saved, savedName, applySaved, items } = useWorkspace();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const closePanels = useCallback(() => setOpen(false), []);
  useDismiss(open, closePanels, anchor, pop);
  /** The arrangement on screen is one nobody has named yet. */
  const unnamed = preset == null && savedName == null && items.length > 0;

  return (
    <div className="tb-controls" style={{ display: "flex", alignItems: "center", gap: 8, flex: "0 1 auto", minWidth: 0 }}>
      <div className="seg scrollpane-x tb-layout-seg" role="group" aria-label="Layout" style={{ minWidth: 0 }}>
        {PRESET_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className="seg-opt"
            data-active={preset === id}
            title={`${PRESETS[id].blurb}. Puts every panel back where this layout has it.`}
            aria-label={PRESETS[id].label}
            onClick={() => applyPreset(id)}
            style={{ fontSize: 11.5, padding: "4px 10px", flex: "none" }}
          >
            {PRESETS[id].label}
          </button>
        ))}
        {saved.map((l) => (
          <button
            key={l.name}
            type="button"
            className="seg-opt"
            data-active={savedName === l.name}
            title={`${l.name}: your layout. Puts every panel back where you saved it.`}
            onClick={() => applySaved(l.name)}
            style={{ fontSize: 11.5, padding: "4px 10px", minWidth: 0, flex: "0 1 auto" }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 120 }}>
              {l.name}
            </span>
          </button>
        ))}
      </div>
      {/* Where four buttons will not fit (a phone, a tablet), one picker: the
          phone's own list, every layout by its full name. */}
      <select
        className="tb-layout-select"
        aria-label="Layout"
        value={preset ? `p:${preset}` : savedName != null ? `s:${savedName}` : ""}
        onChange={(e) => {
          const v = e.target.value;
          if (v.startsWith("p:")) applyPreset(v.slice(2) as PresetId);
          else if (v.startsWith("s:")) applySaved(v.slice(2));
        }}
      >
        {preset == null && savedName == null && (
          <option value="" disabled>
            Your arrangement
          </option>
        )}
        {PRESET_IDS.map((id) => (
          <option key={id} value={`p:${id}`}>
            {PRESETS[id].label}
          </option>
        ))}
        {saved.map((l) => (
          <option key={l.name} value={`s:${l.name}`}>
            {l.name}
          </option>
        ))}
      </select>
      <SaveMenu unnamed={unnamed} />
      <button
        ref={anchor}
        type="button"
        className="pk"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Panels"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "4px 8px 4px 9px",
          border: 0,
          borderRadius: "var(--radius-md)",
          fontSize: 11.5,
          color: dim(70),
          background: open ? dim(7) : "transparent",
          boxShadow: `inset 0 0 0 1px ${dim(open ? 18 : 12)}`,
        }}
      >
        <LayoutGrid size={13} strokeWidth={2} />
        <span className="tb-panels-label">Panels</span>
        <ChevronDown size={12} strokeWidth={2} color={dim(50)} />
      </button>
      {open && (
        <Floating
          ref={pop}
          anchor={anchor}
          align="right"
          role="dialog"
          aria-label="Panels"
          style={{ ...POP, width: 300 }}
        >
          {PANEL_IDS.map((id) => {
            const on = shown(id);
            return (
              <label
                key={id}
                className="lrow"
                style={{ display: "flex", gap: 9, alignItems: "flex-start", padding: "6px 8px", borderRadius: 6 }}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(id)}
                  style={{ marginTop: 2, accentColor: CH.a }}
                />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", color: on ? "var(--color-text)" : dim(62), fontWeight: 500 }}>
                    {PANELS[id].title}
                  </span>
                  <span style={{ display: "block", fontSize: 11, color: dim(45), lineHeight: 1.4 }}>{PANELS[id].blurb}</span>
                </span>
              </label>
            );
          })}
          <div style={{ fontSize: 10.5, lineHeight: 1.5, color: dim(42), padding: "6px 8px 4px", boxShadow: `inset 0 1px 0 ${dim(8)}` }}>
            Drag a panel by its header; drag its edge or corner to resize it. Layouts are kept in this browser.
          </div>
        </Floating>
      )}
    </div>
  );
}

/** Keep the arrangement on screen under a name, and rename or delete the
 *  ones kept. The button says "Save" only while there is something unnamed
 *  to save; otherwise it is just the icon, for renaming and deleting. */
function SaveMenu({ unnamed }: { unnamed: boolean }) {
  const { items, saved, lastSaved, saveAs, renameSaved, deleteSaved, applySaved, savedName } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    setEditing(null);
    setConfirm(null);
  }, []);
  useDismiss(open, close, anchor, pop);

  const check = checkSave(saved, draft, items);
  const renameWhy = editing ? renameProblem(saved, editing, rename) : null;

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="pk"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unnamed ? "Save this layout" : "Saved layouts"}
        title={unnamed ? "Keep this layout under a name" : saved.length ? "Your saved layouts" : "Saved layouts"}
        onClick={() => {
          if (open) return close();
          // Offer to replace the named layout this one was changed from.
          setDraft(unnamed ? lastSaved ?? "" : "");
          setOpen(true);
        }}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          flex: "none",
          padding: unnamed ? "4px 9px" : "4px 7px",
          border: 0,
          borderRadius: "var(--radius-md)",
          fontSize: 11.5,
          color: unnamed ? "var(--ch-a)" : dim(60),
          background: open ? dim(7) : "transparent",
          boxShadow: `inset 0 0 0 1px ${unnamed ? "var(--color-accent)" : dim(open ? 18 : 12)}`,
        }}
      >
        <Bookmark size={13} strokeWidth={2} />
        {unnamed && <span className="tb-save-label">Save</span>}
      </button>
      {open && (
        <Floating ref={pop} anchor={anchor} align="right" role="dialog" aria-label="Saved layouts" style={{ ...POP, width: 280 }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (check.ok && saveAs(draft)) close();
            }}
            style={{ display: "flex", flexDirection: "column", gap: 6, padding: "6px 8px 8px" }}
          >
            <span style={{ font: "500 12px var(--font-heading)" }}>Save this layout</span>
            <span style={{ display: "flex", gap: 6 }}>
              <input
                autoFocus
                type="text"
                value={draft}
                maxLength={MAX_NAME}
                placeholder="Name, e.g. Rig"
                aria-label="Layout name"
                onChange={(e) => setDraft(e.target.value)}
                style={FIELD}
              />
              <button type="submit" className={check.ok ? "pk" : undefined} disabled={!check.ok} style={pill(check.ok)}>
                {check.ok && check.replaces ? "Replace" : "Save"}
              </button>
            </span>
            {(check.ok ? check.replaces : check.why) && (
              <span style={{ fontSize: 11, lineHeight: 1.4, color: dim(50) }}>
                {check.ok ? `Replaces ${check.replaces}.` : check.why}
              </span>
            )}
          </form>
          {saved.length > 0 && (
            <div style={{ boxShadow: `inset 0 1px 0 ${dim(8)}`, paddingTop: 4 }}>
              {saved.map((l) =>
                editing === l.name ? (
                  <form
                    key={l.name}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (renameWhy) return;
                      renameSaved(l.name, rename);
                      setEditing(null);
                    }}
                    style={{ display: "flex", flexDirection: "column", gap: 4, padding: "4px 8px" }}
                  >
                    <span style={{ display: "flex", gap: 6 }}>
                      <input
                        autoFocus
                        type="text"
                        value={rename}
                        maxLength={MAX_NAME}
                        aria-label={`New name for ${l.name}`}
                        onChange={(e) => setRename(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            setEditing(null);
                          }
                        }}
                        style={FIELD}
                      />
                      <button type="submit" className={renameWhy ? undefined : "pk"} disabled={!!renameWhy} style={pill(!renameWhy)}>
                        Rename
                      </button>
                    </span>
                    {renameWhy && rename.trim() !== "" && (
                      <span style={{ fontSize: 11, color: dim(50) }}>{renameWhy}</span>
                    )}
                  </form>
                ) : (
                  <div
                    key={l.name}
                    className="lrow"
                    onClick={() => applySaved(l.name)}
                    title="Put this layout on screen"
                    style={{ display: "flex", alignItems: "center", gap: 4, padding: "4px 4px 4px 8px", borderRadius: 6 }}
                  >
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        color: savedName === l.name ? "var(--ch-a)" : "var(--color-text)",
                        fontWeight: 500,
                      }}
                    >
                      {l.name}
                    </span>
                    {confirm === l.name ? (
                      <>
                        <button
                          type="button"
                          className="pk"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteSaved(l.name);
                            setConfirm(null);
                          }}
                          style={{ ...pill(true), background: "transparent", color: "var(--ch-loss)", boxShadow: "inset 0 0 0 1px var(--ch-loss)", padding: "3px 8px" }}
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          className="pk"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirm(null);
                          }}
                          style={{ ...pill(false), color: dim(60), cursor: "pointer", padding: "3px 8px" }}
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="ws-btn pk"
                          aria-label={`Rename ${l.name}`}
                          title="Rename"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirm(null);
                            setRename(l.name);
                            setEditing(l.name);
                          }}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="ws-btn pk"
                          aria-label={`Delete ${l.name}`}
                          title="Delete"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditing(null);
                            setConfirm(l.name);
                          }}
                        >
                          <X size={13} />
                        </button>
                      </>
                    )}
                  </div>
                ),
              )}
            </div>
          )}
          <div style={{ fontSize: 10.5, lineHeight: 1.5, color: dim(42), padding: "6px 8px 4px", boxShadow: `inset 0 1px 0 ${dim(8)}` }}>
            {saved.length === 0 && "Arrange the panels, then name the layout here. "}Up to {MAX_SAVED}, kept in this browser.
          </div>
        </Floating>
      )}
    </>
  );
}
