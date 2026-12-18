"use client";

/* The look: a theme and an accent, picked from the top bar and kept in this
 * browser. Every pairing on offer is checked for legible text (theme.ts,
 * theme.test.ts, and the browser smoke's contrast scan).
 *
 * Changing the look sets the attributes on <html> the look's CSS keys on (so
 * the page's own colours change at once), refills the JS colours that SVG,
 * canvas and WebGL draw with (channels.setPalette), and redraws the app below
 * the providers (AppShell keys on `version`), so nothing drawn in the old
 * colours survives. The store, the open uploads and the layout are above that
 * and are kept.
 *
 * The page opens in the kept look before it paints: a script in <head> sets
 * the attributes (theme.lookBootScript). The server cannot know the look, so it
 * renders the default one, and the first client render matches it; after that
 * one redraw puts the kept look's colours everywhere. */

import { Palette } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import Floating from "@/components/proctor/ui/Floating";
import { setPalette } from "@/lib/proctor/channels";
import {
  ACCENT_IDS,
  ACCENTS,
  DEFAULT_LOOK,
  LOOK_KEY,
  THEME_IDS,
  THEMES,
  lookFromDocument,
  palette,
  sameLook,
  type Look,
} from "@/lib/proctor/theme";

interface LookState {
  look: Look;
  /** Bumps on each change: AppShell redraws everything below the providers. */
  version: number;
  setLook: (look: Look, focus?: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The option to focus once the redraw is done (data-look attribute). */
  takeFocus: () => string | null;
}

const LookContext = createContext<LookState | null>(null);

export function useLook(): LookState {
  const v = useContext(LookContext);
  if (!v) throw new Error("useLook outside LookProvider");
  return v;
}

/** Put a look on the page: attributes, JS colours, and the browser's copy. */
export function applyLook(look: Look): void {
  const el = document.documentElement;
  el.setAttribute("data-theme", look.theme);
  el.setAttribute("data-accent", look.accent);
  el.setAttribute("data-scheme", THEMES[look.theme].scheme);
  setPalette(palette(look));
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    // Private browsing or storage full: the look holds until the page closes.
  }
}

export function LookProvider({ children }: { children: React.ReactNode }) {
  const [look, setLookState] = useState<Look>(DEFAULT_LOOK);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState(false);
  const focus = useRef<string | null>(null);

  // The look the page opened in. Not the default: redraw once, so what the
  // server drew in the default colours is drawn again in these.
  useEffect(() => {
    const kept = lookFromDocument();
    if (!sameLook(kept, DEFAULT_LOOK)) {
      setLookState(kept);
      setVersion((v) => v + 1);
    }
  }, []);

  const setLook = useCallback((next: Look, focusOn?: string) => {
    applyLook(next);
    focus.current = focusOn ?? null;
    setLookState(next);
    setVersion((v) => v + 1);
  }, []);

  const takeFocus = useCallback(() => {
    const f = focus.current;
    focus.current = null;
    return f;
  }, []);

  const value = useMemo(() => ({ look, version, setLook, open, setOpen, takeFocus }), [look, version, setLook, open, takeFocus]);
  return <LookContext.Provider value={value}>{children}</LookContext.Provider>;
}

/** The top bar's button and its popover. */
export function LookButton() {
  const { look, setLook, open, setOpen, takeFocus } = useLook();
  const anchor = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  // Close on a click outside or Escape (the popover's own Escape returns
  // focus to the button).
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || pop.current?.contains(t)) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      anchor.current?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open, setOpen]);

  // After a change redraws the bar, put focus back on the option picked.
  useLayoutEffect(() => {
    if (!open) return;
    const f = takeFocus();
    if (f) pop.current?.querySelector<HTMLElement>(`[data-look="${f}"]`)?.focus();
  }, [open, takeFocus]);

  const scheme = THEMES[look.theme].scheme;

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="pk look-open"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Look"
        title="Theme and accent colour"
        onClick={() => setOpen(!open)}
      >
        <Palette size={14} strokeWidth={2} aria-hidden />
      </button>
      {open && (
        <Floating ref={pop} anchor={anchor} align="right" role="dialog" aria-label="Look" className="look-pop">
          <div className="look-head">Theme</div>
          <div className="look-row" role="group" aria-label="Theme">
            {THEME_IDS.map((id) => {
              const t = THEMES[id];
              const a = ACCENTS[look.accent][t.scheme];
              const on = look.theme === id;
              return (
                <button
                  key={id}
                  type="button"
                  className="look-opt"
                  aria-pressed={on}
                  data-look={`theme-${id}`}
                  onClick={() => !on && setLook({ ...look, theme: id }, `theme-${id}`)}
                >
                  {/* A small picture of the theme: its ground, a panel, a line
                      of text and the accent. Colours from theme.ts. */}
                  <span className="look-swatch" aria-hidden style={{ background: t.bg }}>
                    <span style={{ background: t.surface }}>
                      <i style={{ background: t.text }} />
                      <i style={{ background: a.ramp[3] }} />
                    </span>
                  </span>
                  <span>{t.name}</span>
                </button>
              );
            })}
          </div>
          <div className="look-head">Accent</div>
          <div className="look-row" role="group" aria-label="Accent">
            {ACCENT_IDS.map((id) => {
              const on = look.accent === id;
              return (
                <button
                  key={id}
                  type="button"
                  className="look-opt look-opt-accent"
                  aria-pressed={on}
                  data-look={`accent-${id}`}
                  onClick={() => !on && setLook({ ...look, accent: id }, `accent-${id}`)}
                >
                  <span className="look-dot" aria-hidden style={{ background: ACCENTS[id][scheme].ramp[3] }} />
                  <span>{ACCENTS[id].name}</span>
                </button>
              );
            })}
          </div>
          <p className="look-note">Every pairing keeps text at 4.5:1 or more. Lap A takes the accent.</p>
        </Floating>
      )}
    </>
  );
}
