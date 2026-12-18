"use client";

/* The stint you just drove, on screen as soon as it is read (Phase 3).
 *
 * Sits at the right of the top bar. While the page is on screen it asks the
 * ingest service what it has been doing (lib/proctor/stintWatch explains
 * where and why there), and:
 *   - while a stint of yours is being read: "Reading your new stint… 0:23";
 *   - when it is read: opens it, if you were following the newest stint and
 *     "open new stints" is on, and says how long it took; otherwise offers it;
 *   - if it could not be read: says so, and where the reason is.
 * After 90 quiet minutes it stops asking, says so, and starts again at the
 * first sign of anyone at the rig. */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CircleAlert, Eye, EyeOff, Loader2, X } from "lucide-react";

import { CH, dim, tint } from "@/lib/proctor/channels";
import { useProctor } from "@/lib/proctor/store";
import {
  clock,
  followsLatest,
  IDLE_STOP_MS,
  laterTiming,
  nextDelay,
  readActivity,
  readyWords,
  stillWatching,
  WATCH_EVERY_MS,
  type Activity,
  type ActivityIngest,
  type ActivityRead,
  type Arrived,
} from "@/lib/proctor/stintWatch";
import { ingestBase, ingestUrl } from "@/lib/proctor/upload";

const FOLLOW_KEY = "proctor-open-new-stints";

function useFollowSetting(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    try {
      setOn(window.localStorage.getItem(FOLLOW_KEY) !== "off");
    } catch {
      /* storage blocked: the default stands */
    }
  }, []);
  const set = useCallback((v: boolean) => {
    setOn(v);
    try {
      window.localStorage.setItem(FOLLOW_KEY, v ? "on" : "off");
    } catch {
      /* the choice lasts this visit */
    }
  }, []);
  return [on, set];
}

type Note =
  | { k: "opened"; arrived: Arrived }
  | { k: "ready"; arrived: Arrived }
  | { k: "failed"; ingest: ActivityIngest };

export default function StintWatch() {
  const { state, dispatch } = useProctor();
  const [follow, setFollow] = useFollowSetting();
  const [watching, setWatching] = useState(true);
  const [reading, setReading] = useState<{ ingest: ActivityIngest; at: number } | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  const id = useId();

  const seen = useRef<Set<number> | null>(null);
  const lastSign = useRef(Date.now());
  const autoOpened = useRef<string | null>(null);
  const live = useRef({ sessionId: state.sessionId, screen: state.screen, follow });
  live.current = { sessionId: state.sessionId, screen: state.screen, follow };

  const sign = useCallback(() => {
    lastSign.current = Date.now();
    setWatching(true);
  }, []);

  // A hand on this page is someone at the rig.
  useEffect(() => {
    const onVisible = () => document.visibilityState === "visible" && sign();
    window.addEventListener("pointerdown", sign);
    window.addEventListener("keydown", sign);
    window.addEventListener("focus", sign);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pointerdown", sign);
      window.removeEventListener("keydown", sign);
      window.removeEventListener("focus", sign);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sign]);

  const apply = useCallback(
    (r: ActivityRead, raw: Activity) => {
      seen.current = r.seen;
      // The note already up learns the rig's part of the timing when it lands.
      setNote((n) => {
        if (!n || n.k === "failed") return n;
        const t = laterTiming(raw, n.arrived.ingestId);
        return t && !Number.isFinite(n.arrived.timing.ready_s) && Number.isFinite(t.ready_s)
          ? { ...n, arrived: { ...n.arrived, timing: t } }
          : n;
      });
      if (r.rigActive) lastSign.current = Date.now();
      setReading(r.reading ? { ingest: r.reading, at: Date.now() } : null);
      if (r.arrived) {
        lastSign.current = Date.now();
        const { sessionId, screen, follow: on } = live.current;
        // Only from the screens that show a session: a driver in Anatomy or Rig
        // is somewhere else on purpose, and gets the button instead.
        if (on && followsLatest(sessionId, autoOpened.current) && (screen === "lap" || screen === "sessions")) {
          autoOpened.current = r.arrived.sessionId;
          dispatch({ t: "session", id: r.arrived.sessionId });
          setNote({ k: "opened", arrived: r.arrived });
        } else {
          setNote({ k: "ready", arrived: r.arrived });
        }
      } else if (r.failed) {
        setNote({ k: "failed", ingest: r.failed });
      }
    },
    [dispatch],
  );

  // The asking loop: on screen and watching only.
  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let base: string | null = null;
    let last: ActivityRead | null = null;
    let lastRun = Date.now();

    const run = async () => {
      if (stopped) return;
      const now = Date.now();
      // A gap far longer than asked for is the machine waking from sleep:
      // someone is back.
      if (now - lastRun > 4 * WATCH_EVERY_MS) lastSign.current = now;
      lastRun = now;
      if (!stillWatching(lastSign.current, now)) {
        setWatching(false);
        setReading(null);
        return;
      }
      if (document.visibilityState === "visible") {
        try {
          base ??= ingestBase(await ingestUrl());
          const res = await fetch(`${base}/activity`, { cache: "no-store" });
          if (!res.ok) throw new Error(String(res.status));
          const raw = (await res.json()) as Activity;
          last = readActivity(seen.current, raw);
          if (!stopped) {
            apply(last, raw);
            setUnreachable(false);
          }
        } catch {
          // Asleep and waking, or an older service with no /activity. Keep
          // asking at the usual pace; say so quietly.
          if (!stopped) setUnreachable(true);
        }
      }
      if (!stopped) timer = setTimeout(run, nextDelay(last));
    };
    void run();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [watching, apply]);

  // The reading clock ticks between answers.
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [reading]);

  // "Opened" says its piece and goes; the others wait to be dealt with.
  useEffect(() => {
    if (note?.k !== "opened") return;
    const t = setTimeout(() => setNote(null), 20_000);
    return () => clearTimeout(t);
  }, [note]);

  const pill: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 26,
    padding: "0 10px",
    borderRadius: 13,
    border: 0,
    fontSize: 11.5,
    whiteSpace: "nowrap",
  };

  let main: React.ReactNode;
  if (reading) {
    const since = (reading.ingest.received_s_ago ?? 0) + (Date.now() - reading.at) / 1000;
    main = (
      <span role="status" style={{ ...pill, color: dim(80), background: dim(6) }}>
        <Loader2 size={12} className="spin" color={CH.a} />
        Reading your new stint… <span className="num">{clock(since)}</span>
      </span>
    );
  } else if (note?.k === "opened") {
    main = (
      <span role="status" style={{ ...pill, color: dim(80), background: tint(CH.gain, 0.12) }}>
        <span style={{ width: 6, height: 6, borderRadius: 3, background: CH.gain }} />
        New stint opened · {readyWords(note.arrived.timing)}
        <button type="button" className="pk" aria-label="Dismiss" onClick={() => setNote(null)} style={{ border: 0, background: "transparent", padding: 0, color: dim(50), display: "grid" }}>
          <X size={12} />
        </button>
      </span>
    );
  } else if (note?.k === "ready") {
    main = (
      <span style={{ ...pill, padding: 0, background: "transparent", gap: 4 }}>
        <button
          type="button"
          className="pk"
          onClick={() => {
            autoOpened.current = note.arrived.sessionId;
            dispatch({ t: "session", id: note.arrived.sessionId });
            setNote(null);
          }}
          style={{ ...pill, color: "var(--color-on-accent)", background: CH.a, fontWeight: 500 }}
        >
          Your new stint is ready · open it
        </button>
        <button type="button" className="pk" aria-label="Dismiss" onClick={() => setNote(null)} style={{ border: 0, background: "transparent", padding: 2, color: dim(50), display: "grid" }}>
          <X size={12} />
        </button>
      </span>
    );
  } else if (note?.k === "failed") {
    main = (
      <span style={{ ...pill, padding: 0, background: "transparent", gap: 4 }}>
        <button
          type="button"
          className="pk"
          onClick={() => {
            dispatch({ t: "screen", screen: "sessions" });
            setNote(null);
          }}
          style={{ ...pill, color: CH.warn, background: tint(CH.warn, 0.1) }}
        >
          <CircleAlert size={12} /> Your new stint could not be read · the reason is in Sessions
        </button>
      </span>
    );
  } else {
    main = null;
  }

  return (
    <div className="tb-watch" style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, position: "relative" }}>
      {main}
      <button
        type="button"
        className="pk"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (!watching) sign();
          setOpen((v) => !v);
        }}
        title={watching ? "Watching for new stints" : "Not watching for new stints"}
        aria-label={watching ? (unreachable ? "Waiting for the ingest service" : "Watching for new stints") : "Not watching; watch"}
        style={{ ...pill, color: dim(watching ? 50 : 42), background: "transparent", boxShadow: `inset 0 0 0 1px ${dim(10)}` }}
      >
        {watching ? <Eye size={12} /> : <EyeOff size={12} />}
        <span className="tb-watch-label">
          {watching ? (unreachable ? "Waiting for the ingest service" : "Watching for new stints") : "Not watching · watch"}
        </span>
      </button>
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label="New stints"
          style={{
            position: "absolute",
            top: 32,
            right: 0,
            zIndex: 40,
            width: 320,
            padding: "10px 12px",
            borderRadius: "var(--radius-md)",
            background: "var(--color-surface)",
            boxShadow: "var(--shadow-md)",
            fontSize: 11.5,
            lineHeight: 1.55,
            color: dim(70),
          }}
        >
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", color: "var(--color-text)", fontSize: 12 }}>
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} style={{ marginTop: 2 }} />
            Open each new stint as soon as it is read
          </label>
          <p style={{ margin: "8px 0 0" }}>
            Only when you are looking at your newest stint. A session you opened yourself is never swapped out; you
            get a button instead.
          </p>
          <p style={{ margin: "6px 0 0", color: dim(50) }}>
            This page asks the ingest service every {WATCH_EVERY_MS / 1000} s while it is on screen. It stops after{" "}
            {IDLE_STOP_MS / 60_000} minutes with no stint, no file being written and no click here, so nothing is kept awake overnight, and
            starts again when you touch the page.
          </p>
          <button
            type="button"
            className="pk"
            onClick={() => setOpen(false)}
            style={{ marginTop: 8, border: 0, background: "transparent", padding: 0, color: CH.a, fontSize: 11.5 }}
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}
